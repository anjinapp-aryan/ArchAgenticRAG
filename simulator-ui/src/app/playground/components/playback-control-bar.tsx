"use client";

import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { TraceStatus } from "../types";
import type {
  ExecutionSource,
  PlaybackSpeed,
  PlaybackStatus,
} from "../visualization/types";
import {
  PLAYBACK_SPEED_OPTIONS,
  type NormalizedPlaybackEvent,
  type PlaybackTimeline,
} from "../visualization/playback";

export interface PlaybackControlBarProps {
  timeline: PlaybackTimeline;
  currentEvent: NormalizedPlaybackEvent | null;
  currentIndex: number;
  effectiveStatus: PlaybackStatus;
  playbackSpeed: number;
  executionSource: ExecutionSource;
  hasRealRun: boolean;
  isDemoSupported: boolean;
  isRunning: boolean;
  prefersReducedMotion: boolean;
  nodeLabelById: Record<string, string>;
  onSelectSource: (source: ExecutionSource) => void;
  onPlayOrResume: () => void;
  onPause: () => void;
  onRestart: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (stepIndex: number) => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
  onSelectNode?: (nodeId: string) => void;
}

const STATUS_BADGE_CONFIG: Record<
  PlaybackStatus,
  { label: string; className: string }
> = {
  idle: {
    label: "Idle",
    className: "border-slate-700 bg-slate-800/80 text-slate-300",
  },
  ready: {
    label: "Ready",
    className: "border-sky-500/40 bg-sky-500/15 text-sky-300",
  },
  playing: {
    label: "Playing",
    className: "border-cyan-500/50 bg-cyan-500/20 text-cyan-200",
  },
  paused: {
    label: "Paused",
    className: "border-amber-500/50 bg-amber-500/15 text-amber-300",
  },
  completed: {
    label: "Completed",
    className: "border-emerald-500/50 bg-emerald-500/15 text-emerald-300",
  },
  failed: {
    label: "Failed",
    className: "border-red-500/50 bg-red-500/15 text-red-300",
  },
  cancelled: {
    label: "Cancelled",
    className: "border-amber-500/50 bg-amber-500/15 text-amber-200",
  },
};

function getStepChipClassName(status: TraceStatus, isActive: boolean): string {
  const base =
    "inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400";
  const activeRing = isActive
    ? " ring-2 ring-cyan-400 ring-offset-1 ring-offset-slate-950"
    : "";

  switch (status) {
    case "completed":
      return `${base} border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25${activeRing}`;
    case "retried":
      return `${base} border-blue-500/40 bg-blue-500/15 text-blue-200 hover:bg-blue-500/25${activeRing}`;
    case "skipped":
    case "fallback":
      return `${base} border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25${activeRing}`;
    case "error":
      return `${base} border-red-500/50 bg-red-500/15 text-red-200 hover:bg-red-500/25${activeRing}`;
    default:
      return `${base} border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800${activeRing}`;
  }
}

function getSourceDescription(source: ExecutionSource): string {
  switch (source) {
    case "demo":
      return "Demo / Simulated — no backend call";
    case "real":
      return "Real Trace — synchronous replay, no backend re-execution";
    default:
      return "Static — structural topology only";
  }
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function PlaybackControlBar({
  timeline,
  currentEvent,
  currentIndex,
  effectiveStatus,
  playbackSpeed,
  executionSource,
  hasRealRun,
  isDemoSupported,
  isRunning,
  prefersReducedMotion,
  nodeLabelById,
  onSelectSource,
  onPlayOrResume,
  onPause,
  onRestart,
  onPrev,
  onNext,
  onSeek,
  onChangeSpeed,
  onSelectNode,
}: PlaybackControlBarProps) {
  const totalSteps = timeline.totalSteps;
  const isDemoLoop = executionSource === "demo";
  const statusConfig = STATUS_BADGE_CONFIG[effectiveStatus] ?? STATUS_BADGE_CONFIG.idle;
  const isPlaying = effectiveStatus === "playing" && !isRunning;
  const isPaused = effectiveStatus === "paused";
  const clampedValue = totalSteps > 0 ? Math.max(0, Math.min(totalSteps - 1, currentIndex)) : 0;

  const prevDisabled =
    totalSteps === 0 ||
    isRunning ||
    (isDemoLoop ? totalSteps <= 1 : currentIndex <= 0);
  const nextDisabled =
    totalSteps === 0 ||
    isRunning ||
    (isDemoLoop ? totalSteps <= 1 : currentIndex >= totalSteps - 1);

  const activeEdgesDisplay = !currentEvent
    ? executionSource === "static"
      ? "Unavailable"
      : "None"
    : currentEvent.activeEdgeIds.length > 0
      ? `${currentEvent.activeEdgeIds.length} (${currentEvent.activeEdgeIds.join(", ")})`
      : "None";

  const durationDisplay =
    currentEvent &&
    typeof currentEvent.durationMs === "number" &&
    Number.isFinite(currentEvent.durationMs) &&
    currentEvent.durationMs > 0
      ? `${currentEvent.durationMs.toFixed(1)} ms`
      : "N/A";

  const metadataKeys = currentEvent ? Object.keys(currentEvent.metadata ?? {}) : [];

  return (
    <div
      data-testid="playback-control-bar"
      role="region"
      aria-label="Execution playback controls"
      className="rounded-xl border border-slate-800 bg-slate-950/95 p-3 text-slate-100 shadow-sm space-y-3"
    >
      {/* Top Bar: Source Switcher, Status Badge, Transport, Speed, Position */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {/* Source Mode Switcher + Distinction Label */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Execution source mode"
            className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900/90 p-0.5"
          >
            <button
              type="button"
              aria-pressed={executionSource === "static"}
              disabled={isRunning}
              onClick={() => onSelectSource("static")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                executionSource === "static"
                  ? "bg-slate-700 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Layers className="h-3 w-3" />
              Static
            </button>
            <button
              type="button"
              aria-pressed={executionSource === "demo"}
              disabled={!isDemoSupported || isRunning}
              onClick={() => onSelectSource("demo")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                executionSource === "demo"
                  ? "bg-cyan-500/25 text-cyan-200 border border-cyan-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Sparkles className="h-3 w-3" />
              Demo
            </button>
            <button
              type="button"
              aria-pressed={executionSource === "real"}
              disabled={!hasRealRun}
              onClick={() => onSelectSource("real")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                executionSource === "real"
                  ? "bg-emerald-500/25 text-emerald-200 border border-emerald-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Activity className="h-3 w-3" />
              Real
            </button>
          </div>

          <span className="rounded-md border border-slate-800 bg-slate-900/70 px-2 py-0.5 text-[11px] text-slate-300">
            {getSourceDescription(executionSource)}
          </span>

          <span
            data-testid="playback-status-badge"
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusConfig.className}`}
          >
            {effectiveStatus === "completed" && <CheckCircle2 className="h-3 w-3" />}
            {effectiveStatus === "failed" && <XCircle className="h-3 w-3" />}
            {effectiveStatus === "cancelled" && <AlertTriangle className="h-3 w-3" />}
            {statusConfig.label}
          </span>
        </div>

        {/* Transport + Speed + Position Counter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-0.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Restart playback"
              disabled={totalSteps === 0 || isRunning}
              onClick={onRestart}
              className="h-7 px-2 text-xs text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Previous event"
              disabled={prevDisabled}
              onClick={onPrev}
              className="h-7 px-2 text-xs text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            {isPlaying ? (
              <Button
                type="button"
                size="sm"
                variant="default"
                aria-label="Pause playback"
                disabled={isRunning}
                onClick={onPause}
                className="h-7 bg-cyan-600 px-2.5 text-xs text-white hover:bg-cyan-500"
              >
                <Pause className="mr-1 h-3.5 w-3.5" />
                Pause
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="default"
                aria-label={isPaused ? "Resume playback" : "Play playback"}
                disabled={totalSteps === 0 || isRunning}
                onClick={onPlayOrResume}
                className="h-7 bg-cyan-600 px-2.5 text-xs text-white hover:bg-cyan-500 disabled:opacity-40"
              >
                <Play className="mr-1 h-3.5 w-3.5" />
                {isPaused ? "Resume" : "Play"}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Next event"
              disabled={nextDisabled}
              onClick={onNext}
              className="h-7 px-2 text-xs text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          {/* Speed Selector */}
          <div
            role="group"
            aria-label="Playback speed"
            className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900/90 p-0.5"
          >
            {PLAYBACK_SPEED_OPTIONS.map((speed) => (
              <button
                key={speed}
                type="button"
                aria-label={`Playback speed ${speed}x`}
                aria-pressed={playbackSpeed === speed}
                onClick={() => onChangeSpeed(speed)}
                className={`rounded-md px-2 py-1 font-mono text-[11px] transition-colors ${
                  playbackSpeed === speed
                    ? "bg-slate-700 font-semibold text-cyan-300"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {speed}x
              </button>
            ))}
          </div>

          {/* Position Counter */}
          <span
            data-testid="playback-position"
            className="rounded-md border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-200"
          >
            {totalSteps > 0 ? Math.max(1, currentIndex + 1) : 0} / {totalSteps}
          </span>
        </div>
      </div>

      {prefersReducedMotion && (
        <div
          role="note"
          className="flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200"
        >
          <Info className="h-3.5 w-3.5 shrink-0" />
          <span>
            Reduced motion preference detected — auto-play timer is disabled; use Step, Scrubber, or Arrow keys to navigate.
          </span>
        </div>
      )}

      {/* Timeline Scrubber & Clickable Step Strip */}
      <div data-testid="playback-scrubber" className="space-y-2">
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={0}
            max={Math.max(0, totalSteps - 1)}
            value={clampedValue}
            disabled={totalSteps === 0 || isRunning}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Seek execution timeline"
            className="h-1.5 w-full cursor-pointer accent-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
          />
        </div>

        {totalSteps > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {timeline.events.map((ev, idx) => {
              const isActive = idx === currentIndex;
              return (
                <button
                  key={ev.eventId}
                  type="button"
                  disabled={isRunning}
                  aria-current={isActive ? "step" : undefined}
                  onClick={() => onSeek(idx)}
                  className={getStepChipClassName(ev.status, isActive)}
                >
                  <span className="font-mono text-[10px] opacity-80">#{idx + 1}</span>
                  <span className="whitespace-nowrap">{ev.label}</span>
                  {typeof ev.durationMs === "number" && ev.durationMs > 0 && (
                    <span className="font-mono text-[10px] opacity-75">
                      {ev.durationMs.toFixed(0)}ms
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Normalized Event Inspector */}
      <div
        data-testid="event-inspector-panel"
        className="rounded-lg border border-slate-800/90 bg-slate-900/75 p-2.5 text-xs"
      >
        {currentEvent ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-cyan-200">
                  #{currentEvent.sequenceNumber + 1}
                </span>
                <span className="font-semibold text-slate-100">
                  {currentEvent.label}
                </span>
                <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                  {currentEvent.eventType}
                </span>
                <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                  {currentEvent.status}
                </span>
                {currentEvent.decision && (
                  <span className="rounded border border-purple-500/40 bg-purple-500/15 px-1.5 py-0.5 font-mono text-[10px] text-purple-200">
                    Decision: {currentEvent.decision}
                  </span>
                )}
                {currentEvent.iteration !== null && (
                  <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                    Iter {currentEvent.iteration}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1 font-mono">
                  <Clock className="h-3 w-3" />
                  {durationDisplay}
                </span>
                <span>
                  {currentEvent.architecture.toUpperCase()} ·{" "}
                  {currentEvent.sourceMode === "demo" ? "Demo (Simulated)" : "Real Trace"}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-3 text-[11px]">
              <div className="space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Event Type / Sequence # / Architecture
                </div>
                <div className="text-slate-200">
                  <span className="font-mono">{currentEvent.eventType}</span> · #
                  {currentEvent.sequenceNumber + 1} · {currentEvent.architecture} (
                  {currentEvent.sourceMode})
                </div>
              </div>

              <div className="space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Status / Duration / Timestamp
                </div>
                <div className="text-slate-200">
                  <span className="font-mono">{currentEvent.status}</span> ·{" "}
                  <span className="font-mono">{durationDisplay}</span> ·{" "}
                  <span className="text-slate-400">
                    {currentEvent.timestamp ?? "N/A (not emitted by backend)"}
                  </span>
                </div>
              </div>

              <div className="space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Active Edges
                </div>
                <div className="font-mono text-slate-200 break-words">
                  {activeEdgesDisplay}
                </div>
              </div>

              <div className="space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Active Nodes
                </div>
                {currentEvent.activeNodeIds.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {currentEvent.activeNodeIds.map((nodeId) => (
                      <button
                        key={nodeId}
                        type="button"
                        onClick={() => onSelectNode?.(nodeId)}
                        className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/25"
                      >
                        {nodeLabelById[nodeId] ?? nodeId}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="text-slate-400">None</span>
                )}
              </div>

              <div className="space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Input Summary
                </div>
                <div className="text-slate-200 break-words">
                  {currentEvent.inputSummary ?? "N/A"}
                </div>
              </div>

              <div className="space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Output Summary
                </div>
                <div className="text-slate-200 break-words">
                  {currentEvent.outputSummary ?? "N/A"}
                </div>
              </div>
            </div>

            <div className="space-y-0.5 text-[11px]">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                Error Information
              </div>
              {currentEvent.errorSummary ? (
                <div className="rounded border border-red-500/40 bg-red-500/15 px-2 py-1 text-red-200">
                  {currentEvent.errorSummary}
                </div>
              ) : (
                <div className="text-slate-400">None</div>
              )}
            </div>

            <details className="rounded border border-slate-800 bg-slate-950/80 px-2.5 py-1.5 text-[11px]">
              <summary className="cursor-pointer font-medium text-slate-300 hover:text-white">
                Inspect Normalized Event &amp; Metadata JSON
              </summary>
              <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Metadata{" "}
                    {metadataKeys.length === 0 ? "(empty {})" : `(${metadataKeys.length} keys)`}
                  </div>
                  <pre className="max-h-40 overflow-auto rounded bg-slate-900 p-2 font-mono text-[10px] text-slate-300">
                    {safeJsonStringify(currentEvent.metadata ?? {})}
                  </pre>
                </div>
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Raw Trace Event
                  </div>
                  {currentEvent.rawTraceEvent ? (
                    <pre className="max-h-40 overflow-auto rounded bg-slate-900 p-2 font-mono text-[10px] text-slate-300">
                      {safeJsonStringify(currentEvent.rawTraceEvent)}
                    </pre>
                  ) : (
                    <div className="rounded bg-slate-900 p-2 text-[10px] text-slate-400">
                      Unavailable (simulated demo event — no backend trace payload)
                    </div>
                  )}
                </div>
              </div>
            </details>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            <Info className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>
              {executionSource === "static"
                ? "Static topology preview — no backend query is running. Switch to Demo for simulated step-by-step playback, or run a query to replay a Real trace."
                : isRunning
                  ? "Executing live query — playback timeline will populate when trace events arrive."
                  : `No trace events available (${statusConfig.label}).`}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
