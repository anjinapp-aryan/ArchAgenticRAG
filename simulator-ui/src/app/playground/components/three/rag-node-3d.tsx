"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import type { Group, Mesh, MeshBasicMaterial } from "three";
import type {
  ArchitectureNode,
  ExecutionSource,
} from "../../visualization/types";
import { getCategoryColor, getStatusColor } from "../../visualization/plans";
import { LANE_COLORS } from "../../visualization/naive-rag-3d";
import { ADVANCED_LANE_COLORS } from "../../visualization/advanced-rag-3d";
import {
  MODULAR_MODULE_COLORS,
  type ModularModuleGroup,
} from "../../visualization/modular-rag-3d";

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
  isCompletedPlaybackNode?: boolean;
  isFailedPlaybackNode?: boolean;
  isPlaybackPlaying?: boolean;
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

const BM25_BAR_SPECS: ReadonlyArray<{
  x: number;
  z: number;
  h: number;
  accent: boolean;
}> = [
  { x: -0.46, z: -0.22, h: 0.92, accent: true },
  { x: -0.16, z: -0.22, h: 0.68, accent: true },
  { x: 0.16, z: -0.22, h: 0.5, accent: false },
  { x: 0.46, z: -0.22, h: 0.36, accent: false },
  { x: -0.46, z: 0.22, h: 0.58, accent: false },
  { x: -0.16, z: 0.22, h: 0.82, accent: true },
  { x: 0.16, z: 0.22, h: 0.42, accent: false },
  { x: 0.46, z: 0.22, h: 0.64, accent: true },
];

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
  isCompletedPlaybackNode = false,
  isFailedPlaybackNode = false,
  isPlaybackPlaying = false,
  onSelect,
  onHover,
  onHoverEnd,
}: RagNode3DProps) {
  const groupRef = useRef<Group>(null);
  const crystalRef = useRef<Group>(null);
  const ringMeshRef = useRef<Mesh>(null);
  const ringMatRef = useRef<MeshBasicMaterial>(null);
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

  const isModularNode = node.metadata?.isModularNode === true;
  const isModularDisabled = isModularNode && node.metadata?.enabled === false;
  const isModularSelectedRetriever =
    isModularNode && node.metadata?.isSelectedRetriever === true;
  const isModularExperimental =
    isModularNode && node.metadata?.experimental === true;
  const isModularOptional = isModularNode && node.metadata?.optional === true;
  const isModularConfigurable =
    isModularNode && node.metadata?.configurable === true;
  const modularGroup = isModularNode
    ? (node.metadata?.moduleGroup as ModularModuleGroup | undefined)
    : undefined;

  const isGraphStage = node.metadata?.isGraphStage === true;
  const isGraphDisabled = isGraphStage && node.metadata?.enabled === false;
  const isGraphOptional = isGraphStage && node.metadata?.optional === true;

  const isAgenticStage = node.metadata?.isAgenticStage === true;
  const isAgenticRouter = isAgenticStage && node.metadata?.isRouter === true;
  const isAgenticGuard = isAgenticStage && node.metadata?.isGuardrail === true;
  const isAgenticOptional = isAgenticStage && node.metadata?.optional === true;
  const isAgenticActionHub =
    isAgenticStage && node.metadata?.isActionHub === true;
  const isAgenticDisabled = isAgenticStage && node.metadata?.enabled === false;

  const isSharedBiEncoder =
    !isModularNode &&
    !isGraphStage &&
    !isAgenticStage &&
    node.category === "embedding" &&
    (node.id === "embedding_model" || node.lane === "shared");

  const isPassthrough =
    node.metadata?.implementedInBackend === false ||
    node.metadata?.stageKind === "passthrough";
  const isReranker = node.id === "reranker";
  const isRerankerEnabled = isReranker ? node.metadata?.enabled !== false : true;
  const isDisabledOptional =
    (isReranker && !isRerankerEnabled) ||
    isModularDisabled ||
    isGraphDisabled ||
    isAgenticDisabled;
  const isBm25Node = node.id === "bm25_retrieval";
  const isAdvancedQueryEmbed =
    node.id === "query_embedding" && node.lane === "semantic";
  const isAdvancedVectorRetrieval =
    node.id === "vector_retrieval" && node.lane === "semantic";
  const isHybridNode = node.id === "hybrid_retrieval";
  const isRrfNode = node.id === "rrf_fusion";

  const baseColor = useMemo(() => {
    if (isAgenticStage) {
      if (isAgenticDisabled) return "#64748b";
      if (node.id === "corpus_loader") return "#818cf8";
      if (node.id === "analyze" || node.id === "grade_evidence") return "#f59e0b";
      if (node.id === "direct_answer") return "#10b981";
      if (node.id === "select_strategy") return "#a855f7";
      if (node.id === "retrieve") return "#22d3ee";
      if (node.id === "rewrite_query") return "#fb923c";
      if (node.id === "loop_guard") return "#f43f5e";
      if (node.id === "generate") return "#a855f7";
      return getCategoryColor(node.category);
    }
    if (isGraphStage) {
      if (isGraphDisabled) return "#64748b";
      if (node.id === "hybrid_backfill") return "#f472b6";
      if (node.metadata?.stageGroup === "construction") {
        return node.category === "storage" ? "#a855f7" : "#818cf8";
      }
      if (node.metadata?.stageGroup === "retrieval") {
        return "#22d3ee";
      }
      if (node.id === "context_assembly") return "#38bdf8";
      if (node.id === "llm") return "#a855f7";
      if (node.id === "answer") return "#10b981";
      return getCategoryColor(node.category);
    }
    if (isModularNode) {
      if (isModularDisabled) return "#64748b";
      if (modularGroup && modularGroup in MODULAR_MODULE_COLORS) {
        return MODULAR_MODULE_COLORS[modularGroup];
      }
      return getCategoryColor(node.category);
    }
    if (isPassthrough || isDisabledOptional) {
      return ADVANCED_LANE_COLORS.passthrough;
    }
    if (isSharedBiEncoder) return LANE_COLORS.shared;
    if (node.lane === "keyword") return ADVANCED_LANE_COLORS.keyword;
    if (node.lane === "semantic") return ADVANCED_LANE_COLORS.semantic;
    if (isReranker || node.lane === "optional") {
      return ADVANCED_LANE_COLORS.optional;
    }
    if (isHybridNode || isRrfNode) return ADVANCED_LANE_COLORS.shared;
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
  }, [
    isAgenticDisabled,
    isAgenticStage,
    isDisabledOptional,
    isGraphDisabled,
    isGraphStage,
    isHybridNode,
    isModularDisabled,
    isModularNode,
    isPassthrough,
    isReranker,
    isRrfNode,
    isSharedBiEncoder,
    modularGroup,
    node.category,
    node.id,
    node.lane,
    node.metadata?.stageGroup,
  ]);

  const statusColor = useMemo(() => {
    if (executionSource !== "real" || isPassthrough) {
      return null;
    }
    if (isModularDisabled || isGraphDisabled || isAgenticDisabled) {
      if (node.status === "skipped" || node.status === "fallback") {
        return getStatusColor(node.status);
      }
      return null;
    }
    if (isDisabledOptional) {
      return null;
    }
    return isRunning ? "#22d3ee" : getStatusColor(node.status);
  }, [
    executionSource,
    isAgenticDisabled,
    isDisabledOptional,
    isGraphDisabled,
    isModularDisabled,
    isPassthrough,
    isRunning,
    node.status,
  ]);

  const isActivePlayback = isActiveStep || isDemoActive;
  const isFailedNode = isFailedPlaybackNode || node.status === "error";
  const isCompletedNode =
    isCompletedPlaybackNode && !isActivePlayback && !isFailedNode;

  const accentColor = isFailedNode
    ? "#ef4444"
    : executionSource === "demo" && isActivePlayback
    ? "#c084fc"
    : isActiveStep && executionSource === "real"
    ? statusColor ?? "#22d3ee"
    : isCompletedNode
    ? "#10b981"
    : statusColor ?? baseColor;

  const isHighlighted = isSelected || isHovered || isActiveStep || isDemoActive;
  const isMutedInactive = isPassthrough || isDisabledOptional;

  const emissiveIntensity = isSelected
    ? isMutedInactive
      ? 0.42
      : 0.92
    : isFailedNode
    ? 0.86
    : isActivePlayback
    ? isMutedInactive
      ? 0.48
      : 0.84
    : isHovered
    ? isMutedInactive
      ? 0.34
      : 0.7
    : isCompletedNode
    ? isMutedInactive
      ? 0.18
      : 0.42
    : isNeighbor
    ? isMutedInactive
      ? 0.16
      : 0.46
    : executionSource === "real" && isRunning && !isMutedInactive
    ? 0.52
    : isDimmed
    ? executionSource === "demo"
      ? 0.16
      : 0.08
    : isMutedInactive
    ? 0.11
    : 0.28;

  const bodyOpacity = isDimmed
    ? isCompletedNode
      ? 0.76
      : executionSource === "demo"
      ? 0.56
      : 0.38
    : isMutedInactive
    ? 0.58
    : 0.96;

  const baseRingOpacity =
    isFailedNode || isSelected || isActivePlayback
      ? 0.92
      : isCompletedNode
      ? 0.42
      : 0.65;

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.1);
    const t = state.clock.elapsedTime;
    const isAnimatingPlayback =
      (isPlaybackPlaying || isRunning) && !reducedMotion;

    if (groupRef.current) {
      if (reducedMotion) {
        groupRef.current.position.y = node.position3d[1];
      } else {
        const shouldFloat =
          isSelected ||
          (isActivePlayback && isAnimatingPlayback) ||
          (executionSource === "real" && !isMutedInactive && isRunning);
        const floatAmp = isSelected
          ? 0.075
          : isActivePlayback && isAnimatingPlayback
          ? 0.07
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
      const targetScale = isSelected
        ? 1.09
        : isActivePlayback
        ? 1.06
        : isHovered
        ? 1.05
        : 1.0;
      const nextScale =
        groupRef.current.scale.x +
        (targetScale - groupRef.current.scale.x) * Math.min(1, delta * 10);
      groupRef.current.scale.setScalar(nextScale);
    }

    if (ringMeshRef.current && ringMatRef.current) {
      if (isActivePlayback && isAnimatingPlayback) {
        const pulse = Math.sin(t * 3.2);
        ringMeshRef.current.scale.setScalar(1 + 0.055 * pulse);
        ringMatRef.current.opacity = 0.72 + 0.22 * pulse;
      } else {
        ringMeshRef.current.scale.setScalar(1);
        ringMatRef.current.opacity = baseRingOpacity;
      }
    }

    if (crystalRef.current && !reducedMotion) {
      const isPlaybackPaused =
        executionSource !== "static" && !isPlaybackPlaying && !isRunning;
      const spinSpeed = isPlaybackPaused
        ? 0
        : isSelected || isActivePlayback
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
    // Agentic RAG specialized stage geometries (Naive/Advanced/Modular/Graph remain untouched).
    if (isAgenticStage) {
      if (isAgenticGuard) {
        return (
          <group>
            {/* Guardrail core */}
            <mesh castShadow receiveShadow>
              <cylinderGeometry args={[0.72, 0.78, 0.66, 8]} />
              <meshStandardMaterial
                color="#230e17"
                metalness={0.56}
                roughness={0.28}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            {/* Shield frame plates (front & back) */}
            {[0.66, -0.66].map((shieldZ) => (
              <group key={shieldZ} position={[0, 0.04, shieldZ]}>
                <mesh castShadow>
                  <boxGeometry args={[0.92, 0.78, 0.08]} />
                  <meshStandardMaterial
                    color="#1a0b12"
                    metalness={0.52}
                    roughness={0.3}
                    transparent={isDimmed}
                    opacity={bodyOpacity}
                  />
                </mesh>
                <mesh position={[0, 0.36, 0]}>
                  <boxGeometry args={[0.96, 0.06, 0.1]} />
                  <meshStandardMaterial
                    color={accentColor}
                    emissive={accentColor}
                    emissiveIntensity={Math.max(0.35, emissiveIntensity)}
                  />
                </mesh>
                <mesh position={[0, -0.36, 0]}>
                  <boxGeometry args={[0.74, 0.06, 0.1]} />
                  <meshStandardMaterial
                    color={accentColor}
                    emissive={accentColor}
                    emissiveIntensity={Math.max(0.28, emissiveIntensity * 0.85)}
                  />
                </mesh>
              </group>
            ))}
            {/* Outer perimeter shield collar */}
            <mesh position={[0, 0.36, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.78, 0.04, 10, 32]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={Math.max(0.38, emissiveIntensity)}
              />
            </mesh>
          </group>
        );
      }

      if (node.id === "rewrite_query") {
        return (
          <group>
            {/* Refiner core */}
            <mesh castShadow receiveShadow>
              <boxGeometry args={[1.36, 0.64, 0.98]} />
              <meshStandardMaterial
                color="#231409"
                metalness={0.5}
                roughness={0.32}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh position={[0, 0.34, 0]}>
              <boxGeometry args={[1.4, 0.055, 1.02]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={Math.max(0.35, emissiveIntensity)}
              />
            </mesh>
            {/* Tilted bounded retry loop ring */}
            <mesh position={[0, 0.05, 0]} rotation={[Math.PI / 2.6, 0.25, 0]}>
              <torusGeometry args={[0.94, 0.042, 12, 40]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={Math.max(0.42, emissiveIntensity)}
                roughness={0.2}
              />
            </mesh>
          </group>
        );
      }

      if (isAgenticRouter) {
        return (
          <group>
            {/* Rotated diamond router plinth */}
            <mesh castShadow receiveShadow rotation={[0, Math.PI / 4, 0]}>
              <boxGeometry args={[1.14, 0.68, 1.14]} />
              <meshStandardMaterial
                color="#1f1708"
                metalness={0.52}
                roughness={0.28}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh position={[0, 0.37, 0]} rotation={[0, Math.PI / 4, 0]}>
              <boxGeometry args={[1.18, 0.06, 1.18]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={Math.max(0.36, emissiveIntensity)}
              />
            </mesh>
            {/* Elevated rotating diamond/octahedron router accent */}
            <group ref={crystalRef} position={[0, 0.78, 0]}>
              <mesh>
                <octahedronGeometry args={[0.26, 0]} />
                <meshStandardMaterial
                  color={accentColor}
                  emissive={accentColor}
                  emissiveIntensity={Math.max(0.45, emissiveIntensity)}
                  metalness={0.35}
                  roughness={0.18}
                />
              </mesh>
              <mesh>
                <octahedronGeometry args={[0.35, 0]} />
                <meshBasicMaterial
                  color={accentColor}
                  wireframe
                  transparent
                  opacity={isDimmed ? 0.2 : 0.48}
                />
              </mesh>
            </group>
          </group>
        );
      }

      if (isAgenticActionHub) {
        return (
          <group>
            {/* Strategy selector hub */}
            <mesh castShadow receiveShadow>
              <cylinderGeometry args={[0.74, 0.8, 0.68, 6]} />
              <meshStandardMaterial
                color="#170f2e"
                metalness={0.54}
                roughness={0.28}
                transparent={isDimmed}
                opacity={bodyOpacity}
              />
            </mesh>
            <mesh position={[0, 0.36, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.76, 0.04, 10, 32]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={Math.max(0.38, emissiveIntensity)}
              />
            </mesh>
            {/* 3 fixed strategy action indicator bars (dense | mmr | hybrid_rrf) */}
            {[-0.28, 0, 0.28].map((barX, idx) => (
              <mesh key={idx} position={[barX, 0.04, 0.72]}>
                <boxGeometry args={[0.14, 0.44, 0.08]} />
                <meshStandardMaterial
                  color={accentColor}
                  emissive={accentColor}
                  emissiveIntensity={Math.max(0.32, emissiveIntensity * 0.9)}
                />
              </mesh>
            ))}
          </group>
        );
      }
    }

    // Advanced RAG specialized geometries (Naive RAG nodes continue straight into the switch below).
    if (isPassthrough) {
      return (
        <group>
          {/* Translucent hollow core signaling unmodified pass-through */}
          <mesh>
            <boxGeometry args={[1.34, 0.56, 0.96]} />
            <meshStandardMaterial
              color="#1e293b"
              metalness={0.25}
              roughness={0.6}
              transparent
              opacity={isDimmed ? 0.1 : 0.2}
              depthWrite={false}
            />
          </mesh>
          {/* Outer slate wireframe bezel */}
          <mesh>
            <boxGeometry args={[1.4, 0.62, 1.02]} />
            <meshBasicMaterial
              color={accentColor}
              wireframe
              transparent
              opacity={isSelected || isHovered || isDemoActive ? 0.85 : isDimmed ? 0.25 : 0.58}
            />
          </mesh>
          {/* Subtle top/bottom bezel rails */}
          {[-0.31, 0.31].map((railY) => (
            <mesh key={railY} position={[0, railY, 0]}>
              <boxGeometry args={[1.44, 0.03, 1.06]} />
              <meshStandardMaterial
                color="#334155"
                emissive={accentColor}
                emissiveIntensity={emissiveIntensity * 0.6}
                transparent
                opacity={isDimmed ? 0.28 : 0.65}
              />
            </mesh>
          ))}
          {/* Horizontal straight-through conduit bar */}
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.045, 0.045, 1.56, 12]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={emissiveIntensity * 0.7}
              transparent
              opacity={isDimmed ? 0.3 : 0.7}
            />
          </mesh>
        </group>
      );
    }

    if (isBm25Node) {
      return (
        <group>
          {/* Dark amber-rimmed base plinth */}
          <mesh castShadow receiveShadow position={[0, -0.32, 0]}>
            <boxGeometry args={[1.46, 0.18, 1.06]} />
            <meshStandardMaterial
              color="#1c1306"
              metalness={0.58}
              roughness={0.32}
              transparent={isDimmed}
              opacity={bodyOpacity}
            />
          </mesh>
          <mesh position={[0, -0.22, 0]}>
            <boxGeometry args={[1.48, 0.032, 1.08]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={Math.max(0.24, emissiveIntensity * 0.8)}
            />
          </mesh>
          {/* Lexical token-matrix / ranked bar-chart pillar cluster */}
          {BM25_BAR_SPECS.map((bar, idx) => (
            <group key={idx} position={[bar.x, -0.21 + bar.h / 2, bar.z]}>
              <mesh castShadow receiveShadow>
                <boxGeometry args={[0.19, bar.h, 0.22]} />
                <meshStandardMaterial
                  color={bar.accent ? "#2e1d06" : "#1f1508"}
                  emissive={accentColor}
                  emissiveIntensity={bar.accent ? emissiveIntensity * 0.95 : emissiveIntensity * 0.42}
                  metalness={0.45}
                  roughness={0.28}
                  transparent={isDimmed}
                  opacity={bodyOpacity}
                />
              </mesh>
              <mesh position={[0, bar.h / 2 + 0.018, 0]}>
                <boxGeometry args={[0.2, 0.032, 0.23]} />
                <meshStandardMaterial
                  color={accentColor}
                  emissive={accentColor}
                  emissiveIntensity={bar.accent ? Math.max(0.4, emissiveIntensity * 1.05) : emissiveIntensity * 0.55}
                />
              </mesh>
            </group>
          ))}
        </group>
      );
    }

    if (isAdvancedQueryEmbed) {
      return (
        <group>
          {/* Single-purpose dense query bi-encoder cylinder */}
          <mesh castShadow receiveShadow>
            <cylinderGeometry args={[0.58, 0.62, 0.68, 28]} />
            <meshStandardMaterial
              color="#0b1726"
              metalness={0.58}
              roughness={0.28}
              transparent={isDimmed}
              opacity={bodyOpacity}
            />
          </mesh>
          {/* Primary sky encoding ring */}
          <mesh position={[0, 0.06, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.68, 0.042, 12, 36]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={Math.max(0.35, emissiveIntensity)}
              roughness={0.2}
            />
          </mesh>
          {/* Subtle upper violet-sky bevel collar */}
          <mesh position={[0, 0.36, 0]}>
            <cylinderGeometry args={[0.48, 0.56, 0.06, 24]} />
            <meshStandardMaterial
              color="#1e1b4b"
              metalness={0.55}
              roughness={0.26}
              transparent={isDimmed}
              opacity={bodyOpacity}
            />
          </mesh>
          <mesh position={[0, 0.4, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.46, 0.025, 10, 28]} />
            <meshStandardMaterial
              color="#818cf8"
              emissive="#818cf8"
              emissiveIntensity={isDimmed ? 0.1 : emissiveIntensity * 0.72}
            />
          </mesh>
          {/* Inner vector pulse bead */}
          <mesh position={[0, 0.54, 0]}>
            <octahedronGeometry args={[0.14, 0]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={Math.max(0.38, emissiveIntensity)}
            />
          </mesh>
        </group>
      );
    }

    if (isAdvancedVectorRetrieval) {
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, -0.1, 0]}>
            <cylinderGeometry args={[0.62, 0.72, 0.56, 28]} />
            <meshStandardMaterial
              color="#081b2a"
              metalness={0.56}
              roughness={0.28}
              transparent={isDimmed}
              opacity={bodyOpacity}
            />
          </mesh>
          <mesh position={[0, 0.14, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.82, 0.044, 12, 40]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={Math.max(0.35, emissiveIntensity)}
              roughness={0.2}
            />
          </mesh>
          <mesh position={[0, 0.34, 0]}>
            <cylinderGeometry args={[0.25, 0.33, 0.36, 16]} />
            <meshStandardMaterial
              color="#0d2f47"
              emissive={accentColor}
              emissiveIntensity={emissiveIntensity * 0.48}
              metalness={0.5}
              roughness={0.22}
              transparent={isDimmed}
              opacity={bodyOpacity}
            />
          </mesh>
          <mesh position={[0, 0.54, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.27, 0.028, 10, 28]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={emissiveIntensity}
            />
          </mesh>
        </group>
      );
    }

    if (isHybridNode) {
      return (
        <group>
          {/* Main violet convergence chamber */}
          <mesh castShadow receiveShadow>
            <boxGeometry args={[1.38, 0.68, 1.06]} />
            <meshStandardMaterial
              color="#150f29"
              metalness={0.56}
              roughness={0.28}
              transparent={isDimmed}
              opacity={bodyOpacity}
            />
          </mesh>
          <mesh position={[0, 0.36, 0]}>
            <boxGeometry args={[1.42, 0.055, 1.1]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={Math.max(0.34, emissiveIntensity)}
            />
          </mesh>
          {/* Back intake tab (-z) — BM25 Keyword Lane A */}
          <mesh castShadow position={[0, 0.0, -0.62]}>
            <boxGeometry args={[0.66, 0.36, 0.24]} />
            <meshStandardMaterial
              color="#2b1b06"
              emissive={ADVANCED_LANE_COLORS.keyword}
              emissiveIntensity={isDimmed ? 0.12 : Math.max(0.32, emissiveIntensity * 0.85)}
              metalness={0.48}
              roughness={0.28}
            />
          </mesh>
          <mesh position={[0, 0.2, -0.62]}>
            <boxGeometry args={[0.68, 0.04, 0.26]} />
            <meshStandardMaterial
              color={ADVANCED_LANE_COLORS.keyword}
              emissive={ADVANCED_LANE_COLORS.keyword}
              emissiveIntensity={isDimmed ? 0.12 : 0.65}
            />
          </mesh>
          {/* Front intake tab (+z) — Dense Vector Lane B */}
          <mesh castShadow position={[0, 0.0, 0.62]}>
            <boxGeometry args={[0.66, 0.36, 0.24]} />
            <meshStandardMaterial
              color="#072233"
              emissive={ADVANCED_LANE_COLORS.semantic}
              emissiveIntensity={isDimmed ? 0.12 : Math.max(0.32, emissiveIntensity * 0.85)}
              metalness={0.48}
              roughness={0.28}
            />
          </mesh>
          <mesh position={[0, 0.2, 0.62]}>
            <boxGeometry args={[0.68, 0.04, 0.26]} />
            <meshStandardMaterial
              color={ADVANCED_LANE_COLORS.semantic}
              emissive={ADVANCED_LANE_COLORS.semantic}
              emissiveIntensity={isDimmed ? 0.12 : 0.65}
            />
          </mesh>
          {/* Center fusion ridge */}
          <mesh position={[0, 0.42, 0]}>
            <boxGeometry args={[0.88, 0.08, 0.14]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={Math.max(0.38, emissiveIntensity)}
            />
          </mesh>
        </group>
      );
    }

    if (isRrfNode) {
      return (
        <group>
          {/* Tapered RRF funnel pedestal */}
          <mesh castShadow receiveShadow position={[0, -0.34, 0]}>
            <cylinderGeometry args={[0.4, 0.56, 0.16, 8]} />
            <meshStandardMaterial
              color="#140d28"
              metalness={0.6}
              roughness={0.26}
              transparent={isDimmed}
              opacity={bodyOpacity}
            />
          </mesh>
          {/* Three stacked tapered frustum rings forming a rank-fusion funnel */}
          {[
            { y: -0.16, topR: 0.54, botR: 0.42, ringR: 0.55, color: accentColor },
            { y: 0.06, topR: 0.68, botR: 0.54, ringR: 0.69, color: accentColor },
            { y: 0.28, topR: 0.84, botR: 0.68, ringR: 0.85, color: accentColor },
          ].map((tier, idx) => (
            <group key={idx} position={[0, tier.y, 0]}>
              <mesh castShadow receiveShadow>
                <cylinderGeometry args={[tier.topR, tier.botR, 0.15, 8]} />
                <meshStandardMaterial
                  color={idx === 2 ? "#211442" : "#181031"}
                  metalness={0.54}
                  roughness={0.26}
                  transparent={isDimmed}
                  opacity={bodyOpacity}
                />
              </mesh>
              <mesh position={[0, 0.075, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[tier.ringR, 0.032, 10, 32]} />
                <meshStandardMaterial
                  color={tier.color}
                  emissive={tier.color}
                  emissiveIntensity={Math.max(0.32, emissiveIntensity * (0.75 + idx * 0.15))}
                  roughness={0.2}
                />
              </mesh>
            </group>
          ))}
          {/* Rotating violet lattice crown */}
          <group ref={crystalRef} position={[0, 0.72, 0]}>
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
              <torusGeometry args={[0.36, 0.022, 8, 28]} />
              <meshStandardMaterial
                color={accentColor}
                emissive={accentColor}
                emissiveIntensity={isDimmed ? 0.12 : 0.65}
              />
            </mesh>
          </group>
        </group>
      );
    }

    if (isReranker) {
      const barColor = isRerankerEnabled
        ? ADVANCED_LANE_COLORS.optional
        : "#475569";
      const housingColor = isRerankerEnabled ? "#211020" : "#101622";
      const trimColor = isRerankerEnabled ? "#f59e0b" : "#475569";
      return (
        <group>
          {/* Cross-encoder gate housing */}
          <mesh castShadow receiveShadow>
            <boxGeometry args={[1.38, 0.64, 0.94]} />
            <meshStandardMaterial
              color={housingColor}
              metalness={isRerankerEnabled ? 0.5 : 0.35}
              roughness={isRerankerEnabled ? 0.3 : 0.52}
              transparent={isDimmed || !isRerankerEnabled}
              opacity={bodyOpacity}
            />
          </mesh>
          {/* Top accent bar */}
          <mesh position={[0, 0.34, 0]}>
            <boxGeometry args={[1.42, 0.052, 0.98]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={emissiveIntensity}
              transparent={!isRerankerEnabled}
              opacity={isRerankerEnabled ? 1 : 0.55}
            />
          </mesh>
          {/* Dual crossed bars (front & back faces) representing joint (query × doc) scoring */}
          {[0.485, -0.485].map((faceZ) => (
            <group key={faceZ} position={[0, 0, faceZ]}>
              <mesh rotation={[0, 0, Math.PI / 5]}>
                <boxGeometry args={[1.18, 0.075, 0.04]} />
                <meshStandardMaterial
                  color={barColor}
                  emissive={barColor}
                  emissiveIntensity={isRerankerEnabled ? Math.max(0.32, emissiveIntensity * 0.95) : 0.08}
                  transparent={!isRerankerEnabled}
                  opacity={isRerankerEnabled ? 0.95 : 0.5}
                />
              </mesh>
              <mesh rotation={[0, 0, -Math.PI / 5]}>
                <boxGeometry args={[1.18, 0.075, 0.04]} />
                <meshStandardMaterial
                  color={trimColor}
                  emissive={trimColor}
                  emissiveIntensity={isRerankerEnabled ? Math.max(0.26, emissiveIntensity * 0.72) : 0.06}
                  transparent={!isRerankerEnabled}
                  opacity={isRerankerEnabled ? 0.9 : 0.45}
                />
              </mesh>
            </group>
          ))}
        </group>
      );
    }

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
        if (node.id === "chunking" || node.id === "document_chunker") {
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
        if (node.id === "prompt_context" || node.id === "context_builder") {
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
      : isRrfNode
      ? 1.36
      : node.category === "storage"
      ? 1.2
      : isBm25Node
      ? 1.18
      : node.category === "output"
      ? 1.12
      : isReranker
      ? 1.08
      : 1.04;

  const isAdvancedSpineOrLane =
    node.lane === "keyword" ||
    node.lane === "semantic" ||
    node.lane === "optional" ||
    node.id === "hybrid_retrieval" ||
    node.id === "rrf_fusion" ||
    node.id === "context_assembly" ||
    ((node.id === "user_query" || node.id === "llm" || node.id === "answer") &&
      node.position3d[2] === 0);

  const ADVANCED_LABEL_Y: Record<string, number> = {
    user_query: 1.12,
    query_transform: -0.94,
    bm25_retrieval: 1.24,
    query_embedding: -0.94,
    vector_retrieval: 1.12,
    hybrid_retrieval: 1.26,
    rrf_fusion: -0.98,
    reranker: 1.24,
    context_assembly: -0.96,
    llm: 1.62,
    answer: -0.96,
  };

  const MODULAR_LABEL_Y: Record<string, number> = {
    corpus_loader: 1.04,
    document_chunker: -0.78,
    embedding_model: 1.18,
    vector_store: -0.78,
    user_query: -0.78,
    query_transform: 1.08,
    dense_retriever: 1.15,
    mmr_retriever: 1.0,
    hybrid_retriever: -0.82,
    reranker: 1.12,
    context_builder: -0.86,
    llm: 1.48,
    answer: -0.82,
  };

  const GRAPH_LABEL_Y: Record<string, number> = {
    corpus_loader: 1.04,
    kg_extractor: -0.82,
    kg_store: 1.24,
    user_query: -0.82,
    entity_matcher: 1.06,
    bfs_traversal: -0.88,
    hybrid_backfill: -0.84,
    context_assembly: 1.08,
    llm: 1.48,
    answer: -0.84,
  };

  const AGENTIC_LABEL_Y: Record<string, number> = {
    corpus_loader: -0.84,
    analyze: 1.48,
    direct_answer: -0.84,
    select_strategy: 1.32,
    retrieve: 1.24,
    grade_evidence: 1.48,
    rewrite_query: 1.26,
    loop_guard: -0.86,
    generate: -0.82,
  };

  const isAdvancedLabelNode =
    !isModularNode &&
    !isGraphStage &&
    !isAgenticStage &&
    isAdvancedSpineOrLane &&
    node.id in ADVANCED_LABEL_Y;
  const effectiveLabelY =
    isAgenticStage && node.id in AGENTIC_LABEL_Y
      ? AGENTIC_LABEL_Y[node.id]
      : isGraphStage && node.id in GRAPH_LABEL_Y
      ? GRAPH_LABEL_Y[node.id]
      : isModularNode && node.id in MODULAR_LABEL_Y
      ? MODULAR_LABEL_Y[node.id]
      : isAdvancedLabelNode
      ? ADVANCED_LABEL_Y[node.id]
      : labelY;

  const isCompactLabel =
    isAdvancedLabelNode || isModularNode || isGraphStage || isAgenticStage;
  const showInputPort =
    isModularNode &&
    node.id !== "corpus_loader" &&
    node.id !== "user_query";
  const showOutputPort = isModularNode && node.id !== "answer";
  const portOffsetX =
    node.category === "storage" || node.category === "retrieval"
      ? 0.8
      : node.category === "ai"
      ? 0.78
      : 0.76;

  // Modular badges capped strictly at 2 pills per node for readability.
  const modularBadges: Array<{
    text: string;
    className: string;
    style?: { backgroundColor: string };
  }> = [];
  if (isModularNode) {
    if (executionSource === "demo" && isDemoActive) {
      modularBadges.push({
        text: "DEMO",
        className: "rounded bg-purple-400 px-1 py-px text-[11px] font-bold text-slate-950",
      });
    } else if (executionSource === "real" && isRunning && !isModularDisabled) {
      modularBadges.push({
        text: "RUN",
        className: "rounded bg-cyan-400 px-1 py-px text-[11px] font-bold text-slate-950",
      });
    } else if (
      executionSource === "real" &&
      node.status &&
      STATUS_LABELS[node.status] &&
      (!isModularDisabled ||
        node.status === "skipped" ||
        node.status === "fallback")
    ) {
      modularBadges.push({
        text: STATUS_LABELS[node.status],
        className: "rounded px-1 py-px text-[11px] font-bold text-slate-950",
        style: { backgroundColor: statusColor ?? "#10b981" },
      });
    } else if (isModularDisabled) {
      modularBadges.push({
        text: "OFF",
        className:
          "rounded border border-slate-500/60 bg-slate-800/90 px-1 py-px text-[11px] font-bold tracking-wide text-slate-300",
      });
    }

    if (modularBadges.length < 2) {
      if (isModularSelectedRetriever) {
        modularBadges.push({
          text: "ACTIVE",
          className:
            "rounded border border-sky-400/70 bg-sky-500/25 px-1 py-px text-[11px] font-bold tracking-wide text-sky-200",
        });
      } else if (isModularExperimental) {
        modularBadges.push({
          text: "EXP",
          className:
            "rounded border border-pink-400/65 bg-pink-500/20 px-1 py-px text-[11px] font-bold tracking-wide text-pink-200",
        });
      } else if (isModularOptional && !isModularDisabled) {
        modularBadges.push({
          text: "OPT",
          className:
            "rounded border border-violet-400/60 bg-violet-500/20 px-1 py-px text-[11px] font-bold tracking-wide text-violet-200",
        });
      } else if (isModularConfigurable && !isModularDisabled) {
        modularBadges.push({
          text: "CFG",
          className:
            "rounded border border-cyan-400/55 bg-cyan-500/15 px-1 py-px text-[11px] font-bold tracking-wide text-cyan-200",
        });
      }
    }
  }

  return (
    <group
      ref={groupRef}
      position={[node.position3d[0], node.position3d[1], node.position3d[2]]}
      onClick={handleClick}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
    >
      {renderShape()}

      {/* Pluggable module input/output port nubs for Modular RAG nodes */}
      {showInputPort && (
        <mesh position={[-portOffsetX, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.085, 0.085, 0.14, 14]} />
          <meshStandardMaterial
            color={isModularDisabled ? "#334155" : accentColor}
            emissive={isModularDisabled ? "#334155" : accentColor}
            emissiveIntensity={isModularDisabled ? 0.08 : Math.max(0.28, emissiveIntensity * 0.78)}
            metalness={0.5}
            roughness={0.28}
            transparent={isDimmed || isModularDisabled}
            opacity={isModularDisabled ? 0.5 : bodyOpacity}
          />
        </mesh>
      )}
      {showOutputPort && (
        <mesh position={[portOffsetX, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.085, 0.085, 0.14, 14]} />
          <meshStandardMaterial
            color={isModularDisabled ? "#334155" : accentColor}
            emissive={isModularDisabled ? "#334155" : accentColor}
            emissiveIntensity={isModularDisabled ? 0.08 : Math.max(0.28, emissiveIntensity * 0.78)}
            metalness={0.5}
            roughness={0.28}
            transparent={isDimmed || isModularDisabled}
            opacity={isModularDisabled ? 0.5 : bodyOpacity}
          />
        </mesh>
      )}

      {/* Selection, active playback, failed, completed & hover floor indicator ring */}
      {(isHighlighted || isFailedNode || isCompletedNode) && (
        <mesh
          ref={ringMeshRef}
          position={[0, -0.58, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry
            args={[
              isSharedBiEncoder ? 1.06 : 0.96,
              isSelected || isActivePlayback || isFailedNode
                ? isSharedBiEncoder
                  ? 1.26
                  : 1.16
                : isSharedBiEncoder
                ? 1.18
                : 1.08,
              40,
            ]}
          />
          <meshBasicMaterial
            ref={ringMatRef}
            color={
              isFailedNode
                ? "#ef4444"
                : isSelected
                ? "#22d3ee"
                : isDemoActive || (executionSource === "demo" && isActiveStep)
                ? "#c084fc"
                : isActiveStep
                ? "#22d3ee"
                : isCompletedNode
                ? "#10b981"
                : accentColor
            }
            transparent
            opacity={baseRingOpacity}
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

      {/* Optional stage dashed floor halo for Agentic conditional branches */}
      {isAgenticOptional && (
        <group position={[0, -0.57, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          {Array.from({ length: 12 }).map((_, idx) => {
            const thetaStart = (idx / 12) * Math.PI * 2;
            const thetaLength = ((Math.PI * 2) / 12) * 0.56;
            return (
              <mesh key={idx} raycast={() => {}}>
                <ringGeometry
                  args={[0.98, 1.04, 4, 1, thetaStart, thetaLength]}
                />
                <meshBasicMaterial
                  color={accentColor}
                  transparent
                  opacity={isDimmed ? 0.18 : 0.5}
                />
              </mesh>
            );
          })}
        </group>
      )}

      {/* Offline-safe HTML label (no external CDN font downloads, fixed crisp screen size) */}
      <Html
        position={[0, effectiveLabelY, 0]}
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
          className={`pointer-events-auto select-none whitespace-nowrap rounded-md border text-center shadow-lg backdrop-blur-sm transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
            isCompactLabel ? "px-1.5 py-0.5" : "px-2 py-0.5"
          } ${
            isFailedNode
              ? "border-red-400 bg-red-950/90 text-red-100"
              : isSelected
              ? "border-cyan-400 bg-slate-900/95 text-cyan-100"
              : isDemoActive || (executionSource === "demo" && isActiveStep)
              ? "border-purple-400 bg-slate-900/95 text-purple-100"
              : isActiveStep
              ? "border-cyan-400 bg-slate-900/95 text-cyan-100"
              : isCompletedNode
              ? "border-emerald-500/70 bg-slate-900/90 text-emerald-100"
              : isHovered
              ? "border-slate-400/80 bg-slate-900/90 text-white"
              : isDimmed
              ? "border-slate-800/70 bg-slate-950/75 text-slate-400"
              : "border-slate-700/80 bg-slate-950/88 text-slate-100"
          }`}
        >
          <div
            className={`flex items-center justify-center gap-1 font-semibold leading-tight ${
              isCompactLabel ? "text-[11px]" : "text-[11px]"
            }`}
          >
            <span
              className="h-1.5 w-1.5 rounded-full shrink-0"
              style={{ backgroundColor: accentColor }}
            />
            <span>{node.label}</span>
            {isModularNode ? (
              modularBadges.map((badge, idx) => (
                <span
                  key={`${badge.text}-${idx}`}
                  className={badge.className}
                  style={badge.style}
                >
                  {badge.text}
                </span>
              ))
            ) : (
              <>
                {isSharedBiEncoder && (
                  <span className="rounded border border-purple-400/60 bg-purple-500/20 px-1 py-px text-[11px] font-bold tracking-wide text-purple-200">
                    SHARED
                  </span>
                )}
                {isPassthrough && (
                  <span className="rounded border border-slate-500/60 bg-slate-800/90 px-1 py-px text-[11px] font-bold tracking-wide text-slate-300">
                    PASS-THRU
                  </span>
                )}
                {isReranker && (
                  <span
                    className={`rounded border px-1 py-px text-[11px] font-bold tracking-wide ${
                      isRerankerEnabled
                        ? "border-pink-400/60 bg-pink-500/20 text-pink-200"
                        : "border-slate-500/60 bg-slate-800/90 text-slate-300"
                    }`}
                  >
                    {isRerankerEnabled ? "EXP" : "OFF"}
                  </span>
                )}
                {isGraphStage && isGraphDisabled && (
                  <span className="rounded border border-slate-500/60 bg-slate-800/90 px-1 py-px text-[11px] font-bold tracking-wide text-slate-300">
                    OFF
                  </span>
                )}
                {isGraphStage && isGraphOptional && !isGraphDisabled && (
                  <span className="rounded border border-violet-400/60 bg-violet-500/20 px-1 py-px text-[11px] font-bold tracking-wide text-violet-200">
                    OPT
                  </span>
                )}
                {isAgenticStage && isAgenticGuard && (
                  <span className="rounded border border-rose-400/65 bg-rose-500/20 px-1 py-px text-[11px] font-bold tracking-wide text-rose-200">
                    GUARD
                  </span>
                )}
                {isAgenticStage && !isAgenticGuard && isAgenticRouter && (
                  <span className="rounded border border-amber-400/65 bg-amber-500/20 px-1 py-px text-[11px] font-bold tracking-wide text-amber-200">
                    ROUTER
                  </span>
                )}
                {isAgenticStage &&
                  !isAgenticGuard &&
                  !isAgenticRouter &&
                  isAgenticOptional && (
                    <span className="rounded border border-violet-400/60 bg-violet-500/20 px-1 py-px text-[11px] font-bold tracking-wide text-violet-200">
                      OPTIONAL
                    </span>
                  )}
                {executionSource === "demo" && isDemoActive ? (
                  <span className="rounded bg-purple-400 px-1 py-px text-[11px] font-bold text-slate-950">
                    DEMO
                  </span>
                ) : !isPassthrough &&
                  !isDisabledOptional &&
                  executionSource === "real" &&
                  isRunning ? (
                  <span className="rounded bg-cyan-400 px-1 py-px text-[11px] font-bold text-slate-950">
                    RUN
                  </span>
                ) : (
                  !isPassthrough &&
                  !isDisabledOptional &&
                  executionSource === "real" &&
                  node.status &&
                  STATUS_LABELS[node.status] && (
                    <span
                      className="rounded px-1 py-px text-[11px] font-bold text-slate-950"
                      style={{ backgroundColor: statusColor ?? "#10b981" }}
                    >
                      {STATUS_LABELS[node.status]}
                    </span>
                  )
                )}
              </>
            )}
          </div>
          {/* Details only for the node in focus; on every node they cover each other. */}
          {node.sublabel && (isSelected || isHovered || isActiveStep) && (
            <div className="mt-0.5 text-[11px] font-normal text-slate-400 leading-tight">
              {node.sublabel}
            </div>
          )}
        </button>
      </Html>
    </group>
  );
}
