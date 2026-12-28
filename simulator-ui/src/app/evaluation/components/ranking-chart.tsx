"use client";

import { useState } from "react";
import { BASELINE_ID, type RankedExperiment } from "../data";
import { cn } from "@/lib/utils";

const METRICS = [
  {
    key: "recallAt4",
    label: "Recall@4",
    help: "Share of the relevant chunks that appear in the first four results.",
  },
  {
    key: "mrr",
    label: "MRR",
    help: "How high the first relevant chunk ranks. 1.0 means it is always first.",
  },
  {
    key: "ndcgAt4",
    label: "nDCG@4",
    help: "Ranking quality of the first four results, rewarding relevant chunks near the top.",
  },
] as const;

type MetricKey = (typeof METRICS)[number]["key"];

/** One measure at a time on a fixed 0 to 1 axis, with the baseline marked on every row. */
export function RankingChart({ experiments }: { experiments: RankedExperiment[] }) {
  const [metricKey, setMetricKey] = useState<MetricKey>("recallAt4");
  const metric = METRICS.find((m) => m.key === metricKey) ?? METRICS[0];
  const baseline = experiments.find((e) => e.id === BASELINE_ID)?.ranking[metricKey] ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Ranking metric">
        {METRICS.map((m) => (
          <button
            key={m.key}
            type="button"
            aria-pressed={m.key === metricKey}
            onClick={() => setMetricKey(m.key)}
            className={cn(
              "rounded-md border px-3 py-1.5 text-sm font-medium transition-colors",
              m.key === metricKey
                ? "border-primary bg-primary/10 text-primary"
                : "text-subtle hover:border-input hover:text-foreground"
            )}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="text-sm text-subtle">{metric.help}</p>

      <ul className="space-y-1">
        {experiments.map((experiment) => {
          const value = experiment.ranking[metricKey];
          const delta = value - baseline;
          const isBaseline = experiment.id === BASELINE_ID;
          return (
            <li
              key={experiment.id}
              className="group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 rounded-md px-2 py-2 hover:bg-elevated/60 md:grid-cols-[19rem_1fr_8.5rem]"
            >
              <span className="text-sm">
                {experiment.name}
                {isBaseline && <span className="text-muted-foreground"> (baseline)</span>}
              </span>
              <span className="order-last col-span-2 md:order-none md:col-span-1">
                <span className="relative block h-3 border-l border-input/60">
                  <span
                    key={metricKey}
                    className={cn(
                      "absolute inset-y-0 left-0 origin-left animate-grow-x rounded-r",
                      isBaseline ? "bg-slate-500" : "bg-primary"
                    )}
                    style={{ width: `${value * 100}%` }}
                  />
                  <span
                    aria-hidden
                    className="absolute -inset-y-1.5 border-l border-dashed border-foreground/50"
                    style={{ left: `${baseline * 100}%` }}
                  />
                </span>
              </span>
              <span className="text-right font-mono text-sm tabular-nums">
                {value.toFixed(3)}
                {!isBaseline && (
                  <span className="ml-2 inline-block w-14 text-xs text-subtle">
                    {delta >= 0 ? "+" : "−"}
                    {Math.abs(delta).toFixed(3)}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">
        Bars start at 0 and the track ends at 1.0. The dashed line is the baseline; the second number is
        the difference from it.
      </p>
    </div>
  );
}
