"use client";

import { useMemo } from "react";
import { Html } from "@react-three/drei";
import { QuadraticBezierCurve3, Vector3 } from "three";
import type {
  AgenticPlanConfig,
  ArchitectureNode,
  ExecutionSource,
} from "../../visualization/types";
import {
  AGENTIC_FIXED_ACTIONS,
  getAgenticRecursionLimit,
  normalizeAgenticConfig,
  type AgenticDemoStateSnapshot,
  type AgenticReconstructedState,
} from "../../visualization/agentic-rag-3d";

export interface AgenticRagLaneGuidesProps {
  nodes?: ArchitectureNode[];
  agenticConfig?: AgenticPlanConfig;
  activeStrategyAction?: string | null;
  executionSource?: ExecutionSource;
  demoState?: AgenticDemoStateSnapshot | null;
  reconstructedState?: AgenticReconstructedState | null;
}

// Shared no-op raycast handler so decorative floor guides never block picking or OrbitControls.
const NOOP_RAYCAST = () => {};

const FLOOR_Y = -0.605;
const PAD_Y = -0.59;
const LABEL_Y = -0.54;

interface ZoneBounds {
  centerX: number;
  width: number;
  centerZ: number;
  depth: number;
}

function computeZoneBounds(
  targetNodes: ArchitectureNode[],
  fallbackCenterX: number,
  fallbackWidth: number,
  fallbackCenterZ: number,
  fallbackDepth: number,
  padX: number,
  padZ: number
): ZoneBounds {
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
    width: Math.max(2.6, maxX - minX + padX * 2),
    centerZ: (minZ + maxZ) / 2,
    depth: Math.max(2.1, maxZ - minZ + padZ * 2),
  };
}

function SolidZoneBorder({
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

function DashedZoneBorder({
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
  const thickness = 0.036;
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

interface FloorArcDash {
  x: number;
  z: number;
  len: number;
  angleY: number;
}

function buildDashedCurveFloorDashes(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  dashCount = 14
): FloorArcDash[] {
  const curve = new QuadraticBezierCurve3(
    new Vector3(p0[0], 0, p0[1]),
    new Vector3(p1[0], 0, p1[1]),
    new Vector3(p2[0], 0, p2[1])
  );
  const out: FloorArcDash[] = [];
  const step = 1 / dashCount;
  for (let i = 0; i < dashCount; i++) {
    const t0 = i * step + step * 0.16;
    const t1 = (i + 1) * step - step * 0.18;
    if (t1 <= t0) continue;
    const a = curve.getPointAt(t0);
    const b = curve.getPointAt(t1);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    out.push({
      x: (a.x + b.x) / 2,
      z: (a.z + b.z) / 2,
      len,
      angleY: -Math.atan2(dz, dx),
    });
  }
  return out;
}

export function AgenticRagLaneGuides({
  nodes = [],
  agenticConfig,
  activeStrategyAction = null,
  executionSource = "static",
  demoState = null,
  reconstructedState = null,
}: AgenticRagLaneGuidesProps) {
  const cfg = useMemo(
    () => normalizeAgenticConfig(agenticConfig),
    [agenticConfig]
  );
  const recursionLimit = getAgenticRecursionLimit(cfg.maxIterations);

  const {
    entryZone,
    loopZone,
    directPos,
    guardPos,
    generatePos,
    strategyHubCenterX,
    loopFloorArcDashes,
  } = useMemo(() => {
    const byId = new Map<string, ArchitectureNode>();
    for (const n of nodes) {
      byId.set(n.id, n);
    }

    const entryNodes = [
      byId.get("corpus_loader"),
      byId.get("analyze"),
    ].filter((n): n is ArchitectureNode => Boolean(n));

    const loopNodes = [
      byId.get("select_strategy"),
      byId.get("retrieve"),
      byId.get("grade_evidence"),
      byId.get("rewrite_query"),
    ].filter((n): n is ArchitectureNode => Boolean(n));

    const directNode = byId.get("direct_answer");
    const guardNode = byId.get("loop_guard");
    const genNode = byId.get("generate");
    const selectNode = byId.get("select_strategy");
    const retrieveNode = byId.get("retrieve");
    const gradeNode = byId.get("grade_evidence");
    const rewriteNode = byId.get("rewrite_query");

    const selectX = selectNode?.position3d[0] ?? -2.8;
    const retrieveX = retrieveNode?.position3d[0] ?? 1.8;
    const gradeX = gradeNode?.position3d[0] ?? 6.4;
    const rewriteX = rewriteNode?.position3d[0] ?? 1.8;
    const rewriteZ = rewriteNode?.position3d[2] ?? -4.8;

    // Dashed floor loop arc connecting grade_evidence -> rewrite_query -> select_strategy
    const arcRight = buildDashedCurveFloorDashes(
      [gradeX, 0.0],
      [(gradeX + rewriteX) / 2 + 1.1, rewriteZ * 0.68],
      [rewriteX, rewriteZ],
      11
    );
    const arcLeft = buildDashedCurveFloorDashes(
      [rewriteX, rewriteZ],
      [(rewriteX + selectX) / 2 - 1.1, rewriteZ * 0.68],
      [selectX, 0.0],
      11
    );

    return {
      entryZone: computeZoneBounds(entryNodes, -9.7, 7.6, 0.0, 2.8, 1.7, 1.4),
      loopZone: computeZoneBounds(loopNodes, 1.8, 12.6, -2.1, 8.2, 1.7, 1.5),
      directPos: directNode?.position3d ?? ([-7.6, 0.25, 5.2] as const),
      guardPos: guardNode?.position3d ?? ([8.2, 0.35, 4.6] as const),
      generatePos: genNode?.position3d ?? ([11.6, 0.55, 0.0] as const),
      strategyHubCenterX: (selectX + retrieveX) / 2,
      loopFloorArcDashes: [...arcRight, ...arcLeft],
    };
  }, [nodes]);

  const resolvedStrategy = useMemo(() => {
    if (activeStrategyAction) return activeStrategyAction;
    if (executionSource === "demo" && demoState?.selectedStrategy) {
      return demoState.selectedStrategy;
    }
    if (executionSource === "real" && reconstructedState?.selectedStrategy) {
      return reconstructedState.selectedStrategy;
    }
    return null;
  }, [activeStrategyAction, demoState, executionSource, reconstructedState]);

  const activeStateView =
    executionSource === "demo"
      ? demoState
      : executionSource === "real"
      ? reconstructedState
      : null;

  return (
    <group name="agentic-rag-lane-guides">
      {/* 1. Entry & Orchestrator Zone (corpus_loader + analyze) */}
      <group>
        <mesh
          position={[entryZone.centerX, FLOOR_Y, entryZone.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[entryZone.width, entryZone.depth]} />
          <meshBasicMaterial
            color="#111631"
            transparent
            opacity={0.72}
            depthWrite={false}
          />
        </mesh>
        <SolidZoneBorder
          centerX={entryZone.centerX}
          centerZ={entryZone.centerZ}
          width={entryZone.width}
          depth={entryZone.depth}
          color="#818cf8"
          opacity={0.45}
          y={FLOOR_Y + 0.004}
        />
        <Html
          position={[
            entryZone.centerX,
            LABEL_Y,
            entryZone.centerZ + entryZone.depth / 2 + 0.44,
          ]}
          center
          zIndexRange={[2, 0]}
        >
          <div
            style={{ pointerEvents: "none" }}
            className="pointer-events-none select-none whitespace-nowrap rounded border border-indigo-400/40 bg-slate-950/85 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.09em] text-indigo-300/95"
          >
            ENTRY &amp; ORCHESTRATOR · QueryAnalysis
          </div>
        </Html>
      </group>

      {/* 2. Bounded Retrieval Loop Arena (select_strategy, retrieve, grade_evidence, rewrite_query) */}
      <group>
        <mesh
          position={[loopZone.centerX, FLOOR_Y, loopZone.centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[loopZone.width, loopZone.depth]} />
          <meshBasicMaterial
            color="#071625"
            transparent
            opacity={0.68}
            depthWrite={false}
          />
        </mesh>
        <DashedZoneBorder
          centerX={loopZone.centerX}
          centerZ={loopZone.centerZ}
          width={loopZone.width}
          depth={loopZone.depth}
          color="#38bdf8"
          opacity={0.42}
          y={FLOOR_Y + 0.004}
        />
        {/* Floor dashed retry loop arc indicator */}
        {loopFloorArcDashes.map((seg, idx) => (
          <mesh
            key={`loop-arc-${idx}`}
            position={[seg.x, FLOOR_Y + 0.012, seg.z]}
            rotation={[-Math.PI / 2, 0, seg.angleY]}
            raycast={NOOP_RAYCAST}
          >
            <planeGeometry args={[seg.len, 0.045]} />
            <meshBasicMaterial
              color="#fb923c"
              transparent
              opacity={0.48}
              depthWrite={false}
            />
          </mesh>
        ))}
        <Html
          position={[
            loopZone.centerX,
            LABEL_Y,
            loopZone.centerZ - loopZone.depth / 2 - 0.65,
          ]}
          center
          zIndexRange={[2, 0]}
        >
          <div
            style={{ pointerEvents: "none" }}
            className="pointer-events-none select-none whitespace-nowrap rounded border border-sky-400/45 bg-slate-950/85 px-2.5 py-0.5 text-[8.5px] font-semibold uppercase tracking-[0.1em] text-sky-300/95"
          >
            BOUNDED RETRIEVAL LOOP ARENA · StateGraph (max {cfg.maxIterations} iter)
          </div>
        </Html>
      </group>

      {/* 3. Direct Shortcut Pad (direct_answer) */}
      <group>
        <mesh
          position={[directPos[0], PAD_Y, directPos[2]]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[3.1, 2.2]} />
          <meshBasicMaterial
            color="#06211a"
            transparent
            opacity={0.68}
            depthWrite={false}
          />
        </mesh>
        <DashedZoneBorder
          centerX={directPos[0]}
          centerZ={directPos[2]}
          width={3.1}
          depth={2.2}
          color="#10b981"
          opacity={0.5}
          y={PAD_Y + 0.004}
        />
        <Html
          position={[directPos[0], LABEL_Y, directPos[2] + 1.48]}
          center
          zIndexRange={[2, 0]}
        >
          <div
            style={{ pointerEvents: "none" }}
            className="pointer-events-none select-none whitespace-nowrap rounded border border-emerald-400/45 bg-slate-950/85 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.1em] text-emerald-300/95"
          >
            DIRECT SHORTCUT · needs_retrieval=False
          </div>
        </Html>
      </group>

      {/* 4. Guardrail & Budget Gate Pad (loop_guard) */}
      <group>
        <mesh
          position={[guardPos[0], PAD_Y, guardPos[2]]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[4.1, 2.4]} />
          <meshBasicMaterial
            color="#261019"
            transparent
            opacity={0.7}
            depthWrite={false}
          />
        </mesh>
        <DashedZoneBorder
          centerX={guardPos[0]}
          centerZ={guardPos[2]}
          width={4.1}
          depth={2.4}
          color="#f43f5e"
          opacity={0.52}
          y={PAD_Y + 0.004}
        />
        <Html
          position={[guardPos[0], LABEL_Y, guardPos[2] + 1.56]}
          center
          zIndexRange={[2, 0]}
        >
          <div
            style={{ pointerEvents: "none" }}
            className="pointer-events-none select-none whitespace-nowrap rounded border border-rose-400/45 bg-slate-950/85 px-2 py-0.5 text-[8px] font-medium tracking-wide text-rose-200/95"
          >
            GUARDRAIL GATE · max {cfg.maxIterations} iter · {cfg.maxLlmCalls} calls · rec={recursionLimit}
          </div>
        </Html>
      </group>

      {/* 5. Grounded Output Zone (generate) */}
      <group>
        <mesh
          position={[generatePos[0], FLOOR_Y, generatePos[2]]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[3.4, 2.8]} />
          <meshBasicMaterial
            color="#19102c"
            transparent
            opacity={0.72}
            depthWrite={false}
          />
        </mesh>
        <SolidZoneBorder
          centerX={generatePos[0]}
          centerZ={generatePos[2]}
          width={3.4}
          depth={2.8}
          color="#a855f7"
          opacity={0.48}
          y={FLOOR_Y + 0.004}
        />
        <Html
          position={[generatePos[0], LABEL_Y, generatePos[2] + 1.84]}
          center
          zIndexRange={[2, 0]}
        >
          <div
            style={{ pointerEvents: "none" }}
            className="pointer-events-none select-none whitespace-nowrap rounded border border-purple-400/45 bg-slate-950/85 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.09em] text-purple-300/95"
          >
            GROUNDED OUTPUT · LLM
          </div>
        </Html>
      </group>

      {/* 6. 3 Fixed Strategy Action Pads below select_strategy / retrieve */}
      <group>
        <mesh
          position={[strategyHubCenterX, PAD_Y - 0.004, 3.55]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[8.6, 1.75]} />
          <meshBasicMaterial
            color="#0b1324"
            transparent
            opacity={0.75}
            depthWrite={false}
          />
        </mesh>
        <SolidZoneBorder
          centerX={strategyHubCenterX}
          centerZ={3.55}
          width={8.6}
          depth={1.75}
          color="#a855f7"
          opacity={0.34}
          y={PAD_Y + 0.001}
          thickness={0.028}
        />
        <Html
          position={[strategyHubCenterX, LABEL_Y, 2.48]}
          center
          zIndexRange={[2, 0]}
        >
          <div
            style={{ pointerEvents: "none" }}
            className="pointer-events-none select-none whitespace-nowrap rounded border border-purple-400/45 bg-slate-950/90 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.09em] text-purple-200"
          >
            Fixed Strategy Actions (No @tool Registry)
          </div>
        </Html>

        {AGENTIC_FIXED_ACTIONS.map((action, idx) => {
          const padX = strategyHubCenterX + (idx - 1) * 2.72;
          const padZ = 3.65;
          const isChosen = resolvedStrategy === action.id;
          return (
            <group key={action.id}>
              <mesh
                position={[padX, PAD_Y + 0.005, padZ]}
                rotation={[-Math.PI / 2, 0, 0]}
                raycast={NOOP_RAYCAST}
              >
                <planeGeometry args={[2.32, 0.96]} />
                <meshBasicMaterial
                  color={isChosen ? "#2e1065" : "#0f172a"}
                  transparent
                  opacity={isChosen ? 0.92 : 0.72}
                  depthWrite={false}
                />
              </mesh>
              <SolidZoneBorder
                centerX={padX}
                centerZ={padZ}
                width={2.32}
                depth={0.96}
                color={isChosen ? "#c084fc" : "#475569"}
                opacity={isChosen ? 0.95 : 0.45}
                y={PAD_Y + 0.008}
                thickness={isChosen ? 0.042 : 0.025}
              />
              <Html
                position={[padX, LABEL_Y, padZ]}
                center
                zIndexRange={[2, 0]}
              >
                <div
                  style={{ pointerEvents: "none" }}
                  className={`pointer-events-none select-none whitespace-nowrap rounded border px-2 py-0.5 text-center ${
                    isChosen
                      ? "border-purple-300/90 bg-purple-950/90 text-purple-100 shadow-lg"
                      : "border-slate-700/80 bg-slate-950/85 text-slate-400"
                  }`}
                >
                  <div className="text-[8.5px] font-bold tracking-wide">
                    {action.shortLabel}
                  </div>
                  <div className="text-[7.5px] opacity-85">{action.label}</div>
                </div>
              </Html>
            </group>
          );
        })}
      </group>

      {/* 7. Foreground Workflow-Local AgentState Floor Plate */}
      <group>
        <mesh
          position={[0.2, FLOOR_Y, 7.15]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={NOOP_RAYCAST}
        >
          <planeGeometry args={[10.4, 1.55]} />
          <meshBasicMaterial
            color="#0a1220"
            transparent
            opacity={0.78}
            depthWrite={false}
          />
        </mesh>
        <SolidZoneBorder
          centerX={0.2}
          centerZ={7.15}
          width={10.4}
          depth={1.55}
          color="#22d3ee"
          opacity={0.36}
          y={FLOOR_Y + 0.004}
          thickness={0.03}
        />
        <Html
          position={[0.2, LABEL_Y, 7.15]}
          center
          zIndexRange={[2, 0]}
        >
          <div
            style={{ pointerEvents: "none" }}
            className="pointer-events-none select-none whitespace-nowrap rounded border border-cyan-400/40 bg-slate-950/90 px-3 py-1 text-center shadow-md"
          >
            <div className="text-[8.5px] font-semibold uppercase tracking-[0.11em] text-cyan-300">
              Workflow-Local AgentState · Ephemeral Single-Turn State · No Checkpointer
            </div>
            <div className="mt-0.5 flex items-center justify-center gap-2 text-[8px] text-slate-300">
              <span>
                iter:{" "}
                <strong className="text-slate-100">
                  {activeStateView?.iteration ?? "—"}/{cfg.maxIterations}
                </strong>
              </span>
              <span>·</span>
              <span>
                strategy:{" "}
                <strong className="text-purple-300">
                  {resolvedStrategy ?? "—"}
                </strong>
              </span>
              <span>·</span>
              <span>
                score:{" "}
                <strong className="text-amber-300">
                  {typeof activeStateView?.latestScore === "number"
                    ? activeStateView.latestScore.toFixed(2)
                    : "—"}
                </strong>
              </span>
              <span>·</span>
              <span>
                calls:{" "}
                <strong className="text-cyan-200">
                  {typeof activeStateView?.llmCalls === "number"
                    ? `${activeStateView.llmCalls}/${cfg.maxLlmCalls}`
                    : `—/${cfg.maxLlmCalls}`}
                </strong>
              </span>
            </div>
          </div>
        </Html>
      </group>
    </group>
  );
}
