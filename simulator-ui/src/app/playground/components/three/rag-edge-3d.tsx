"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import {
  Mesh,
  QuadraticBezierCurve3,
  Quaternion,
  Vector3,
} from "three";
import type {
  ArchitectureEdge,
  ExecutionSource,
  Vec3,
} from "../../visualization/types";

interface RagEdge3DProps {
  edge: ArchitectureEdge;
  sourcePos: Vec3;
  targetPos: Vec3;
  isHighlighted: boolean;
  isSelected: boolean;
  isDimmed: boolean;
  isRunning: boolean;
  executionSource?: ExecutionSource;
  isDemoActive?: boolean;
  isActivePlaybackEdge?: boolean;
  isCompletedPlaybackEdge?: boolean;
  isPlaybackPlaying?: boolean;
  playbackSpeed?: number;
  hideUnfocusedLabel?: boolean;
  onSelect: (edgeId: string) => void;
}

const UP = new Vector3(0, 1, 0);

const EDGE_LANE_COLORS = {
  indexing: "#818cf8",
  query: "#22d3ee",
  shared: "#c084fc",
  keyword: "#fbbf24",
  semantic: "#38bdf8",
  optional: "#f472b6",
} as const;

export function RagEdge3D({
  edge,
  sourcePos,
  targetPos,
  isHighlighted,
  isSelected,
  isDimmed,
  isRunning,
  executionSource = "static",
  isDemoActive = false,
  isActivePlaybackEdge = false,
  isCompletedPlaybackEdge = false,
  isPlaybackPlaying = false,
  playbackSpeed = 1,
  hideUnfocusedLabel = false,
  onSelect,
}: RagEdge3DProps) {
  const pulseRef = useRef<Mesh>(null);
  const tempPointRef = useRef<Vector3>(new Vector3());
  const progressRef = useRef<number>((edge.id.length * 0.17) % 1);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handleChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, []);

  const isExplicitInactive = edge.active === false;
  const isModularEdge = edge.metadata?.isModularEdge === true;
  const isGraphEdge = edge.metadata?.isGraphEdge === true;
  const isAgenticEdge = edge.metadata?.isAgenticEdge === true;
  const isIndexLink = edge.metadata?.isIndexLink === true;
  const isBypassEdge = edge.semanticRole === "bypass-rerank";
  const isActiveBypass =
    isBypassEdge &&
    (edge.metadata?.isBypassActive === true ||
      Boolean(edge.label?.includes("Bypass (Top-")));
  const isInactiveBypass = isBypassEdge && !isActiveBypass;
  const isDisabledRerankEdge =
    Boolean(edge.dashed) &&
    (edge.semanticRole === "rerank" || edge.semanticRole === "augment");
  const isPassthroughEdge =
    Boolean(edge.dashed) &&
    (edge.metadata?.isPassthrough === true ||
      edge.semanticRole === "passthrough" ||
      edge.semanticRole === "keyword-search");
  const isAgenticDashed = isAgenticEdge && Boolean(edge.dashed);
  const renderDashed =
    isExplicitInactive ||
    isBypassEdge ||
    isDisabledRerankEdge ||
    isPassthroughEdge ||
    isAgenticDashed;

  const { curve, arrowPosition, arrowQuaternion, midPoint, dashSegments } =
    useMemo(() => {
      const start = new Vector3(sourcePos[0], sourcePos[1], sourcePos[2]);
      const end = new Vector3(targetPos[0], targetPos[1], targetPos[2]);

      // Route converging edges cleanly onto the upper-back (indexing) and lower-front (query)
      // rings of the Shared Bi-Encoder Junction so tubes never collide or overlap.
      if (isGraphEdge && isIndexLink) {
        // kg_store -> bfs_traversal: exit front of kg_store and enter back of bfs_traversal
        start.z += 0.56;
        end.z -= 0.56;
      } else if (isIndexLink) {
        start.z += 0.52;
        if (targetPos[2] > 0.5) {
          // Route modular vector_store -> mmr/hybrid around the right side of inactive slots
          end.x += 0.62;
        } else {
          end.z -= 0.52;
        }
      } else if (edge.semanticRole === "embed-index") {
        if (Math.abs(sourcePos[2] - targetPos[2]) > 0.5) {
          end.y += 0.18;
          end.z -= 0.56;
        }
      } else if (edge.semanticRole === "store") {
        if (Math.abs(sourcePos[2] - targetPos[2]) > 0.5) {
          start.y += 0.18;
          start.z -= 0.56;
        }
      } else if (edge.semanticRole === "query-input") {
        // Offset onto the lower-front cyan ring only for cross-lane Shared Bi-Encoder routing (Naive RAG).
        if (Math.abs(sourcePos[2] - targetPos[2]) > 0.5) {
          end.y -= 0.18;
          end.z += 0.56;
        }
      } else if (edge.semanticRole === "embed-query") {
        // Offset onto the lower-front cyan ring only for cross-lane Shared Bi-Encoder routing (Naive RAG).
        if (Math.abs(sourcePos[2] - targetPos[2]) > 0.5) {
          start.y -= 0.18;
          start.z += 0.56;
        }
      } else if (edge.semanticRole === "search") {
        if (isModularEdge && edge.metadata?.isRetrieverRoute === true) {
          start.x += 0.68;
          end.x -= 0.68;
        } else {
          // Crisp straight/slightly arched cross-lane bridge from vector_db to retriever
          start.z += 0.52;
          end.z -= 0.52;
        }
      } else if (edge.semanticRole === "keyword-search") {
        if (sourcePos[2] > targetPos[2]) {
          // Fan out from query_transform -> bm25_retrieval
          end.x -= 0.52;
          end.z += 0.24;
        } else {
          // Converge from bm25_retrieval -> hybrid_retrieval (back intake tab)
          start.x += 0.48;
          end.z -= 0.62;
        }
      } else if (edge.semanticRole === "passthrough") {
        // Fan out from query_transform -> query_embedding
        end.x -= 0.42;
        end.z -= 0.26;
      } else if (edge.semanticRole === "semantic-search") {
        if (isModularEdge) {
          start.x += 0.68;
          end.x -= 0.68;
        } else {
          // Converge from vector_retrieval -> hybrid_retrieval (front intake tab)
          start.x += 0.48;
          end.z += 0.62;
        }
      }

      const distance = start.distanceTo(end);
      const mid = start.clone().lerp(end, 0.5);

      if (isGraphEdge && isIndexLink) {
        // Route cleanly around the right side of the KG arena so its arc and label never cover central entities
        mid.x += 5.4;
        mid.y += 1.4;
      } else if (isIndexLink) {
        if (targetPos[2] > 0.5) {
          mid.x += targetPos[2] > 3.0 ? 1.55 : 1.25;
          mid.y += 0.5;
        } else {
          mid.y += 0.36;
        }
      } else if (edge.semanticRole === "graph-backfill") {
        // Sweep gently along the optional backfill pad above floor level
        mid.y += 0.24;
        mid.x += 0.42;
        mid.z += 0.32;
      } else if (edge.semanticRole === "graph-traverse") {
        if (edge.target === "context_assembly") {
          // Sweep outside the KG arena outer perimeter toward Context Assembly
          mid.x += 0.95;
          mid.z += 0.95;
          mid.y += 0.26;
        } else {
          mid.y += 0.22;
        }
      } else if (edge.semanticRole === "graph-index") {
        mid.y += 0.22;
      } else if (edge.semanticRole === "bypass-rerank") {
        if (isModularEdge) {
          // Modular bypass arches higher to clear the Reranker bay and labels.
          mid.y += 1.65;
          mid.z -= 0.95;
        } else {
          // Gracefully arch behind and above the reranker so it never collides.
          mid.y += 1.45;
          mid.z -= 1.05;
        }
      } else if (isAgenticEdge) {
        if (edge.source === "rewrite_query" && edge.target === "generate") {
          // Wide upper-back arc clearing grade_evidence
          mid.z -= 1.2;
          mid.y += 0.85;
        } else if (
          (edge.source === "grade_evidence" && edge.target === "rewrite_query") ||
          (edge.source === "rewrite_query" && edge.target === "select_strategy")
        ) {
          // Smooth elevated -Z loop arc
          mid.y += 0.45;
          mid.z -= 0.45;
        } else if (
          (edge.source === "grade_evidence" && edge.target === "loop_guard") ||
          (edge.source === "loop_guard" && edge.target === "generate")
        ) {
          // Smooth foreground +Z guardrail curve
          mid.z += 0.55;
          mid.y += 0.14;
        } else if (
          edge.source === "analyze" &&
          edge.target === "direct_answer"
        ) {
          // Smooth foreground direct shortcut curve
          mid.z += 0.5;
          mid.y += 0.12;
        } else {
          mid.y += 0.2;
        }
      } else if (edge.kind === "retry") {
        mid.y += Math.max(1.8, distance * 0.25);
        mid.z -= 0.9;
      } else if (edge.kind === "branch") {
        mid.y -= 0.45;
        mid.z += 0.5;
      } else if (edge.semanticRole === "search") {
        mid.y += isModularEdge && edge.metadata?.isRetrieverRoute === true ? 0.2 : 0.36;
      } else if (edge.semanticRole === "keyword-search") {
        if (sourcePos[2] > targetPos[2]) {
          mid.x -= 0.55;
          mid.z -= 0.62;
          mid.y += 0.22;
        } else {
          mid.x += 0.62;
          mid.z -= 0.48;
          mid.y += 0.24;
        }
      } else if (edge.semanticRole === "passthrough") {
        mid.x -= 0.32;
        mid.z += 0.68;
        mid.y += 0.18;
      } else if (edge.semanticRole === "semantic-search") {
        if (isModularEdge) {
          mid.y += 0.22;
        } else {
          mid.x += 0.42;
          mid.z += 0.48;
          mid.y += 0.2;
        }
      } else if (edge.semanticRole === "fuse") {
        mid.y += 0.22;
      } else if (edge.semanticRole === "rerank") {
        mid.y += 0.16;
      } else if (
        edge.semanticRole === "embed-index" ||
        edge.semanticRole === "store"
      ) {
        mid.y += 0.24;
      } else if (
        edge.semanticRole === "query-input" ||
        edge.semanticRole === "embed-query"
      ) {
        mid.y += 0.12;
      } else {
        mid.y += Math.min(0.45, distance * 0.06);
      }

      const bezier = new QuadraticBezierCurve3(start, mid, end);
      const arrowT =
        edge.semanticRole === "search"
          ? 0.78
          : edge.semanticRole === "bypass-rerank"
          ? 0.76
          : 0.72;
      const arrowPos = bezier.getPointAt(arrowT);
      const tangent = bezier.getTangentAt(arrowT).normalize();
      const quat = new Quaternion().setFromUnitVectors(UP, tangent);
      const labelPoint = bezier.getPointAt(0.5);
      if (isAgenticEdge) {
        if (
          edge.source === "corpus_loader" ||
          edge.source === "select_strategy" ||
          edge.source === "retrieve" ||
          (edge.source === "grade_evidence" && edge.target === "generate")
        ) {
          labelPoint.y -= 0.42;
        } else if (edge.target === "rewrite_query" || edge.source === "rewrite_query") {
          labelPoint.y += 0.42;
        } else {
          labelPoint.y += 0.28;
        }
      } else {
        labelPoint.y += edge.semanticRole === "bypass-rerank" ? 0.34 : 0.3;
      }

      const dashes: Array<{
        position: Vector3;
        quaternion: Quaternion;
        length: number;
      }> = [];
      if (renderDashed) {
        const count = Math.max(6, Math.min(18, Math.round(distance * 2.1)));
        const step = 1 / count;
        for (let i = 0; i < count; i++) {
          const t0 = i * step + step * 0.14;
          const t1 = (i + 1) * step - step * 0.18;
          if (t1 <= t0) continue;
          const p0 = bezier.getPointAt(t0);
          const p1 = bezier.getPointAt(t1);
          const segLen = p0.distanceTo(p1);
          if (segLen < 0.05) continue;
          const dir = p1.clone().sub(p0).normalize();
          dashes.push({
            position: p0.clone().lerp(p1, 0.5),
            quaternion: new Quaternion().setFromUnitVectors(UP, dir),
            length: segLen,
          });
        }
      }

      return {
        curve: bezier,
        arrowPosition: arrowPos,
        arrowQuaternion: quat,
        midPoint: labelPoint,
        dashSegments: dashes,
      };
    }, [
      sourcePos,
      targetPos,
      edge.kind,
      edge.semanticRole,
      edge.metadata?.isRetrieverRoute,
      isIndexLink,
      isModularEdge,
      isGraphEdge,
      isAgenticEdge,
      edge.source,
      edge.target,
      renderDashed,
    ]);

  const isEmphasized =
    isSelected || isHighlighted || isDemoActive || isActivePlaybackEdge;
  const isCompletedEdge = isCompletedPlaybackEdge && !isEmphasized;
  const tubeRadius =
    isSelected || isDemoActive || isActivePlaybackEdge
      ? 0.064
      : isHighlighted
      ? 0.056
      : isCompletedEdge
      ? 0.044
      : 0.036;

  const agenticColor = !isAgenticEdge
    ? null
    : edge.semanticRole === "strategy-dispatch"
    ? "#a855f7"
    : edge.semanticRole === "evidence-grade"
    ? "#f59e0b"
    : edge.semanticRole === "rewrite-loop"
    ? "#fb923c"
    : edge.semanticRole === "guardrail-stop"
    ? "#f43f5e"
    : edge.semanticRole === "route-direct"
    ? "#10b981"
    : edge.semanticRole === "route-retrieve"
    ? "#22d3ee"
    : edge.semanticRole === "generate"
    ? "#34d399"
    : edge.semanticRole === "ingest"
    ? "#818cf8"
    : null;

  const color = isActiveBypass
    ? "#34d399"
    : isInactiveBypass
    ? "#f472b6"
    : isExplicitInactive
    ? "#475569"
    : isDisabledRerankEdge
    ? "#64748b"
    : agenticColor
    ? agenticColor
    : edge.kind === "retry"
    ? "#f59e0b"
    : edge.kind === "branch"
    ? "#a855f7"
    : edge.lane
    ? EDGE_LANE_COLORS[edge.lane]
    : isSelected || isHighlighted
    ? "#22d3ee"
    : "#38bdf8";

  const opacity = isDimmed
    ? isExplicitInactive || isInactiveBypass || isDisabledRerankEdge
      ? 0.12
      : isCompletedEdge
      ? 0.62
      : executionSource === "demo"
      ? 0.34
      : 0.16
    : isEmphasized
    ? 0.98
    : isExplicitInactive
    ? 0.22
    : isInactiveBypass
    ? 0.22
    : isDisabledRerankEdge
    ? 0.28
    : isActiveBypass
    ? 0.88
    : isCompletedEdge
    ? 0.78
    : isPassthroughEdge
    ? 0.5
    : 0.66;

  const emissiveIntensity =
    isSelected || isDemoActive || isActivePlaybackEdge
      ? 0.9
      : isHighlighted
      ? 0.78
      : isExplicitInactive || isInactiveBypass || isDisabledRerankEdge
      ? 0.12
      : isActiveBypass
      ? 0.55
      : isCompletedEdge
      ? 0.44
      : executionSource === "real" && isRunning
      ? 0.58
      : 0.3;

  const canShowPacket =
    executionSource !== "static" &&
    !isExplicitInactive &&
    !isInactiveBypass &&
    !isDisabledRerankEdge &&
    (!isDimmed ||
      isActivePlaybackEdge ||
      isDemoActive ||
      isSelected ||
      isHighlighted) &&
    (isActivePlaybackEdge ||
      isDemoActive ||
      isSelected ||
      isHighlighted ||
      isRunning ||
      executionSource === "demo");

  const shouldAnimatePacket =
    canShowPacket && !reducedMotion && (isPlaybackPlaying || isRunning);

  useFrame((_, rawDelta) => {
    if (!pulseRef.current) return;
    if (!shouldAnimatePacket) {
      const holdT = reducedMotion ? 0.5 : progressRef.current;
      curve.getPointAt(holdT, tempPointRef.current);
      pulseRef.current.position.copy(tempPointRef.current);
      return;
    }
    const delta = Math.min(rawDelta, 0.1);
    const baseSpeed =
      isDemoActive || isActivePlaybackEdge
        ? 0.62
        : isSelected || isHighlighted || isRunning
        ? 0.52
        : executionSource === "demo"
        ? 0.18
        : 0.22;
    const speed = baseSpeed * Math.max(0.5, playbackSpeed ?? 1);
    progressRef.current = (progressRef.current + delta * speed) % 1;
    // Reuse pre-allocated Vector3 to avoid per-frame GC allocations.
    curve.getPointAt(progressRef.current, tempPointRef.current);
    pulseRef.current.position.copy(tempPointRef.current);
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(edge.id);
  };

  const showPacketLabel = Boolean(
    edge.packetLabel &&
      (isAgenticEdge
        ? isSelected
        : isSelected || isHighlighted || isDemoActive || isActivePlaybackEdge)
  );

  const showEdgeLabel =
    Boolean(edge.label) &&
    (isEmphasized ||
      isActiveBypass ||
      (!isDimmed &&
        !isExplicitInactive &&
        !isInactiveBypass &&
        !isDisabledRerankEdge &&
        !hideUnfocusedLabel));

  return (
    <group>
      {/* Declarative tubeGeometry / dashed segments are safely managed & disposed by R3F (StrictMode-safe). */}
      {renderDashed ? (
        <group onClick={handleClick}>
          {dashSegments.map((seg, idx) => (
            <mesh
              key={idx}
              position={seg.position}
              quaternion={seg.quaternion}
            >
              <cylinderGeometry args={[tubeRadius, tubeRadius, seg.length, 8]} />
              <meshStandardMaterial
                color={color}
                emissive={color}
                emissiveIntensity={emissiveIntensity}
                transparent
                opacity={opacity}
                roughness={0.25}
              />
            </mesh>
          ))}
        </group>
      ) : (
        <mesh onClick={handleClick}>
          <tubeGeometry args={[curve, 28, tubeRadius, 8, false]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={emissiveIntensity}
            transparent
            opacity={opacity}
            roughness={0.25}
          />
        </mesh>
      )}

      {edge.directional && (
        <mesh
          position={arrowPosition}
          quaternion={arrowQuaternion}
          onClick={handleClick}
        >
          <coneGeometry args={[isEmphasized ? 0.13 : 0.095, 0.28, 12]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={Math.max(
              isInactiveBypass || isDisabledRerankEdge ? 0.12 : 0.35,
              emissiveIntensity
            )}
            transparent
            opacity={
              isDimmed
                ? executionSource === "demo"
                  ? 0.32
                  : 0.18
                : isExplicitInactive || isInactiveBypass || isDisabledRerankEdge
                ? Math.max(0.22, opacity)
                : 0.95
            }
          />
        </mesh>
      )}

      {canShowPacket && (
        <mesh ref={pulseRef}>
          <sphereGeometry
            args={[
              isDemoActive || isActivePlaybackEdge
                ? 0.105
                : isHighlighted || isSelected
                ? 0.09
                : 0.064,
              12,
              12,
            ]}
          />
          <meshBasicMaterial color={isEmphasized ? "#f0f9ff" : color} />
        </mesh>
      )}

      {showEdgeLabel && (
        <Html position={midPoint} center zIndexRange={[4, 0]}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(edge.id);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onSelect(edge.id);
              }
            }}
            aria-pressed={isSelected}
            aria-label={`Select connection ${edge.label}`}
            className={`pointer-events-auto whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
              isSelected || isDemoActive || isActivePlaybackEdge
                ? "border-cyan-300/90 bg-slate-900/95 text-cyan-100"
                : isHighlighted
                ? "border-slate-400/80 bg-slate-900/90 text-slate-100"
                : "border-slate-700/70 bg-slate-950/75 text-slate-300"
            }`}
          >
            <span>{edge.label}</span>
            {showPacketLabel && (
              <span className="ml-1 text-[11px] font-normal text-slate-400">
                · {edge.packetLabel}
              </span>
            )}
          </button>
        </Html>
      )}
    </group>
  );
}
