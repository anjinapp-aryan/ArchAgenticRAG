"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  GitCompare,
  ArrowRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  EDUCATION_COMPARISON_PAIRS,
  EDUCATION_MATRIX_ROWS,
  mergeStrategyWithFallback,
} from "../helpers";
import type { StrategyId, StrategyMeta } from "../types";
import { ArchitecturePicker } from "./architecture-picker";
import { ArchitectureDiagram } from "./architecture-diagram";

export function EducationPanel({
  strategies,
}: {
  strategies: StrategyMeta[];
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
      <ArchitecturePicker strategies={enriched} selected={[selected.id]} onSelect={setSelectedId} />

      {/* Focused Interactive Card for the Selected Architecture */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="text-xl">{selected.name}</CardTitle>
              <CardDescription className="max-w-3xl text-sm">
                {selected.description}
              </CardDescription>
            </div>
            <Button asChild>
              <Link href={`/playground?strategy=${selected.id}`}>
                Try {selected.name}
                <ArrowRight />
              </Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* Architecture Diagram */}
          <div className="space-y-2">
            <p className="text-sm font-medium text-subtle">
              Pipeline Flow
            </p>
            <ArchitectureDiagram strategy={selected.id} />
          </div>

          {/* How It Works (Numbered Steps) & Repository Components */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-lg border bg-muted/20 p-4 lg:col-span-2 space-y-2.5">
              <p className="text-sm font-medium text-subtle">
                How It Works
              </p>
              <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {selected.steps.map((step, idx) => (
                  <li
                    key={`${selected.id}-step-${idx}`}
                    className="flex items-start gap-2.5 rounded-md border bg-background p-2.5 text-xs"
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-xs font-bold text-primary">
                      {idx + 1}
                    </span>
                    <span className="pt-0.5 text-foreground font-medium">{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="rounded-lg border bg-muted/20 p-4 space-y-3">
              <div>
                <p className="text-sm font-medium text-subtle mb-1.5">
                  Main Components
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {selected.uses_existing_modules.map((mod) => (
                    <span
                      key={mod}
                      className="rounded border bg-background px-2 py-0.5 font-mono text-xs text-foreground"
                    >
                      {mod}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-sm font-medium text-subtle mb-1">
                  Suitable Use Cases
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {selected.when_to_use}
                </p>
              </div>
              <div>
                <p className="text-sm font-medium text-subtle mb-1">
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
              <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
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
              <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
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
                <p className="rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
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
          <div role="region" tabIndex={0} aria-label="Architecture table" className="overflow-x-auto rounded-md border">
            <table className="w-full text-xs">
              <thead className="bg-muted/60 text-left text-xs text-subtle">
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
