"use client";

import { useMemo } from "react";
import { Html } from "@react-three/drei";
import type {
  ArchitectureNode,
  ModularPlanConfig,
} from "../../visualization/types";
import {
  MODULAR_BAY_LABELS,
  MODULAR_MODULE_COLORS,
  normalizeModularConfig,
  type ModularModuleGroup,
} from "../../visualization/modular-rag-3d";

interface ModularRagLaneGuidesProps {
  nodes: ArchitectureNode[];
  modularConfig?: ModularPlanConfig;
}

// Shared no-op raycast handler so decorative floor guides never block picking or OrbitControls.
const NOOP_RAYCAST = () => {};

const FLOOR_Y = -0.605;
const PAD_Y = -0.59;
const LABEL_Y = -0.55;

interface BayBounds {
  centerX: number;
  width: number;
  centerZ: number;
  depth: number;
  color: string;
}

function computeBayBounds(
  targetNodes: ArchitectureNode[],
  fallbackCenterX: number,
  fallbackWidth: number,
  fallbackCenterZ: number,
  fallbackDepth: number,
  padX: number,
  padZ: number,
  color: string
): BayBounds {
  if (targetNodes.length === 0) {
    return {
      centerX: fallbackCenterX,
      width: fallbackWidth,
      centerZ: fallbackCenterZ,
      depth: fallbackDepth,
      color,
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
    width: Math.max(2.6, maxX - minX + padX * 2),
    centerZ: (minZ + maxZ) / 2,
    depth: Math.max(2.4, maxZ - minZ + padZ * 2),
    color,
  };
}

interface FloorSegment {
  position: [number, number, number];
  length: number;
  angleY: number;
}

function buildFloorConnector(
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

function SolidBayBorder({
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
  const thickness = 0.038;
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

const RETRIEVER_SLOT_IDS = [
  "dense_retriever",
  "mmr_retriever",
  "hybrid_retriever",
] as const;

export function ModularRagLaneGuides({
  nodes,
  modularConfig,
}: ModularRagLaneGuidesProps) {
  const cfg = useMemo(
    () => normalizeModularConfig(modularConfig),
    [modularConfig]
  );
  const rerankerEnabled = cfg.reranker !== "none";
  const transformEnabled = cfg.queryTransform !== "none";

  const layout = useMemo(() => {
    const byGroup = (group: ModularModuleGroup) =>
      nodes.filter((n) => n.metadata?.moduleGroup === group);

    const bayA = computeBayBounds(
      byGroup("ingestion"),
      -8.5,
      6.5,
      -3.8,
      2.45,
      1.55,
      1.22,
      MODULAR_MODULE_COLORS.ingestion
    );
    const bayB = computeBayBounds(
      byGroup("embedding"),
      -1.4,
      6.7,
      -3.8,
      2.45,
      1.55,
      1.22,
      MODULAR_MODULE_COLORS.embedding
    );
    const bayC = computeBayBounds(
      byGroup("query"),
      -8.3,
      6.9,
      1.8,
      2.45,
      1.55,
      1.22,
      MODULAR_MODULE_COLORS.query
    );
    const bayD = computeBayBounds(
      byGroup("retrieval"),
      0.0,
      3.4,
      1.8,
      6.6,
      1.7,
      1.1,
      MODULAR_MODULE_COLORS.retrieval
    );
    const bayE = computeBayBounds(
      byGroup("reranking"),
      4.2,
      2.7,
      1.8,
      2.55,
      1.35,
      1.28,
      rerankerEnabled ? MODULAR_MODULE_COLORS.reranking : "#64748b"
    );
    const bayF = computeBayBounds(
      byGroup("context_generation"),
      10.8,
      9.5,
      1.8,
      2.65,
      1.55,
      1.32,
      MODULAR_MODULE_COLORS.context_generation
    );

    const retrieverSlots = RETRIEVER_SLOT_IDS.map((slotId, idx) => {
      const node = nodes.find((n) => n.id === slotId);
      const isSelected =
        node?.metadata?.isSelectedRetriever === true ||
        (slotId === "dense_retriever" && cfg.retriever === "dense") ||
        (slotId === "mmr_retriever" && cfg.retriever === "mmr") ||
        (slotId === "hybrid_retriever" && cfg.retriever === "hybrid_rrf");
      return {
        id: slotId,
        x: node ? node.position3d[0] : 0.0,
        z: node ? node.position3d[2] : -0.4 + idx * 2.2,
        isSelected,
      };
    });

    const vectorStoreNode = nodes.find((n) => n.id === "vector_store");
    const vsX = vectorStoreNode ? vectorStoreNode.position3d[0] : 0.4;

    const connectors = [
      // A -> B
      {
        seg: buildFloorConnector(
          bayA.centerX + bayA.width / 2,
          bayA.centerZ,
          bayB.centerX - bayB.width / 2,
          bayB.centerZ,
          FLOOR_Y + 0.005
        ),
        color: MODULAR_MODULE_COLORS.ingestion,
        opacity: 0.42,
      },
      // B -> D vertical bus
      {
        seg: buildFloorConnector(
          vsX,
          bayB.centerZ + bayB.depth / 2,
          bayD.centerX,
          bayD.centerZ - bayD.depth / 2,
          FLOOR_Y + 0.005
        ),
        color: MODULAR_MODULE_COLORS.embedding,
        opacity: 0.44,
      },
      // C -> D
      {
        seg: buildFloorConnector(
          bayC.centerX + bayC.width / 2,
          bayC.centerZ,
          bayD.centerX - bayD.width / 2,
          bayD.centerZ,
          FLOOR_Y + 0.005
        ),
        color: MODULAR_MODULE_COLORS.query,
        opacity: 0.42,
      },
      // D -> E
      {
        seg: buildFloorConnector(
          bayD.centerX + bayD.width / 2,
          bayD.centerZ,
          bayE.centerX - bayE.width / 2,
          bayE.centerZ,
          FLOOR_Y + 0.005
        ),
        color: rerankerEnabled ? MODULAR_MODULE_COLORS.reranking : "#64748b",
        opacity: rerankerEnabled ? 0.42 : 0.22,
      },
      // E -> F
      {
        seg: buildFloorConnector(
          bayE.centerX + bayE.width / 2,
          bayE.centerZ,
          bayF.centerX - bayF.width / 2,
          bayF.centerZ,
          FLOOR_Y + 0.005
        ),
        color: rerankerEnabled
          ? MODULAR_MODULE_COLORS.context_generation
          : "#64748b",
        opacity: rerankerEnabled ? 0.42 : 0.22,
      },
    ];

    return { bayA, bayB, bayC, bayD, bayE, bayF, retrieverSlots, connectors };
  }, [nodes, cfg.retriever, rerankerEnabled]);

  const { bayA, bayB, bayC, bayD, bayE, bayF, retrieverSlots, connectors } =
    layout;

  return (
    <group name="modular-rag-lane-guides">
      {/* Bay A — Input & Ingestion */}
      <group>
        <mesh
          position={[bayA.centerX, FLOOR_Y, bayA.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[bayA.width, bayA.depth]} />
          <meshBasicMaterial
            color="#0e122b"
            transparent
            opacity={0.72}
            depthWrite={false}
          />
        </mesh>
        <SolidBayBorder
          centerX={bayA.centerX}
          centerZ={bayA.centerZ}
          width={bayA.width}
          depth={bayA.depth}
          color={bayA.color}
          opacity={0.42}
          y={FLOOR_Y + 0.004}
        />
        <Html
          position={[bayA.centerX, LABEL_Y, bayA.centerZ - bayA.depth / 2 - 0.65]}
          center
          zIndexRange={[2, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-indigo-400/40 bg-slate-950/75 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.11em] text-indigo-300/85">
            {MODULAR_BAY_LABELS.ingestion.title}
          </div>
        </Html>
      </group>

      {/* Bay B — Embedding & Indexing */}
      <group>
        <mesh
          position={[bayB.centerX, FLOOR_Y, bayB.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[bayB.width, bayB.depth]} />
          <meshBasicMaterial
            color="#160d29"
            transparent
            opacity={0.72}
            depthWrite={false}
          />
        </mesh>
        <SolidBayBorder
          centerX={bayB.centerX}
          centerZ={bayB.centerZ}
          width={bayB.width}
          depth={bayB.depth}
          color={bayB.color}
          opacity={0.42}
          y={FLOOR_Y + 0.004}
        />
        <Html
          position={[bayB.centerX, LABEL_Y, bayB.centerZ - bayB.depth / 2 - 0.65]}
          center
          zIndexRange={[2, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-purple-400/40 bg-slate-950/75 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.11em] text-purple-300/85">
            {MODULAR_BAY_LABELS.embedding.title}
          </div>
        </Html>
      </group>

      {/* Bay C — Query Processing */}
      <group>
        <mesh
          position={[bayC.centerX, FLOOR_Y, bayC.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[bayC.width, bayC.depth]} />
          <meshBasicMaterial
            color="#071a24"
            transparent
            opacity={0.72}
            depthWrite={false}
          />
        </mesh>
        <SolidBayBorder
          centerX={bayC.centerX}
          centerZ={bayC.centerZ}
          width={bayC.width}
          depth={bayC.depth}
          color={bayC.color}
          opacity={transformEnabled ? 0.46 : 0.34}
          y={FLOOR_Y + 0.004}
        />
        <Html
          position={[bayC.centerX, LABEL_Y, bayC.centerZ + bayC.depth / 2 + 0.65]}
          center
          zIndexRange={[2, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-cyan-400/40 bg-slate-950/75 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.11em] text-cyan-300/85">
            {MODULAR_BAY_LABELS.query.title}
            {!transformEnabled ? " · TX OFF" : ""}
          </div>
        </Html>
      </group>

      {/* Bay D — Swappable Retrieval Bay (recessed rack/dock with 3 glowing slot pads) */}
      <group>
        {/* Outer dock base plate */}
        <mesh
          position={[bayD.centerX, FLOOR_Y, bayD.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[bayD.width, bayD.depth]} />
          <meshBasicMaterial
            color="#061422"
            transparent
            opacity={0.82}
            depthWrite={false}
          />
        </mesh>
        <SolidBayBorder
          centerX={bayD.centerX}
          centerZ={bayD.centerZ}
          width={bayD.width}
          depth={bayD.depth}
          color={bayD.color}
          opacity={0.48}
          y={FLOOR_Y + 0.004}
          thickness={0.044}
        />
        {/* Recessed rack side guide rails */}
        {[-1, 1].map((side) => (
          <mesh
            key={`rail-${side}`}
            position={[
              bayD.centerX + side * (bayD.width / 2 - 0.14),
              FLOOR_Y + 0.012,
              bayD.centerZ,
            ]}
            raycast={NOOP_RAYCAST}
          >
            <boxGeometry args={[0.06, 0.014, bayD.depth - 0.28]} />
            <meshBasicMaterial
              color={MODULAR_MODULE_COLORS.retrieval}
              transparent
              opacity={0.28}
              depthWrite={false}
            />
          </mesh>
        ))}

        {/* Individual swappable slot pads (highlight active, dim 2 inactive) */}
        {retrieverSlots.map((slot) => (
          <group key={slot.id}>
            <mesh
              position={[slot.x, PAD_Y, slot.z]}
              rotation={[-Math.PI / 2, 0, 0]}
              raycast={NOOP_RAYCAST}
            >
              <planeGeometry args={[2.55, 1.72]} />
              <meshBasicMaterial
                color={slot.isSelected ? "#0c2b44" : "#0b111c"}
                transparent
                opacity={slot.isSelected ? 0.78 : 0.45}
                depthWrite={false}
              />
            </mesh>
            <SolidBayBorder
              centerX={slot.x}
              centerZ={slot.z}
              width={2.55}
              depth={1.72}
              color={slot.isSelected ? MODULAR_MODULE_COLORS.retrieval : "#475569"}
              opacity={slot.isSelected ? 0.78 : 0.24}
              y={PAD_Y + 0.003}
              thickness={slot.isSelected ? 0.046 : 0.028}
            />
            {slot.isSelected && (
              <mesh
                position={[slot.x, PAD_Y + 0.004, slot.z]}
                rotation={[-Math.PI / 2, 0, 0]}
                raycast={NOOP_RAYCAST}
              >
                <ringGeometry args={[0.88, 0.96, 36]} />
                <meshBasicMaterial
                  color={MODULAR_MODULE_COLORS.retrieval}
                  transparent
                  opacity={0.44}
                  depthWrite={false}
                />
              </mesh>
            )}
          </group>
        ))}

        <Html
          position={[bayD.centerX, LABEL_Y, bayD.centerZ + bayD.depth / 2 + 0.74]}
          center
          zIndexRange={[2, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-sky-400/45 bg-slate-950/75 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.11em] text-sky-300/90">
            {MODULAR_BAY_LABELS.retrieval.title}
          </div>
        </Html>
      </group>

      {/* Bay E — Optional Reranking (dashed slate when OFF, pink/amber accent when ON) */}
      <group>
        <mesh
          position={[bayE.centerX, PAD_Y, bayE.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[bayE.width, bayE.depth]} />
          <meshBasicMaterial
            color={rerankerEnabled ? "#1c0d1b" : "#0b111c"}
            transparent
            opacity={rerankerEnabled ? 0.68 : 0.54}
            depthWrite={false}
          />
        </mesh>
        {rerankerEnabled ? (
          <>
            <SolidBayBorder
              centerX={bayE.centerX}
              centerZ={bayE.centerZ}
              width={bayE.width}
              depth={bayE.depth}
              color={MODULAR_MODULE_COLORS.reranking}
              opacity={0.54}
              y={PAD_Y + 0.004}
            />
            {/* Subtle amber corner ticks when cross-encoder is enabled */}
            {[
              [-1, -1],
              [1, -1],
              [-1, 1],
              [1, 1],
            ].map(([sx, sz], idx) => (
              <mesh
                key={`corner-${idx}`}
                position={[
                  bayE.centerX + sx * (bayE.width / 2 - 0.14),
                  PAD_Y + 0.006,
                  bayE.centerZ + sz * (bayE.depth / 2 - 0.14),
                ]}
                rotation={[-Math.PI / 2, 0, 0]}
                raycast={NOOP_RAYCAST}
              >
                <planeGeometry args={[0.28, 0.05]} />
                <meshBasicMaterial
                  color="#f59e0b"
                  transparent
                  opacity={0.62}
                  depthWrite={false}
                />
              </mesh>
            ))}
          </>
        ) : (
          <DashedRectBorder
            centerX={bayE.centerX}
            centerZ={bayE.centerZ}
            width={bayE.width}
            depth={bayE.depth}
            color="#64748b"
            opacity={0.38}
            y={PAD_Y + 0.004}
          />
        )}
        <Html
          position={[bayE.centerX, LABEL_Y, bayE.centerZ + bayE.depth / 2 + 0.65]}
          center
          zIndexRange={[2, 0]}
        >
          <div
            className={`pointer-events-none select-none whitespace-nowrap rounded border bg-slate-950/75 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.11em] ${
              rerankerEnabled
                ? "border-pink-400/45 text-pink-300/90"
                : "border-slate-500/40 text-slate-400/80"
            }`}
          >
            {MODULAR_BAY_LABELS.reranking.title}
            {rerankerEnabled ? " · ON" : " · OFF"}
          </div>
        </Html>
      </group>

      {/* Bay F — Context & Generation */}
      <group>
        <mesh
          position={[bayF.centerX, FLOOR_Y, bayF.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[bayF.width, bayF.depth]} />
          <meshBasicMaterial
            color="#071b16"
            transparent
            opacity={0.72}
            depthWrite={false}
          />
        </mesh>
        <SolidBayBorder
          centerX={bayF.centerX}
          centerZ={bayF.centerZ}
          width={bayF.width}
          depth={bayF.depth}
          color={bayF.color}
          opacity={0.44}
          y={FLOOR_Y + 0.004}
        />
        <Html
          position={[bayF.centerX, LABEL_Y, bayF.centerZ + bayF.depth / 2 + 0.65]}
          center
          zIndexRange={[2, 0]}
        >
          <div className="pointer-events-none select-none whitespace-nowrap rounded border border-emerald-400/40 bg-slate-950/75 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.11em] text-emerald-300/85">
            {MODULAR_BAY_LABELS.context_generation.title}
          </div>
        </Html>
      </group>

      {/* Subtle floor connector buses between bays */}
      {connectors.map(({ seg, color, opacity }, idx) => (
        <mesh
          key={`bus-${idx}`}
          position={seg.position}
          rotation={[0, seg.angleY, 0]}
          raycast={NOOP_RAYCAST}
        >
          <boxGeometry args={[seg.length, 0.006, 0.04]} />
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
