"use client";

import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import type {
  CameraPreset,
  ExecutionSource,
  Vec3,
  VisualizationPlan,
} from "../../visualization/types";
import {
  getConnectedEdgeIds,
  getNeighborNodeIds,
} from "../../visualization/plans";
import { NaiveRagLaneGuides } from "./naive-rag-lane-guides";
import { AdvancedRagLaneGuides } from "./advanced-rag-lane-guides";
import { ModularRagLaneGuides } from "./modular-rag-lane-guides";
import { RagNode3D } from "./rag-node-3d";
import { RagEdge3D } from "./rag-edge-3d";
import { SceneCameraRig } from "./scene-camera-rig";

interface RagScene3DProps {
  plan: VisualizationPlan;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  hoveredNodeId: string | null;
  activeNodeIds: string[];
  isRunning: boolean;
  executionSource?: ExecutionSource;
  demoActiveNodeIds?: string[];
  demoActiveEdgeIds?: string[];
  initialCameraPreset: CameraPreset;
  targetCameraPreset: CameraPreset;
  transitionCounter: number;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onHoverNode: (nodeId: string | null) => void;
  onHoverEnd?: (nodeId: string) => void;
  onDeselect: () => void;
  onCameraChange: (preset: CameraPreset) => void;
  onContextLost: (reason: string) => void;
  onContextRestored: () => void;
}

export function RagScene3D({
  plan,
  selectedNodeId,
  selectedEdgeId,
  hoveredNodeId,
  activeNodeIds,
  isRunning,
  executionSource = "static",
  demoActiveNodeIds = [],
  demoActiveEdgeIds = [],
  initialCameraPreset,
  targetCameraPreset,
  transitionCounter,
  onSelectNode,
  onSelectEdge,
  onHoverNode,
  onHoverEnd,
  onDeselect,
  onCameraChange,
  onContextLost,
  onContextRestored,
}: RagScene3DProps) {
  const { gl } = useThree();

  // Monitor WebGL context loss/restore and clean up listeners on unmount.
  useEffect(() => {
    const canvas = gl.domElement;
    const handleContextLost = (event: Event) => {
      event.preventDefault();
      onContextLost("WebGL rendering context was lost.");
    };
    const handleContextRestored = () => {
      onContextRestored();
    };
    canvas.addEventListener("webglcontextlost", handleContextLost, false);
    canvas.addEventListener("webglcontextrestored", handleContextRestored, false);
    return () => {
      canvas.removeEventListener("webglcontextlost", handleContextLost, false);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored, false);
    };
  }, [gl, onContextLost, onContextRestored]);

  const positionById = useMemo(() => {
    const map: Record<string, Vec3> = {};
    for (const node of plan.nodes) {
      map[node.id] = node.position3d;
    }
    return map;
  }, [plan.nodes]);

  const focusNodeId = hoveredNodeId ?? selectedNodeId;
  const connectedEdgeIds = useMemo(
    () => getConnectedEdgeIds(plan.edges, focusNodeId),
    [plan.edges, focusNodeId]
  );
  const neighborNodeIds = useMemo(
    () => getNeighborNodeIds(plan.edges, focusNodeId),
    [plan.edges, focusNodeId]
  );
  const activeNodeSet = useMemo(() => new Set(activeNodeIds), [activeNodeIds]);
  const demoActiveNodeSet = useMemo(
    () => new Set(demoActiveNodeIds),
    [demoActiveNodeIds]
  );
  const demoActiveEdgeSet = useMemo(
    () => new Set(demoActiveEdgeIds),
    [demoActiveEdgeIds]
  );

  const selectedEdgeObj = useMemo(
    () =>
      selectedEdgeId
        ? plan.edges.find((e) => e.id === selectedEdgeId) ?? null
        : null,
    [plan.edges, selectedEdgeId]
  );

  const hasFocus = Boolean(focusNodeId || selectedEdgeObj);
  const hasDemoFocus =
    executionSource === "demo" &&
    !hasFocus &&
    (demoActiveNodeSet.size > 0 || demoActiveEdgeSet.size > 0);

  return (
    <>
      <color attach="background" args={["#070b14"]} />
      <fog attach="fog" args={["#070b14", 26, 62]} />

      {/* Controlled dark futuristic studio lighting */}
      <ambientLight intensity={0.48} color="#cbd5e1" />
      <hemisphereLight args={["#38bdf8", "#0f172a", 0.55]} />
      <directionalLight
        position={[10, 14, 12]}
        intensity={1.15}
        color="#f8fafc"
        castShadow
        shadow-camera-left={-16}
        shadow-camera-right={16}
        shadow-camera-top={10}
        shadow-camera-bottom={-10}
        shadow-camera-near={1}
        shadow-camera-far={46}
      />
      <pointLight position={[-10, 6, -6]} intensity={0.78} color="#6366f1" distance={38} />
      <pointLight position={[10, 5, 6]} intensity={0.68} color="#06b6d4" distance={38} />
      <pointLight position={[-2, 5, 0]} intensity={0.42} color="#a855f7" distance={22} />
      {plan.source === "advanced-3d" && (
        <pointLight
          position={[-3.5, 5.2, -5.5]}
          intensity={0.42}
          color="#f59e0b"
          distance={22}
        />
      )}
      {plan.source === "modular-3d" && (
        <pointLight
          position={[0.5, 6.2, 7.5]}
          intensity={0.44}
          color="#38bdf8"
          distance={26}
        />
      )}

      {/* Subtle spatial reference plane & click-to-deselect floor */}
      <gridHelper args={[52, 52, "#1e3a5f", "#0f1f38"]} position={[0, -0.62, 0]} />
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.63, 0]}
        receiveShadow
        onClick={(e) => {
          if (e.delta <= 2) {
            onDeselect();
          }
        }}
      >
        <planeGeometry args={[92, 92]} />
        <meshStandardMaterial color="#050912" roughness={0.95} metalness={0.1} />
      </mesh>

      {/* Two-lane Naive RAG architectural floor bands & shared junction pad */}
      {plan.source === "naive-3d" && <NaiveRagLaneGuides nodes={plan.nodes} />}

      {/* Dual-lane Keyword/Semantic Advanced RAG floor bands & optional rerank bay */}
      {plan.source === "advanced-3d" && (
        <AdvancedRagLaneGuides
          nodes={plan.nodes}
          advancedConfig={plan.advancedConfig}
        />
      )}

      {/* 6-bay composable Modular RAG floor guides & swappable retriever rack */}
      {plan.source === "modular-3d" && (
        <ModularRagLaneGuides
          nodes={plan.nodes}
          modularConfig={plan.modularConfig}
        />
      )}

      {/* Directional edges */}
      {plan.edges.map((edge) => {
        const sourcePos = positionById[edge.source];
        const targetPos = positionById[edge.target];
        if (!sourcePos || !targetPos) return null;
        const isEdgeSelected = selectedEdgeId === edge.id;
        const isDemoActive =
          executionSource === "demo" && demoActiveEdgeSet.has(edge.id);
        const isHighlighted = connectedEdgeIds.has(edge.id) || isEdgeSelected;
        const isDimmed = hasFocus
          ? !isHighlighted
          : hasDemoFocus
          ? !isDemoActive
          : false;
        return (
          <RagEdge3D
            key={edge.id}
            edge={edge}
            sourcePos={sourcePos}
            targetPos={targetPos}
            isHighlighted={isHighlighted}
            isSelected={isEdgeSelected}
            isDimmed={isDimmed}
            isRunning={isRunning}
            executionSource={executionSource}
            isDemoActive={isDemoActive}
            hideUnfocusedLabel={
              plan.source === "advanced-3d" || plan.source === "modular-3d"
            }
            onSelect={onSelectEdge}
          />
        );
      })}

      {/* Reusable 3D architecture nodes */}
      {plan.nodes.map((node) => {
        const isSelected = selectedNodeId === node.id;
        const isHovered = hoveredNodeId === node.id;
        const isEdgeEndpoint =
          selectedEdgeObj?.source === node.id ||
          selectedEdgeObj?.target === node.id;
        const isNeighbor = neighborNodeIds.has(node.id) || Boolean(isEdgeEndpoint);
        const isDemoActive =
          executionSource === "demo" && demoActiveNodeSet.has(node.id);
        const isDimmed = hasFocus
          ? !isSelected && !isHovered && !isNeighbor
          : hasDemoFocus
          ? !isDemoActive
          : false;
        return (
          <RagNode3D
            key={node.id}
            node={node}
            isSelected={isSelected}
            isHovered={isHovered}
            isNeighbor={isNeighbor}
            isDimmed={isDimmed}
            isActiveStep={activeNodeSet.has(node.id)}
            isRunning={isRunning}
            executionSource={executionSource}
            isDemoActive={isDemoActive}
            onSelect={onSelectNode}
            onHover={onHoverNode}
            onHoverEnd={onHoverEnd}
          />
        );
      })}

      <SceneCameraRig
        key={plan.architectureId}
        architectureId={plan.architectureId}
        initialPreset={initialCameraPreset}
        targetPreset={targetCameraPreset}
        transitionCounter={transitionCounter}
        onCameraChange={onCameraChange}
      />
    </>
  );
}
