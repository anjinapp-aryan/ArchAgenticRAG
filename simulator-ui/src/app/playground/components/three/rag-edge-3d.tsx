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
  onSelect: (edgeId: string) => void;
}

const UP = new Vector3(0, 1, 0);

const EDGE_LANE_COLORS = {
  indexing: "#818cf8",
  query: "#22d3ee",
  shared: "#c084fc",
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

  const { curve, arrowPosition, arrowQuaternion, midPoint } = useMemo(() => {
    const start = new Vector3(sourcePos[0], sourcePos[1], sourcePos[2]);
    const end = new Vector3(targetPos[0], targetPos[1], targetPos[2]);

    // Route converging edges cleanly onto the upper-back (indexing) and lower-front (query)
    // rings of the Shared Bi-Encoder Junction so tubes never collide or overlap.
    if (edge.semanticRole === "embed-index") {
      end.y += 0.18;
      end.z -= 0.56;
    } else if (edge.semanticRole === "store") {
      start.y += 0.18;
      start.z -= 0.56;
    } else if (edge.semanticRole === "query-input") {
      end.y -= 0.18;
      end.z += 0.56;
    } else if (edge.semanticRole === "embed-query") {
      start.y -= 0.18;
      start.z += 0.56;
    } else if (edge.semanticRole === "search") {
      // Crisp straight/slightly arched cross-lane bridge from vector_db to retriever
      start.z += 0.52;
      end.z -= 0.52;
    }

    const distance = start.distanceTo(end);
    const mid = start.clone().lerp(end, 0.5);

    if (edge.kind === "retry") {
      mid.y += Math.max(1.8, distance * 0.25);
      mid.z -= 0.9;
    } else if (edge.kind === "branch") {
      mid.y -= 0.45;
      mid.z += 0.5;
    } else if (edge.semanticRole === "search") {
      mid.y += 0.36;
    } else if (edge.semanticRole === "embed-index" || edge.semanticRole === "store") {
      mid.y += 0.24;
    } else if (edge.semanticRole === "query-input" || edge.semanticRole === "embed-query") {
      mid.y += 0.12;
    } else {
      mid.y += Math.min(0.45, distance * 0.06);
    }

    const bezier = new QuadraticBezierCurve3(start, mid, end);
    const arrowT = edge.semanticRole === "search" ? 0.78 : 0.72;
    const arrowPos = bezier.getPointAt(arrowT);
    const tangent = bezier.getTangentAt(arrowT).normalize();
    const quat = new Quaternion().setFromUnitVectors(UP, tangent);
    const labelPoint = bezier.getPointAt(0.5);
    labelPoint.y += 0.3;

    return {
      curve: bezier,
      arrowPosition: arrowPos,
      arrowQuaternion: quat,
      midPoint: labelPoint,
    };
  }, [sourcePos, targetPos, edge.kind, edge.semanticRole]);

  const isEmphasized = isSelected || isHighlighted || isDemoActive;
  const tubeRadius = isSelected || isDemoActive ? 0.064 : isHighlighted ? 0.056 : 0.036;

  const color =
    edge.kind === "retry"
      ? "#f59e0b"
      : edge.kind === "branch"
      ? "#a855f7"
      : edge.lane
      ? EDGE_LANE_COLORS[edge.lane]
      : isSelected || isHighlighted
      ? "#22d3ee"
      : "#38bdf8";

  const opacity = isDimmed
    ? executionSource === "demo"
      ? 0.34
      : 0.16
    : isEmphasized
    ? 0.98
    : 0.66;

  const emissiveIntensity =
    isSelected || isDemoActive
      ? 0.9
      : isHighlighted
      ? 0.78
      : executionSource === "real" && isRunning
      ? 0.58
      : 0.3;

  const shouldAnimatePacket =
    !reducedMotion &&
    ((executionSource === "demo" && (isDemoActive || !isDimmed)) ||
      (executionSource === "real" && (isRunning || isHighlighted || isSelected)) ||
      (executionSource === "static" && (isHighlighted || isSelected)));

  useFrame((_, rawDelta) => {
    if (!pulseRef.current) return;
    if (!shouldAnimatePacket) {
      curve.getPointAt(0.5, tempPointRef.current);
      pulseRef.current.position.copy(tempPointRef.current);
      return;
    }
    const delta = Math.min(rawDelta, 0.1);
    const speed = isDemoActive
      ? 0.62
      : isSelected || isHighlighted || isRunning
      ? 0.52
      : executionSource === "demo"
      ? 0.18
      : 0.22;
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
    edge.packetLabel && (isSelected || isHighlighted || isDemoActive)
  );

  return (
    <group>
      {/* Declarative tubeGeometry is safely managed & disposed by R3F (StrictMode-safe). */}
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
            emissiveIntensity={Math.max(0.35, emissiveIntensity)}
            transparent
            opacity={isDimmed ? (executionSource === "demo" ? 0.38 : 0.2) : 0.95}
          />
        </mesh>
      )}

      {!isDimmed && (
        <mesh ref={pulseRef}>
          <sphereGeometry
            args={[
              isDemoActive ? 0.105 : isHighlighted || isSelected ? 0.09 : 0.064,
              12,
              12,
            ]}
          />
          <meshBasicMaterial color={isEmphasized ? "#f0f9ff" : color} />
        </mesh>
      )}

      {edge.label && (isEmphasized || !isDimmed) && (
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
            className={`pointer-events-auto whitespace-nowrap rounded border px-1.5 py-0.5 text-[9px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
              isSelected || isDemoActive
                ? "border-cyan-300/90 bg-slate-900/95 text-cyan-100"
                : isHighlighted
                ? "border-slate-400/80 bg-slate-900/90 text-slate-100"
                : "border-slate-700/70 bg-slate-950/75 text-slate-300"
            }`}
          >
            <span>{edge.label}</span>
            {showPacketLabel && (
              <span className="ml-1 text-[8px] font-normal text-slate-400">
                · {edge.packetLabel}
              </span>
            )}
          </button>
        </Html>
      )}
    </group>
  );
}
