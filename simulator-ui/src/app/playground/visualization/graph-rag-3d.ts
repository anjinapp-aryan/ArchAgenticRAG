import type {
  GraphEdge,
  GraphExtractorKind,
  GraphNode,
  GraphPayload,
} from "../types";
import type {
  ArchitectureEdge,
  ArchitectureNode,
  CameraPreset,
  GraphFilterState,
  GraphPlanConfig,
  LaneId,
  Vec3,
} from "./types";

/**
 * Graph RAG 3D Topology, Deterministic Knowledge Graph Layout & Filter Utilities (Phase 3D-05).
 *
 * Strictly grounded in the actual backend implementation:
 * - `src/archagenticrag/playground/schemas.py` (`GraphConfig`, `GraphPayload`, `GraphNode`, `GraphEdge`)
 * - `src/archagenticrag/playground/graph_rag.py` (`build_or_load_graph`, `query_graph`, `_heuristic_extract`, `_llm_extract`)
 * - `src/archagenticrag/playground/strategies.py` (`strategy="graph"`)
 *
 * Honest architectural boundaries:
 * - Graph store is an in-process NetworkX `DiGraph` persisted as JSON under `.cache/rag_playground/graphs/` (no Neo4j).
 * - Query traversal uses undirected BFS (`g.to_undirected()`) from lexical + optional LLM seed matches.
 * - Community detection / Leiden clustering / GraphRAG summaries are NOT implemented in the backend.
 */

export const GRAPH_KG_ARENA_CENTER: Vec3 = [1.5, 0.45, 0.0];
export const GRAPH_KG_ARENA_RADIUS = 5.3;

export const GRAPH_ENTITY_TYPE_COLORS: Record<string, string> = {
  DOCUMENT: "#6366f1",
  SPEC: "#0ea5e9",
  FILE: "#10b981",
  SYMBOL: "#a855f7",
  CONCEPT: "#f59e0b",
  ORGANIZATION: "#ec4899",
};

export function colorForGraphEntityType(type: string): string {
  return GRAPH_ENTITY_TYPE_COLORS[type.trim().toUpperCase()] || "#64748b";
}

export function getGraphEdgeKey(
  edge: Pick<GraphEdge, "source" | "target" | "relation">
): string {
  return `${edge.source}::${edge.relation}::${edge.target}`;
}

/**
 * Extracts unique document IDs from chunk IDs formatted like `pep-0518#001` or `pep-0518::0`.
 * Returns `[]` when no recognizable prefix delimiter (`#` or `::`) is present.
 */
export function parseDocIdsFromChunkIds(chunkIds: string[]): string[] {
  const seen = new Set<string>();
  const docIds: string[] = [];

  for (const raw of chunkIds) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const hashIdx = trimmed.indexOf("#");
    const colonIdx = trimmed.indexOf("::");

    let splitIdx = -1;
    if (hashIdx > 0 && colonIdx > 0) {
      splitIdx = Math.min(hashIdx, colonIdx);
    } else if (hashIdx > 0) {
      splitIdx = hashIdx;
    } else if (colonIdx > 0) {
      splitIdx = colonIdx;
    }

    if (splitIdx <= 0) continue;
    const docId = trimmed.slice(0, splitIdx).trim();
    if (!docId || seen.has(docId)) continue;
    seen.add(docId);
    docIds.push(docId);
  }

  return docIds;
}

export const DEFAULT_GRAPH_PLAN_CONFIG: Required<
  Omit<GraphPlanConfig, "model" | "provider">
> & { model: string; provider: string } = {
  extractor: "llm",
  maxChunks: 8,
  hops: 1,
  maxNodes: 18,
  hybridBackfill: true,
  corpusMode: "demo_peps",
  topK: 4,
  model: "default",
  provider: "auto",
};

export interface NormalizedGraphConfig {
  extractor: GraphExtractorKind;
  maxChunks: number;
  hops: number;
  maxNodes: number;
  hybridBackfill: boolean;
  corpusMode: string;
  topK: number;
  model: string;
  provider: string;
}

export function normalizeGraphConfig(
  raw?: GraphPlanConfig
): NormalizedGraphConfig {
  const extractor: GraphExtractorKind =
    raw?.extractor === "heuristic" ? "heuristic" : "llm";

  const maxChunks =
    typeof raw?.maxChunks === "number" && Number.isFinite(raw.maxChunks)
      ? Math.min(24, Math.max(1, Math.round(raw.maxChunks)))
      : DEFAULT_GRAPH_PLAN_CONFIG.maxChunks;

  const hops =
    typeof raw?.hops === "number" && Number.isFinite(raw.hops)
      ? Math.min(3, Math.max(1, Math.round(raw.hops)))
      : DEFAULT_GRAPH_PLAN_CONFIG.hops;

  const maxNodes =
    typeof raw?.maxNodes === "number" && Number.isFinite(raw.maxNodes)
      ? Math.min(60, Math.max(3, Math.round(raw.maxNodes)))
      : DEFAULT_GRAPH_PLAN_CONFIG.maxNodes;

  const hybridBackfill =
    typeof raw?.hybridBackfill === "boolean"
      ? raw.hybridBackfill
      : DEFAULT_GRAPH_PLAN_CONFIG.hybridBackfill;

  const corpusMode =
    raw?.corpusMode?.trim() || DEFAULT_GRAPH_PLAN_CONFIG.corpusMode;

  const topK =
    typeof raw?.topK === "number" && Number.isFinite(raw.topK)
      ? Math.max(1, Math.round(raw.topK))
      : DEFAULT_GRAPH_PLAN_CONFIG.topK;

  const model =
    raw?.model?.trim() && raw.model.trim() !== "default"
      ? raw.model.trim()
      : "";

  const provider =
    raw?.provider?.trim() && raw.provider.trim() !== "auto"
      ? raw.provider.trim()
      : "";

  return {
    extractor,
    maxChunks,
    hops,
    maxNodes,
    hybridBackfill,
    corpusMode,
    topK,
    model,
    provider,
  };
}

/**
 * Bidirectional mapping between the 5-node / 4-edge 2D SVG layout
 * (`ARCHITECTURE_LAYOUTS_2D.graph`) and the 10-node / 10-edge 3D Graph RAG stage DAG.
 * Every 2D and 3D ID resolves cleanly with zero silent drops.
 */
export const GRAPH_2D_TO_3D_NODE_MAP: Record<string, string> = {
  index: "kg_store",
  match: "entity_matcher",
  bfs: "bfs_traversal",
  chunks: "context_assembly",
  gen: "llm",
};

export const GRAPH_3D_TO_2D_NODE_MAP: Record<string, string> = {
  corpus_loader: "index",
  kg_extractor: "index",
  kg_store: "index",
  user_query: "match",
  entity_matcher: "match",
  bfs_traversal: "bfs",
  hybrid_backfill: "chunks",
  context_assembly: "chunks",
  llm: "gen",
  answer: "gen",
};

export const GRAPH_2D_TO_3D_EDGE_MAP: Record<string, string> = {
  "index->match:0": "kg_store->bfs_traversal",
  "match->bfs:1": "entity_matcher->bfs_traversal",
  "bfs->chunks:2": "bfs_traversal->context_assembly",
  "chunks->gen:3": "context_assembly->llm",
};

export const GRAPH_3D_TO_2D_EDGE_MAP: Record<string, string> = {
  "corpus_loader->kg_extractor": "index->match:0",
  "kg_extractor->kg_store": "index->match:0",
  "kg_store->bfs_traversal": "index->match:0",
  "user_query->entity_matcher": "match->bfs:1",
  "entity_matcher->bfs_traversal": "match->bfs:1",
  "bfs_traversal->context_assembly": "bfs->chunks:2",
  "bfs_traversal->hybrid_backfill": "bfs->chunks:2",
  "hybrid_backfill->context_assembly": "bfs->chunks:2",
  "context_assembly->llm": "chunks->gen:3",
  "llm->answer": "chunks->gen:3",
};

export function buildGraphRag3dNodes(
  rawConfig?: GraphPlanConfig
): ArchitectureNode[] {
  const cfg = normalizeGraphConfig(rawConfig);
  const extractorLabel =
    cfg.extractor === "llm" ? "LLM Structured" : "Heuristic Regex";
  const corpusDisplay =
    cfg.corpusMode === "qdrant"
      ? "demo_peps (fallback)"
      : cfg.corpusMode;

  return [
    // Offline Construction Lane (z = -6.8)
    {
      id: "corpus_loader",
      label: "Corpus Loader",
      sublabel: `${cfg.maxChunks} chunks max`,
      category: "source",
      lane: "indexing",
      role: "Offline Graph Input",
      description:
        "Loads and bounds corpus chunks fed into offline knowledge graph extraction.",
      responsibilities: [
        "Loads Docling/PEP corpus documents in playground order",
        `Slices first max_chunks=${cfg.maxChunks} chunks for extraction`,
        "Falls back to demo_peps if corpus_mode='qdrant' (no server chunk export)",
      ],
      configSummary: {
        "Corpus Mode": corpusDisplay,
        "Max Chunks": `${cfg.maxChunks} chunks`,
        Communities: "Not implemented",
      },
      position2d: { x: 20, y: 20, w: 140, h: 52 },
      position3d: [-7.5, 0.28, -6.8],
      matchSteps: ["corpus"],
      mappedNodeId: "index",
      metadata: {
        isGraphStage: true,
        stageGroup: "construction",
      },
    },
    {
      id: "kg_extractor",
      label: "KG Extractor",
      sublabel: extractorLabel,
      category: "processing",
      lane: "indexing",
      role: "Entity & Relation Extraction",
      description:
        "Extracts typed entities and directed relationships from each indexed chunk.",
      responsibilities: [
        "LLM mode: structured output (<=8 entities, <=10 relations/chunk)",
        "Heuristic mode: zero-quota regex extraction for PEPs, files, symbols, acronyms",
        "Normalizes entity IDs and aggregates chunk provenance",
      ],
      configSummary: {
        Extractor:
          cfg.extractor === "llm"
            ? "llm (structured output)"
            : "heuristic (zero-quota regex)",
        "LLM Model":
          cfg.extractor === "llm"
            ? cfg.model || "provider default"
            : "Not used (heuristic)",
        Communities: "Not implemented",
      },
      position2d: { x: 20, y: 78, w: 140, h: 52 },
      position3d: [-3.0, 0.3, -6.8],
      matchSteps: ["graph_index"],
      mappedNodeId: "index",
      metadata: {
        isGraphStage: true,
        stageGroup: "construction",
        extractor: cfg.extractor,
      },
    },
    {
      id: "kg_store",
      label: "NetworkX KG Cache",
      sublabel: "DiGraph + JSON",
      category: "storage",
      lane: "indexing",
      role: "Persisted Directed Knowledge Graph",
      description:
        "Persists the extracted NetworkX DiGraph on disk keyed by corpus, max_chunks, extractor, and model.",
      responsibilities: [
        "Builds in-process nx.DiGraph with node/edge attributes and chunk_ids",
        "Hashes (corpus_key, max_chunks, extractor, model) -> 16-char cache_key",
        "Reads/writes JSON cache under .cache/rag_playground/graphs/",
      ],
      configSummary: {
        "Graph Store": "NetworkX DiGraph + JSON cache",
        "Graph DB": "Not used (no Neo4j)",
        Communities: "Not implemented",
      },
      position2d: { x: 20, y: 136, w: 140, h: 52 },
      position3d: [1.5, 0.38, -6.8],
      matchSteps: ["graph_index"],
      mappedNodeId: "index",
      metadata: {
        isGraphStage: true,
        stageGroup: "construction",
      },
    },

    // Online Query Retrieval Lane (z = +6.8)
    {
      id: "user_query",
      label: "User Query",
      sublabel: "Single-turn input",
      category: "source",
      lane: "query",
      role: "Query Entry",
      description:
        "Accepts the user question and initiates entity matching against the cached knowledge graph.",
      responsibilities: [
        "Preserves exact identifiers (e.g., PEP numbers, filenames, symbols)",
        "Supplies raw question text to lexical + optional LLM seed matcher",
      ],
      configSummary: {
        "Top K": `${cfg.topK} supporting chunks`,
        Provider: cfg.provider || "auto",
      },
      position2d: { x: 196, y: 20, w: 138, h: 52 },
      position3d: [-7.5, 0.28, 6.8],
      matchSteps: ["graph_traverse"],
      mappedNodeId: "match",
      metadata: {
        isGraphStage: true,
        stageGroup: "retrieval",
      },
    },
    {
      id: "entity_matcher",
      label: "Entity Matcher",
      sublabel: "Query -> Seeds",
      category: "processing",
      lane: "query",
      role: "Seed Entity Resolution",
      description:
        "Maps query tokens and optional LLM-extracted query entities to nodes with positive lexical overlap (`score > 0`, top 5 seeds).",
      responsibilities: [
        "Extracts regex PEP/file hints plus up to 5 LLM query entities when extractor='llm'",
        "Scores node IDs, labels, and descriptions lexically (keeps only score > 0)",
        "Returns empty seed/traversed sets on zero-match; retrieval falls back to hybrid_backfill if enabled",
      ],
      configSummary: {
        "Query NER":
          cfg.extractor === "llm"
            ? "LLM + lexical overlap"
            : "Lexical token overlap",
        "On Zero Match": "0 seeds/edges (hybrid_backfill covers chunks)",
      },
      position2d: { x: 196, y: 92, w: 138, h: 52 },
      position3d: [-3.0, 0.32, 6.8],
      matchSteps: ["graph_traverse"],
      mappedNodeId: "match",
      metadata: {
        isGraphStage: true,
        stageGroup: "retrieval",
      },
    },
    {
      id: "bfs_traversal",
      label: "K-Hop BFS Traversal",
      sublabel: `${cfg.hops}-hop · max ${cfg.maxNodes}`,
      category: "retrieval",
      lane: "query",
      role: "Undirected Subgraph Expansion",
      description:
        "Expands from matched seed entities using undirected BFS up to configured hop depth and node budget.",
      responsibilities: [
        "Converts DiGraph to undirected view (`g.to_undirected()`) for traversal",
        `Expands up to hops=${cfg.hops} capped at max_nodes=${cfg.maxNodes}`,
        "Marks traversed nodes and directed edges for prompt & 3D subgraph inspection",
      ],
      configSummary: {
        "Hop Depth": `${cfg.hops} hop${cfg.hops > 1 ? "s" : ""}`,
        "Max Nodes": `${cfg.maxNodes} nodes`,
        Directionality: "Undirected BFS over DiGraph",
        Communities: "Not implemented",
      },
      position2d: { x: 370, y: 56, w: 146, h: 56 },
      position3d: [1.5, 0.34, 6.8],
      matchSteps: ["graph_traverse"],
      mappedNodeId: "bfs",
      metadata: {
        isGraphStage: true,
        stageGroup: "retrieval",
      },
    },

    // Convergence & Generation
    {
      id: "hybrid_backfill",
      label: "Hybrid Backfill",
      sublabel: cfg.hybridBackfill ? "RRF fallback ON" : "Disabled (OFF)",
      category: "retrieval",
      lane: "optional",
      role: "Optional Supporting Chunk Backfill",
      description:
        "Optional Hybrid RRF retrieval triggered only when graph traversal yields fewer than top_k chunks.",
      responsibilities: [
        "Skipped when graph supporting chunks >= top_k or hybrid_backfill=false",
        "Runs hybrid_rrf over the indexed corpus to backfill up to top_k passages",
        "Deduplicates chunk_ids before passing passages to Context Assembly",
      ],
      configSummary: {
        "Hybrid Backfill": cfg.hybridBackfill
          ? `Enabled (target top_k=${cfg.topK})`
          : "Disabled (OFF)",
        Trigger: `Only if graph chunks < ${cfg.topK}`,
      },
      position2d: { x: 552, y: 18, w: 148, h: 50 },
      position3d: [6.6, 0.26, 4.4],
      matchSteps: ["hybrid_backfill"],
      mappedNodeId: "chunks",
      metadata: {
        isGraphStage: true,
        optional: true,
        enabled: cfg.hybridBackfill,
        stageGroup: "convergence",
      },
    },
    {
      id: "context_assembly",
      label: "Context Assembly",
      sublabel: `Top-15 triples + ${cfg.topK} chunks`,
      category: "processing",
      lane: "query",
      role: "Triples + Passages Formatter",
      description:
        "Formats up to 15 traversed relationship triples alongside supporting source passages.",
      responsibilities: [
        "Selects first 15 traversed edges formatted as `source --[RELATION]--> target`",
        `Ranks and packs up to top_k=${cfg.topK} supporting corpus passages`,
        "Assembles combined Graph Relationships + Supporting Passages prompt context",
      ],
      configSummary: {
        "Prompt Triples Cap": "First 15 traversed edges",
        "Passages Cap": `top_k=${cfg.topK}`,
        "Community Summaries": "Not implemented",
      },
      position2d: { x: 552, y: 84, w: 148, h: 54 },
      position3d: [8.8, 0.34, 0.0],
      matchSteps: ["graph_traverse"],
      mappedNodeId: "chunks",
      metadata: {
        isGraphStage: true,
        stageGroup: "convergence",
      },
    },
    {
      id: "llm",
      label: "LLM Generator",
      sublabel: cfg.model || "Provider default",
      category: "ai",
      lane: "query",
      role: "Grounded Graph Synthesis",
      description:
        "Generates a grounded answer from both explicit relationship triples and supporting passages.",
      responsibilities: [
        "Consumes Graph Relationships + Supporting Passages context",
        "Produces grounded answer with single generation call",
        "Reports token usage & latency (unavailable metrics stay null)",
      ],
      configSummary: {
        Provider: cfg.provider || "auto",
        Model: cfg.model || "provider default",
      },
      position2d: { x: 734, y: 36, w: 136, h: 52 },
      position3d: [12.0, 0.42, 0.0],
      matchSteps: ["generate"],
      mappedNodeId: "gen",
      metadata: {
        isGraphStage: true,
        stageGroup: "convergence",
      },
    },
    {
      id: "answer",
      label: "Grounded Answer",
      sublabel: "Answer + KG + Cites",
      category: "output",
      lane: "query",
      role: "Final Response & Graph Payload",
      description:
        "Delivers the final grounded answer, chunk citations, and interactive Knowledge Graph payload.",
      responsibilities: [
        "Returns answer text and supporting chunk citations",
        "Exposes GraphPayload (nodes, edges, seeds, traversed subgraph) to 3D inspector",
      ],
      configSummary: {
        Output: "Answer + Citations + GraphPayload",
        "Community Count": "Unavailable (not implemented)",
      },
      position2d: { x: 734, y: 98, w: 136, h: 50 },
      position3d: [15.0, 0.28, 0.0],
      matchSteps: ["generate"],
      mappedNodeId: "gen",
      metadata: {
        isGraphStage: true,
        stageGroup: "convergence",
      },
    },
  ];
}

export function buildGraphRag3dEdges(
  rawConfig?: GraphPlanConfig
): ArchitectureEdge[] {
  const cfg = normalizeGraphConfig(rawConfig);

  return [
    {
      id: "corpus_loader->kg_extractor",
      source: "corpus_loader",
      target: "kg_extractor",
      directional: true,
      kind: "primary",
      lane: "indexing",
      semanticRole: "graph-index",
      active: true,
      label: `${cfg.maxChunks} chunks`,
      packetLabel: "chunks",
      metadata: { isGraphEdge: true },
    },
    {
      id: "kg_extractor->kg_store",
      source: "kg_extractor",
      target: "kg_store",
      directional: true,
      kind: "primary",
      lane: "indexing",
      semanticRole: "graph-index",
      active: true,
      label: cfg.extractor === "llm" ? "LLM Triples" : "Regex Triples",
      packetLabel: "entities+edges",
      metadata: { isGraphEdge: true },
    },
    {
      id: "kg_store->bfs_traversal",
      source: "kg_store",
      target: "bfs_traversal",
      directional: true,
      kind: "primary",
      lane: "shared",
      semanticRole: "graph-index",
      active: true,
      label: "Cached DiGraph",
      packetLabel: "nx.DiGraph",
      metadata: { isGraphEdge: true, isIndexLink: true },
    },
    {
      id: "user_query->entity_matcher",
      source: "user_query",
      target: "entity_matcher",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "query-input",
      active: true,
      label: "Question",
      packetLabel: "query",
      metadata: { isGraphEdge: true },
    },
    {
      id: "entity_matcher->bfs_traversal",
      source: "entity_matcher",
      target: "bfs_traversal",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "graph-traverse",
      active: true,
      label: "Matched Seeds",
      packetLabel: "seed IDs",
      metadata: { isGraphEdge: true },
    },
    {
      id: "bfs_traversal->context_assembly",
      source: "bfs_traversal",
      target: "context_assembly",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "graph-traverse",
      active: true,
      label: `${cfg.hops}-Hop Subgraph`,
      packetLabel: "triples+chunks",
      metadata: { isGraphEdge: true },
    },
    {
      id: "bfs_traversal->hybrid_backfill",
      source: "bfs_traversal",
      target: "hybrid_backfill",
      directional: true,
      kind: "branch",
      lane: "optional",
      semanticRole: "graph-backfill",
      dashed: !cfg.hybridBackfill,
      active: cfg.hybridBackfill,
      label: cfg.hybridBackfill ? "If < top_k" : "Backfill OFF",
      packetLabel: cfg.hybridBackfill ? "deficit" : "disabled",
      metadata: { isGraphEdge: true, optional: true },
    },
    {
      id: "hybrid_backfill->context_assembly",
      source: "hybrid_backfill",
      target: "context_assembly",
      directional: true,
      kind: "branch",
      lane: "optional",
      semanticRole: "graph-backfill",
      dashed: !cfg.hybridBackfill,
      active: cfg.hybridBackfill,
      label: cfg.hybridBackfill ? "RRF Passages" : "Bypassed",
      packetLabel: cfg.hybridBackfill ? "rrf chunks" : "disabled",
      metadata: { isGraphEdge: true, optional: true },
    },
    {
      id: "context_assembly->llm",
      source: "context_assembly",
      target: "llm",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "generate",
      active: true,
      label: "Triples + Passages",
      packetLabel: "prompt",
      metadata: { isGraphEdge: true },
    },
    {
      id: "llm->answer",
      source: "llm",
      target: "answer",
      directional: true,
      kind: "primary",
      lane: "query",
      semanticRole: "output",
      active: true,
      label: "Grounded Reply",
      packetLabel: "answer",
      metadata: { isGraphEdge: true },
    },
  ];
}

export const GRAPH_RAG_3D_NODES: ArchitectureNode[] = buildGraphRag3dNodes();
export const GRAPH_RAG_3D_EDGES: ArchitectureEdge[] = buildGraphRag3dEdges();

// ---------------------------------------------------------------------------
// Illustrative Demo & Static Preview Knowledge Graph Payloads
// ---------------------------------------------------------------------------

const RAW_DEMO_EDGES: GraphEdge[] = [
  {
    source: "pep_0518",
    target: "pyproject_toml",
    relation: "SPECIFIES_FILE",
    weight: 1.0,
    evidence: "PEP-0518 specifies pyproject.toml to declare minimum build system requirements.",
    chunk_ids: ["pep-0518#001", "pep-0518#002"],
    traversed: true,
  },
  {
    source: "pep_0518",
    target: "build_system",
    relation: "MENTIONS",
    weight: 1.0,
    evidence: "PEP-0518 defines the [build-system] table inside pyproject.toml.",
    chunk_ids: ["pep-0518#002"],
    traversed: true,
  },
  {
    source: "pep_0518",
    target: "requires",
    relation: "MENTIONS",
    weight: 0.95,
    evidence: "The [build-system] requires key lists PEP 508 dependency strings needed to build.",
    chunk_ids: ["pep-0518#002"],
    traversed: true,
  },
  {
    source: "pep_0518",
    target: "build_isolation",
    relation: "MENTIONS",
    weight: 0.9,
    evidence: "PEP-0518 motivates build isolation so installers can provision build tools cleanly.",
    chunk_ids: ["pep-0518#001"],
    traversed: true,
  },
  {
    source: "pep_0518",
    target: "dependency_spec",
    relation: "MENTIONS",
    weight: 0.9,
    evidence: "Build dependencies are resolved before executing setup.py or build backends.",
    chunk_ids: ["pep-0518#001", "pep-0518#003"],
    traversed: true,
  },
  {
    source: "pep_0518",
    target: "setup_py",
    relation: "SPECIFIES_FILE",
    weight: 0.85,
    evidence: "PEP-0518 resolves the chicken-and-egg problem of executing setup.py without preinstalled deps.",
    chunk_ids: ["pep-0518#001"],
    traversed: true,
  },
  {
    source: "pep_0518",
    target: "pep_0517",
    relation: "REFERENCES",
    weight: 0.92,
    evidence: "PEP-0517 builds atop PEP-0518's [build-system] table to define build-backend hooks.",
    chunk_ids: ["pep-0518#003", "pep-0517#001"],
    traversed: true,
  },
  {
    source: "pep_0621",
    target: "pyproject_toml",
    relation: "SPECIFIES_FILE",
    weight: 0.95,
    evidence: "PEP-0621 stores core project metadata under [project] in pyproject.toml.",
    chunk_ids: ["pep-0621#001"],
    traversed: true,
  },
  {
    source: "pep_0621",
    target: "pep_0518",
    relation: "REFERENCES",
    weight: 0.88,
    evidence: "PEP-0621 extends the pyproject.toml configuration file introduced by PEP-0518.",
    chunk_ids: ["pep-0621#001"],
    traversed: true,
  },
  {
    source: "pep_0621",
    target: "project_table",
    relation: "MENTIONS",
    weight: 0.9,
    evidence: "PEP-0621 standardizes the [project] table for package name, version, and dependencies.",
    chunk_ids: ["pep-0621#002"],
    traversed: true,
  },
  {
    source: "pep_0517",
    target: "pyproject_toml",
    relation: "SPECIFIES_FILE",
    weight: 0.9,
    evidence: "PEP-0517 reads build-backend from [build-system] in pyproject.toml.",
    chunk_ids: ["pep-0517#001"],
    traversed: true,
  },
  {
    source: "pep_0517",
    target: "build_system",
    relation: "MENTIONS",
    weight: 0.85,
    evidence: "PEP-0517 adds build-backend to the [build-system] table.",
    chunk_ids: ["pep-0517#001"],
    traversed: true,
  },
  {
    source: "pep_0517",
    target: "build_isolation",
    relation: "MENTIONS",
    weight: 0.8,
    evidence: "PEP-0517 installers invoke build hooks inside isolated build environments.",
    chunk_ids: ["pep-0517#002"],
    traversed: false,
  },
  {
    source: "pep_0621",
    target: "setup_cfg",
    relation: "SPECIFIES_FILE",
    weight: 0.65,
    evidence: "PEP-0621 contrasts declarative pyproject.toml metadata with legacy setup.cfg.",
    chunk_ids: ["pep-0621#002"],
    traversed: false,
  },
  {
    source: "pep_0518",
    target: "setup_cfg",
    relation: "SPECIFIES_FILE",
    weight: 0.6,
    evidence: "PEP-0518 evaluated INI/setup.cfg formats before adopting TOML in pyproject.toml.",
    chunk_ids: ["pep-0518#003"],
    traversed: false,
  },
  {
    source: "pep_0484",
    target: "typing_union",
    relation: "MENTIONS",
    weight: 0.9,
    evidence: "PEP-0484 introduces typing.Union for expressing union type annotations.",
    chunk_ids: ["pep-0484#001"],
    traversed: false,
  },
  {
    source: "pep_0484",
    target: "type_hints",
    relation: "MENTIONS",
    weight: 0.95,
    evidence: "PEP-0484 defines static type hints and function annotation semantics for Python.",
    chunk_ids: ["pep-0484#001", "pep-0484#002"],
    traversed: false,
  },
  {
    source: "pep_0484",
    target: "pep_0518",
    relation: "REFERENCES",
    weight: 0.4,
    evidence: "Cross-corpus PEP specification group indexed alongside packaging PEPs.",
    chunk_ids: ["pep-0484#002"],
    traversed: false,
  },
];

const RAW_DEMO_NODE_DEFS: Array<Omit<GraphNode, "degree">> = [
  {
    id: "pep_0518",
    label: "PEP-0518",
    type: "DOCUMENT",
    description:
      "Illustrative sample: Specifying Minimum Build System Requirements for Python Projects.",
    chunk_ids: ["pep-0518#001", "pep-0518#002", "pep-0518#003"],
    matched: true,
    traversed: true,
  },
  {
    id: "pyproject_toml",
    label: "pyproject.toml",
    type: "FILE",
    description:
      "Illustrative sample: Standard TOML configuration file for Python build & project metadata.",
    chunk_ids: ["pep-0518#001", "pep-0518#002", "pep-0517#001", "pep-0621#001"],
    matched: true,
    traversed: true,
  },
  {
    id: "pep_0517",
    label: "PEP-0517",
    type: "SPEC",
    description:
      "Illustrative sample: A build-backend independent format for source trees.",
    chunk_ids: ["pep-0517#001", "pep-0517#002", "pep-0518#003"],
    matched: false,
    traversed: true,
  },
  {
    id: "pep_0621",
    label: "PEP-0621",
    type: "SPEC",
    description:
      "Illustrative sample: Storing project metadata in pyproject.toml.",
    chunk_ids: ["pep-0621#001", "pep-0621#002"],
    matched: false,
    traversed: true,
  },
  {
    id: "pep_0484",
    label: "PEP-0484",
    type: "SPEC",
    description:
      "Illustrative sample: Type Hints specification (untraversed sibling cluster).",
    chunk_ids: ["pep-0484#001", "pep-0484#002"],
    matched: false,
    traversed: false,
  },
  {
    id: "setup_py",
    label: "setup.py",
    type: "FILE",
    description:
      "Illustrative sample: Legacy imperative setuptools build script.",
    chunk_ids: ["pep-0518#001"],
    matched: false,
    traversed: true,
  },
  {
    id: "setup_cfg",
    label: "setup.cfg",
    type: "FILE",
    description:
      "Illustrative sample: Legacy INI package metadata configuration file.",
    chunk_ids: ["pep-0518#003", "pep-0621#002"],
    matched: false,
    traversed: false,
  },
  {
    id: "build_system",
    label: "[build-system]",
    type: "SYMBOL",
    description:
      "Illustrative sample: Top-level TOML table specifying build requirements and backend.",
    chunk_ids: ["pep-0518#002", "pep-0517#001"],
    matched: false,
    traversed: true,
  },
  {
    id: "requires",
    label: "requires",
    type: "SYMBOL",
    description:
      "Illustrative sample: Dependency list key inside the [build-system] table.",
    chunk_ids: ["pep-0518#002"],
    matched: false,
    traversed: true,
  },
  {
    id: "project_table",
    label: "[project]",
    type: "SYMBOL",
    description:
      "Illustrative sample: Standardized TOML metadata table defined by PEP-0621.",
    chunk_ids: ["pep-0621#002"],
    matched: false,
    traversed: true,
  },
  {
    id: "typing_union",
    label: "Union",
    type: "SYMBOL",
    description:
      "Illustrative sample: Type hint construct from Python's typing module (PEP-0484).",
    chunk_ids: ["pep-0484#001"],
    matched: false,
    traversed: false,
  },
  {
    id: "build_isolation",
    label: "Build Isolation",
    type: "CONCEPT",
    description:
      "Illustrative sample: Provisioning build dependencies in an isolated temporary environment.",
    chunk_ids: ["pep-0518#001", "pep-0517#002"],
    matched: false,
    traversed: true,
  },
  {
    id: "dependency_spec",
    label: "Build Dependencies",
    type: "CONCEPT",
    description:
      "Illustrative sample: Packages required prior to running wheel/sdist build hooks.",
    chunk_ids: ["pep-0518#001", "pep-0518#003"],
    matched: false,
    traversed: true,
  },
  {
    id: "type_hints",
    label: "Type Annotations",
    type: "CONCEPT",
    description:
      "Illustrative sample: Static type annotation semantics introduced in PEP-0484.",
    chunk_ids: ["pep-0484#001", "pep-0484#002"],
    matched: false,
    traversed: false,
  },
];

function computeNodeDegrees(edges: GraphEdge[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const edge of edges) {
    counts[edge.source] = (counts[edge.source] ?? 0) + 1;
    counts[edge.target] = (counts[edge.target] ?? 0) + 1;
  }
  return counts;
}

const DEMO_DEGREES = computeNodeDegrees(RAW_DEMO_EDGES);

const DEMO_NODES: GraphNode[] = RAW_DEMO_NODE_DEFS.map((n) => ({
  ...n,
  degree: DEMO_DEGREES[n.id] ?? 0,
}));

export const DEMO_GRAPH_PAYLOAD: GraphPayload = {
  cache_key: "demo_pep_kg_sample",
  cache_hit: false,
  extractor: "heuristic",
  model_used: null,
  chunks_indexed: 8,
  total_nodes: DEMO_NODES.length,
  total_edges: RAW_DEMO_EDGES.length,
  matched_node_ids: DEMO_NODES.filter((n) => n.matched).map((n) => n.id),
  traversed_node_ids: DEMO_NODES.filter((n) => n.traversed).map((n) => n.id),
  nodes: DEMO_NODES,
  edges: RAW_DEMO_EDGES,
  query_entities: ["PEP-0518", "pyproject.toml"],
};

export const STATIC_GRAPH_PREVIEW_PAYLOAD: GraphPayload = {
  cache_key: "static_pep_kg_preview",
  cache_hit: false,
  extractor: "heuristic",
  model_used: null,
  chunks_indexed: 8,
  total_nodes: DEMO_NODES.length,
  total_edges: RAW_DEMO_EDGES.length,
  matched_node_ids: [],
  traversed_node_ids: [],
  nodes: DEMO_NODES.map((n) => ({
    ...n,
    matched: false,
    traversed: false,
  })),
  edges: RAW_DEMO_EDGES.map((e) => ({
    ...e,
    traversed: false,
  })),
  query_entities: [],
};

// ---------------------------------------------------------------------------
// Deterministic 3D Knowledge Graph Layout & Filtering
// ---------------------------------------------------------------------------

export interface GraphLayout3dResult {
  positions: Record<string, Vec3>;
  boundsRadius: number;
}

function sortNodesDeterministically(nodes: GraphNode[]): GraphNode[] {
  return [...nodes].sort((a, b) => {
    if (a.degree !== b.degree) return b.degree - a.degree;
    return a.id.localeCompare(b.id);
  });
}

function placeRing3d(
  items: GraphNode[],
  center: Vec3,
  radius: number,
  y: number,
  angleOffset: number,
  out: Record<string, Vec3>,
  radialStagger = 0
): void {
  const count = items.length;
  if (count === 0) return;

  if (count === 1 && radius <= 1.25) {
    out[items[0].id] = [center[0], y, center[2]];
    return;
  }

  for (let i = 0; i < count; i++) {
    const angle = (2 * Math.PI * i) / count + angleOffset;
    const r = radialStagger !== 0 && i % 2 === 1 ? radius + radialStagger : radius;
    out[items[i].id] = [
      center[0] + r * Math.cos(angle),
      y,
      center[2] + r * Math.sin(angle),
    ];
  }
}

/**
 * Computes a deterministic 3-tier concentric 3D layout around `center`:
 * - Inner core (`y = center[1] + 0.45`): `matched` query seed entities
 * - Middle ring (`y = center[1] + 0.15`): `traversed && !matched` k-hop neighbors
 * - Outer ring(s) (`y = center[1] - 0.18`): remaining nodes, split into two staggered
 *   rings when count > 16 so up to 40+ backend nodes remain non-overlapping and legible.
 */
export function computeDeterministicGraphLayout3d(
  graph: GraphPayload,
  center: Vec3 = GRAPH_KG_ARENA_CENTER
): GraphLayout3dResult {
  const positions: Record<string, Vec3> = {};
  if (graph.nodes.length === 0) {
    return { positions, boundsRadius: 4.8 };
  }

  const matched = sortNodesDeterministically(
    graph.nodes.filter((n) => n.matched)
  );
  const middle = sortNodesDeterministically(
    graph.nodes.filter((n) => n.traversed && !n.matched)
  );
  const outer = sortNodesDeterministically(
    graph.nodes.filter((n) => !n.traversed && !n.matched)
  );

  // Inner core: matched seed nodes
  const innerRadius =
    matched.length <= 1
      ? 0
      : Math.min(1.45, Math.max(0.95, 0.72 + matched.length * 0.12));
  placeRing3d(
    matched,
    center,
    innerRadius,
    center[1] + 0.45,
    -Math.PI / 2,
    positions
  );

  // Middle ring: traversed non-seed neighbors
  const middleRadius =
    matched.length === 0 && outer.length === 0
      ? 2.2
      : Math.min(2.95, Math.max(2.25, 1.85 + middle.length * 0.065));
  placeRing3d(
    middle,
    center,
    middleRadius,
    center[1] + 0.15,
    -Math.PI / 4,
    positions,
    middle.length > 10 ? 0.22 : 0
  );

  // Outer ring(s): remaining nodes
  if (outer.length <= 16) {
    const outerRadius =
      matched.length === 0 && middle.length === 0
        ? Math.min(3.9, Math.max(2.4, 1.6 + outer.length * 0.16))
        : 3.95;
    placeRing3d(
      outer,
      center,
      outerRadius,
      center[1] - 0.18,
      0.22,
      positions,
      outer.length > 10 ? 0.24 : 0
    );
  } else {
    const innerOuterCount = Math.ceil(outer.length / 2);
    const innerOuter = outer.slice(0, innerOuterCount);
    const farOuter = outer.slice(innerOuterCount);
    placeRing3d(
      innerOuter,
      center,
      3.55,
      center[1] - 0.18,
      0.15,
      positions
    );
    const farStepOffset =
      farOuter.length > 0 ? Math.PI / farOuter.length + 0.15 : 0.4;
    placeRing3d(
      farOuter,
      center,
      4.55,
      center[1] - 0.18,
      farStepOffset,
      positions
    );
  }

  let maxDist = 0;
  for (const pos of Object.values(positions)) {
    const dx = pos[0] - center[0];
    const dz = pos[2] - center[2];
    const d = Math.hypot(dx, dz);
    if (d > maxDist) maxDist = d;
  }

  return {
    positions,
    boundsRadius: Math.max(4.8, maxDist + 0.8),
  };
}

export interface GraphFilterResult {
  visibleNodeIds: Set<string>;
  visibleEdgeKeys: Set<string>;
  presentTypes: string[];
}

/**
 * Pure filter pass returning visible node IDs, visible edge keys, and sorted entity types.
 * Never mutates the input `graph`.
 */
export function filterGraphElements(
  graph: GraphPayload,
  filters: GraphFilterState
): GraphFilterResult {
  const typeSet = new Set<string>();
  for (const node of graph.nodes) {
    const upper = node.type.trim().toUpperCase();
    if (upper) typeSet.add(upper);
  }
  const presentTypes = Array.from(typeSet).sort();

  const searchNorm = filters.search.trim().toLowerCase();
  const typeNorm = filters.entityType.trim().toUpperCase();
  const hasTypeFilter = Boolean(typeNorm) && typeNorm !== "ALL";

  const visibleNodeIds = new Set<string>();
  for (const node of graph.nodes) {
    if (filters.traversedOnly && !node.traversed && !node.matched) {
      continue;
    }
    if (hasTypeFilter && node.type.trim().toUpperCase() !== typeNorm) {
      continue;
    }
    if (searchNorm) {
      const matchesText =
        node.label.toLowerCase().includes(searchNorm) ||
        node.id.toLowerCase().includes(searchNorm) ||
        node.type.toLowerCase().includes(searchNorm) ||
        node.description.toLowerCase().includes(searchNorm) ||
        node.chunk_ids.some((cid) => cid.toLowerCase().includes(searchNorm));
      if (!matchesText) {
        continue;
      }
    }
    visibleNodeIds.add(node.id);
  }

  const visibleEdgeKeys = new Set<string>();
  for (const edge of graph.edges) {
    if (!visibleNodeIds.has(edge.source) || !visibleNodeIds.has(edge.target)) {
      continue;
    }
    if (filters.traversedOnly && !edge.traversed) {
      continue;
    }
    visibleEdgeKeys.add(getGraphEdgeKey(edge));
  }

  return {
    visibleNodeIds,
    visibleEdgeKeys,
    presentTypes,
  };
}

// ---------------------------------------------------------------------------
// Camera Presets & Simulated Demo Steps (No fake community preset)
// ---------------------------------------------------------------------------

export type GraphCameraPresetKey =
  | "full"
  | "graph"
  | "construction"
  | "extraction"
  | "retrieval"
  | "contextGen";

export const GRAPH_RAG_CAMERA_PRESETS: Record<
  GraphCameraPresetKey,
  CameraPreset
> = {
  full: {
    position: [3.2, 20.2, 24.4],
    target: [3.0, 0.15, 0.0],
  },
  graph: {
    position: [1.5, 9.6, 10.6],
    target: [1.5, 0.35, 0.0],
  },
  construction: {
    position: [-3.0, 7.2, 2.2],
    target: [-3.0, 0.3, -6.8],
  },
  extraction: {
    position: [-4.2, 5.2, -0.4],
    target: [-4.2, 0.3, -6.8],
  },
  retrieval: {
    position: [-1.8, 7.8, 15.6],
    target: [-1.8, 0.32, 6.8],
  },
  contextGen: {
    position: [10.8, 6.8, 9.6],
    target: [11.2, 0.32, 0.8],
  },
};

export type GraphDemoPhase =
  | "none"
  | "construction"
  | "seeds"
  | "traversal"
  | "all";

export interface GraphDemoStep {
  label: string;
  phase: LaneId;
  graphPhase: GraphDemoPhase;
  activeNodeIds: string[];
  activeEdgeIds: string[];
  summary: string;
}

export function buildGraphDemoSteps(
  rawConfig?: GraphPlanConfig
): GraphDemoStep[] {
  const cfg = normalizeGraphConfig(rawConfig);

  return [
    {
      label: "1. Load Corpus Chunks",
      phase: "indexing",
      graphPhase: "none",
      activeNodeIds: ["corpus_loader"],
      activeEdgeIds: ["corpus_loader->kg_extractor"],
      summary: `Simulated: loads up to max_chunks=${cfg.maxChunks} chunks from '${cfg.corpusMode}'.`,
    },
    {
      label: `2. Extract Entities (${cfg.extractor})`,
      phase: "indexing",
      graphPhase: "construction",
      activeNodeIds: ["kg_extractor"],
      activeEdgeIds: ["corpus_loader->kg_extractor", "kg_extractor->kg_store"],
      summary:
        cfg.extractor === "llm"
          ? "Simulated: LLM structured extraction extracts entities and directed relations per chunk."
          : "Simulated: zero-quota heuristic regex extracts PEP specs, files, symbols, and concepts.",
    },
    {
      label: "3. Cache NetworkX DiGraph",
      phase: "shared",
      graphPhase: "all",
      activeNodeIds: ["kg_store"],
      activeEdgeIds: ["kg_extractor->kg_store", "kg_store->bfs_traversal"],
      summary:
        "Simulated: persists directed graph as JSON under .cache/rag_playground/graphs/ (no Neo4j).",
    },
    {
      label: "4. User Query Entry",
      phase: "query",
      graphPhase: "none",
      activeNodeIds: ["user_query"],
      activeEdgeIds: ["user_query->entity_matcher"],
      summary:
        "Simulated: single-turn question enters the online Graph RAG retrieval lane.",
    },
    {
      label: "5. Match Query Seed Entities",
      phase: "query",
      graphPhase: "seeds",
      activeNodeIds: ["entity_matcher"],
      activeEdgeIds: [
        "user_query->entity_matcher",
        "entity_matcher->bfs_traversal",
      ],
      summary:
        "Simulated: lexical + optional LLM query entity matcher resolves seed nodes inside the KG arena.",
    },
    {
      label: `6. ${cfg.hops}-Hop Undirected BFS`,
      phase: "query",
      graphPhase: "traversal",
      activeNodeIds: ["bfs_traversal", "kg_store"],
      activeEdgeIds: [
        "kg_store->bfs_traversal",
        "entity_matcher->bfs_traversal",
        "bfs_traversal->context_assembly",
      ],
      summary: `Simulated: traverses g.to_undirected() up to hops=${cfg.hops} (max_nodes=${cfg.maxNodes}) to gather triples and supporting chunks.`,
    },
    cfg.hybridBackfill
      ? {
          label: "7. Hybrid RRF Backfill (ON)",
          phase: "optional",
          graphPhase: "traversal",
          activeNodeIds: ["hybrid_backfill", "context_assembly"],
          activeEdgeIds: [
            "bfs_traversal->hybrid_backfill",
            "hybrid_backfill->context_assembly",
            "bfs_traversal->context_assembly",
          ],
          summary: `Simulated: if graph traversal returns < ${cfg.topK} chunks, hybrid RRF supplements up to top_k=${cfg.topK}.`,
        }
      : {
          label: "7. Assemble Triples & Chunks",
          phase: "query",
          graphPhase: "traversal",
          activeNodeIds: ["context_assembly"],
          activeEdgeIds: [
            "bfs_traversal->context_assembly",
            "context_assembly->llm",
          ],
          summary: `Simulated: hybrid backfill OFF — packs top-15 traversed triples + graph chunks (cap top_k=${cfg.topK}).`,
        },
    {
      label: "8. Grounded LLM Answer",
      phase: "query",
      graphPhase: "traversal",
      activeNodeIds: ["context_assembly", "llm", "answer"],
      activeEdgeIds: ["context_assembly->llm", "llm->answer"],
      summary:
        "Simulated: LLM synthesizes answer grounded in explicit graph relationships and supporting passages.",
    },
  ];
}

export const GRAPH_RAG_DEMO_STEPS: GraphDemoStep[] = buildGraphDemoSteps();
