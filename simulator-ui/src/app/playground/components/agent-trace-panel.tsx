"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertTriangle, CheckCircle2, Clock, GitBranch, RotateCw, ShieldAlert, SkipForward } from "lucide-react";
import { countRetrievalAttempts } from "../helpers";
import type { TraceEvent } from "../types";

export function AgentTracePanel({
  trace,
  llmCalls,
  maxIterations,
  maxLlmCalls,
}: {
  trace: TraceEvent[];
  llmCalls: number;
  maxIterations?: number;
  maxLlmCalls?: number;
}) {
  const iterations =
    trace.length > 0 ? Math.max(0, ...trace.map((t) => t.iteration || 0)) : 0;
  const retrievalAttempts = countRetrievalAttempts(trace);
  const maxLatency = Math.max(1, ...trace.map((t) => t.latency_ms || 0));

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <GitBranch className="h-4 w-4 text-primary" />
              Agentic Decision Trace (LangGraph)
            </CardTitle>
            <CardDescription>
              Bounded state machine decisions, evidence grades, query rewrites, and loop safeguards.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
            <span className="rounded-full border bg-muted/50 px-2.5 py-0.5">
              Iterations: {iterations}{maxIterations ? ` / ${maxIterations}` : ""}
            </span>
            <span className="rounded-full border bg-muted/50 px-2.5 py-0.5">
              Retrieval Attempts: {retrievalAttempts}
            </span>
            <span className="rounded-full border bg-muted/50 px-2.5 py-0.5">
              LLM Calls: {llmCalls}{maxLlmCalls ? ` / ${maxLlmCalls}` : ""}
            </span>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="relative space-y-2.5 border-l-2 border-muted pl-4 ml-2">
          {trace.map((ev, i) => {
            const Icon =
              ev.status === "error"
                ? AlertTriangle
                : ev.status === "retried"
                ? RotateCw
                : ev.step === "loop_guard" || ev.step === "budget_guard"
                ? ShieldAlert
                : ev.status === "skipped" || ev.status === "fallback"
                ? SkipForward
                : CheckCircle2;

            const iconColor =
              ev.status === "error"
                ? "text-red-500"
                : ev.status === "retried"
                ? "text-blue-500"
                : ev.step === "loop_guard" ||
                  ev.step === "budget_guard" ||
                  ev.status === "skipped" ||
                  ev.status === "fallback"
                ? "text-amber-500"
                : "text-emerald-500";

            const pct = Math.min(100, Math.round(((ev.latency_ms || 0) / maxLatency) * 100));

            return (
              <div
                key={`${ev.step}-${ev.iteration}-${i}`}
                className="relative rounded-lg border bg-muted/30 p-3 text-xs space-y-1.5"
              >
                <span className="absolute -left-[25px] top-3.5 flex h-4 w-4 items-center justify-center rounded-full bg-background ring-2 ring-muted">
                  <Icon className={`h-3.5 w-3.5 ${iconColor}`} />
                </span>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-semibold uppercase text-[11px]">{ev.step}</span>
                    {ev.iteration > 0 && (
                      <span className="rounded bg-background border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        iter {ev.iteration}
                      </span>
                    )}
                    {ev.decision && (
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                        {ev.decision}
                      </span>
                    )}
                  </div>
                  {ev.latency_ms > 0 && (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                      <Clock className="h-3 w-3" />
                      {ev.latency_ms.toFixed(0)} ms
                    </span>
                  )}
                </div>
                <p className="text-muted-foreground leading-relaxed">{ev.detail}</p>
                {ev.latency_ms > 0 && (
                  <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-primary/60" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
