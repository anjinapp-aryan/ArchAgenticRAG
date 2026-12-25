"use client";

import { useMemo } from "react";
import { Html } from "@react-three/drei";
import type {
  AdvancedPlanConfig,
  ArchitectureNode,
} from "../../visualization/types";
import { ADVANCED_LANE_COLORS } from "../../visualization/advanced-rag-3d";

interface AdvancedRagLaneGuidesProps {
  nodes: ArchitectureNode[];
  advancedConfig?: AdvancedPlanConfig;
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

function computeBand(
  targetNodes: ArchitectureNode[],
  fallbackCenterX: number,
  fallbackWidth: number,
  fallbackZ: number,
  depth: number,
  padX: number,
  color: string
): LaneBand {
  if (targetNodes.length === 0) {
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
  for (const n of targetNodes) {
    if (n.position3d[0] < minX) minX = n.position3d[0];
    if (n.position3d[0] > maxX) maxX = n.position3d[0];
    zSum += n.position3d[2];
  }
  return {
    centerX: (minX + maxX) / 2,
    width: Math.max(2.6, maxX - minX + padX * 2),
    z: zSum / targetNodes.length,
    depth,
    color,
  };
}

interface FloorSegment {
  position: [number, number, number];
  length: number;
  angleY: number;
}

function buildConnector(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  y: number
): FloorSegment {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz);
  return {
    position: [(ax + bx) / 2, y, (az + bz) / 2],
    length,
    angleY: -Math.atan2(dz, dx),
  };
}

function DashedRectBorder({
  centerX,
  centerZ,
  width,
  depth,
  color,
  opacity,
  y,
}: {
  centerX: number;
  centerZ: number;
  width: number;
  depth: number;
  color: string;
  opacity: number;
  y: number;
}) {
  const thickness = 0.04;
  const dashLen = 0.34;
  const gapLen = 0.22;

  const segments = useMemo(() => {
    const horizontal: Array<{ x: number; z: number; len: number }> = [];
    const vertical: Array<{ x: number; z: number; len: number }> = [];

    const halfW = width / 2;
    const halfD = depth / 2;
    const step = dashLen + gapLen;

    for (let cursor = -halfW; cursor < halfW; cursor += step) {
      const segLen = Math.min(dashLen, halfW - cursor);
      if (segLen <= 0.04) continue;
      const midX = centerX + cursor + segLen / 2;
      horizontal.push({ x: midX, z: centerZ - halfD, len: segLen });
      horizontal.push({ x: midX, z: centerZ + halfD, len: segLen });
    }

    for (let cursor = -halfD; cursor < halfD; cursor += step) {
      const segLen = Math.min(dashLen, halfD - cursor);
      if (segLen <= 0.04) continue;
      const midZ = centerZ + cursor + segLen / 2;
      vertical.push({ x: centerX - halfW, z: midZ, len: segLen });
      vertical.push({ x: centerX + halfW, z: midZ, len: segLen });
    }

    return { horizontal, vertical };
  }, [centerX, centerZ, width, depth]);

  return (
    <group>
      {segments.horizontal.map((s, idx) => (
        <mesh
          key={`h-${idx}`}
          position={[s.x, y, s.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[s.len, thickness]} />
          <meshBasicMaterial
            color={color}
            transparent
            opacity={opacity}
            depthWrite={false}
          />
        </mesh>
      ))}
      {segments.vertical.map((s, idx) => (
        <mesh
          key={`v-${idx}`}
          position={[s.x, y, s.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[thickness, s.len]} />
          <meshBasicMaterial
            color={color}
            transparent
            opacity={opacity}
            depthWrite={false}
          />
        </mesh>
      ))}
    </group>
  );
}

export function AdvancedRagLaneGuides({
  nodes,
  advancedConfig,
}: AdvancedRagLaneGuidesProps) {
  const rerankerEnabled = advancedConfig?.useReranker ?? true;

  const layout = useMemo(() => {
    const keywordNodes = nodes.filter((n) => n.lane === "keyword");
    const semanticNodes = nodes.filter((n) => n.lane === "semantic");
    const sharedNodes = nodes.filter((n) => n.lane === "shared");
    const rerankerNode = nodes.find((n) => n.id === "reranker");
    const transformNode = nodes.find((n) => n.id === "query_transform");

    const keywordBand = computeBand(
      keywordNodes,
      -3.5,
      4.4,
      -2.85,
      2.25,
      1.55,
      ADVANCED_LANE_COLORS.keyword
    );
    const semanticBand = computeBand(
      semanticNodes,
      -3.55,
      6.2,
      2.85,
      2.25,
      1.55,
      ADVANCED_LANE_COLORS.semantic
    );
    const hybridBand = computeBand(
      sharedNodes,
      2.25,
      5.5,
      0.0,
      2.85,
      1.35,
      ADVANCED_LANE_COLORS.shared
    );
    const rerankX = rerankerNode ? rerankerNode.position3d[0] : 6.45;
    const rerankZ = rerankerNode ? rerankerNode.position3d[2] : 0.0;
    const transformX = transformNode ? transformNode.position3d[0] : -8.0;
    const transformZ = transformNode ? transformNode.position3d[2] : 0.0;

    const kwRight = keywordBand.centerX + keywordBand.width / 2;
    const semRight = semanticBand.centerX + semanticBand.width / 2;
    const hybridLeft = hybridBand.centerX - hybridBand.width / 2;

    const kwMergeTick = buildConnector(
      kwRight,
      keywordBand.z,
      hybridLeft,
      hybridBand.z - 0.65,
      FLOOR_Y + 0.005
    );
    const semMergeTick = buildConnector(
      semRight,
      semanticBand.z,
      hybridLeft,
      hybridBand.z + 0.65,
      FLOOR_Y + 0.005
    );
    const kwSplitTick = buildConnector(
      transformX + 0.72,
      transformZ - 0.35,
      keywordBand.centerX - keywordBand.width / 2,
      keywordBand.z,
      FLOOR_Y + 0.005
    );
    const semSplitTick = buildConnector(
      transformX + 0.72,
      transformZ + 0.35,
      semanticBand.centerX - semanticBand.width / 2,
      semanticBand.z,
      FLOOR_Y + 0.005
    );

    return {
      keywordBand,
      semanticBand,
      hybridBand,
      rerankX,
      rerankZ,
      kwMergeTick,
      semMergeTick,
      kwSplitTick,
      semSplitTick,
    };
  }, [nodes]);

  const {
    keywordBand,
    semanticBand,
    hybridBand,
    rerankX,
    rerankZ,
    kwMergeTick,
    semMergeTick,
    kwSplitTick,
    semSplitTick,
  } = layout;

  const kwHalfD = keywordBand.depth / 2;
  const kwLeft = keywordBand.centerX - keywordBand.width / 2;
  const semHalfD = semanticBand.depth / 2;
  const semLeft = semanticBand.centerX - semanticBand.width / 2;
  const hybHalfD = hybridBand.depth / 2;
  const hybLeft = hybridBand.centerX - hybridBand.width / 2;
  const rerankWidth = 2.6;
  const rerankDepth = 2.55;
  const rerankColor = rerankerEnabled
    ? ADVANCED_LANE_COLORS.optional
    : ADVANCED_LANE_COLORS.passthrough;

  return (
    <group name="advanced-rag-lane-guides">
      {/* Lane A — Keyword Retrieval (BM25, z = -3.4) */}
      <group>
        <mesh
          position={[keywordBand.centerX, FLOOR_Y, keywordBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[keywordBand.width, keywordBand.depth]} />
          <meshBasicMaterial
            color="#1c1205"
            transparent
            opacity={0.72}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[keywordBand.centerX, FLOOR_Y + 0.004, keywordBand.z - kwHalfD]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[keywordBand.width, 0.048]} />
          <meshBasicMaterial
            color={keywordBand.color}
            transparent
            opacity={0.5}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[keywordBand.centerX, FLOOR_Y + 0.004, keywordBand.z + kwHalfD]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[keywordBand.width, 0.03]} />
          <meshBasicMaterial
            color={keywordBand.color}
            transparent
            opacity={0.3}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[kwLeft, FLOOR_Y + 0.004, keywordBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[0.042, keywordBand.depth]} />
          <meshBasicMaterial
            color={keywordBand.color}
            transparent
            opacity={0.42}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[kwLeft + keywordBand.width, FLOOR_Y + 0.004, keywordBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[0.042, keywordBand.depth]} />
          <meshBasicMaterial
            color={keywordBand.color}
            transparent
            opacity={0.42}
            depthWrite={false}
          />
        </mesh>
        <Html
          position={[keywordBand.centerX, LABEL_Y, keywordBand.z - kwHalfD - 0.85]}
          center
          zIndexRange={[1, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-amber-400/45 bg-slate-950/88 px-2 py-0.5 text-[8.5px] font-semibold tracking-[0.12em] text-amber-300">
            LANE A · KEYWORD RETRIEVAL (BM25)
          </div>
        </Html>
      </group>

      {/* Lane B — Semantic Retrieval (Dense, z = +3.4) */}
      <group>
        <mesh
          position={[semanticBand.centerX, FLOOR_Y, semanticBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[semanticBand.width, semanticBand.depth]} />
          <meshBasicMaterial
            color="#061624"
            transparent
            opacity={0.72}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[semanticBand.centerX, FLOOR_Y + 0.004, semanticBand.z + semHalfD]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[semanticBand.width, 0.048]} />
          <meshBasicMaterial
            color={semanticBand.color}
            transparent
            opacity={0.5}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[semanticBand.centerX, FLOOR_Y + 0.004, semanticBand.z - semHalfD]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[semanticBand.width, 0.03]} />
          <meshBasicMaterial
            color={semanticBand.color}
            transparent
            opacity={0.3}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[semLeft, FLOOR_Y + 0.004, semanticBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[0.042, semanticBand.depth]} />
          <meshBasicMaterial
            color={semanticBand.color}
            transparent
            opacity={0.42}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[semLeft + semanticBand.width, FLOOR_Y + 0.004, semanticBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[0.042, semanticBand.depth]} />
          <meshBasicMaterial
            color={semanticBand.color}
            transparent
            opacity={0.42}
            depthWrite={false}
          />
        </mesh>
        <Html
          position={[semanticBand.centerX, LABEL_Y, semanticBand.z + semHalfD + 0.65]}
          center
          zIndexRange={[1, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-sky-400/45 bg-slate-950/88 px-2 py-0.5 text-[8.5px] font-semibold tracking-[0.12em] text-sky-300">
            LANE B · SEMANTIC RETRIEVAL (DENSE)
          </div>
        </Html>
      </group>

      {/* Hybrid / RRF Convergence Zone */}
      <group>
        <mesh
          position={[hybridBand.centerX, PAD_Y, hybridBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[hybridBand.width, hybridBand.depth]} />
          <meshBasicMaterial
            color="#130d26"
            transparent
            opacity={0.72}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[hybridBand.centerX, PAD_Y + 0.003, hybridBand.z - hybHalfD]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[hybridBand.width, 0.042]} />
          <meshBasicMaterial
            color={hybridBand.color}
            transparent
            opacity={0.46}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[hybridBand.centerX, PAD_Y + 0.003, hybridBand.z + hybHalfD]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[hybridBand.width, 0.042]} />
          <meshBasicMaterial
            color={hybridBand.color}
            transparent
            opacity={0.46}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[hybLeft, PAD_Y + 0.003, hybridBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[0.04, hybridBand.depth]} />
          <meshBasicMaterial
            color={hybridBand.color}
            transparent
            opacity={0.42}
            depthWrite={false}
          />
        </mesh>
        <mesh
          position={[hybLeft + hybridBand.width, PAD_Y + 0.003, hybridBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[0.04, hybridBand.depth]} />
          <meshBasicMaterial
            color={hybridBand.color}
            transparent
            opacity={0.42}
            depthWrite={false}
          />
        </mesh>
        {/* Subtle dual-tone convergence accent ring */}
        <mesh
          position={[hybridBand.centerX, PAD_Y + 0.004, hybridBand.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <ringGeometry args={[1.08, 1.15, 48]} />
          <meshBasicMaterial
            color={hybridBand.color}
            transparent
            opacity={0.28}
            depthWrite={false}
          />
        </mesh>
        <Html
          position={[hybridBand.centerX, LABEL_Y, hybridBand.z - hybHalfD - 0.92]}
          center
          zIndexRange={[1, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-purple-400/45 bg-slate-950/88 px-2 py-0.5 text-[8.5px] font-semibold tracking-[0.12em] text-purple-300">
            HYBRID · RRF CONVERGENCE ZONE
          </div>
        </Html>
      </group>

      {/* Optional Rerank Bay (dashed frame, pink/amber when ON, muted slate when OFF) */}
      <group>
        <mesh
          position={[rerankX, PAD_Y, rerankZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[rerankWidth, rerankDepth]} />
          <meshBasicMaterial
            color={rerankerEnabled ? "#1c0d1b" : "#0b111c"}
            transparent
            opacity={rerankerEnabled ? 0.68 : 0.56}
            depthWrite={false}
          />
        </mesh>
        <DashedRectBorder
          centerX={rerankX}
          centerZ={rerankZ}
          width={rerankWidth}
          depth={rerankDepth}
          color={rerankColor}
          opacity={rerankerEnabled ? 0.56 : 0.36}
          y={PAD_Y + 0.004}
        />
        <Html
          position={[rerankX, LABEL_Y, rerankZ + rerankDepth / 2 + 0.72]}
          center
          zIndexRange={[1, 0]}
        >
          <div
            className={`pointer-events-none select-none whitespace-nowrap rounded border bg-slate-950/88 px-2 py-0.5 text-[8.5px] font-semibold tracking-[0.12em] ${
              rerankerEnabled
                ? "border-pink-400/45 text-pink-300"
                : "border-slate-500/45 text-slate-400"
            }`}
          >
            {rerankerEnabled
              ? "OPTIONAL RERANK BAY · EXP"
              : "OPTIONAL RERANK BAY · OFF"}
          </div>
        </Html>
      </group>

      {/* Subtle floor guide ticks connecting lanes with split & Hybrid Convergence pad */}
      {[
        { seg: kwSplitTick, color: ADVANCED_LANE_COLORS.keyword, opacity: 0.24 },
        { seg: semSplitTick, color: ADVANCED_LANE_COLORS.semantic, opacity: 0.24 },
        { seg: kwMergeTick, color: ADVANCED_LANE_COLORS.keyword, opacity: 0.36 },
        { seg: semMergeTick, color: ADVANCED_LANE_COLORS.semantic, opacity: 0.36 },
      ].map(({ seg, color, opacity }, idx) => (
        <mesh
          key={`tick-${idx}`}
          position={seg.position}
          rotation={[0, seg.angleY, 0]}
          raycast={NOOP_RAYCAST}
        >
          <boxGeometry args={[seg.length, 0.006, 0.036]} />
          <meshBasicMaterial
            color={color}
            transparent
            opacity={opacity}
            depthWrite={false}
          />
        </mesh>
      ))}
    </group>
  );
}
