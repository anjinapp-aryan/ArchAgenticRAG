"use client";

import { useMemo } from "react";
import type { StrategyId, TraceEvent, TraceStatus } from "../types";

interface DiagramNode {
  id: string;
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  matchSteps?: string[];
  accent?: string;
}

interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  curveY?: number;
}

const LAYOUTS: Record<StrategyId, { width: number; height: number; nodes: DiagramNode[]; edges: DiagramEdge[] }> = {
  naive: {
    width: 820,
    height: 140,
    nodes: [
      { id: "corpus", label: "Docling Chunks", sublabel: "data/corpus/peps", x: 30, y: 42, w: 145, h: 56, matchSteps: ["corpus"] },
      { id: "embed", label: "Dense Embed", sublabel: "FastEmbed + Qdrant", x: 225, y: 42, w: 155, h: 56, matchSteps: ["retrieve"] },
      { id: "context", label: "Top-K Context", sublabel: "format_documents", x: 430, y: 42, w: 150, h: 56, matchSteps: ["retrieve"] },
      { id: "generate", label: "LLM Generate", sublabel: "basic_rag.PROMPT", x: 630, y: 42, w: 155, h: 56, matchSteps: ["generate"] },
    ],
    edges: [
      { from: "corpus", to: "embed" },
      { from: "embed", to: "context", label: "Top-K" },
      { from: "context", to: "generate" },
    ],
  },
  advanced: {
    width: 900,
    height: 170,
    nodes: [
      { id: "dense", label: "Dense Vector", sublabel: "Cosine", x: 24, y: 20, w: 140, h: 48, matchSteps: ["hybrid_retrieve"] },
      { id: "bm25", label: "BM25 Sparse", sublabel: "Qdrant/bm25", x: 24, y: 98, w: 140, h: 48, matchSteps: ["hybrid_retrieve"] },
      { id: "rrf", label: "Client RRF", sublabel: "Candidate Pool", x: 215, y: 54, w: 145, h: 58, matchSteps: ["hybrid_retrieve"] },
      { id: "rerank", label: "Cross-Encoder", sublabel: "FastEmbedRerank", x: 408, y: 54, w: 150, h: 58, matchSteps: ["rerank"] },
      { id: "compress", label: "Context Select", sublabel: "Compress / Window", x: 604, y: 54, w: 142, h: 58, matchSteps: ["context"] },
      { id: "generate", label: "LLM Answer", sublabel: "Grounded", x: 778, y: 54, w: 102, h: 58, matchSteps: ["generate"] },
    ],
    edges: [
      { from: "dense", to: "rrf" },
      { from: "bm25", to: "rrf" },
      { from: "rrf", to: "rerank", label: "cand K" },
      { from: "rerank", to: "compress", label: "top K" },
      { from: "compress", to: "generate" },
    ],
  },
  modular: {
    width: 880,
    height: 150,
    nodes: [
      { id: "tx", label: "Query Transform", sublabel: "none/rewrite/decompose/HyDE", x: 18, y: 44, w: 160, h: 58, matchSteps: ["query_transform"] },
      { id: "ret", label: "Retriever", sublabel: "dense/MMR/hybrid", x: 212, y: 44, w: 142, h: 58, matchSteps: ["retrieve"] },
      { id: "rr", label: "Reranker", sublabel: "optional ONNX", x: 386, y: 44, w: 132, h: 58, matchSteps: ["rerank"] },
      { id: "ctx", label: "Context Builder", sublabel: "std/compress/win", x: 550, y: 44, w: 142, h: 58, matchSteps: ["context_builder"] },
      { id: "gen", label: "Generator", sublabel: "selected provider", x: 724, y: 44, w: 136, h: 58, matchSteps: ["generate"] },
    ],
    edges: [
      { from: "tx", to: "ret" },
      { from: "ret", to: "rr" },
      { from: "rr", to: "ctx" },
      { from: "ctx", to: "gen" },
    ],
  },
  graph: {
    width: 890,
    height: 160,
    nodes: [
      { id: "index", label: "Cached KG", sublabel: "NetworkX JSON", x: 20, y: 48, w: 140, h: 58, matchSteps: ["graph_index"] },
      { id: "match", label: "Entity Match", sublabel: "Query -> Seeds", x: 196, y: 48, w: 138, h: 58, matchSteps: ["graph_traverse"] },
      { id: "bfs", label: "K-Hop Traverse", sublabel: "Neighbors & Edges", x: 370, y: 48, w: 146, h: 58, matchSteps: ["graph_traverse"] },
      { id: "chunks", label: "Support Chunks", sublabel: "+ optional RRF", x: 552, y: 48, w: 148, h: 58, matchSteps: ["graph_traverse", "hybrid_backfill"] },
      { id: "gen", label: "LLM Answer", sublabel: "Triples + Passages", x: 734, y: 48, w: 136, h: 58, matchSteps: ["generate"] },
    ],
    edges: [
      { from: "index", to: "match" },
      { from: "match", to: "bfs" },
      { from: "bfs", to: "chunks" },
      { from: "chunks", to: "gen" },
    ],
  },
  agentic: {
    width: 900,
    height: 225,
    nodes: [
      { id: "analyze", label: "Analyze", sublabel: "Need retrieval?", x: 20, y: 78, w: 118, h: 54, matchSteps: ["analyze"] },
      { id: "direct", label: "Direct Answer", sublabel: "No retrieval", x: 20, y: 158, w: 118, h: 48, matchSteps: ["direct_answer"] },
      { id: "select", label: "Select Strategy", sublabel: "dense/MMR/hybrid", x: 184, y: 78, w: 138, h: 54, matchSteps: ["select_strategy"] },
      { id: "retrieve", label: "Retrieve", sublabel: "Qdrant Store", x: 368, y: 78, w: 122, h: 54, matchSteps: ["retrieve"] },
      { id: "grade", label: "Grade Evidence", sublabel: "Sufficient?", x: 536, y: 78, w: 132, h: 54, matchSteps: ["grade_evidence"] },
      { id: "rewrite", label: "Rewrite Query", sublabel: "Bounded retry", x: 360, y: 14, w: 138, h: 46, matchSteps: ["rewrite_query", "loop_guard"] },
      { id: "gen", label: "Generate", sublabel: "Grounded Answer", x: 724, y: 78, w: 148, h: 54, matchSteps: ["generate"] },
    ],
    edges: [
      { from: "analyze", to: "direct", label: "NO", dashed: true },
      { from: "analyze", to: "select", label: "YES" },
      { from: "select", to: "retrieve" },
      { from: "retrieve", to: "grade" },
      { from: "grade", to: "gen", label: "OK / max" },
      { from: "grade", to: "rewrite", label: "Retry", dashed: true, curveY: -10 },
      { from: "rewrite", to: "select", label: "Loop", dashed: true, curveY: -10 },
    ],
  },
};

function statusStyles(status?: TraceStatus, isRunning?: boolean) {
  if (isRunning) {
    return {
      fill: "hsl(var(--primary) / 0.12)",
      stroke: "hsl(var(--primary))",
      text: "text-primary",
      badge: "RUN",
    };
  }
  switch (status) {
    case "completed":
      return { fill: "rgba(16, 185, 129, 0.12)", stroke: "#10b981", text: "text-emerald-600 dark:text-emerald-400", badge: "OK" };
    case "retried":
      return { fill: "rgba(59, 130, 246, 0.12)", stroke: "#3b82f6", text: "text-blue-600 dark:text-blue-400", badge: "RETRY" };
    case "skipped":
      return { fill: "rgba(245, 158, 11, 0.12)", stroke: "#f59e0b", text: "text-amber-600 dark:text-amber-400", badge: "SKIP" };
    case "fallback":
      return { fill: "rgba(245, 158, 11, 0.14)", stroke: "#d97706", text: "text-amber-700 dark:text-amber-300", badge: "FALLBACK" };
    case "error":
      return { fill: "rgba(239, 68, 68, 0.12)", stroke: "#ef4444", text: "text-red-600 dark:text-red-400", badge: "ERR" };
    default:
      return { fill: "hsl(var(--muted) / 0.6)", stroke: "hsl(var(--border))", text: "text-muted-foreground", badge: "" };
  }
}

export interface ModularDiagramConfig {
  retriever?: string;
  queryTransform?: string;
  reranker?: string;
  contextBuilder?: string;
  model?: string;
}

function shortenLabel(value: string, maxLen = 22): string {
  const short = value.includes("/") ? value.split("/").pop() || value : value;
  return short.length > maxLen ? `${short.slice(0, maxLen - 1)}…` : short;
}

export function ArchitectureDiagram({
  strategy,
  trace = [],
  isRunning = false,
  modularConfig,
}: {
  strategy: StrategyId;
  trace?: TraceEvent[];
  isRunning?: boolean;
  modularConfig?: ModularDiagramConfig;
}) {
  const layout = useMemo(() => {
    const base = LAYOUTS[strategy];
    if (strategy !== "modular" || !modularConfig) {
      return base;
    }
    const sublabelOverrides: Record<string, string | undefined> = {
      tx: modularConfig.queryTransform
        ? shortenLabel(modularConfig.queryTransform)
        : undefined,
      ret: modularConfig.retriever
        ? shortenLabel(modularConfig.retriever)
        : undefined,
      rr: modularConfig.reranker
        ? modularConfig.reranker === "none"
          ? "disabled (none)"
          : shortenLabel(modularConfig.reranker)
        : undefined,
      ctx: modularConfig.contextBuilder
        ? shortenLabel(modularConfig.contextBuilder)
        : undefined,
      gen: modularConfig.model
        ? shortenLabel(modularConfig.model, 20)
        : undefined,
    };
    return {
      ...base,
      nodes: base.nodes.map((node) => ({
        ...node,
        sublabel: sublabelOverrides[node.id] ?? node.sublabel,
      })),
    };
  }, [strategy, modularConfig]);

  const statusByNode = useMemo(() => {
    const map: Record<string, TraceStatus> = {};
    const priority: Record<TraceStatus, number> = { error: 4, retried: 3, completed: 2, fallback: 2, skipped: 1 };
    for (const node of layout.nodes) {
      const steps = node.matchSteps || [];
      let best: TraceStatus | undefined;
      for (const ev of trace) {
        if (steps.includes(ev.step)) {
          if (!best || priority[ev.status] >= priority[best]) {
            best = ev.status;
          }
        }
      }
      if (best) map[node.id] = best;
    }
    return map;
  }, [layout.nodes, trace]);

  const nodeMap = useMemo(() => {
    const m: Record<string, DiagramNode> = {};
    for (const n of layout.nodes) m[n.id] = n;
    return m;
  }, [layout.nodes]);

  return (
    <div className="w-full overflow-x-auto rounded-lg border bg-background/60 p-3">
      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        className="w-full min-w-[640px] h-auto"
        role="img"
        aria-label={`${strategy} RAG architecture diagram`}
      >
        <defs>
          <marker id={`arrow-${strategy}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" className="text-muted-foreground" />
          </marker>
        </defs>

        {layout.edges.map((edge, idx) => {
          const from = nodeMap[edge.from];
          const to = nodeMap[edge.to];
          if (!from || !to) return null;
          const fw = from.w || 140;
          const fh = from.h || 56;
          const tw = to.w || 140;
          const th = to.h || 56;

          let d = "";
          let lx = 0;
          let ly = 0;

          if (from.x === to.x) {
            const sx = from.x + fw / 2;
            const sy = from.y + fh;
            const ex = to.x + tw / 2;
            const ey = to.y;
            d = `M ${sx} ${sy} L ${ex} ${ey}`;
            lx = sx + 14;
            ly = (sy + ey) / 2;
          } else if (edge.to === "rewrite") {
            const sx = from.x + fw / 2;
            const sy = from.y;
            const ex = to.x + tw;
            const ey = to.y + th / 2;
            d = `M ${sx} ${sy} C ${sx} ${ey}, ${ex + 40} ${ey}, ${ex} ${ey}`;
            lx = (sx + ex) / 2 + 12;
            ly = ey - 8;
          } else if (edge.from === "rewrite") {
            const sx = from.x;
            const sy = from.y + th / 2;
            const ex = to.x + tw / 2;
            const ey = to.y;
            d = `M ${sx} ${sy} C ${ex} ${sy}, ${ex} ${ey - 25}, ${ex} ${ey}`;
            lx = (sx + ex) / 2 - 14;
            ly = sy - 8;
          } else {
            const sx = from.x + fw;
            const sy = from.y + fh / 2;
            const ex = to.x;
            const ey = to.y + th / 2;
            const mx = (sx + ex) / 2;
            d = `M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${ey}, ${ex} ${ey}`;
            lx = mx;
            ly = (sy + ey) / 2 - 8;
          }

          return (
            <g key={`${edge.from}-${edge.to}-${idx}`}>
              <path
                d={d}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeDasharray={edge.dashed ? "5 4" : undefined}
                className={isRunning ? "text-primary animate-pulse" : "text-muted-foreground/60"}
                markerEnd={`url(#arrow-${strategy})`}
              />
              {edge.label && (
                <text
                  x={lx}
                  y={ly}
                  textAnchor="middle"
                  fontSize="10"
                  className="fill-muted-foreground font-medium"
                >
                  {edge.label}
                </text>
              )}
            </g>
          );
        })}

        {layout.nodes.map((node) => {
          const w = node.w || 140;
          const h = node.h || 56;
          const st = statusByNode[node.id];
          const style = statusStyles(st, isRunning && !st);
          return (
            <g key={node.id} transform={`translate(${node.x}, ${node.y})`}>
              <rect
                width={w}
                height={h}
                rx={10}
                fill={style.fill}
                stroke={style.stroke}
                strokeWidth={st || isRunning ? 2 : 1.25}
              />
              <text
                x={w / 2}
                y={node.sublabel ? h / 2 - 4 : h / 2 + 4}
                textAnchor="middle"
                fontSize="12"
                fontWeight="600"
                className="fill-foreground"
              >
                {node.label}
              </text>
              {node.sublabel && (
                <text
                  x={w / 2}
                  y={h / 2 + 12}
                  textAnchor="middle"
                  fontSize="9.5"
                  className="fill-muted-foreground"
                >
                  {node.sublabel}
                </text>
              )}
              {style.badge && (
                <g transform={`translate(${w - 36}, -9)`}>
                  <rect width="34" height="16" rx={8} fill={style.stroke} />
                  <text x="17" y="11" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#fff">
                    {style.badge}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
