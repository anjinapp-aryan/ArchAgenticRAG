"""Reusable RAG playground building blocks composed from ``src/archagenticrag/``."""

from __future__ import annotations

import hashlib
import re
from typing import Any

from langchain_core.documents import Document
from langchain_core.language_models import BaseChatModel
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate

from archagenticrag.evaluation.retrieval_trace import describe_documents
from archagenticrag.graphs.decompose_rag import (
    DECOMPOSE_PROMPT,
    SubQuestions,
    normalize_sub_questions,
)
from archagenticrag.playground.schemas import (
    BeforeAfterRanking,
    ChunkResult,
    CitationItem,
    RankChange,
)

_STOPWORDS = frozenset(
    {
        "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
        "have", "has", "had", "not", "but", "what", "which", "who", "how", "why",
        "when", "where", "does", "did", "can", "could", "would", "should", "will",
        "into", "about", "more", "some", "such", "only", "than", "then", "also",
        "its", "their", "they", "them", "been", "being", "use", "used", "using",
    }
)

REWRITE_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Rewrite the user's question into a clear, keyword-rich retrieval search query. "
            "Preserve exact identifiers (like PEP numbers, module names, or syntax terms). "
            "Output only the rewritten query, nothing else.",
        ),
        ("human", "{question}"),
    ]
)

HYDE_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Write a short, factual-sounding reference paragraph (3-4 sentences) that would "
            "directly answer the user's question in technical documentation. This hypothetical "
            "passage will only be used for dense vector retrieval, not shown as the final answer.",
        ),
        ("human", "{question}"),
    ]
)


def _tokenize_terms(text: str) -> set[str]:
    return {
        t
        for t in re.findall(r"[a-z0-9_]+", text.lower())
        if len(t) >= 2 and t not in _STOPWORDS
    }


def docs_to_chunk_results(
    documents: list[Document],
    *,
    default_method: str | None = None,
    original_lengths: dict[str, int] | None = None,
) -> list[ChunkResult]:
    """Convert LangChain ``Document`` objects into UI-friendly ``ChunkResult`` items."""
    described = describe_documents(documents, method=default_method)
    results: list[ChunkResult] = []
    for i, (doc, meta_desc) in enumerate(zip(documents, described)):
        meta = doc.metadata or {}
        cid = str(
            meta.get("chunk_id")
            or f"chunk-{hashlib.sha1(doc.page_content.encode('utf-8')).hexdigest()[:8]}"
        )
        orig_len = (original_lengths or {}).get(cid, len(doc.page_content))
        results.append(
            ChunkResult(
                rank=i + 1,
                chunk_id=cid,
                doc_id=str(meta.get("doc_id") or "unknown"),
                section=meta.get("section"),
                title=meta.get("title"),
                source=meta.get("source"),
                text=doc.page_content,
                score=round(float(meta_desc["score"]), 4) if meta_desc.get("score") is not None else None,
                score_key=meta_desc.get("score_key"),
                method=meta_desc.get("method") or default_method,
                is_neighbor=bool(meta.get("neighbor_of")),
                neighbor_of=meta.get("neighbor_of"),
                compressed=bool(meta.get("compressed", False)),
                original_chars=orig_len,
                final_chars=len(doc.page_content),
            )
        )
    return results


def build_citations(documents: list[Document]) -> list[CitationItem]:
    citations: list[CitationItem] = []
    for i, doc in enumerate(documents, start=1):
        meta = doc.metadata or {}
        excerpt = re.sub(r"\s+", " ", doc.page_content).strip()
        if len(excerpt) > 220:
            excerpt = excerpt[:217] + "..."
        citations.append(
            CitationItem(
                index=i,
                chunk_id=str(meta.get("chunk_id") or f"chunk#{i:03d}"),
                doc_id=str(meta.get("doc_id") or "unknown"),
                section=meta.get("section"),
                title=meta.get("title"),
                excerpt=excerpt,
            )
        )
    return citations


def extractive_compress(
    query: str,
    documents: list[Document],
    *,
    max_chars_per_doc: int = 650,
    max_total_chars: int = 2600,
) -> tuple[list[Document], dict[str, int]]:
    """Zero-cost, deterministic sentence-level context compression.

    Keeps the highest query-overlap sentences in original order so answers remain faithful
    and users can inspect exact before/after character counts without extra LLM calls.
    """
    q_terms = _tokenize_terms(query)
    original_lengths: dict[str, int] = {}
    compressed_docs: list[Document] = []
    # Never silently drop retrieved documents: distribute total budget across all docs.
    per_doc_budget = min(
        max_chars_per_doc,
        max(180, max_total_chars // max(1, len(documents))),
    )

    for doc in documents:
        cid = str(doc.metadata.get("chunk_id") or "")
        text = doc.page_content
        original_lengths[cid] = len(text)
        budget = per_doc_budget

        if len(text) <= budget:
            compressed_docs.append(doc)
            continue

        sentences = re.split(r"(?<=[.!?])\s+|\n{2,}", text)
        scored: list[tuple[int, float, str]] = []
        for idx, sent in enumerate(sentences):
            s = sent.strip()
            if not s:
                continue
            s_terms = _tokenize_terms(s)
            overlap = len(q_terms & s_terms)
            # Slight bonus for the heading/first sentence to preserve context
            bonus = 0.35 if idx == 0 else 0.0
            score = (overlap / max(1, len(q_terms))) + bonus
            scored.append((idx, score, s))

        # Select top scoring sentences within budget, then restore reading order
        ranked = sorted(scored, key=lambda t: (-t[1], t[0]))
        picked: list[tuple[int, str]] = []
        chars = 0
        for idx, _score, s in ranked:
            if not picked or chars + len(s) + 1 <= budget:
                picked.append((idx, s))
                chars += len(s) + 1
            if chars >= budget:
                break
        picked.sort(key=lambda t: t[0])
        new_text = " ".join(s for _, s in picked)
        if not new_text:
            new_text = text[:budget].rstrip() + "..."
        was_trimmed = len(new_text) < len(text)
        new_meta = {**doc.metadata, "compressed": was_trimmed}
        compressed_docs.append(Document(page_content=new_text, metadata=new_meta))

    return compressed_docs, original_lengths


def compute_rank_comparison(
    candidates: list[Document],
    final_docs: list[Document],
    *,
    candidate_method: str,
    final_method: str,
    original_lengths: dict[str, int] | None = None,
) -> BeforeAfterRanking:
    """Build structured before-vs-after ranking diff for reranking visualizations."""
    cand_items = docs_to_chunk_results(candidates, default_method=candidate_method)
    final_items = docs_to_chunk_results(final_docs, default_method=final_method, original_lengths=original_lengths)

    cand_by_id = {c.chunk_id: c for c in cand_items}
    final_by_id = {c.chunk_id: c for c in final_items}
    ordered_ids: list[str] = []
    for c in final_items:
        if c.chunk_id not in ordered_ids:
            ordered_ids.append(c.chunk_id)
    for c in cand_items:
        if c.chunk_id not in ordered_ids:
            ordered_ids.append(c.chunk_id)

    comparisons: list[RankChange] = []
    for cid in ordered_ids:
        c = cand_by_id.get(cid)
        f = final_by_id.get(cid)
        ref = f or c
        assert ref is not None
        preview = re.sub(r"\s+", " ", ref.text).strip()
        if len(preview) > 120:
            preview = preview[:117] + "..."
        if c is None and f is not None:
            status = "new"
            delta = None
            why_selected = "Added during context step (not in initial candidate pool)"
        elif c is not None and f is None:
            status = "dropped"
            delta = None
            why_selected = f"Cut below top-K after {final_method} (was cand #{c.rank})"
        else:
            assert c is not None and f is not None
            delta = c.rank - f.rank  # moved from rank 7 to rank 2 => +5
            if delta > 0:
                status = "promoted"
                why_selected = f"Promoted +{delta} by {final_method} (cand #{c.rank} → #{f.rank})"
            elif delta < 0:
                status = "demoted"
                why_selected = f"Moved {delta} by {final_method}, kept in top-K (cand #{c.rank} → #{f.rank})"
            else:
                status = "unchanged"
                why_selected = f"Kept at rank #{f.rank} by {final_method}"
        comparisons.append(
            RankChange(
                chunk_id=cid,
                doc_id=ref.doc_id,
                section=ref.section,
                text_preview=preview,
                candidate_rank=c.rank if c else None,
                final_rank=f.rank if f else None,
                rank_delta=delta,
                candidate_score=c.score if c else None,
                final_score=f.score if f else None,
                status=status,
                why_selected=why_selected,
            )
        )

    return BeforeAfterRanking(
        candidate_method=candidate_method,
        final_method=final_method,
        candidates=cand_items,
        reranked=final_items,
        comparisons=comparisons,
    )


def rewrite_query_with_llm(query: str, llm: BaseChatModel, config: dict[str, Any] | None = None) -> str:
    chain = REWRITE_PROMPT | llm | StrOutputParser()
    out = chain.invoke({"question": query}, config=config).strip()
    return out or query


def hyde_passage_with_llm(query: str, llm: BaseChatModel, config: dict[str, Any] | None = None) -> str:
    chain = HYDE_PROMPT | llm | StrOutputParser()
    out = chain.invoke({"question": query}, config=config).strip()
    return out or query


def decompose_query_with_llm(
    query: str,
    llm: BaseChatModel,
    *,
    max_sub_questions: int = 3,
    config: dict[str, Any] | None = None,
) -> tuple[list[str], str | None]:
    """Reuse ``decompose_rag.SubQuestions`` and ``normalize_sub_questions``."""
    from archagenticrag.playground.providers import CallBudgetExceededError, redact_secrets

    try:
        structured = llm.with_structured_output(SubQuestions)
        max_extra = max(1, max_sub_questions - 1)
        result = (DECOMPOSE_PROMPT | structured).invoke(
            {"question": query, "max_extra": max_extra}, config=config
        )
        if not isinstance(result, SubQuestions):
            return [query], f"unexpected structured output: {type(result).__name__}"
        return normalize_sub_questions(query, result.sub_questions, max_sub_questions), None
    except CallBudgetExceededError:
        raise
    except Exception as exc:
        return [query], redact_secrets(exc)
