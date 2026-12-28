"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { Mesh, Quaternion, Vector3 } from "three";
import type { GraphEdge, GraphNode, GraphPayload } from "../../types";
import type {
  ExecutionSource,
  GraphFilterState,
  GraphSelection,
  Vec3,
} from "../../visualization/types";
import {
  colorForGraphEntityType,
  computeDeterministicGraphLayout3d,
  filterGraphElements,
  getGraphEdgeKey,
  GRAPH_KG_ARENA_CENTER,
  type GraphDemoPhase,
} from "../../visualization/graph-rag-3d";

export interface GraphRagKnowledgeGraph3dProps {
  graph: GraphPayload | null;
  executionSource: ExecutionSource;
  isRunning: boolean;
  demoGraphPhase?: GraphDemoPhase;
  selection: GraphSelection | null;
  hoveredEntityId: string | null;
  filters: GraphFilterState;
  onSelectEntity: (id: string) => void;
  onSelectEdge: (key: string) => void;
  onHoverEntity: (id: string | null) => void;
}

const UP = new Vector3(0, 1, 0);

function truncateLabel(label: string, maxLen = 20): string {
  return label.length > maxLen ? `${label.slice(0, maxLen - 1)}…` : label;
}

interface EntityGeometryProps {
  entityType: string;
  size: number;
}

function EntityCategoryGeometry({ entityType, size }: EntityGeometryProps) {
  const upper = entityType.trim().toUpperCase();
  if (upper === "DOCUMENT") {
    return <boxGeometry args={[size * 1.38, size * 0.78, size * 1.06]} />;
  }
  if (upper === "FILE") {
    return <boxGeometry args={[size * 1.12, size * 1.08, size * 0.86]} />;
  }
  if (upper === "SPEC") {
    return <octahedronGeometry args={[size * 0.8, 0]} />;
  }
  if (upper === "SYMBOL") {
    return <icosahedronGeometry args={[size * 0.76, 0]} />;
  }
  return <sphereGeometry args={[size * 0.7, 20, 16]} />;
}

interface GraphEntityMeshProps {
  node: GraphNode;
  position: Vec3;
  isSelected: boolean;
  isHovered: boolean;
  isNeighbor: boolean;
  isDimmed: boolean;
  showSeedGlow: boolean;
  showTraversedHighlight: boolean;
  showLabel: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}

function GraphEntityMesh({
  node,
  position,
  isSelected,
  isHovered,
  isNeighbor,
  isDimmed,
  showSeedGlow,
  showTraversedHighlight,
  showLabel,
  onSelect,
  onHover,
}: GraphEntityMeshProps) {
  const typeColor = colorForGraphEntityType(node.type);
  const baseSize = showSeedGlow
    ? 0.42
    : showTraversedHighlight
    ? 0.34
    : 0.27;
  const scale = isSelected
    ? 1.18
    : isHovered
    ? 1.12
    : isNeighbor
    ? 1.05
    : 1.0;

  const opacity = isDimmed ? 0.26 : showTraversedHighlight || showSeedGlow ? 0.96 : 0.74;
  const emissiveColor = isSelected
    ? "#22d3ee"
    : showSeedGlow
    ? "#10b981"
    : showTraversedHighlight
    ? "#38bdf8"
    : typeColor;
  const emissiveIntensity = isSelected
    ? 0.95
    : isHovered
    ? 0.78
    : showSeedGlow
    ? 0.72
    : showTraversedHighlight
    ? 0.45
    : isDimmed
    ? 0.08
    : 0.24;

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

  return (
    <group position={position}>
      <mesh
        scale={scale}
        castShadow
        receiveShadow
        onClick={handleClick}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
      >
        <EntityCategoryGeometry entityType={node.type} size={baseSize} />
        <meshStandardMaterial
          color={typeColor}
          emissive={emissiveColor}
          emissiveIntensity={emissiveIntensity}
          roughness={0.32}
          metalness={0.28}
          transparent={opacity < 1}
          opacity={opacity}
        />
      </mesh>

      {/* Outer halo ring for matched query seed entities */}
      {showSeedGlow && !isDimmed && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
          <ringGeometry args={[baseSize * 1.15, baseSize * 1.38, 32]} />
          <meshBasicMaterial
            color="#10b981"
            transparent
            opacity={0.78}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Sky highlight ring for traversed k-hop neighbors */}
      {showTraversedHighlight && !showSeedGlow && !isDimmed && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
          <ringGeometry args={[baseSize * 1.06, baseSize * 1.24, 28]} />
          <meshBasicMaterial
            color="#38bdf8"
            transparent
            opacity={0.55}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Bright cyan selection ring */}
      {isSelected && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
          <ringGeometry args={[baseSize * 1.44, baseSize * 1.66, 36]} />
          <meshBasicMaterial
            color="#22d3ee"
            transparent
            opacity={0.92}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Smart LOD label */}
      {showLabel && (
        <Html
          position={[0, baseSize * 1.25 + 0.16, 0]}
          center
          zIndexRange={[4, 0]}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(node.id);
            }}
            onMouseEnter={() => onHover(node.id)}
            onMouseLeave={() => onHover(null)}
            aria-pressed={isSelected}
            aria-label={`Select graph entity ${node.label}`}
            className={`pointer-events-auto min-h-6 min-w-6 select-none whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium shadow-sm backdrop-blur-sm transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
              isSelected
                ? "border border-cyan-400/80 bg-slate-950/90 text-cyan-200 font-semibold"
                : showSeedGlow
                ? "border border-emerald-400/70 bg-slate-950/85 text-emerald-200 font-semibold"
                : showTraversedHighlight
                ? "border border-sky-400/50 bg-slate-950/80 text-sky-100"
                : "border border-slate-700/70 bg-slate-950/75 text-slate-300 hover:border-slate-500 hover:text-white"
            }`}
          >
            {truncateLabel(node.label)}
          </button>
        </Html>
      )}
    </group>
  );
}

interface GraphEdgeMeshProps {
  edge: GraphEdge;
  edgeKey: string;
  sourcePos: Vec3;
  targetPos: Vec3;
  isSelected: boolean;
  isEndpointFocused: boolean;
  showFocusedEdgeLabel: boolean;
  isDimmed: boolean;
  isTraversedLit: boolean;
  animateDemoPacket: boolean;
  reducedMotion: boolean;
  onSelect: (key: string) => void;
}

function GraphEdgeMesh({
  edge,
  edgeKey,
  sourcePos,
  targetPos,
  isSelected,
  isEndpointFocused,
  showFocusedEdgeLabel,
  isDimmed,
  isTraversedLit,
  animateDemoPacket,
  reducedMotion,
  onSelect,
}: GraphEdgeMeshProps) {
  const pulseRef = useRef<Mesh>(null);
  const progressRef = useRef<number>((edgeKey.length * 0.13) % 1);

  const geom = useMemo(() => {
    const start = new Vector3(sourcePos[0], sourcePos[1], sourcePos[2]);
    const end = new Vector3(targetPos[0], targetPos[1], targetPos[2]);
    const delta = end.clone().sub(start);
    const fullDist = delta.length();
    if (fullDist < 0.08) {
      return null;
    }

    const dir = delta.normalize();
    const trimStart = Math.min(0.32, fullDist * 0.18);
    const trimEnd = Math.min(0.38, fullDist * 0.22);
    const effStart = start.clone().addScaledVector(dir, trimStart);
    const effEnd = end.clone().addScaledVector(dir, -trimEnd);

    const effVec = effEnd.clone().sub(effStart);
    const effLen = effVec.length();
    if (effLen < 0.05) {
      return null;
    }

    const arrowLen = Math.min(0.22, effLen * 0.35);
    const shaftLen = Math.max(0.04, effLen - arrowLen);
    const shaftMid = effStart.clone().addScaledVector(dir, shaftLen * 0.5);
    const arrowPos = effStart.clone().addScaledVector(dir, shaftLen + arrowLen * 0.5);
    const labelPos = effStart.clone().lerp(effEnd, 0.5);
    labelPos.y += 0.16;

    const quat = new Quaternion().setFromUnitVectors(UP, dir);

    return {
      shaftPos: [shaftMid.x, shaftMid.y, shaftMid.z] as Vec3,
      shaftQuat: quat,
      shaftLen,
      arrowPos: [arrowPos.x, arrowPos.y, arrowPos.z] as Vec3,
      arrowLen,
      labelPos: [labelPos.x, labelPos.y, labelPos.z] as Vec3,
      packetStart: [effStart.x, effStart.y, effStart.z] as Vec3,
      packetEnd: [effEnd.x, effEnd.y, effEnd.z] as Vec3,
    };
  }, [sourcePos, targetPos]);

  const shouldAnimate =
    Boolean(geom) &&
    animateDemoPacket &&
    isTraversedLit &&
    !isDimmed &&
    !reducedMotion;

  useFrame((_, rawDelta) => {
    const pulse = pulseRef.current;
    if (!pulse || !geom || !shouldAnimate) return;
    const delta = Math.min(rawDelta, 0.1);
    progressRef.current = (progressRef.current + delta * 0.58) % 1;
    const t = progressRef.current;
    const [sx, sy, sz] = geom.packetStart;
    const [ex, ey, ez] = geom.packetEnd;
    // Scalar interpolation avoids any per-frame Vector3 allocations.
    pulse.position.set(
      sx + (ex - sx) * t,
      sy + (ey - sy) * t,
      sz + (ez - sz) * t
    );
  });

  if (!geom) return null;

  const isHighlighted = isSelected || isEndpointFocused || isTraversedLit;
  const color = isSelected
    ? "#22d3ee"
    : isEndpointFocused
    ? "#67e8f9"
    : isTraversedLit
    ? "#38bdf8"
    : "#64748b";

  const radius = isSelected ? 0.044 : isEndpointFocused ? 0.036 : isTraversedLit ? 0.03 : 0.018;
  const opacity = isDimmed
    ? 0.14
    : isSelected || isEndpointFocused
    ? 0.96
    : isTraversedLit
    ? 0.84
    : 0.36;
  const emissiveIntensity = isSelected
    ? 0.9
    : isEndpointFocused
    ? 0.65
    : isTraversedLit
    ? 0.45
    : 0.08;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(edgeKey);
  };

  const showRelationLabel =
    isSelected || (isEndpointFocused && showFocusedEdgeLabel);

  return (
    <group>
      {/* Directed shaft */}
      <mesh
        position={geom.shaftPos}
        quaternion={geom.shaftQuat}
        onClick={handleClick}
      >
        <cylinderGeometry args={[radius, radius, geom.shaftLen, 8]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={emissiveIntensity}
          transparent
          opacity={opacity}
          roughness={0.35}
        />
      </mesh>

      {/* Directional arrowhead pointing source -> target */}
      <mesh
        position={geom.arrowPos}
        quaternion={geom.shaftQuat}
        onClick={handleClick}
      >
        <coneGeometry args={[radius * 2.55, geom.arrowLen, 10]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={emissiveIntensity}
          transparent
          opacity={opacity}
          roughness={0.3}
        />
      </mesh>

      {/* Demo-only animated traversal packet along traversed edges */}
      {shouldAnimate && (
        <mesh ref={pulseRef} position={geom.packetStart}>
          <sphereGeometry args={[0.065, 10, 10]} />
          <meshBasicMaterial color="#7dd3fc" />
        </mesh>
      )}

      {/* Edge relation label only when edge or an endpoint is selected/hovered */}
      {showRelationLabel && isHighlighted && (
        <Html position={geom.labelPos} center zIndexRange={[5, 0]}>
          <div
            className={`pointer-events-none select-none whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold shadow-sm ${
              isSelected
                ? "border border-cyan-400/80 bg-slate-950/90 text-cyan-200"
                : "border border-sky-400/50 bg-slate-950/85 text-sky-200"
            }`}
          >
            {edge.relation}
          </div>
        </Html>
      )}
    </group>
  );
}

export function GraphRagKnowledgeGraph3d({
  graph,
  executionSource,
  isRunning,
  demoGraphPhase = "all",
  selection,
  hoveredEntityId,
  filters,
  onSelectEntity,
  onSelectEdge,
  onHoverEntity,
}: GraphRagKnowledgeGraph3dProps) {
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handleChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, []);

  const layout = useMemo(() => {
    if (!graph) {
      return { positions: {} as Record<string, Vec3>, boundsRadius: 4.8 };
    }
    return computeDeterministicGraphLayout3d(graph, GRAPH_KG_ARENA_CENTER);
  }, [graph]);

  const filterResult = useMemo(() => {
    if (!graph) {
      return {
        visibleNodeIds: new Set<string>(),
        visibleEdgeKeys: new Set<string>(),
        presentTypes: [] as string[],
      };
    }
    return filterGraphElements(graph, filters);
  }, [graph, filters]);

  const visibleNodes = useMemo(() => {
    if (!graph) return [] as GraphNode[];
    return graph.nodes.filter((n) => filterResult.visibleNodeIds.has(n.id));
  }, [graph, filterResult.visibleNodeIds]);

  const visibleEdges = useMemo(() => {
    if (!graph) return [] as Array<{ edge: GraphEdge; key: string }>;
    const list: Array<{ edge: GraphEdge; key: string }> = [];
    for (const edge of graph.edges) {
      const key = getGraphEdgeKey(edge);
      if (filterResult.visibleEdgeKeys.has(key)) {
        list.push({ edge, key });
      }
    }
    return list;
  }, [graph, filterResult.visibleEdgeKeys]);

  const selectedEntityId =
    selection?.kind === "entity" ? selection.id : null;
  const selectedEdgeKey = selection?.kind === "edge" ? selection.key : null;

  const selectedEdgeObj = useMemo(() => {
    if (!selectedEdgeKey || !graph) return null;
    return (
      graph.edges.find((e) => getGraphEdgeKey(e) === selectedEdgeKey) ?? null
    );
  }, [graph, selectedEdgeKey]);

  const focusEntityId = hoveredEntityId ?? selectedEntityId;

  const { neighborIds, focusedEdgeKeys } = useMemo(() => {
    const nIds = new Set<string>();
    const eKeys = new Set<string>();

    if (selectedEdgeObj) {
      nIds.add(selectedEdgeObj.source);
      nIds.add(selectedEdgeObj.target);
      eKeys.add(getGraphEdgeKey(selectedEdgeObj));
    }

    if (focusEntityId && graph) {
      for (const edge of graph.edges) {
        if (edge.source === focusEntityId || edge.target === focusEntityId) {
          eKeys.add(getGraphEdgeKey(edge));
          if (edge.source !== focusEntityId) nIds.add(edge.source);
          if (edge.target !== focusEntityId) nIds.add(edge.target);
        }
      }
    }

    return { neighborIds: nIds, focusedEdgeKeys: eKeys };
  }, [focusEntityId, graph, selectedEdgeObj]);

  // Smart label LOD: when > 16 visible nodes, surface top-12 highest-degree traversed/matched nodes
  const lodLabelIds = useMemo(() => {
    const ids = new Set<string>();
    if (visibleNodes.length <= 16) {
      for (const n of visibleNodes) ids.add(n.id);
      return ids;
    }

    const candidates = visibleNodes
      .filter((n) => n.matched || n.traversed)
      .sort((a, b) =>
        a.degree !== b.degree ? b.degree - a.degree : a.id.localeCompare(b.id)
      );

    const pool =
      candidates.length > 0
        ? candidates
        : [...visibleNodes].sort((a, b) =>
            a.degree !== b.degree
              ? b.degree - a.degree
              : a.id.localeCompare(b.id)
          );

    for (const n of pool.slice(0, 12)) {
      ids.add(n.id);
    }
    return ids;
  }, [visibleNodes]);

  // Real-mode honest empty/waiting state (never falls back to demo entities)
  if (executionSource === "real" && graph === null) {
    return (
      <group name="graph-rag-knowledge-graph-empty">
        <Html
          position={[
            GRAPH_KG_ARENA_CENTER[0],
            GRAPH_KG_ARENA_CENTER[1] + 0.35,
            GRAPH_KG_ARENA_CENTER[2],
          ]}
          center
          zIndexRange={[4, 0]}
        >
          <div className="pointer-events-none select-none w-[260px] rounded-lg border border-slate-700/70 bg-slate-950/85 px-3.5 py-2.5 text-center text-[11px] leading-snug text-slate-300 shadow-lg backdrop-blur-sm">
            {isRunning
              ? "Running Graph RAG… awaiting real extracted entities & relationships"
              : "Run Graph RAG above to populate real extracted entities & relationships"}
          </div>
        </Html>
      </group>
    );
  }

  if (!graph || graph.nodes.length === 0) {
    return (
      <group name="graph-rag-knowledge-graph-empty">
        <Html
          position={[
            GRAPH_KG_ARENA_CENTER[0],
            GRAPH_KG_ARENA_CENTER[1] + 0.35,
            GRAPH_KG_ARENA_CENTER[2],
          ]}
          center
          zIndexRange={[4, 0]}
        >
          <div className="pointer-events-none select-none w-[240px] rounded-lg border border-slate-700/70 bg-slate-950/85 px-3.5 py-2 text-center text-[11px] text-slate-300 shadow-lg backdrop-blur-sm">
            Graph data unavailable for this run
          </div>
        </Html>
      </group>
    );
  }

  if (visibleNodes.length === 0) {
    return (
      <group name="graph-rag-knowledge-graph-filtered-empty">
        <Html
          position={[
            GRAPH_KG_ARENA_CENTER[0],
            GRAPH_KG_ARENA_CENTER[1] + 0.35,
            GRAPH_KG_ARENA_CENTER[2],
          ]}
          center
          zIndexRange={[4, 0]}
        >
          <div className="pointer-events-none select-none w-[240px] rounded-lg border border-slate-700/70 bg-slate-950/85 px-3 py-2 text-center text-[11px] text-slate-300 shadow-lg backdrop-blur-sm">
            No entities match the active Knowledge Graph filters
          </div>
        </Html>
      </group>
    );
  }

  const isDemo = executionSource === "demo";
  const allowSeeds =
    !isDemo ||
    demoGraphPhase === "seeds" ||
    demoGraphPhase === "traversal" ||
    demoGraphPhase === "all";
  const allowTraversal =
    !isDemo || demoGraphPhase === "traversal" || demoGraphPhase === "all";

  const hasSelectionFocus = Boolean(focusEntityId || selectedEdgeObj);
  const hasTraversalFocus =
    allowTraversal &&
    visibleNodes.some((n) => n.matched || n.traversed);
  const hasSeedFocus =
    isDemo &&
    demoGraphPhase === "seeds" &&
    visibleNodes.some((n) => n.matched);

  return (
    <group name="graph-rag-knowledge-graph-3d">
      {/* Directed relationship edges */}
      {visibleEdges.map(({ edge, key }) => {
        const sourcePos = layout.positions[edge.source];
        const targetPos = layout.positions[edge.target];
        if (!sourcePos || !targetPos) return null;

        const isEdgeSelected = selectedEdgeKey === key;
        const isEndpointFocused =
          focusedEdgeKeys.has(key) ||
          (focusEntityId !== null &&
            (edge.source === focusEntityId || edge.target === focusEntityId));
        const isTraversedLit = allowTraversal && edge.traversed;

        const isDimmed = hasSelectionFocus
          ? !isEdgeSelected && !isEndpointFocused
          : isDemo && demoGraphPhase === "none"
          ? true
          : isDemo && demoGraphPhase === "seeds"
          ? true
          : hasTraversalFocus
          ? !isTraversedLit
          : false;

        return (
          <GraphEdgeMesh
            key={key}
            edge={edge}
            edgeKey={key}
            sourcePos={sourcePos}
            targetPos={targetPos}
            isSelected={isEdgeSelected}
            isEndpointFocused={isEndpointFocused}
            showFocusedEdgeLabel={focusedEdgeKeys.size <= 4}
            isDimmed={isDimmed}
            isTraversedLit={isTraversedLit}
            animateDemoPacket={isDemo && demoGraphPhase === "traversal"}
            reducedMotion={reducedMotion}
            onSelect={onSelectEdge}
          />
        );
      })}

      {/* Entity nodes */}
      {visibleNodes.map((node) => {
        const pos = layout.positions[node.id];
        if (!pos) return null;

        const isSelected = selectedEntityId === node.id;
        const isHovered = hoveredEntityId === node.id;
        const isNeighbor = neighborIds.has(node.id);
        const showSeedGlow = allowSeeds && node.matched;
        const showTraversedHighlight = allowTraversal && node.traversed;

        const isDimmed = hasSelectionFocus
          ? !isSelected && !isHovered && !isNeighbor
          : isDemo && demoGraphPhase === "none"
          ? true
          : hasSeedFocus
          ? !showSeedGlow
          : hasTraversalFocus
          ? !showSeedGlow && !showTraversedHighlight
          : false;

        const showLabel =
          isSelected ||
          isHovered ||
          isNeighbor ||
          showSeedGlow ||
          (executionSource !== "static" && visibleNodes.length <= 16) ||
          (executionSource !== "static" && lodLabelIds.has(node.id));

        return (
          <GraphEntityMesh
            key={node.id}
            node={node}
            position={pos}
            isSelected={isSelected}
            isHovered={isHovered}
            isNeighbor={isNeighbor}
            isDimmed={isDimmed}
            showSeedGlow={showSeedGlow}
            showTraversedHighlight={showTraversedHighlight}
            showLabel={showLabel}
            onSelect={onSelectEntity}
            onHover={onHoverEntity}
          />
        );
      })}
    </group>
  );
}
