"""Lightweight educational Graph RAG using NetworkX with disk JSON caching.

No graph database is introduced. Extraction runs once per (corpus, max_chunks, extractor, model)
and is persisted under ``.cache/rag_playground/graphs/`` so subsequent questions reuse the graph.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import tempfile
from collections import deque
from pathlib import Path
from typing import Any

import networkx as nx
from langchain_core.documents import Document
from langchain_core.language_models import BaseChatModel
from langchain_core.prompts import ChatPromptTemplate
from pydantic import BaseModel, Field

from archagenticrag.playground.providers import CallBudgetExceededError, redact_secrets
from archagenticrag.playground.schemas import GraphEdge, GraphNode, GraphPayload

_LOGGER = logging.getLogger(__name__)
_REPO_ROOT = Path(__file__).resolve().parents[3]
GRAPH_CACHE_DIR = _REPO_ROOT / ".cache" / "rag_playground" / "graphs"


def get_graph_cache_dir() -> Path:
    """Return configured Graph RAG cache directory (preserving repo default when unset)."""
    override = os.environ.get("PLAYGROUND_CACHE_DIR", "").strip()
    if override:
        return Path(override) / "graphs"
    return GRAPH_CACHE_DIR


def _fallback_graph_cache_dir() -> Path:
    return Path(tempfile.gettempdir()) / "archagenticrag_playground" / "graphs"

EXTRACT_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Extract key technical entities and directed relationships from the passage. "
            "Focus on specifications (e.g., PEP numbers), tools, files, syntax features, modules, "
            "concepts, and organizations. Keep entity names concise (1-4 words), maximum 8 entities "
            "and 10 relationships per passage. Return only grounded facts from the passage.",
        ),
        ("human", "Source: {doc_id}\n\nPassage:\n{text}"),
    ]
)

QUERY_ENTITY_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "List up to 5 key entity names or concepts from the question to search in a knowledge graph. "
            "Preserve exact identifiers such as PEP numbers or filenames.",
        ),
        ("human", "{question}"),
    ]
)


class ExtractedEntity(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    type: str = Field(default="CONCEPT", max_length=40)
    description: str = Field(default="", max_length=240)


class ExtractedRelation(BaseModel):
    source: str = Field(min_length=1, max_length=80)
    target: str = Field(min_length=1, max_length=80)
    relation: str = Field(default="RELATED_TO", max_length=60)
    evidence: str = Field(default="", max_length=200)


class ChunkExtraction(BaseModel):
    entities: list[ExtractedEntity] = Field(default_factory=list)
    relationships: list[ExtractedRelation] = Field(default_factory=list)


class QueryEntities(BaseModel):
    entities: list[str] = Field(default_factory=list)


def _node_id(name: str) -> str:
    norm = re.sub(r"[^a-z0-9]+", "_", name.strip().lower()).strip("_")
    return norm or "entity"


def _heuristic_extract(doc: Document) -> ChunkExtraction:
    """Deterministic zero-quota entity/relation extractor for offline demos & unit tests."""
    text = doc.page_content
    doc_id = str(doc.metadata.get("doc_id") or "doc")
    title = str(doc.metadata.get("title") or doc_id)

    entities: dict[str, ExtractedEntity] = {}

    def _add(name: str, etype: str, desc: str = "") -> str:
        clean = name.strip().strip(".,;:()[]{}\"'`")
        if len(clean) < 2 or len(clean) > 60:
            return ""
        nid = _node_id(clean)
        if nid not in entities:
            entities[nid] = ExtractedEntity(name=clean, type=etype, description=desc)
        return nid

    root_label = doc_id.upper() if doc_id.startswith("pep-") else doc_id
    root_nid = _add(root_label, "DOCUMENT", title[:180])

    # Extract PEP references
    peps = sorted(set(re.findall(r"\bPEP[- ]?(\d{1,4})\b", text, flags=re.IGNORECASE)))
    pep_names: list[str] = []
    for num in peps[:8]:
        label = f"PEP-{int(num):04d}"
        nid = _add(label, "SPEC", f"Referenced specification {label}")
        if nid:
            pep_names.append(label)

    # Extract filename/config tokens (e.g. pyproject.toml, setup.py)
    files = sorted(set(re.findall(r"\b[a-zA-Z0-9_-]+\.(?:toml|py|cfg|rst|json|yaml|txt)\b", text)))
    file_names: list[str] = []
    for fname in files[:5]:
        if _add(fname, "FILE", f"File referenced in {doc_id}"):
            file_names.append(fname)

    # Extract notable multi-word capitalized terms or technical acronyms
    acronyms = sorted(
        set(
            m
            for m in re.findall(r"\b[A-Z][A-Z0-9_]{2,12}\b", text)
            if m not in {"THE", "AND", "FOR", "NOT", "PEP", "MAY", "MUST", "WILL", "NOTE", "TODO"}
        )
    )
    term_names: list[str] = []
    for ac in acronyms[:5]:
        if _add(ac, "CONCEPT", f"Term in {doc_id}"):
            term_names.append(ac)

    # Extract backtick/quoted identifiers like ``Union``, ``Optional``, ``from __future__``
    code_terms = sorted(set(re.findall(r"`([A-Za-z_][A-Za-z0-9_.|]{2,28})`", text)))
    for ct in code_terms[:5]:
        if _add(ct, "SYMBOL", f"Identifier in {doc_id}"):
            term_names.append(ct)

    # Also extract Title Case phrases (max 2 words)
    if len(entities) < 6:
        phrases = re.findall(r"\b([A-Z][a-z]+(?: [A-Z][a-z]+)?)\b", text)
        seen_p: set[str] = set()
        for ph in phrases:
            if ph in {"The", "This", "That", "When", "What", "Python", "Note", "Abstract", "Rationale", "Status", "Author", "Created", "Type"}:
                continue
            if ph not in seen_p:
                seen_p.add(ph)
                if _add(ph, "CONCEPT", f"Concept from {doc_id}"):
                    term_names.append(ph)
            if len(entities) >= 8:
                break

    relationships: list[ExtractedRelation] = []
    if root_nid:
        root_name = entities[root_nid].name
        for p in pep_names:
            if _node_id(p) != root_nid:
                relationships.append(
                    ExtractedRelation(
                        source=root_name,
                        target=p,
                        relation="REFERENCES",
                        evidence=f"{root_name} references {p}",
                    )
                )
        for fn in file_names:
            relationships.append(
                ExtractedRelation(
                    source=root_name,
                    target=fn,
                    relation="SPECIFIES_FILE",
                    evidence=f"{root_name} mentions {fn}",
                )
            )
        for tm in term_names[:6]:
            if _node_id(tm) != root_nid:
                relationships.append(
                    ExtractedRelation(
                        source=root_name,
                        target=tm,
                        relation="MENTIONS",
                        evidence=f"{root_name} discusses {tm}",
                    )
                )

    return ChunkExtraction(
        entities=list(entities.values())[:10],
        relationships=relationships[:12],
    )


def _llm_extract(
    doc: Document,
    llm: BaseChatModel,
    config: dict[str, Any] | None = None,
) -> ChunkExtraction:
    structured = llm.with_structured_output(ChunkExtraction)
    doc_id = str(doc.metadata.get("doc_id") or "doc")
    text = doc.page_content[:2600]
    res = (EXTRACT_PROMPT | structured).invoke({"doc_id": doc_id, "text": text}, config=config)
    if isinstance(res, ChunkExtraction):
        return res
    return ChunkExtraction()


def compute_graph_cache_key(
    *,
    corpus_key: str,
    documents: list[Document],
    max_chunks: int,
    extractor: str,
    model_name: str | None,
) -> str:
    sample = documents[:max_chunks]
    h = hashlib.sha256()
    h.update(f"{corpus_key}|{max_chunks}|{extractor}|{model_name or 'none'}".encode("utf-8"))
    for d in sample:
        h.update(str(d.metadata.get("chunk_id", "")).encode("utf-8"))
        h.update(str(d.metadata.get("doc_id", "")).encode("utf-8"))
        h.update(str(d.metadata.get("section", "")).encode("utf-8"))
        h.update(d.page_content.encode("utf-8"))
    return h.hexdigest()[:16]


def _graph_to_dict(
    g: nx.DiGraph,
    *,
    cache_key: str,
    extractor: str,
    model_used: str | None,
    chunks_indexed: int,
    warnings: list[str],
) -> dict[str, Any]:
    return {
        "cache_key": cache_key,
        "extractor": extractor,
        "model_used": model_used,
        "chunks_indexed": chunks_indexed,
        "warnings": warnings,
        "nodes": [
            {"id": nid, **data}
            for nid, data in g.nodes(data=True)
        ],
        "edges": [
            {"source": u, "target": v, **data}
            for u, v, data in g.edges(data=True)
        ],
    }


def _dict_to_graph(data: dict[str, Any]) -> nx.DiGraph:
    g = nx.DiGraph()
    for n in data.get("nodes", []):
        nid = n["id"]
        attrs = {k: v for k, v in n.items() if k != "id"}
        g.add_node(nid, **attrs)
    for e in data.get("edges", []):
        attrs = {k: v for k, v in e.items() if k not in ("source", "target")}
        g.add_edge(e["source"], e["target"], **attrs)
    return g


def list_cached_graphs() -> list[dict[str, Any]]:
    cdir = get_graph_cache_dir()
    if not cdir.exists():
        fb = _fallback_graph_cache_dir()
        if not fb.exists():
            return []
        cdir = fb
    items: list[dict[str, Any]] = []
    for path in sorted(cdir.glob("*.json")):
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            items.append(
                {
                    "cache_key": raw.get("cache_key", path.stem),
                    "extractor": raw.get("extractor"),
                    "model_used": raw.get("model_used"),
                    "chunks_indexed": raw.get("chunks_indexed", 0),
                    "total_nodes": len(raw.get("nodes", [])),
                    "total_edges": len(raw.get("edges", [])),
                }
            )
        except Exception:
            continue
    return items


def _write_json_atomic(target_dir: Path, cache_key: str, payload: dict[str, Any]) -> None:
    target_dir.mkdir(parents=True, exist_ok=True)
    cache_file = target_dir / f"{cache_key}.json"
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=target_dir,
            suffix=".tmp",
            delete=False,
        ) as tmp:
            tmp_path = tmp.name
            json.dump(payload, tmp, indent=2)
        os.replace(tmp_path, cache_file)
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def build_or_load_graph(
    *,
    documents: list[Document],
    corpus_key: str,
    max_chunks: int = 8,
    extractor: str = "llm",
    llm: BaseChatModel | None = None,
    model_used: str | None = None,
    force_rebuild: bool = False,
    config: dict[str, Any] | None = None,
    cache_dir: Path | None = None,
) -> tuple[nx.DiGraph, dict[str, Any], bool]:
    """Build a NetworkX directed graph once and persist it as JSON cache.

    Returns ``(graph, metadata, cache_hit)``.
    """
    cdir = cache_dir or get_graph_cache_dir()
    effective_model = model_used if extractor == "llm" else "heuristic"
    cache_key = compute_graph_cache_key(
        corpus_key=corpus_key,
        documents=documents,
        max_chunks=max_chunks,
        extractor=extractor,
        model_name=effective_model,
    )
    cache_file = cdir / f"{cache_key}.json"
    fallback_file = _fallback_graph_cache_dir() / f"{cache_key}.json"

    for candidate_file in (cache_file, fallback_file):
        if candidate_file.exists() and not force_rebuild:
            try:
                raw = json.loads(candidate_file.read_text(encoding="utf-8"))
                if isinstance(raw, dict) and "nodes" in raw and "edges" in raw:
                    g = _dict_to_graph(raw)
                    return g, raw, True
            except (OSError, json.JSONDecodeError, KeyError, TypeError):
                pass  # Corrupt cache file; rebuild cleanly.

    g = nx.DiGraph()
    warnings: list[str] = []
    partial_fallback = False
    subset = documents[:max_chunks]

    for doc in subset:
        cid = str(doc.metadata.get("chunk_id") or "")
        try:
            if extractor == "llm" and llm is not None:
                extracted = _llm_extract(doc, llm, config=config)
            else:
                extracted = _heuristic_extract(doc)
        except CallBudgetExceededError:
            raise
        except Exception as exc:
            partial_fallback = True
            warnings.append(
                f"LLM extraction failed on {cid} ({redact_secrets(exc)}); used heuristic fallback for this chunk."
            )
            extracted = _heuristic_extract(doc)

        for ent in extracted.entities:
            nid = _node_id(ent.name)
            if not nid:
                continue
            if g.has_node(nid):
                existing_chunks = list(g.nodes[nid].get("chunk_ids", []))
                if cid and cid not in existing_chunks:
                    existing_chunks.append(cid)
                    g.nodes[nid]["chunk_ids"] = existing_chunks
                if not g.nodes[nid].get("description") and ent.description:
                    g.nodes[nid]["description"] = ent.description
            else:
                g.add_node(
                    nid,
                    label=ent.name,
                    type=ent.type.upper(),
                    description=ent.description,
                    chunk_ids=[cid] if cid else [],
                )

        for rel in extracted.relationships:
            src = _node_id(rel.source)
            tgt = _node_id(rel.target)
            if not src or not tgt or src == tgt:
                continue
            # Ensure endpoints exist even if the extractor omitted them from entities
            if not g.has_node(src):
                g.add_node(src, label=rel.source, type="CONCEPT", description="", chunk_ids=[cid] if cid else [])
            if not g.has_node(tgt):
                g.add_node(tgt, label=rel.target, type="CONCEPT", description="", chunk_ids=[cid] if cid else [])
            if g.has_edge(src, tgt):
                edge = g.edges[src, tgt]
                edge["weight"] = float(edge.get("weight", 1.0)) + 1.0
                cids = list(edge.get("chunk_ids", []))
                if cid and cid not in cids:
                    cids.append(cid)
                    edge["chunk_ids"] = cids
            else:
                g.add_edge(
                    src,
                    tgt,
                    relation=rel.relation.upper().replace(" ", "_"),
                    weight=1.0,
                    evidence=rel.evidence,
                    chunk_ids=[cid] if cid else [],
                )

    payload = _graph_to_dict(
        g,
        cache_key=cache_key,
        extractor=extractor,
        model_used=effective_model,
        chunks_indexed=len(subset),
        warnings=warnings,
    )
    # Never persist degraded partial-fallback graphs under a clean LLM cache key.
    if not partial_fallback:
        try:
            _write_json_atomic(cdir, cache_key, payload)
        except OSError as exc:
            _LOGGER.warning("Graph cache write failed (%s); attempting temp fallback.", redact_secrets(exc))
            fallback_dir = _fallback_graph_cache_dir()
            persisted = False
            if fallback_dir != cdir:
                try:
                    warnings.append("Graph cache directory is read-only; stored in temporary cache.")
                    _write_json_atomic(fallback_dir, cache_key, payload)
                    persisted = True
                except OSError as fallback_exc:
                    warnings.pop()
                    _LOGGER.warning(
                        "Graph cache fallback write failed (%s); skipping persistence.",
                        redact_secrets(fallback_exc),
                    )
            if not persisted:
                warnings.append("Graph cache persistence skipped (filesystem is read-only).")
    else:
        warnings.append("Graph was NOT cached because at least one chunk fell back from LLM to heuristic extraction.")
    return g, payload, False


def _match_query_nodes(
    g: nx.DiGraph,
    query: str,
    query_entities: list[str],
    top_seeds: int = 5,
) -> list[str]:
    q_low = query.lower()
    q_tokens = set(re.findall(r"[a-z0-9_]+", q_low))
    # Normalize PEP references like "pep 518" -> "pep-0518"
    for num in re.findall(r"\bpep[- ]?(\d{1,4})\b", q_low):
        q_tokens.add(f"pep_{int(num):04d}")
        q_tokens.add(f"pep{int(num)}")
        q_tokens.add(str(int(num)))

    hint_tokens: set[str] = set()
    for ent in query_entities:
        hint_tokens.add(_node_id(ent))
        hint_tokens.update(re.findall(r"[a-z0-9_]+", ent.lower()))

    scored: list[tuple[float, str]] = []
    for nid, data in g.nodes(data=True):
        label = str(data.get("label") or nid).lower()
        desc = str(data.get("description") or "").lower()
        label_tokens = set(re.findall(r"[a-z0-9_]+", label))
        desc_tokens = set(re.findall(r"[a-z0-9_]+", desc))

        score = 0.0
        if nid in hint_tokens or label in q_low:
            score += 4.0
        for ent in query_entities:
            el = ent.strip().lower()
            if el and (el in label or label in el):
                score += 3.0
        score += 1.5 * len(q_tokens & label_tokens)
        score += 1.0 * len(hint_tokens & label_tokens)
        score += 0.35 * len(q_tokens & desc_tokens)
        if score > 0:
            scored.append((score, nid))

    scored.sort(key=lambda t: (-t[0], -g.degree(t[1]), t[1]))
    return [nid for _, nid in scored[:top_seeds]]


def query_graph(
    *,
    g: nx.DiGraph,
    meta: dict[str, Any],
    cache_hit: bool,
    query: str,
    documents: list[Document],
    top_k: int = 4,
    hops: int = 1,
    max_nodes: int = 18,
    llm: BaseChatModel | None = None,
    config: dict[str, Any] | None = None,
) -> tuple[list[Document], GraphPayload, list[str]]:
    """Match query entities, traverse k-hop neighbors, and gather supporting chunks."""
    warnings: list[str] = list(meta.get("warnings", []))
    query_entities: list[str] = []

    # Extract query entity hints (cheap regex always + optional LLM hint when extractor=='llm')
    for m in re.findall(r"\bPEP[- ]?(\d{1,4})\b", query, flags=re.IGNORECASE):
        query_entities.append(f"PEP-{int(m):04d}")
    for m in re.findall(r"\b[a-zA-Z0-9_-]+\.(?:toml|py|cfg|rst|json|yaml)\b", query):
        query_entities.append(m)

    if llm is not None and meta.get("extractor") == "llm":
        try:
            structured = llm.with_structured_output(QueryEntities)
            qe = (QUERY_ENTITY_PROMPT | structured).invoke({"question": query}, config=config)
            if isinstance(qe, QueryEntities):
                for e in qe.entities:
                    if e not in query_entities:
                        query_entities.append(e)
        except CallBudgetExceededError:
            raise
        except Exception as exc:
            warnings.append(f"Query entity extraction skipped ({redact_secrets(exc)}); matched with lexical overlap.")

    matched = _match_query_nodes(g, query, query_entities)

    # Undirected BFS traversal from matched seeds, bounded by hops and max_nodes
    undirected = g.to_undirected()
    traversed_nodes: list[str] = list(matched)
    traversed_set: set[str] = set(matched)
    queue: deque[tuple[str, int]] = deque((nid, 0) for nid in matched)

    while queue and len(traversed_nodes) < max_nodes:
        cur, depth = queue.popleft()
        if depth >= hops:
            continue
        neighbors = sorted(undirected.neighbors(cur), key=lambda n: (-g.degree(n), n))
        for nb in neighbors:
            if nb not in traversed_set:
                traversed_set.add(nb)
                traversed_nodes.append(nb)
                queue.append((nb, depth + 1))
                if len(traversed_nodes) >= max_nodes:
                    break

    # Collect supporting chunks scored by matched vs traversed node/edge hits
    chunk_scores: dict[str, float] = {}
    for nid in matched:
        for cid in g.nodes[nid].get("chunk_ids", []):
            chunk_scores[cid] = chunk_scores.get(cid, 0.0) + 2.0
    for nid in traversed_nodes:
        if nid not in matched:
            for cid in g.nodes[nid].get("chunk_ids", []):
                chunk_scores[cid] = chunk_scores.get(cid, 0.0) + 0.75

    traversed_edges_set: set[tuple[str, str]] = set()
    for u, v, data in g.edges(data=True):
        if u in traversed_set and v in traversed_set:
            traversed_edges_set.add((u, v))
            bonus = 1.0 if (u in matched or v in matched) else 0.4
            for cid in data.get("chunk_ids", []):
                chunk_scores[cid] = chunk_scores.get(cid, 0.0) + bonus

    docs_by_cid = {str(d.metadata.get("chunk_id") or ""): d for d in documents}
    ranked_cids = sorted(chunk_scores.items(), key=lambda t: (-t[1], t[0]))
    supporting_docs: list[Document] = []
    for cid, score in ranked_cids[:top_k]:
        doc = docs_by_cid.get(cid)
        if doc is not None:
            supporting_docs.append(
                Document(
                    page_content=doc.page_content,
                    metadata={**doc.metadata, "score": round(score, 4), "graph_score": round(score, 4), "retrieval_method": "graph_traversal"},
                )
            )

    # Pick subgraph to send to UI (traversed first, then top-degree context nodes up to 40)
    display_nodes: list[str] = list(traversed_nodes)
    if len(display_nodes) < min(40, g.number_of_nodes()):
        extras = sorted(
            (n for n in g.nodes if n not in traversed_set),
            key=lambda n: (-g.degree(n), n),
        )
        display_nodes.extend(extras[: max(0, 40 - len(display_nodes))])
    display_set = set(display_nodes)

    node_items = [
        GraphNode(
            id=nid,
            label=str(g.nodes[nid].get("label") or nid),
            type=str(g.nodes[nid].get("type") or "CONCEPT"),
            description=str(g.nodes[nid].get("description") or ""),
            chunk_ids=list(g.nodes[nid].get("chunk_ids", [])),
            matched=(nid in matched),
            traversed=(nid in traversed_set),
            degree=int(g.degree(nid)),
        )
        for nid in display_nodes
    ]
    edge_items = [
        GraphEdge(
            source=u,
            target=v,
            relation=str(data.get("relation") or "RELATED_TO"),
            weight=float(data.get("weight", 1.0)),
            evidence=str(data.get("evidence") or ""),
            chunk_ids=list(data.get("chunk_ids", [])),
            traversed=((u, v) in traversed_edges_set),
        )
        for u, v, data in g.edges(data=True)
        if u in display_set and v in display_set
    ]

    payload = GraphPayload(
        cache_key=str(meta.get("cache_key", "")),
        cache_hit=cache_hit,
        extractor=meta.get("extractor", "heuristic"),
        model_used=meta.get("model_used"),
        chunks_indexed=int(meta.get("chunks_indexed", 0)),
        total_nodes=g.number_of_nodes(),
        total_edges=g.number_of_edges(),
        matched_node_ids=matched,
        traversed_node_ids=traversed_nodes,
        nodes=node_items,
        edges=edge_items,
        query_entities=query_entities,
    )
    return supporting_docs, payload, warnings
