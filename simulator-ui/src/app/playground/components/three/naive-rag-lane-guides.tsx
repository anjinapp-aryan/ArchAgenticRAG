"use client";

import { useMemo } from "react";
import { Html } from "@react-three/drei";
import type { ArchitectureNode, Vec3 } from "../../visualization/types";
import { LANE_COLORS } from "../../visualization/naive-rag-3d";

interface NaiveRagLaneGuidesProps {
  nodes: ArchitectureNode[];
}

// Shared no-op raycast handler so decorative floor guides never block picking or OrbitControls.
const NOOP_RAYCAST = () => {};

const FLOOR_Y = -0.605;
const PAD_Y = -0.59;
const LABEL_Y = -0.55;

interface LaneBand {
  centerX: number;
  width: number;
  z: number;
  depth: number;
  color: string;
}

function computeLaneBand(
  laneNodes: ArchitectureNode[],
  fallbackCenterX: number,
  fallbackWidth: number,
  fallbackZ: number,
  depth: number,
  color: string
): LaneBand {
  if (laneNodes.length === 0) {
    return {
      centerX: fallbackCenterX,
      width: fallbackWidth,
      z: fallbackZ,
      depth,
      color,
    };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let zSum = 0;
  for (const n of laneNodes) {
    if (n.position3d[0] < minX) minX = n.position3d[0];
    if (n.position3d[0] > maxX) maxX = n.position3d[0];
    zSum += n.position3d[2];
  }
  const padX = 1.65;
  return {
    centerX: (minX + maxX) / 2,
    width: Math.max(4, maxX - minX + padX * 2),
    z: zSum / laneNodes.length,
    depth,
    color,
  };
}

export function NaiveRagLaneGuides({ nodes }: NaiveRagLaneGuidesProps) {
  const { indexingBand, queryBand, embeddingPos, bridgeX } = useMemo(() => {
    const indexingNodes = nodes.filter((n) => n.lane === "indexing");
    const queryNodes = nodes.filter((n) => n.lane === "query");
    const embedNode =
      nodes.find((n) => n.id === "embedding_model") ??
      nodes.find((n) => n.lane === "shared");
    const vectorDbNode = nodes.find((n) => n.id === "vector_db");
    const retrieverNode = nodes.find((n) => n.id === "retriever");

    const embPos: Vec3 = embedNode ? embedNode.position3d : [-2.0, 0.52, 0.0];
    const searchX =
      vectorDbNode && retrieverNode
        ? (vectorDbNode.position3d[0] + retrieverNode.position3d[0]) / 2
        : 1.9;

    return {
      indexingBand: computeLaneBand(
        indexingNodes,
        -4.1,
        15.2,
        -2.6,
        2.55,
        LANE_COLORS.indexing
      ),
      queryBand: computeLaneBand(
        queryNodes,
        2.65,
        21.0,
        2.6,
        2.55,
        LANE_COLORS.query
      ),
      embeddingPos: embPos,
      bridgeX: searchX,
    };
  }, [nodes]);

  const indexingLeft = indexingBand.centerX - indexingBand.width / 2;
  const indexingHalfDepth = indexingBand.depth / 2;
  const queryLeft = queryBand.centerX - queryBand.width / 2;
  const queryHalfDepth = queryBand.depth / 2;

  // Vertical floor guide connector lengths from the shared junction pad to each lane edge.
  const guideToIndexLen = Math.max(
    0.4,
    Math.abs(indexingBand.z + indexingHalfDepth - embeddingPos[2]) - 0.92
  );
  const guideToIndexZ =
    (embeddingPos[2] - 0.92 + (indexingBand.z + indexingHalfDepth)) / 2;

  const guideToQueryLen = Math.max(
    0.4,
    Math.abs(queryBand.z - queryHalfDepth - embeddingPos[2]) - 0.92
  );
  const guideToQueryZ =
    (embeddingPos[2] + 0.92 + (queryBand.z - queryHalfDepth)) / 2;

  const bridgeLen = Math.max(
    0.5,
    Math.abs(queryBand.z - queryHalfDepth - (indexingBand.z + indexingHalfDepth))
  );
  const bridgeZ =
    (indexingBand.z + indexingHalfDepth + (queryBand.z - queryHalfDepth)) / 2;

  return (
    <group name="naive-rag-lane-guides">
      {/* Offline Indexing Lane (z = -2.6) */}
      <group>
        <mesh
          position={[indexingBand.centerX, FLOOR_Y, indexingBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[indexingBand.width, indexingBand.depth]} />
          <meshBasicMaterial
            color="#0d1326"
            transparent
            opacity={0.78}
            depthWrite={false}
          />
        </mesh>

        {/* Back & front subtle border lines */}
        <mesh
          position={[
            indexingBand.centerX,
            FLOOR_Y + 0.004,
            indexingBand.z - indexingHalfDepth,
          ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[indexingBand.width, 0.05]} />
          <meshBasicMaterial
            color={indexingBand.color}
            transparent
            opacity={0.52}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[
            indexingBand.centerX,
            FLOOR_Y + 0.004,
            indexingBand.z + indexingHalfDepth,
          ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[indexingBand.width, 0.032]} />
          <meshBasicMaterial
            color={indexingBand.color}
            transparent
            opacity={0.32}
            depthWrite={false}
          />
        </mesh>

        {/* Left & right end-cap ticks */}
        <mesh
          position={[indexingLeft, FLOOR_Y + 0.004, indexingBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[0.045, indexingBand.depth]} />
          <meshBasicMaterial
            color={indexingBand.color}
            transparent
            opacity={0.44}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[
            indexingLeft + indexingBand.width,
            FLOOR_Y + 0.004,
            indexingBand.z,
          ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[0.045, indexingBand.depth]} />
          <meshBasicMaterial
            color={indexingBand.color}
            transparent
            opacity={0.44}
            depthWrite={false}
          />
        </mesh>

        <Html
          position={[
            indexingBand.centerX,
            LABEL_Y,
            indexingBand.z - indexingHalfDepth - 0.55,
          ]}
          center
          zIndexRange={[1, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-indigo-400/45 bg-slate-950/88 px-2 py-0.5 text-[11px] font-semibold tracking-[0.14em] text-indigo-300">
            OFFLINE INDEXING LANE
          </div>
        </Html>
      </group>

      {/* Online Query Lane (z = +2.6) */}
      <group>
        <mesh
          position={[queryBand.centerX, FLOOR_Y, queryBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[queryBand.width, queryBand.depth]} />
          <meshBasicMaterial
            color="#071923"
            transparent
            opacity={0.78}
            depthWrite={false}
          />
        </mesh>

        {/* Front & back subtle border lines */}
        <mesh
          position={[
            queryBand.centerX,
            FLOOR_Y + 0.004,
            queryBand.z + queryHalfDepth,
          ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[queryBand.width, 0.05]} />
          <meshBasicMaterial
            color={queryBand.color}
            transparent
            opacity={0.54}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[
            queryBand.centerX,
            FLOOR_Y + 0.004,
            queryBand.z - queryHalfDepth,
          ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[queryBand.width, 0.032]} />
          <meshBasicMaterial
            color={queryBand.color}
            transparent
            opacity={0.32}
            depthWrite={false}
          />
        </mesh>

        {/* Left & right end-cap ticks */}
        <mesh
          position={[queryLeft, FLOOR_Y + 0.004, queryBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[0.045, queryBand.depth]} />
          <meshBasicMaterial
            color={queryBand.color}
            transparent
            opacity={0.44}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[
            queryLeft + queryBand.width,
            FLOOR_Y + 0.004,
            queryBand.z,
          ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[0.045, queryBand.depth]} />
          <meshBasicMaterial
            color={queryBand.color}
            transparent
            opacity={0.44}
            depthWrite={false}
          />
        </mesh>

        <Html
          position={[
            queryBand.centerX,
            LABEL_Y,
            queryBand.z + queryHalfDepth + 0.55,
          ]}
          center
          zIndexRange={[1, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-cyan-400/45 bg-slate-950/88 px-2 py-0.5 text-[11px] font-semibold tracking-[0.14em] text-cyan-300">
            ONLINE QUERY LANE
          </div>
        </Html>
      </group>

      {/* Shared Bi-Encoder Junction radial floor pad */}
      <group position={[embeddingPos[0], PAD_Y, embeddingPos[2]]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={NOOP_RAYCAST}>
          <circleGeometry args={[1.28, 48]} />
          <meshBasicMaterial
            color="#150f29"
            transparent
            opacity={0.72}
            depthWrite={false}
          />
        </mesh>

        {/* Outer violet junction ring */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.003, 0]} raycast={NOOP_RAYCAST}>
          <ringGeometry args={[1.18, 1.26, 48]} />
          <meshBasicMaterial
            color={LANE_COLORS.shared}
            transparent
            opacity={0.58}
            depthWrite={false}
          />
        </mesh>

        {/* Upper half-ring (indigo) & lower half-ring (cyan) signaling dual role */}
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.004, 0]}
          raycast={NOOP_RAYCAST}
        >
          <ringGeometry args={[0.98, 1.04, 32, 1, 0, Math.PI]} />
          <meshBasicMaterial
            color={LANE_COLORS.indexing}
            transparent
            opacity={0.5}
            depthWrite={false}
          />
        </mesh>
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.004, 0]}
          raycast={NOOP_RAYCAST}
        >
          <ringGeometry args={[0.98, 1.04, 32, 1, Math.PI, Math.PI]} />
          <meshBasicMaterial
            color={LANE_COLORS.query}
            transparent
            opacity={0.5}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* Subtle floor guide lines tying the Shared Junction to both lanes */}
      <mesh
        position={[embeddingPos[0], FLOOR_Y + 0.005, guideToIndexZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={NOOP_RAYCAST}
      >
        <planeGeometry args={[0.04, guideToIndexLen]} />
        <meshBasicMaterial
          color={LANE_COLORS.indexing}
          transparent
          opacity={0.36}
          depthWrite={false}
        />
      </mesh>
      <mesh
        position={[embeddingPos[0], FLOOR_Y + 0.005, guideToQueryZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={NOOP_RAYCAST}
      >
        <planeGeometry args={[0.04, guideToQueryLen]} />
        <meshBasicMaterial
          color={LANE_COLORS.query}
          transparent
          opacity={0.36}
          depthWrite={false}
        />
      </mesh>

      {/* Subtle floor track under the cross-lane Top-K Search bridge */}
      <mesh
        position={[bridgeX, FLOOR_Y + 0.005, bridgeZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={NOOP_RAYCAST}
      >
        <planeGeometry args={[0.04, bridgeLen]} />
        <meshBasicMaterial
          color={LANE_COLORS.shared}
          transparent
          opacity={0.32}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
