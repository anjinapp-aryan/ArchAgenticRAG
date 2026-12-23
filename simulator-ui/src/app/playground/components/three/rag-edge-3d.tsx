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
import type { ArchitectureEdge, Vec3 } from "../../visualization/types";

interface RagEdge3DProps {
  edge: ArchitectureEdge;
  sourcePos: Vec3;
  targetPos: Vec3;
  isHighlighted: boolean;
  isSelected: boolean;
  isDimmed: boolean;
  isRunning: boolean;
  onSelect: (edgeId: string) => void;
}

const UP = new Vector3(0, 1, 0);

export function RagEdge3D({
  edge,
  sourcePos,
  targetPos,
  isHighlighted,
  isSelected,
  isDimmed,
  isRunning,
  onSelect,
}: RagEdge3DProps) {
  const pulseRef = useRef<Mesh>(null);
  const tempPointRef = useRef<Vector3>(new Vector3());
  const progressRef = useRef<number>((edge.id.length * 0.17) % 1);
  const [reducedMotion, setReducedMotion] = useState<boolean>(false);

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
    const distance = start.distanceTo(end);

    const mid = start.clone().lerp(end, 0.5);
    if (edge.kind === "retry") {
      mid.y += Math.max(1.8, distance * 0.25);
      mid.z -= 0.9;
    } else if (edge.kind === "branch") {
      mid.y -= 0.45;
      mid.z += 0.5;
    } else {
      mid.y += Math.min(0.45, distance * 0.06);
    }

    const bezier = new QuadraticBezierCurve3(start, mid, end);
    const arrowT = 0.72;
    const arrowPos = bezier.getPointAt(arrowT);
    const tangent = bezier.getTangentAt(arrowT).normalize();
    const quat = new Quaternion().setFromUnitVectors(UP, tangent);
    const labelPoint = bezier.getPointAt(0.5);
    labelPoint.y += 0.28;

    return {
      curve: bezier,
      arrowPosition: arrowPos,
      arrowQuaternion: quat,
      midPoint: labelPoint,
    };
  }, [sourcePos, targetPos, edge.kind]);

  const tubeRadius = isSelected || isHighlighted ? 0.062 : 0.036;

  const color =
    edge.kind === "retry"
      ? "#f59e0b"
      : edge.kind === "branch"
      ? "#a855f7"
      : isSelected || isHighlighted
      ? "#22d3ee"
      : "#38bdf8";

  const opacity = isDimmed ? 0.16 : isSelected || isHighlighted ? 0.98 : 0.62;
  const emissiveIntensity = isSelected || isHighlighted ? 0.85 : isRunning ? 0.58 : 0.3;

  useFrame((_, rawDelta) => {
    if (!pulseRef.current) return;
    if (reducedMotion) {
      curve.getPointAt(0.5, tempPointRef.current);
      pulseRef.current.position.copy(tempPointRef.current);
      return;
    }
    const delta = Math.min(rawDelta, 0.1);
    const speed = isSelected || isHighlighted || isRunning ? 0.55 : 0.22;
    progressRef.current = (progressRef.current + delta * speed) % 1;
    // Reuse pre-allocated Vector3 to avoid per-frame GC allocations.
    curve.getPointAt(progressRef.current, tempPointRef.current);
    pulseRef.current.position.copy(tempPointRef.current);
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(edge.id);
  };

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
          <coneGeometry args={[isHighlighted || isSelected ? 0.13 : 0.095, 0.28, 12]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={Math.max(0.35, emissiveIntensity)}
            transparent
            opacity={isDimmed ? 0.2 : 0.95}
          />
        </mesh>
      )}

      {!isDimmed && (
        <mesh ref={pulseRef}>
          <sphereGeometry args={[isHighlighted || isSelected ? 0.095 : 0.068, 12, 12]} />
          <meshBasicMaterial color={isHighlighted || isSelected ? "#e0f2fe" : color} />
        </mesh>
      )}

      {edge.label && (isHighlighted || isSelected || !isDimmed) && (
        <Html position={midPoint} center distanceFactor={13} zIndexRange={[5, 0]}>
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
              isSelected || isHighlighted
                ? "border-cyan-400/90 bg-slate-900/95 text-cyan-200"
                : "border-slate-700/70 bg-slate-950/75 text-slate-300"
            }`}
          >
            {edge.label}
          </button>
        </Html>
      )}
    </group>
  );
}
