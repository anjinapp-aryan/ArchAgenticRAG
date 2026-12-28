"use client";

import { useMemo } from "react";
import type { TraceEvent, TraceStatus } from "../types";
import type {
  ExecutionSource,
  ModularPlanConfig,
  VisualizationArchitectureId,
  VisualizationPlan,
} from "../visualization/types";
import {
  buildVisualizationPlan,
  deriveNodeStatuses,
  getConnectedEdgeIds,
} from "../visualization/plans";

export type ModularDiagramConfig = ModularPlanConfig;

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
      return { fill: "hsl(var(--success) / 0.12)", stroke: "hsl(var(--success))", text: "text-emerald-400", badge: "OK" };
    case "retried":
      return { fill: "hsl(var(--info) / 0.12)", stroke: "hsl(var(--info))", text: "text-blue-400", badge: "RETRY" };
    case "skipped":
      return { fill: "hsl(var(--warning) / 0.12)", stroke: "hsl(var(--warning))", text: "text-amber-400", badge: "SKIP" };
    case "fallback":
      return { fill: "hsl(var(--warning) / 0.16)", stroke: "hsl(var(--warning))", text: "text-amber-300", badge: "FALLBACK" };
    case "error":
      return { fill: "hsl(var(--destructive) / 0.12)", stroke: "hsl(var(--destructive))", text: "text-red-400", badge: "ERR" };
    default:
      return { fill: "hsl(var(--elevated))", stroke: "hsl(var(--input))", text: "text-muted-foreground", badge: "" };
  }
}

export function ArchitectureDiagram({
  strategy,
  trace = [],
  isRunning = false,
  modularConfig,
  plan: providedPlan,
  selectedNodeId = null,
  selectedEdgeId = null,
  hoveredNodeId = null,
  activeNodeIds = [],
  activeEdgeIds = [],
  completedNodeIds = [],
  failedNodeIds = [],
  executionSource = "static",
  isPlaybackPlaying = false,
  playbackSpeed = 1,
  onSelectNode,
  onSelectEdge,
  onHoverNode,
}: {
  strategy: VisualizationArchitectureId;
  trace?: TraceEvent[];
  isRunning?: boolean;
  modularConfig?: ModularDiagramConfig;
  plan?: VisualizationPlan;
  selectedNodeId?: string | null;
  selectedEdgeId?: string | null;
  hoveredNodeId?: string | null;
  activeNodeIds?: string[];
  activeEdgeIds?: string[];
  completedNodeIds?: string[];
  failedNodeIds?: string[];
  executionSource?: ExecutionSource;
  isPlaybackPlaying?: boolean;
  playbackSpeed?: number;
  onSelectNode?: (nodeId: string) => void;
  onSelectEdge?: (edgeId: string) => void;
  onHoverNode?: (nodeId: string | null) => void;
}) {
  const plan = useMemo(
    () =>
      providedPlan ??
      buildVisualizationPlan(strategy, {
        rendererMode: "2d",
        trace,
        modularConfig,
      }),
    [providedPlan, strategy, trace, modularConfig]
  );

  const statusByNode = useMemo(
    () => (providedPlan ? null : deriveNodeStatuses(plan.nodes, trace)),
    [providedPlan, plan.nodes, trace]
  );

  const nodeMap = useMemo(() => {
    const m: Record<string, (typeof plan.nodes)[number]> = {};
    for (const n of plan.nodes) m[n.id] = n;
    return m;
  }, [plan]);

  const focusNodeId = hoveredNodeId ?? selectedNodeId;
  const connectedEdgeIds = useMemo(
    () => getConnectedEdgeIds(plan.edges, focusNodeId),
    [plan.edges, focusNodeId]
  );

  const activeNodeSet = useMemo(() => new Set(activeNodeIds), [activeNodeIds]);
  const activeEdgeSet = useMemo(() => new Set(activeEdgeIds), [activeEdgeIds]);
  const completedNodeSet = useMemo(
    () => new Set(completedNodeIds),
    [completedNodeIds]
  );
  const failedNodeSet = useMemo(() => new Set(failedNodeIds), [failedNodeIds]);
  const isPlaybackActiveMode = executionSource !== "static";
  const hasActivePlayback =
    isPlaybackActiveMode &&
    (activeNodeIds.length > 0 ||
      activeEdgeIds.length > 0 ||
      completedNodeIds.length > 0 ||
      failedNodeIds.length > 0);
  const pulseDuration = `${Math.max(0.4, 1.4 / Math.max(0.5, playbackSpeed))}s`;

  const interactive = Boolean(onSelectNode || onSelectEdge || onHoverNode);

  return (
    <div
      className="canvas-grid w-full overflow-x-auto rounded-lg border p-3"
      // A static diagram has nothing focusable inside, so the scroll area itself takes focus.
      tabIndex={interactive ? undefined : 0}
      role={interactive ? undefined : "region"}
      aria-label={interactive ? undefined : `${strategy} RAG diagram, scrollable`}
    >
      <svg
        viewBox={`0 0 ${plan.canvas2d.width} ${plan.canvas2d.height}`}
        className="w-full min-w-[640px] h-auto"
        role={interactive ? "group" : "img"}
        aria-label={`${strategy} RAG architecture diagram`}
      >
        <defs>
          <marker id={`arrow-${strategy}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" className="text-muted-foreground" />
          </marker>
          <marker id={`arrow-active-${strategy}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="hsl(var(--primary))" />
          </marker>
        </defs>

        {plan.edges.map((edge) => {
          const from = nodeMap[edge.source];
          const to = nodeMap[edge.target];
          if (!from || !to) return null;
          const fx = from.position2d.x;
          const fy = from.position2d.y;
          const fw = from.position2d.w ?? 140;
          const fh = from.position2d.h ?? 56;
          const tx = to.position2d.x;
          const ty = to.position2d.y;
          const tw = to.position2d.w ?? 140;
          const th = to.position2d.h ?? 56;

          let d = "";
          let lx = 0;
          let ly = 0;
          // A label wider than the gap would sit on top of the nodes; it stays in the accessible name.
          let isLabelVisible = true;

          if (fx === tx) {
            const sx = fx + fw / 2;
            const sy = fy + fh;
            const ex = tx + tw / 2;
            const ey = ty;
            d = `M ${sx} ${sy} L ${ex} ${ey}`;
            lx = sx + 14;
            ly = (sy + ey) / 2;
          } else if (edge.target === "rewrite") {
            const sx = fx + fw / 2;
            const sy = fy;
            const ex = tx + tw;
            const ey = ty + th / 2;
            d = `M ${sx} ${sy} C ${sx} ${ey}, ${ex + 40} ${ey}, ${ex} ${ey}`;
            lx = (sx + ex) / 2 + 12;
            ly = ey - 8;
          } else if (edge.source === "rewrite") {
            const sx = fx;
            const sy = fy + th / 2;
            const ex = tx + tw / 2;
            const ey = ty;
            d = `M ${sx} ${sy} C ${ex} ${sy}, ${ex} ${ey - 25}, ${ex} ${ey}`;
            lx = (sx + ex) / 2 - 14;
            ly = sy - 8;
          } else {
            const sx = fx + fw;
            const sy = fy + fh / 2;
            const ex = tx;
            const ey = ty + th / 2;
            const mx = (sx + ex) / 2;
            d = `M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${ey}, ${ex} ${ey}`;
            lx = mx;
            ly = (sy + ey) / 2 - 8;
            isLabelVisible = (edge.label?.length ?? 0) * 5.4 <= ex - sx;
          }

          const isEdgeSelected = selectedEdgeId === edge.id;
          const isActiveEdge = isPlaybackActiveMode && activeEdgeSet.has(edge.id);
          const isHighlighted =
            isActiveEdge || isEdgeSelected || connectedEdgeIds.has(edge.id);
          const edgeAriaLabel = `${from.label} to ${to.label}${edge.label ? ` (${edge.label})` : ""}`;

          return (
            <g
              key={edge.id}
              data-active-edge={isActiveEdge ? "true" : undefined}
              opacity={hasActivePlayback && !isHighlighted ? 0.48 : 1}
              onClick={onSelectEdge ? () => onSelectEdge(edge.id) : undefined}
              role={onSelectEdge ? "button" : undefined}
              tabIndex={onSelectEdge ? 0 : undefined}
              aria-label={onSelectEdge ? `Select connection ${edgeAriaLabel}` : undefined}
              aria-pressed={onSelectEdge ? isEdgeSelected : undefined}
              onKeyDown={
                onSelectEdge
                  ? (e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectEdge(edge.id);
                      }
                    }
                  : undefined
              }
              className={
                onSelectEdge
                  ? "cursor-pointer focus:outline-none [&:focus-visible>path.edge-line]:stroke-primary [&:focus-visible>path.edge-line]:stroke-[3.5px]"
                  : undefined
              }
            >
              {onSelectEdge && (
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                />
              )}
              <path
                className={`edge-line ${
                  isHighlighted
                    ? ""
                    : isRunning
                    ? "text-primary motion-safe:animate-pulse"
                    : "text-muted-foreground/60"
                }`}
                d={d}
                fill="none"
                stroke={isHighlighted ? "hsl(var(--primary))" : "currentColor"}
                strokeWidth={isActiveEdge ? 3.0 : isHighlighted ? 2.6 : 1.75}
                strokeDasharray={edge.dashed ? "5 4" : undefined}
                markerEnd={
                  isHighlighted
                    ? `url(#arrow-active-${strategy})`
                    : `url(#arrow-${strategy})`
                }
              />
              {isActiveEdge && isPlaybackPlaying && !isRunning && (
                <path
                  d={d}
                  fill="none"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2.5}
                  strokeDasharray="6 6"
                  opacity={0.85}
                  className="pointer-events-none motion-safe:animate-pulse"
                  style={{ animationDuration: pulseDuration }}
                />
              )}
              {edge.label && (isLabelVisible || isEdgeSelected) && (
                <text
                  x={lx}
                  y={ly}
                  textAnchor="middle"
                  fontSize="11"
                  stroke="hsl(var(--background))"
                  strokeWidth={4}
                  paintOrder="stroke"
                  className={
                    isHighlighted
                      ? "fill-primary font-semibold"
                      : "fill-muted-foreground font-medium"
                  }
                >
                  {edge.label}
                </text>
              )}
            </g>
          );
        })}

        {plan.nodes.map((node) => {
          const w = node.position2d.w ?? 140;
          const h = node.position2d.h ?? 56;
          const isActiveStep = isPlaybackActiveMode && activeNodeSet.has(node.id);
          const isFailedStep = isPlaybackActiveMode && failedNodeSet.has(node.id);
          const isCompletedStep =
            isPlaybackActiveMode &&
            !isActiveStep &&
            !isFailedStep &&
            completedNodeSet.has(node.id);
          const st = providedPlan ? node.status : node.status ?? statusByNode?.[node.id];
          const style = statusStyles(isFailedStep && !st ? "error" : st, isRunning);
          const isSelected = selectedNodeId === node.id;
          const isHovered = hoveredNodeId === node.id;
          const fill =
            isCompletedStep && !st && !isRunning
              ? "hsl(var(--success) / 0.1)"
              : style.fill;
          const stroke = isSelected
            ? "hsl(var(--primary))"
            : isFailedStep
            ? "hsl(var(--destructive))"
            : isActiveStep
            ? "hsl(var(--primary))"
            : isHovered
            ? "hsl(var(--info))"
            : isCompletedStep && !st && !isRunning
            ? "hsl(var(--success))"
            : style.stroke;
          const strokeWidth =
            isSelected || isActiveStep || isFailedStep
              ? 2.75
              : isHovered
              ? 2.25
              : st || isCompletedStep || isRunning
              ? 2
              : 1.25;
          const dimNode =
            hasActivePlayback &&
            !isActiveStep &&
            !isCompletedStep &&
            !isFailedStep &&
            !isSelected;

          return (
            <g
              key={node.id}
              data-active-step={isActiveStep ? "true" : undefined}
              data-completed-step={isCompletedStep ? "true" : undefined}
              opacity={dimNode ? 0.62 : 1}
              transform={`translate(${node.position2d.x}, ${node.position2d.y})`}
              className={
                interactive
                  ? "cursor-pointer focus:outline-none [&:focus-visible>rect.node-box]:stroke-primary [&:focus-visible>rect.node-box]:stroke-[3px]"
                  : undefined
              }
              role={onSelectNode ? "button" : undefined}
              tabIndex={onSelectNode ? 0 : undefined}
              aria-label={onSelectNode ? `Select component ${node.label}` : undefined}
              aria-pressed={onSelectNode ? isSelected : undefined}
              onClick={onSelectNode ? () => onSelectNode(node.id) : undefined}
              onMouseEnter={onHoverNode ? () => onHoverNode(node.id) : undefined}
              onMouseLeave={onHoverNode ? () => onHoverNode(null) : undefined}
              onKeyDown={
                onSelectNode
                  ? (e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectNode(node.id);
                      }
                    }
                  : undefined
              }
            >
              {isActiveStep && (
                <rect
                  x={-5}
                  y={-5}
                  width={w + 10}
                  height={h + 10}
                  rx={13}
                  fill="none"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                  opacity={0.85}
                  className={
                    isPlaybackPlaying && !isRunning
                      ? "motion-safe:animate-pulse"
                      : undefined
                  }
                  style={
                    isPlaybackPlaying && !isRunning
                      ? { animationDuration: pulseDuration }
                      : undefined
                  }
                />
              )}
              {isFailedStep && (
                <rect
                  x={-4}
                  y={-4}
                  width={w + 8}
                  height={h + 8}
                  rx={12}
                  fill="none"
                  stroke="hsl(var(--destructive))"
                  strokeWidth={2}
                  opacity={0.9}
                />
              )}
              {isCompletedStep && (
                <rect
                  x={-3}
                  y={-3}
                  width={w + 6}
                  height={h + 6}
                  rx={11}
                  fill="none"
                  stroke="hsl(var(--success))"
                  strokeWidth={1.5}
                  opacity={0.65}
                />
              )}
              {isSelected && (
                <rect
                  x={-3}
                  y={-3}
                  width={w + 6}
                  height={h + 6}
                  rx={12}
                  fill="none"
                  stroke="hsl(var(--primary))"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                  opacity="0.85"
                />
              )}
              <rect
                className="node-box"
                width={w}
                height={h}
                rx={10}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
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
                  fontSize="11"
                  className="fill-muted-foreground"
                >
                  {node.sublabel}
                </text>
              )}
              {style.badge && (
                <g transform={`translate(${w - 36}, -9)`}>
                  <rect width="34" height="16" rx={8} fill={style.stroke} />
                  <text x="17" y="11" textAnchor="middle" fontSize="10" fontWeight="700" fill="hsl(var(--background))">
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
