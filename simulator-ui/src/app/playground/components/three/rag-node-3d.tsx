"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import type { Group } from "three";
import type {
  ArchitectureNode,
  ExecutionSource,
} from "../../visualization/types";
import { getCategoryColor, getStatusColor } from "../../visualization/plans";
import { LANE_COLORS } from "../../visualization/naive-rag-3d";

interface RagNode3DProps {
  node: ArchitectureNode;
  isSelected: boolean;
  isHovered: boolean;
  isNeighbor: boolean;
  isDimmed: boolean;
  isActiveStep: boolean;
  isRunning: boolean;
  executionSource?: ExecutionSource;
  isDemoActive?: boolean;
  onSelect: (nodeId: string) => void;
  onHover: (nodeId: string | null) => void;
  onHoverEnd?: (nodeId: string) => void;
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
  executionSource = "static",
  isDemoActive = false,
  onSelect,
  onHover,
  onHoverEnd,
}: RagNode3DProps) {
  const groupRef = useRef<Group>(null);
  const crystalRef = useRef<Group>(null);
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

  const isSharedBiEncoder =
    node.category === "embedding" &&
    (node.id === "embedding_model" || node.lane === "shared");

  const baseColor = useMemo(() => {
    if (isSharedBiEncoder) return LANE_COLORS.shared;
    if (node.category === "source" && node.lane === "indexing") {
      return LANE_COLORS.indexing;
    }
    if (node.category === "source" && node.lane === "query") {
      return LANE_COLORS.query;
    }
    if (node.category === "processing" && node.lane === "indexing") {
      return "#818cf8";
    }
    if (node.category === "processing" && node.lane === "query") {
      return "#22d3ee";
    }
    return getCategoryColor(node.category);
  }, [isSharedBiEncoder, node.category, node.lane]);

  const statusColor = useMemo(() => {
    if (executionSource !== "real") return null;
    return isRunning ? "#22d3ee" : getStatusColor(node.status);
  }, [executionSource, isRunning, node.status]);

  const accentColor =
    executionSource === "demo" && isDemoActive
      ? "#c084fc"
      : statusColor ?? baseColor;

  const isHighlighted = isSelected || isHovered || isActiveStep || isDemoActive;

  const emissiveIntensity = isSelected
    ? 0.92
    : isDemoActive
    ? 0.84
    : isHovered || isActiveStep
    ? 0.7
    : isNeighbor
    ? 0.46
    : executionSource === "real" && isRunning
    ? 0.52
    : isDimmed
    ? executionSource === "demo"
      ? 0.16
      : 0.08
    : 0.28;

  const bodyOpacity = isDimmed
    ? executionSource === "demo"
      ? 0.68
      : 0.45
    : 0.96;

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.1);
    const t = state.clock.elapsedTime;
    if (groupRef.current) {
      if (reducedMotion) {
        groupRef.current.position.y = node.position3d[1];
      } else {
        const shouldFloat =
          isSelected ||
          isDemoActive ||
          (executionSource === "real" && (isRunning || isActiveStep));
        const floatAmp = isSelected || isDemoActive
          ? 0.075
          : shouldFloat
          ? 0.045
          : 0.0;
        const offset = node.position3d[0] * 0.35;
        const targetY =
          node.position3d[1] +
          (floatAmp > 0 ? Math.sin(t * 1.45 + offset) * floatAmp : 0);
        groupRef.current.position.y +=
          (targetY - groupRef.current.position.y) * Math.min(1, delta * 6);
      }
      const targetScale = isSelected ? 1.09 : isDemoActive ? 1.06 : isHovered ? 1.05 : 1.0;
      const nextScale =
        groupRef.current.scale.x +
        (targetScale - groupRef.current.scale.x) * Math.min(1, delta * 10);
      groupRef.current.scale.setScalar(nextScale);
    }
    if (crystalRef.current && !reducedMotion) {
      const spinSpeed =
        isSelected || isDemoActive || isActiveStep
          ? 1.25
          : executionSource === "static"
          ? 0.22
          : 0.5;
      crystalRef.current.rotation.y += delta * spinSpeed;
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
    if (onHoverEnd) onHoverEnd(node.id);
    else onHover(null);
  };

  const renderShape = () => {
    switch (node.category) {
      case "embedding":
        if (isSharedBiEncoder) {
          return (
            <group>
              {/* Central dark metallic bi-encoder core */}
              <mesh castShadow receiveShadow>
                <cylinderGeometry args={[0.7, 0.7, 0.88, 32]} />
                <meshStandardMaterial
                  color="#131026"
                  metalness={0.62}
                  roughness={0.28}
                  transparent={isDimmed}
                  opacity={bodyOpacity}
                />
              </mesh>

              {/* Center violet alignment collar */}
              <mesh position={[0, 0, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.73, 0.03, 10, 40]} />
                <meshStandardMaterial
                  color={LANE_COLORS.shared}
                  emissive={LANE_COLORS.shared}
                  emissiveIntensity={Math.max(0.28, emissiveIntensity * 0.8)}
                  roughness={0.22}
                />
              </mesh>

              {/* Upper-back INDIGO ring — Document Embedding (offline lane) */}
              <mesh position={[0, 0.24, -0.02]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.92, 0.048, 12, 44]} />
                <meshStandardMaterial
                  color={LANE_COLORS.indexing}
                  emissive={LANE_COLORS.indexing}
                  emissiveIntensity={Math.max(0.4, emissiveIntensity)}
                  roughness={0.2}
                  metalness={0.3}
                />
              </mesh>
              <mesh position={[0, 0.24, -0.9]}>
                <boxGeometry args={[0.38, 0.08, 0.14]} />
                <meshStandardMaterial
                  color={LANE_COLORS.indexing}
                  emissive={LANE_COLORS.indexing}
                  emissiveIntensity={Math.max(0.42, emissiveIntensity)}
                />
              </mesh>

              {/* Lower-front CYAN ring — Query Embedding (online lane) */}
              <mesh position={[0, -0.22, 0.02]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.92, 0.048, 12, 44]} />
                <meshStandardMaterial
                  color={LANE_COLORS.query}
                  emissive={LANE_COLORS.query}
                  emissiveIntensity={Math.max(0.4, emissiveIntensity)}
                  roughness={0.2}
                  metalness={0.3}
                />
              </mesh>
              <mesh position={[0, -0.22, 0.9]}>
                <boxGeometry args={[0.38, 0.08, 0.14]} />
                <meshStandardMaterial
                  color={LANE_COLORS.query}
                  emissive={LANE_COLORS.query}
                  emissiveIntensity={Math.max(0.42, emissiveIntensity)}
                />
              </mesh>

              {/* Subtle top/bottom caps */}
              <mesh position={[0, 0.46, 0]}>
                <cylinderGeometry args={[0.56, 0.68, 0.06, 28]} />
                <meshStandardMaterial
                  color="#1e193b"
                  metalness={0.55}
                  roughness={0.3}
                  transparent={isDimmed}
                  opacity={bodyOpacity}
                />
              </mesh>
              <mesh position={[0, -0.46, 0]}>
                <cylinderGeometry args={[0.68, 0.56, 0.06, 28]} />
                <meshStandardMaterial
                  color="#0f172a"
                  metalness={0.55}
                  roughness={0.3}
                  transparent={isDimmed}
                  opacity={bodyOpacity}
                />
              </mesh>

              {/* Rotating octahedron vector-space lattice crown */}
              <group ref={crystalRef} position={[0, 0.78, 0]}>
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
                <mesh>
                  <octahedronGeometry args={[0.33, 0]} />
                  <meshBasicMaterial
                    color={LANE_COLORS.shared}
                    wireframe
                    transparent
                    opacity={isDimmed ? 0.2 : 0.42}
                  />
                </mesh>
              </group>
            </group>
          );
        }
        return (
          <group>
            <mesh castShadow receiveShadow>
              <cylinderGeometry args={[0.68, 0.68, 0.66, 28]} />
              <meshStandardMaterial
                color="#131026"
                metalness={0.55}
                roughness={0.3}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh position={[0, 0.14, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.74, 0.04, 10, 36]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={emissiveIntensity}
              />
            </mesh>
          </group>
        );

      case "storage":
        return (
          <group>
            <mesh castShadow receiveShadow position={[0, -0.36, 0]}>
              <cylinderGeometry args={[0.78, 0.78, 0.26, 28]} />
              <meshStandardMaterial
                color="#0f172a"
                metalness={0.58}
                roughness={0.32}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh castShadow receiveShadow position={[0, 0, 0]}>
              <cylinderGeometry args={[0.78, 0.78, 0.26, 28]} />
              <meshStandardMaterial
                color="#131e36"
                metalness={0.58}
                roughness={0.3}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh castShadow receiveShadow position={[0, 0.36, 0]}>
              <cylinderGeometry args={[0.78, 0.78, 0.26, 28]} />
              <meshStandardMaterial
                color="#172542"
                metalness={0.58}
                roughness={0.28}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh position={[0, 0.51, 0]}>
              <cylinderGeometry args={[0.68, 0.76, 0.05, 28]} />
              <meshStandardMaterial
                color="#1e293b"
                metalness={0.6}
                roughness={0.25}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            {[-0.2, 0.16, 0.48].map((ringY) => (
              <mesh key={ringY} position={[0, ringY, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.79, 0.034, 10, 36]} />
                <meshStandardMaterial
                  color={accentColor}
                  emissive={accentColor}
                  emissiveIntensity={emissiveIntensity}
                  roughness={0.24}
                />
              </mesh>
            ))}
          </group>
        );

      case "source":
        return (
          <group>
            {/* Clean input terminal slab */}
            <mesh castShadow receiveShadow position={[0, -0.04, 0]}>
              <boxGeometry args={[1.44, 0.62, 1.04]} />
              <meshStandardMaterial
                color={node.lane === "indexing" ? "#0f152a" : "#0a1924"}
                metalness={0.48}
                roughness={0.34}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            {/* Top accent strip */}
            <mesh position={[0, 0.29, 0]}>
              <boxGeometry args={[1.46, 0.055, 1.06]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={emissiveIntensity}
              />
            </mesh>
            {/* Corner terminal bar distinguishing input source */}
            <mesh position={[-0.64, 0.36, 0]}>
              <boxGeometry args={[0.18, 0.1, 0.88]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={Math.max(0.32, emissiveIntensity * 0.9)}
              />
            </mesh>
            {/* Subtle base bar */}
            <mesh position={[0, -0.37, 0]}>
              <boxGeometry args={[1.32, 0.04, 0.94]} />
              <meshStandardMaterial
                color={baseColor}
                emissive={baseColor}
                emissiveIntensity={isDimmed ? 0.06 : 0.22}
              />
            </mesh>
          </group>
        );

      case "processing":
        if (node.id === "chunking") {
          return (
            <group>
              {/* Stacked slice plates representing semantic chunks */}
              {[-0.22, 0.02, 0.26].map((sliceY, idx) => (
                <group key={sliceY} position={[0, sliceY, 0]}>
                  <mesh castShadow receiveShadow>
                    <boxGeometry args={[1.38 - idx * 0.04, 0.18, 1.04 - idx * 0.03]} />
                    <meshStandardMaterial
                      color={idx === 2 ? "#191d3b" : "#11162c"}
                      metalness={0.5}
                      roughness={0.32}
                      transparent={isDimmed}
                      opacity={bodyOpacity}
                    />
                  </mesh>
                  <mesh position={[0, 0.095, 0]}>
                    <boxGeometry args={[1.4 - idx * 0.04, 0.028, 1.06 - idx * 0.03]} />
                    <meshStandardMaterial
                      color={accentColor}
                      emissive={accentColor}
                      emissiveIntensity={emissiveIntensity * (idx === 2 ? 1.0 : 0.6)}
                    />
                  </mesh>
                </group>
              ))}
            </group>
          );
        }
        if (node.id === "prompt_context") {
          return (
            <group>
              {/* Converging layered context plates */}
              <mesh castShadow receiveShadow position={[0, -0.16, 0]}>
                <boxGeometry args={[1.48, 0.34, 1.1]} />
                <meshStandardMaterial
                  color="#0a1924"
                  metalness={0.5}
                  roughness={0.32}
                  transparent={isDimmed}
                  opacity={bodyOpacity}
                />
              </mesh>
              <mesh castShadow receiveShadow position={[0, 0.14, -0.06]}>
                <boxGeometry args={[1.26, 0.18, 0.86]} />
                <meshStandardMaterial
                  color="#0f2534"
                  metalness={0.52}
                  roughness={0.3}
                  transparent={isDimmed}
                  opacity={bodyOpacity}
                />
              </mesh>
              <mesh position={[0, 0.28, -0.06]}>
                <boxGeometry args={[1.28, 0.05, 0.88]} />
                <meshStandardMaterial
                  color={accentColor}
                  emissive={accentColor}
                  emissiveIntensity={emissiveIntensity}
                />
              </mesh>
              {/* Front glow rail */}
              <mesh position={[0, 0.03, 0.56]}>
                <boxGeometry args={[1.38, 0.045, 0.05]} />
                <meshStandardMaterial
                  color={baseColor}
                  emissive={baseColor}
                  emissiveIntensity={Math.max(0.28, emissiveIntensity * 0.85)}
                />
              </mesh>
            </group>
          );
        }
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

      case "retrieval":
        return (
          <group>
            {/* Base retrieval core */}
            <mesh castShadow receiveShadow position={[0, -0.1, 0]}>
              <cylinderGeometry args={[0.64, 0.74, 0.56, 28]} />
              <meshStandardMaterial
                color="#0a1c28"
                metalness={0.56}
                roughness={0.28}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            {/* Horizontal optical search lens ring */}
            <mesh position={[0, 0.14, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.84, 0.045, 12, 40]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={Math.max(0.35, emissiveIntensity)}
                roughness={0.2}
              />
            </mesh>
            {/* Inner vertical prism core */}
            <mesh position={[0, 0.34, 0]}>
              <cylinderGeometry args={[0.26, 0.34, 0.36, 16]} />
              <meshStandardMaterial
                color="#123142"
                emissive={accentColor}
                emissiveIntensity={emissiveIntensity * 0.45}
                metalness={0.5}
                roughness={0.22}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            {/* Upper rim ring */}
            <mesh position={[0, 0.54, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.28, 0.028, 10, 28]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={emissiveIntensity}
              />
            </mesh>
          </group>
        );

      case "ai":
        return (
          <group>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[1.42, 0.86, 1.15]} />
              <meshStandardMaterial
                color="#17142e"
                metalness={0.54}
                roughness={0.26}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            {/* Subtle side inference fins */}
            {[-0.74, 0.74].map((finX) => (
              <mesh key={finX} position={[finX, 0, 0]}>
                <boxGeometry args={[0.06, 0.62, 0.92]} />
                <meshStandardMaterial
                  color="#241c4a"
                  emissive={accentColor}
                  emissiveIntensity={isDimmed ? 0.05 : 0.2}
                />
              </mesh>
            ))}
            <mesh position={[0, 0.45, 0]}>
              <boxGeometry args={[1.46, 0.06, 1.19]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={emissiveIntensity}
              />
            </mesh>
            <group ref={crystalRef} position={[0, 0.84, 0]}>
              <mesh>
                <octahedronGeometry args={[0.25, 0]} />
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

      case "output":
        return (
          <group>
            {/* Clean emerald output terminal */}
            <mesh castShadow receiveShadow position={[0, -0.06, 0]}>
              <boxGeometry args={[1.38, 0.6, 1.02]} />
              <meshStandardMaterial
                color="#091f1a"
                metalness={0.5}
                roughness={0.3}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh position={[0, 0.26, 0]}>
              <boxGeometry args={[1.42, 0.055, 1.06]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={emissiveIntensity}
              />
            </mesh>
            {/* Output beacon cap */}
            <mesh position={[0, 0.4, 0]}>
              <cylinderGeometry args={[0.22, 0.3, 0.2, 24]} />
              <meshStandardMaterial
                color="#0e3128"
                metalness={0.55}
                roughness={0.25}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh position={[0, 0.56, 0]}>
              <sphereGeometry args={[0.14, 16, 16]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={Math.max(0.4, emissiveIntensity)}
                roughness={0.2}
              />
            </mesh>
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

  const labelY =
    node.category === "ai"
      ? 1.44
      : isSharedBiEncoder
      ? 1.42
      : node.category === "storage"
      ? 1.2
      : node.category === "output"
      ? 1.12
      : 1.04;

  return (
    <group
      ref={groupRef}
      position={[node.position3d[0], node.position3d[1], node.position3d[2]]}
      onClick={handleClick}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
    >
      {renderShape()}

      {/* Selection, demo & hover floor indicator ring */}
      {isHighlighted && (
        <mesh position={[0, -0.58, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry
            args={[
              isSharedBiEncoder ? 1.06 : 0.96,
              isSelected ? (isSharedBiEncoder ? 1.26 : 1.16) : isSharedBiEncoder ? 1.18 : 1.08,
              40,
            ]}
          />
          <meshBasicMaterial
            color={isSelected ? "#22d3ee" : isDemoActive ? "#c084fc" : accentColor}
            transparent
            opacity={isSelected || isDemoActive ? 0.92 : 0.65}
          />
        </mesh>
      )}

      {/* Subtle base pedestal glow line */}
      <mesh position={[0, -0.59, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[isSharedBiEncoder ? 0.88 : 0.82, isSharedBiEncoder ? 0.94 : 0.87, 32]} />
        <meshBasicMaterial
          color={accentColor}
          transparent
          opacity={isDimmed ? 0.14 : 0.28}
        />
      </mesh>

      {/* Offline-safe HTML label (no external CDN font downloads, fixed crisp screen size) */}
      <Html
        position={[0, labelY, 0]}
        center
        zIndexRange={[10, 0]}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect(node.id);
          }}
          onMouseEnter={() => onHover(node.id)}
          onMouseLeave={() => {
            if (onHoverEnd) onHoverEnd(node.id);
            else onHover(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onSelect(node.id);
            }
          }}
          aria-pressed={isSelected}
          aria-label={`Select 3D component ${node.label}`}
          className={`pointer-events-auto select-none whitespace-nowrap rounded-md border px-2 py-0.5 text-center shadow-lg backdrop-blur-sm transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
            isSelected
              ? "border-cyan-400 bg-slate-900/95 text-cyan-100"
              : isDemoActive
              ? "border-purple-400 bg-slate-900/95 text-purple-100"
              : isHovered
              ? "border-slate-400/80 bg-slate-900/90 text-white"
              : isDimmed
              ? "border-slate-800/70 bg-slate-950/75 text-slate-400"
              : "border-slate-700/80 bg-slate-950/88 text-slate-100"
          }`}
        >
          <div className="flex items-center justify-center gap-1 text-[10px] font-semibold leading-tight">
            <span
              className="h-1.5 w-1.5 rounded-full shrink-0"
              style={{ backgroundColor: accentColor }}
            />
            <span>{node.label}</span>
            {node.lane === "shared" && (
              <span className="rounded border border-purple-400/60 bg-purple-500/20 px-1 py-px text-[8px] font-bold tracking-wide text-purple-200">
                SHARED
              </span>
            )}
            {executionSource === "demo" && isDemoActive ? (
              <span className="rounded bg-purple-400 px-1 py-px text-[8.5px] font-bold text-slate-950">
                DEMO
              </span>
            ) : executionSource === "real" && isRunning ? (
              <span className="rounded bg-cyan-400 px-1 py-px text-[8.5px] font-bold text-slate-950">
                RUN
              </span>
            ) : (
              executionSource === "real" &&
              node.status &&
              STATUS_LABELS[node.status] && (
                <span
                  className="rounded px-1 py-px text-[8.5px] font-bold text-slate-950"
                  style={{ backgroundColor: statusColor ?? "#10b981" }}
                >
                  {STATUS_LABELS[node.status]}
                </span>
              )
            )}
          </div>
          {node.sublabel && (
            <div className="mt-0.5 text-[8.5px] font-normal text-slate-400 leading-tight">
              {node.sublabel}
            </div>
          )}
        </button>
      </Html>
    </group>
  );
}
