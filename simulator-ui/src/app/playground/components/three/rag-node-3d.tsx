"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import type { Group } from "three";
import type { ArchitectureNode } from "../../visualization/types";
import { getCategoryColor, getStatusColor } from "../../visualization/plans";

interface RagNode3DProps {
  node: ArchitectureNode;
  isSelected: boolean;
  isHovered: boolean;
  isNeighbor: boolean;
  isDimmed: boolean;
  isActiveStep: boolean;
  isRunning: boolean;
  onSelect: (nodeId: string) => void;
  onHover: (nodeId: string | null) => void;
}

const STATUS_LABELS: Record<string, string> = {
  completed: "OK",
  retried: "RETRY",
  skipped: "SKIP",
  fallback: "FALLBACK",
  error: "ERR",
};

export function RagNode3D({
  node,
  isSelected,
  isHovered,
  isNeighbor,
  isDimmed,
  isActiveStep,
  isRunning,
  onSelect,
  onHover,
}: RagNode3DProps) {
  const groupRef = useRef<Group>(null);
  const crystalRef = useRef<Group>(null);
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

  const baseColor = useMemo(() => getCategoryColor(node.category), [node.category]);
  const statusColor = useMemo(
    () => (isRunning ? "#22d3ee" : getStatusColor(node.status)),
    [isRunning, node.status]
  );
  const accentColor = statusColor ?? baseColor;

  const emissiveIntensity = isSelected
    ? 0.95
    : isHovered || isActiveStep
    ? 0.72
    : isNeighbor
    ? 0.48
    : isRunning
    ? 0.52
    : isDimmed
    ? 0.08
    : 0.28;

  const bodyOpacity = isDimmed ? 0.45 : 0.96;

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.1);
    const t = state.clock.elapsedTime;
    if (groupRef.current) {
      if (reducedMotion) {
        groupRef.current.position.y = node.position3d[1];
      } else {
        const floatAmp = isSelected || isActiveStep ? 0.08 : isRunning ? 0.05 : 0.02;
        const offset = node.position3d[0] * 0.35;
        const targetY = node.position3d[1] + Math.sin(t * 1.4 + offset) * floatAmp;
        groupRef.current.position.y +=
          (targetY - groupRef.current.position.y) * Math.min(1, delta * 6);
      }
      const targetScale = isSelected ? 1.1 : isHovered ? 1.06 : 1.0;
      const nextScale =
        groupRef.current.scale.x + (targetScale - groupRef.current.scale.x) * Math.min(1, delta * 10);
      groupRef.current.scale.setScalar(nextScale);
    }
    if (crystalRef.current && !reducedMotion) {
      crystalRef.current.rotation.y += delta * (isSelected || isActiveStep ? 1.4 : 0.6);
    }
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(node.id);
  };

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    onHover(node.id);
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    onHover(null);
  };

  const renderShape = () => {
    switch (node.category) {
      case "storage":
        return (
          <group>
            <mesh castShadow receiveShadow position={[0, -0.34, 0]}>
              <cylinderGeometry args={[0.78, 0.78, 0.26, 28]} />
              <meshStandardMaterial
                color="#0f172a"
                metalness={0.55}
                roughness={0.32}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh castShadow receiveShadow position={[0, 0, 0]}>
              <cylinderGeometry args={[0.78, 0.78, 0.26, 28]} />
              <meshStandardMaterial
                color="#131e36"
                metalness={0.55}
                roughness={0.32}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh castShadow receiveShadow position={[0, 0.34, 0]}>
              <cylinderGeometry args={[0.78, 0.78, 0.26, 28]} />
              <meshStandardMaterial
                color="#172542"
                metalness={0.55}
                roughness={0.3}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            {[-0.2, 0.14, 0.46].map((ringY) => (
              <mesh key={ringY} position={[0, ringY, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.79, 0.032, 10, 36]} />
                <meshStandardMaterial
                  color={accentColor}
                  emissive={accentColor}
                  emissiveIntensity={emissiveIntensity}
                  roughness={0.25}
                />
              </mesh>
            ))}
          </group>
        );
      case "ai":
        return (
          <group>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[1.38, 0.86, 1.15]} />
              <meshStandardMaterial
                color="#17142e"
                metalness={0.5}
                roughness={0.28}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh position={[0, 0.45, 0]}>
              <boxGeometry args={[1.42, 0.06, 1.19]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={emissiveIntensity}
              />
            </mesh>
            <group ref={crystalRef} position={[0, 0.82, 0]}>
              <mesh>
                <octahedronGeometry args={[0.24, 0]} />
                <meshStandardMaterial
                  color={accentColor}
                  emissive={accentColor}
                  emissiveIntensity={Math.max(0.45, emissiveIntensity)}
                  metalness={0.35}
                  roughness={0.18}
                />
              </mesh>
            </group>
          </group>
        );
      case "control":
        return (
          <group>
            <mesh castShadow receiveShadow rotation={[0, Math.PI / 4, 0]}>
              <boxGeometry args={[1.1, 0.72, 1.1]} />
              <meshStandardMaterial
                color="#1c1917"
                metalness={0.48}
                roughness={0.32}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh position={[0, 0.39, 0]} rotation={[0, Math.PI / 4, 0]}>
              <boxGeometry args={[1.14, 0.06, 1.14]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={emissiveIntensity}
              />
            </mesh>
          </group>
        );
      default:
        return (
          <group>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[1.42, 0.72, 1.05]} />
              <meshStandardMaterial
                color="#0f172a"
                metalness={0.45}
                roughness={0.35}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh position={[0, 0.38, 0]}>
              <boxGeometry args={[1.46, 0.055, 1.09]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={emissiveIntensity}
              />
            </mesh>
            <mesh position={[0, -0.37, 0]}>
              <boxGeometry args={[1.3, 0.04, 0.94]} />
              <meshStandardMaterial
                color={baseColor}
                emissive={baseColor}
                emissiveIntensity={isDimmed ? 0.05 : 0.22}
              />
            </mesh>
          </group>
        );
    }
  };

  return (
    <group
      ref={groupRef}
      position={[node.position3d[0], node.position3d[1], node.position3d[2]]}
      onClick={handleClick}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
    >
      {renderShape()}

      {/* Selection & hover floor indicator ring */}
      {(isSelected || isHovered || isActiveStep) && (
        <mesh position={[0, -0.58, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.98, isSelected ? 1.18 : 1.1, 40]} />
          <meshBasicMaterial
            color={isSelected ? "#22d3ee" : accentColor}
            transparent
            opacity={isSelected ? 0.92 : 0.65}
          />
        </mesh>
      )}

      {/* Subtle base pedestal glow line */}
      <mesh position={[0, -0.59, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.82, 0.87, 32]} />
        <meshBasicMaterial color={accentColor} transparent opacity={isDimmed ? 0.12 : 0.28} />
      </mesh>

      {/* Offline-safe HTML label (no external CDN font downloads) */}
      <Html
        position={[0, node.category === "ai" ? 1.38 : 1.05, 0]}
        center
        distanceFactor={12}
        zIndexRange={[10, 0]}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect(node.id);
          }}
          onMouseEnter={() => onHover(node.id)}
          onMouseLeave={() => onHover(null)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onSelect(node.id);
            }
          }}
          aria-pressed={isSelected}
          aria-label={`Select 3D component ${node.label}`}
          className={`pointer-events-auto select-none whitespace-nowrap rounded-md border px-2 py-1 text-center shadow-lg backdrop-blur-sm transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
            isSelected
              ? "border-cyan-400 bg-slate-900/95 text-cyan-100"
              : isHovered
              ? "border-slate-400/80 bg-slate-900/90 text-white"
              : isDimmed
              ? "border-slate-800/70 bg-slate-950/75 text-slate-400"
              : "border-slate-700/80 bg-slate-950/85 text-slate-100"
          }`}
        >
          <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold leading-tight">
            <span
              className="h-2 w-2 rounded-full shrink-0"
              style={{ backgroundColor: accentColor }}
            />
            <span>{node.label}</span>
            {isRunning ? (
              <span className="rounded bg-cyan-400 px-1 py-px text-[9px] font-bold text-slate-950">
                RUN
              </span>
            ) : (
              node.status &&
              STATUS_LABELS[node.status] && (
                <span
                  className="rounded px-1 py-px text-[9px] font-bold text-slate-950"
                  style={{ backgroundColor: statusColor ?? "#10b981" }}
                >
                  {STATUS_LABELS[node.status]}
                </span>
              )
            )}
          </div>
          {node.sublabel && (
            <div className="mt-0.5 text-[9.5px] font-normal text-slate-400 leading-tight">
              {node.sublabel}
            </div>
          )}
        </button>
      </Html>
    </group>
  );
}
