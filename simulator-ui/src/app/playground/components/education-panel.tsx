"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Bot,
  Boxes,
  CheckCircle2,
  GitCompare,
  Layers,
  Network,
  Sparkles,
  Zap,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  EDUCATION_COMPARISON_PAIRS,
  EDUCATION_MATRIX_ROWS,
  mergeStrategyWithFallback,
} from "../helpers";
import type { StrategyId, StrategyMeta } from "../types";
import { ArchitectureDiagram } from "./architecture-diagram";

const STRATEGY_ICONS: Record<StrategyId, React.ComponentType<{ className?: string }>> = {
  naive: Zap,
  advanced: Layers,
  modular: Boxes,
  graph: Network,
  agentic: Bot,
};

export function EducationPanel({
  strategies,
  onTryStrategy,
}: {
  strategies: StrategyMeta[];
  onTryStrategy?: (id: StrategyId) => void;
}) {
  const enriched = useMemo(
    () => strategies.map((s) => mergeStrategyWithFallback(s)),
    [strategies]
  );
  const [selectedId, setSelectedId] = useState<StrategyId>(
    enriched[0]?.id ?? "naive"
  );

  const selected = useMemo(
    () => enriched.find((s) => s.id === selectedId) || enriched[0],
    [enriched, selectedId]
  );

  return (
    <div className="space-y-6">
      {/* Architecture Quick-Jump Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {enriched.map((s) => {
          const Icon = STRATEGY_ICONS[s.id];
          const isSelected = s.id === selected.id;
          return (
            <button
              key={s.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setSelectedId(s.id)}
              className={`rounded-xl border p-3.5 text-left transition-all ${
                isSelected
                  ? "border-primary bg-primary/5 shadow-sm ring-1 ring-primary/40"
                  : "bg-background hover:border-primary/40 hover:bg-muted/30"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span
                  className={`inline-flex rounded-lg p-2 ${
                    isSelected
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                  {s.steps.length} steps
                </span>
              </div>
              <div className="font-semibold text-sm">{s.name}</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground line-clamp-2">
                {s.tagline}
              </div>
            </button>
          );
        })}
      </div>

      {/* Focused Interactive Card for the Selected Architecture */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 rounded-full border bg-primary/10 px-2.5 py-0.5 text-[10px] font-semibold text-primary">
                <BookOpen className="h-3 w-3" />
                Interactive Architecture Deep Dive
              </div>
              <CardTitle className="text-xl">{selected.name}</CardTitle>
              <CardDescription className="max-w-3xl text-sm">
                {selected.description}
              </CardDescription>
            </div>
            {onTryStrategy && (
              <button
                type="button"
                onClick={() => onTryStrategy(selected.id)}
                className="inline-flex items-center rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                Try {selected.name}
              </button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* Architecture Diagram */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Pipeline Flow
            </p>
            <ArchitectureDiagram strategy={selected.id} />
          </div>

          {/* How It Works (Numbered Steps) & Repository Components */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-lg border bg-muted/20 p-4 lg:col-span-2 space-y-2.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                How It Works
              </p>
              <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {selected.steps.map((step, idx) => (
                  <li
                    key={`${selected.id}-step-${idx}`}
                    className="flex items-start gap-2.5 rounded-md border bg-background p-2.5 text-xs"
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-[10px] font-bold text-primary">
                      {idx + 1}
                    </span>
                    <span className="pt-0.5 text-foreground font-medium">{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="rounded-lg border bg-muted/20 p-4 space-y-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">
                  Main Components
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {selected.uses_existing_modules.map((mod) => (
                    <span
                      key={mod}
                      className="rounded border bg-background px-2 py-0.5 font-mono text-[10px] text-foreground"
                    >
                      {mod}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                  Suitable Use Cases
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {selected.when_to_use}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                  Why It Differs
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {selected.differs_from}
                </p>
              </div>
            </div>
          </div>

          {/* Advantages & Limitations */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                Advantages
              </p>
              <ul className="space-y-1.5 text-xs text-foreground/90">
                {selected.advantages.map((adv, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                    <span>{adv}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                <AlertCircle className="h-4 w-4" />
                Limitations
              </p>
              <ul className="space-y-1.5 text-xs text-foreground/90">
                {selected.limitations.map((lim, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>{lim}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* All 5 Architectures Overview Cards */}
      <div className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            All Five Architectures at a Glance
          </h2>
          <p className="text-xs text-muted-foreground">
            Every architecture in this playground maps directly to components in ArchAgenticRAG.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {enriched.map((s) => {
            const Icon = STRATEGY_ICONS[s.id];
            return (
              <Card key={`overview-${s.id}`} className="flex flex-col">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <span className="inline-flex rounded-md bg-primary/10 p-1.5 text-primary">
                      <Icon className="h-4 w-4" />
                    </span>
                    {s.name}
                  </CardTitle>
                  <CardDescription className="text-[11px]">{s.tagline}</CardDescription>
                </CardHeader>
                <CardContent className="flex-1 space-y-2.5 text-xs">
                  <p className="text-muted-foreground leading-relaxed">{s.description}</p>
                  <div>
                    <span className="font-semibold text-foreground">Best for: </span>
                    <span className="text-muted-foreground">{s.when_to_use}</span>
                  </div>
                  <div className="rounded-md border bg-muted/30 p-2 text-[11px] text-muted-foreground">
                    <span className="font-semibold text-foreground">Differs: </span>
                    {s.differs_from}
                  </div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {s.uses_existing_modules.map((m) => (
                      <span
                        key={m}
                        className="rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Explicit Side-by-Side Comparison Pairs */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <GitCompare className="h-4 w-4 text-primary" />
          <h2 className="text-lg font-semibold tracking-tight">
            Key Side-by-Side Architecture Comparisons
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {EDUCATION_COMPARISON_PAIRS.map((pair) => (
            <Card key={pair.id} className="overflow-hidden">
              <CardHeader className="pb-2 bg-muted/20 border-b">
                <CardTitle className="text-sm">{pair.title}</CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-md border bg-background p-3 space-y-1.5">
                    <p className="font-semibold text-foreground">{pair.leftLabel}</p>
                    <ul className="space-y-1 text-muted-foreground">
                      {pair.leftPoints.map((pt, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted-foreground" />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-md border border-primary/30 bg-primary/5 p-3 space-y-1.5">
                    <p className="font-semibold text-primary">{pair.rightLabel}</p>
                    <ul className="space-y-1 text-foreground/90">
                      {pair.rightPoints.map((pt, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                <p className="rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
                  <span className="font-semibold text-foreground">Takeaway: </span>
                  {pair.takeaway}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* Comparison Matrix Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Architecture Comparison Matrix</CardTitle>
          <CardDescription>
            Quick reference comparing retrieval mechanisms, state, cost, and latency trade-offs across all 5 architectures.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-xs">
              <thead className="bg-muted/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5">Architecture</th>
                  <th className="px-3 py-2.5">Retrieval</th>
                  <th className="px-3 py-2.5">Query Transform</th>
                  <th className="px-3 py-2.5">Reranking</th>
                  <th className="px-3 py-2.5">Graph / State</th>
                  <th className="px-3 py-2.5">LLM Calls</th>
                  <th className="px-3 py-2.5">Latency Profile</th>
                  <th className="px-3 py-2.5">Best For</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {EDUCATION_MATRIX_ROWS.map((row) => (
                  <tr key={row.id} className="hover:bg-muted/20">
                    <td className="px-3 py-2.5 font-semibold whitespace-nowrap">{row.name}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{row.retrieval}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{row.queryTransform}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{row.reranking}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{row.graphOrState}</td>
                    <td className="px-3 py-2.5 font-mono whitespace-nowrap">{row.llmCalls}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{row.latencyProfile}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{row.bestFor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
