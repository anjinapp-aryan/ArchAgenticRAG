"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Database, Network, RefreshCw } from "lucide-react";
import { buildNodeLabelMap, getTraversedEdges } from "../helpers";
import type { GraphNode, GraphPayload } from "../types";

const TYPE_COLORS: Record<string, string> = {
  DOCUMENT: "#8BB5FF",
  SPEC: "#12D6C5",
  FILE: "#27C98A",
  SYMBOL: "#B196FF",
  CONCEPT: "#F5B942",
  ORGANIZATION: "#F28FB4",
};

function colorForType(type: string) {
  return TYPE_COLORS[type.toUpperCase()] || "#94A3B8";
}

export function GraphVisualizer({
  graph,
  onRebuild,
  isRebuilding = false,
}: {
  graph: GraphPayload;
  onRebuild?: () => void;
  isRebuilding?: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    graph.matched_node_ids[0] || graph.nodes[0]?.id || null
  );

  useEffect(() => {
    setSelectedId(graph.matched_node_ids[0] || graph.nodes[0]?.id || null);
  }, [graph.cache_key, graph.matched_node_ids, graph.nodes]);

  const width = 760;
  const height = 400;

  const positions = useMemo(() => {
    const cx = width / 2;
    const cy = height / 2;
    const pos: Record<string, { x: number; y: number }> = {};
    const matched = graph.nodes.filter((n) => n.matched);
    const traversed = graph.nodes.filter((n) => n.traversed && !n.matched);
    const other = graph.nodes.filter((n) => !n.traversed && !n.matched);

    const placeRing = (items: GraphNode[], rx: number, ry: number, offset = 0) => {
      const count = items.length;
      if (count === 0) return;
      items.forEach((n, i) => {
        if (count === 1 && rx < 90) {
          pos[n.id] = { x: cx, y: cy };
          return;
        }
        const angle = (2 * Math.PI * i) / count + offset;
        pos[n.id] = {
          x: cx + rx * Math.cos(angle),
          y: cy + ry * Math.sin(angle),
        };
      });
    };

    placeRing(matched, matched.length > 1 ? 78 : 0, matched.length > 1 ? 58 : 0, -Math.PI / 2);
    placeRing(traversed, 190, 120, -Math.PI / 4);
    placeRing(other, 320, 165, 0.15);
    return pos;
  }, [graph.nodes]);

  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedId) || graph.nodes[0] || null,
    [graph.nodes, selectedId]
  );

  const nodeLabelById = useMemo(() => buildNodeLabelMap(graph.nodes), [graph.nodes]);

  const traversedEdges = useMemo(() => getTraversedEdges(graph.edges), [graph.edges]);

  const labelFor = (id: string) => nodeLabelById[id] || id;

  const relatedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return graph.edges.filter((e) => e.source === selectedNode.id || e.target === selectedNode.id);
  }, [graph.edges, selectedNode]);

  const presentTypes = useMemo(() => {
    const s = new Set(graph.nodes.map((n) => n.type.toUpperCase()));
    return Array.from(s).sort();
  }, [graph.nodes]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Network className="h-4 w-4 text-primary" />
              Knowledge Graph ({graph.total_nodes} nodes · {graph.total_edges} edges)
            </CardTitle>
            <CardDescription>
              Extractor: <span className="font-mono">{graph.extractor}</span>
              {graph.model_used ? ` (${graph.model_used})` : ""} ·{" "}
              <span
                className={
                  graph.cache_hit
                    ? "font-semibold text-emerald-400"
                    : "font-semibold text-blue-400"
                }
              >
                {graph.cache_hit ? "loaded from cache" : "built for this run"}
              </span>{" "}
              · {graph.chunks_indexed} chunks indexed
            </CardDescription>
          </div>
          {onRebuild && (
            <Button size="sm" variant="outline" onClick={onRebuild} disabled={isRebuilding}>
              <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${isRebuilding ? "animate-spin" : ""}`} />
              Rebuild graph
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {graph.query_entities.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground font-medium">Query entities:</span>
            {graph.query_entities.map((ent) => (
              <span key={ent} className="rounded-full border bg-primary/10 px-2 py-0.5 font-mono text-xs">
                {ent}
              </span>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <div className="lg:col-span-2 overflow-x-auto rounded-lg border bg-muted/20">
            <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full min-w-[620px]" role="group" aria-label="Knowledge graph">
              <defs>
                <marker id="kg-arrow" viewBox="0 0 10 10" refX="19" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#94a3b8" />
                </marker>
                <marker id="kg-arrow-active" viewBox="0 0 10 10" refX="19" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="hsl(var(--primary))" />
                </marker>
              </defs>

              {graph.edges.map((edge, i) => {
                const a = positions[edge.source];
                const b = positions[edge.target];
                if (!a || !b) return null;
                const mx = (a.x + b.x) / 2;
                const my = (a.y + b.y) / 2;
                const active = edge.traversed;
                return (
                  <g key={`${edge.source}-${edge.target}-${i}`}>
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={active ? "hsl(var(--primary))" : "#94a3b8"}
                      strokeOpacity={active ? 0.9 : 0.3}
                      strokeWidth={active ? 2 : 1}
                      markerEnd={active ? "url(#kg-arrow-active)" : "url(#kg-arrow)"}
                    />
                    {active && (
                      <text
                        x={mx}
                        y={my - 4}
                        textAnchor="middle"
                        fontSize="10"
                        className="fill-primary font-semibold"
                      >
                        {edge.relation}
                      </text>
                    )}
                  </g>
                );
              })}

              {graph.nodes.map((node) => {
                const p = positions[node.id];
                if (!p) return null;
                const isSelected = node.id === selectedId;
                const fill = colorForType(node.type);
                const r = node.matched ? 15 : node.traversed ? 12 : 9;
                return (
                  <g
                    key={node.id}
                    transform={`translate(${p.x}, ${p.y})`}
                    className="cursor-pointer focus:outline-none"
                    role="button"
                    tabIndex={0}
                    aria-label={`${node.label} (${node.type})`}
                    onClick={() => setSelectedId(node.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedId(node.id);
                      }
                    }}
                  >
                    {(node.matched || isSelected) && (
                      <circle
                        r={r + 5}
                        fill="none"
                        stroke={isSelected ? "hsl(var(--primary))" : fill}
                        strokeWidth="2"
                        strokeDasharray={node.matched ? undefined : "3 2"}
                        opacity="0.85"
                      />
                    )}
                    <circle
                      r={r}
                      fill={fill}
                      fillOpacity={node.traversed ? 0.95 : 0.45}
                      stroke="hsl(var(--background))"
                      strokeWidth="1.5"
                    />
                    <text
                      y={r + 12}
                      textAnchor="middle"
                      fontSize={node.matched ? "12" : "11"}
                      fontWeight={node.matched ? "700" : "500"}
                      className="fill-foreground"
                    >
                      {node.label.length > 18 ? `${node.label.slice(0, 16)}…` : node.label}
                    </text>
                  </g>
                );
              })}
            </svg>
            <div className="flex flex-wrap items-center gap-3 border-t bg-background/80 px-3 py-1.5 text-xs">
              {presentTypes.map((t) => (
                <span key={t} className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: colorForType(t) }} />
                  {t}
                </span>
              ))}
              <span className="ml-auto text-muted-foreground">Click any node to inspect</span>
            </div>
          </div>

          <div className="rounded-lg border bg-background p-3 space-y-2.5 text-xs">
            {selectedNode ? (
              <>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm">{selectedNode.label}</span>
                    <span
                      className="rounded-full px-2 py-0.5 text-xs font-semibold text-background"
                      style={{ backgroundColor: colorForType(selectedNode.type) }}
                    >
                      {selectedNode.type}
                    </span>
                  </div>
                  <div className="mt-1 flex gap-1.5">
                    {selectedNode.matched && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-xs font-semibold text-emerald-300">
                        Matched seed
                      </span>
                    )}
                    {selectedNode.traversed && !selectedNode.matched && (
                      <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-xs font-semibold text-sky-300">
                        Neighbor
                      </span>
                    )}
                    <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                      degree {selectedNode.degree}
                    </span>
                  </div>
                </div>
                {selectedNode.description && (
                  <p className="text-muted-foreground leading-relaxed">{selectedNode.description}</p>
                )}
                <div>
                  <p className="font-medium text-muted-foreground text-xs mb-1">
                    Supporting chunks ({selectedNode.chunk_ids.length})
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {selectedNode.chunk_ids.map((cid) => (
                      <span key={cid} className="inline-flex items-center gap-1 rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-xs">
                        <Database className="h-2.5 w-2.5" />
                        {cid}
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="font-medium text-muted-foreground text-xs mb-1">
                    Connections ({relatedEdges.length})
                  </p>
                  <div role="region" tabIndex={0} aria-label="Connections" className="max-h-[260px] space-y-1.5 overflow-y-auto pr-1">
                    {relatedEdges.map((e, i) => (
                      <div key={i} className="rounded border bg-muted/30 px-2 py-1.5 text-xs space-y-1">
                        <div className="font-medium text-foreground">
                          {labelFor(e.source)}{" "}
                          <span className="font-mono text-primary font-semibold">[{e.relation}]</span>{" "}
                          {labelFor(e.target)}
                        </div>
                        {e.evidence && (
                          <div className="text-muted-foreground italic leading-snug">
                            &ldquo;{e.evidence}&rdquo;
                          </div>
                        )}
                        {e.chunk_ids.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {e.chunk_ids.map((cid) => (
                              <span
                                key={cid}
                                className="rounded border bg-background px-1 py-0.5 font-mono text-xs text-muted-foreground"
                              >
                                {cid}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="text-muted-foreground">No nodes extracted yet for this corpus.</p>
            )}
          </div>
        </div>

        <div className="rounded-lg border bg-muted/20 p-3 space-y-2 text-xs">
          <p className="font-semibold text-foreground">
            Relationships followed ({traversedEdges.length}
            {traversedEdges.length > 15 ? "; first 15 included in LLM prompt" : " included in LLM prompt"})
          </p>
          {traversedEdges.length === 0 ? (
            <p className="text-muted-foreground">
              No edges were traversed for this query (answer relied on seed nodes or hybrid backfill).
            </p>
          ) : (
            <div
              role="region"
              tabIndex={0}
              aria-label="Relationships followed"
              className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto md:grid-cols-2"
            >
              {traversedEdges.map((edge, idx) => (
                <div
                  key={`${edge.source}-${edge.target}-${edge.relation}-${idx}`}
                  className="rounded-md border bg-background p-2.5 space-y-1"
                >
                  <div className="font-medium text-foreground">
                    {labelFor(edge.source)}{" "}
                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-xs font-semibold text-sky-300">
                      {edge.relation}
                    </span>{" "}
                    {labelFor(edge.target)}
                  </div>
                  {edge.evidence && (
                    <p className="text-xs text-muted-foreground leading-snug">
                      {edge.evidence}
                    </p>
                  )}
                  {edge.chunk_ids.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {edge.chunk_ids.map((cid) => (
                        <span
                          key={cid}
                          className="inline-flex items-center gap-1 rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
                        >
                          <Database className="h-2.5 w-2.5" />
                          {cid}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
