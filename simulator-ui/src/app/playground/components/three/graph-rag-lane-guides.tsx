"use client";

import { useMemo } from "react";
import { Html } from "@react-three/drei";
import type {
  ArchitectureNode,
  GraphPlanConfig,
} from "../../visualization/types";
import {
  GRAPH_KG_ARENA_CENTER,
  GRAPH_KG_ARENA_RADIUS,
  normalizeGraphConfig,
} from "../../visualization/graph-rag-3d";

interface GraphRagLaneGuidesProps {
  nodes?: ArchitectureNode[];
  graphConfig?: GraphPlanConfig;
}

// Shared no-op raycast handler so decorative floor guides never block picking or OrbitControls.
const NOOP_RAYCAST = () => {};

const FLOOR_Y = -0.605;
const ARENA_Y = -0.59;
const LABEL_Y = -0.55;

interface BandBounds {
  centerX: number;
  width: number;
  centerZ: number;
  depth: number;
}

function computeBandBounds(
  targetNodes: ArchitectureNode[],
  fallbackCenterX: number,
  fallbackWidth: number,
  fallbackCenterZ: number,
  fallbackDepth: number,
  padX: number,
  padZ: number
): BandBounds {
  if (targetNodes.length === 0) {
    return {
      centerX: fallbackCenterX,
      width: fallbackWidth,
      centerZ: fallbackCenterZ,
      depth: fallbackDepth,
    };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const n of targetNodes) {
    if (n.position3d[0] < minX) minX = n.position3d[0];
    if (n.position3d[0] > maxX) maxX = n.position3d[0];
    if (n.position3d[2] < minZ) minZ = n.position3d[2];
    if (n.position3d[2] > maxZ) maxZ = n.position3d[2];
  }
  return {
    centerX: (minX + maxX) / 2,
    width: Math.max(4.0, maxX - minX + padX * 2),
    centerZ: (minZ + maxZ) / 2,
    depth: Math.max(2.3, maxZ - minZ + padZ * 2),
  };
}

function SolidBandBorder({
  centerX,
  centerZ,
  width,
  depth,
  color,
  opacity,
  y,
  thickness = 0.036,
}: {
  centerX: number;
  centerZ: number;
  width: number;
  depth: number;
  color: string;
  opacity: number;
  y: number;
  thickness?: number;
}) {
  const halfW = width / 2;
  const halfD = depth / 2;
  return (
    <group>
      <mesh
        position={[centerX, y, centerZ - halfD]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={NOOP_RAYCAST}
      >
        <planeGeometry args={[width, thickness]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={opacity}
          depthWrite={false}
        />
      </mesh>
      <mesh
        position={[centerX, y, centerZ + halfD]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={NOOP_RAYCAST}
      >
        <planeGeometry args={[width, thickness]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={opacity}
          depthWrite={false}
        />
      </mesh>
      <mesh
        position={[centerX - halfW, y, centerZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={NOOP_RAYCAST}
      >
        <planeGeometry args={[thickness, depth]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={opacity}
          depthWrite={false}
        />
      </mesh>
      <mesh
        position={[centerX + halfW, y, centerZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={NOOP_RAYCAST}
      >
        <planeGeometry args={[thickness, depth]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={opacity}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

export function GraphRagLaneGuides({
  nodes = [],
  graphConfig,
}: GraphRagLaneGuidesProps) {
  const cfg = useMemo(() => normalizeGraphConfig(graphConfig), [graphConfig]);

  const { constructionBand, retrievalBand, convergenceBand, backfillNodePos } =
    useMemo(() => {
      const constructionNodes = nodes.filter(
        (n) => n.metadata?.stageGroup === "construction" || n.lane === "indexing"
      );
      const retrievalNodes = nodes.filter(
        (n) =>
          n.metadata?.stageGroup === "retrieval" ||
          (n.lane === "query" &&
            n.id !== "context_assembly" &&
            n.id !== "llm" &&
            n.id !== "answer")
      );
      const convergenceNodes = nodes.filter(
        (n) =>
          n.id === "context_assembly" || n.id === "llm" || n.id === "answer"
      );
      const backfill = nodes.find((n) => n.id === "hybrid_backfill");

      return {
        constructionBand: computeBandBounds(
          constructionNodes,
          -3.0,
          12.4,
          -6.8,
          2.5,
          1.7,
          1.25
        ),
        retrievalBand: computeBandBounds(
          retrievalNodes,
          -3.0,
          12.4,
          6.8,
          2.5,
          1.7,
          1.25
        ),
        convergenceBand: computeBandBounds(
          convergenceNodes,
          11.9,
          9.4,
          0.0,
          2.7,
          1.6,
          1.35
        ),
        backfillNodePos: backfill ? backfill.position3d : [6.6, 0.26, 4.4],
      };
    }, [nodes]);

  const arenaX = GRAPH_KG_ARENA_CENTER[0];
  const arenaZ = GRAPH_KG_ARENA_CENTER[2];
  const arenaRadius = GRAPH_KG_ARENA_RADIUS;

  return (
    <group name="graph-rag-lane-guides">
      {/* Back Band: Offline Graph Construction (z = -6.8) */}
      <group>
        <mesh
          position={[constructionBand.centerX, FLOOR_Y, constructionBand.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[constructionBand.width, constructionBand.depth]} />
          <meshBasicMaterial
            color="#10132e"
            transparent
            opacity={0.74}
            depthWrite={false}
          />
        </mesh>
        <SolidBandBorder
          centerX={constructionBand.centerX}
          centerZ={constructionBand.centerZ}
          width={constructionBand.width}
          depth={constructionBand.depth}
          color="#818cf8"
          opacity={0.44}
          y={FLOOR_Y + 0.004}
        />
        <Html
          position={[
            constructionBand.centerX,
            LABEL_Y,
            constructionBand.centerZ - constructionBand.depth / 2 - 0.72,
          ]}
          center
          zIndexRange={[2, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-indigo-400/40 bg-slate-950/75 px-2.5 py-0.5 text-[8.5px] font-semibold uppercase tracking-[0.11em] text-indigo-300/90">
            OFFLINE GRAPH CONSTRUCTION · NetworkX DiGraph + JSON Cache
          </div>
        </Html>
      </group>

      {/* Central Knowledge Graph Circular Arena ([1.5, -0.59, 0.0], r = 5.3) */}
      <group>
        {/* Outer arena base disc */}
        <mesh
          position={[arenaX, ARENA_Y, arenaZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <circleGeometry args={[arenaRadius, 64]} />
          <meshBasicMaterial
            color="#071224"
            transparent
            opacity={0.82}
            depthWrite={false}
          />
        </mesh>
        {/* Outer arena boundary ring */}
        <mesh
          position={[arenaX, ARENA_Y + 0.003, arenaZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <ringGeometry args={[arenaRadius - 0.07, arenaRadius, 72]} />
          <meshBasicMaterial
            color="#a855f7"
            transparent
            opacity={0.45}
            depthWrite={false}
          />
        </mesh>
        {/* Middle traversal guide ring (k-hop neighbors) */}
        <mesh
          position={[arenaX, ARENA_Y + 0.004, arenaZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <ringGeometry args={[2.52, 2.58, 64]} />
          <meshBasicMaterial
            color="#38bdf8"
            transparent
            opacity={0.28}
            depthWrite={false}
          />
        </mesh>
        {/* Inner seed core guide ring (matched query seeds) */}
        <mesh
          position={[arenaX, ARENA_Y + 0.005, arenaZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <ringGeometry args={[1.18, 1.24, 56]} />
          <meshBasicMaterial
            color="#10b981"
            transparent
            opacity={0.34}
            depthWrite={false}
          />
        </mesh>
        <Html
          position={[arenaX, LABEL_Y, arenaZ - arenaRadius - 0.48]}
          center
          zIndexRange={[2, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-purple-400/45 bg-slate-950/80 px-2.5 py-0.5 text-[8.5px] font-semibold uppercase tracking-[0.11em] text-purple-300/90">
            CENTRAL KNOWLEDGE GRAPH · Entity &amp; Relationship Subgraph
          </div>
        </Html>
      </group>

      {/* Front Band: Online Query Retrieval (z = +6.8) */}
      <group>
        <mesh
          position={[retrievalBand.centerX, FLOOR_Y, retrievalBand.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[retrievalBand.width, retrievalBand.depth]} />
          <meshBasicMaterial
            color="#061824"
            transparent
            opacity={0.74}
            depthWrite={false}
          />
        </mesh>
        <SolidBandBorder
          centerX={retrievalBand.centerX}
          centerZ={retrievalBand.centerZ}
          width={retrievalBand.width}
          depth={retrievalBand.depth}
          color="#22d3ee"
          opacity={0.44}
          y={FLOOR_Y + 0.004}
        />
        <Html
          position={[
            retrievalBand.centerX,
            LABEL_Y,
            retrievalBand.centerZ + retrievalBand.depth / 2 + 0.72,
          ]}
          center
          zIndexRange={[2, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-cyan-400/40 bg-slate-950/75 px-2.5 py-0.5 text-[8.5px] font-semibold uppercase tracking-[0.11em] text-cyan-300/90">
            ONLINE QUERY RETRIEVAL · Lexical Match + Undirected BFS
          </div>
        </Html>
      </group>

      {/* Optional Hybrid Backfill Pad */}
      <group>
        <mesh
          position={[backfillNodePos[0], ARENA_Y, backfillNodePos[2]]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[2.5, 1.9]} />
          <meshBasicMaterial
            color={cfg.hybridBackfill ? "#1e1026" : "#0b111c"}
            transparent
            opacity={cfg.hybridBackfill ? 0.65 : 0.42}
            depthWrite={false}
          />
        </mesh>
        <SolidBandBorder
          centerX={backfillNodePos[0]}
          centerZ={backfillNodePos[2]}
          width={2.5}
          depth={1.9}
          color={cfg.hybridBackfill ? "#f472b6" : "#475569"}
          opacity={cfg.hybridBackfill ? 0.46 : 0.24}
          y={ARENA_Y + 0.003}
          thickness={0.03}
        />
      </group>

      {/* Right Convergence Zone: Context & Generation */}
      <group>
        <mesh
          position={[convergenceBand.centerX, FLOOR_Y, convergenceBand.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[convergenceBand.width, convergenceBand.depth]} />
          <meshBasicMaterial
            color="#071b16"
            transparent
            opacity={0.74}
            depthWrite={false}
          />
        </mesh>
        <SolidBandBorder
          centerX={convergenceBand.centerX}
          centerZ={convergenceBand.centerZ}
          width={convergenceBand.width}
          depth={convergenceBand.depth}
          color="#10b981"
          opacity={0.44}
          y={FLOOR_Y + 0.004}
        />
        <Html
          position={[
            convergenceBand.centerX,
            LABEL_Y,
            convergenceBand.centerZ + convergenceBand.depth / 2 + 0.72,
          ]}
          center
          zIndexRange={[2, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-emerald-400/40 bg-slate-950/75 px-2.5 py-0.5 text-[8.5px] font-semibold uppercase tracking-[0.11em] text-emerald-300/90">
            CONTEXT &amp; GENERATION · Top-15 Triples + Passages
          </div>
        </Html>
      </group>
    </group>
  );
}
