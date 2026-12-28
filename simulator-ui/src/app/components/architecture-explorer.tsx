"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ArchitectureDiagram } from "@/app/playground/components/architecture-diagram";
import { EDUCATION_MATRIX_ROWS, FALLBACK_STRATEGIES } from "@/app/playground/helpers";
import { STRATEGY_ICONS } from "@/app/playground/strategy-icons";
import type { StrategyId } from "@/app/playground/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Pick an architecture and see its real pipeline graph, the same one the playground runs. */
export function ArchitectureExplorer() {
  const [selectedId, setSelectedId] = useState<StrategyId>("agentic");
  const selected = FALLBACK_STRATEGIES.find((s) => s.id === selectedId) ?? FALLBACK_STRATEGIES[0];
  const facts = EDUCATION_MATRIX_ROWS.find((row) => row.id === selected.id);

  return (
    <div className="grid overflow-hidden rounded-xl border bg-card lg:grid-cols-[17rem_1fr]">
      <div
        role="group"
        aria-label="Architecture"
        className="grid grid-cols-2 border-b sm:grid-cols-5 lg:flex lg:flex-col lg:border-b-0 lg:border-r"
      >
        {FALLBACK_STRATEGIES.map((strategy) => {
          const Icon = STRATEGY_ICONS[strategy.id];
          const isSelected = strategy.id === selected.id;
          return (
            <button
              key={strategy.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setSelectedId(strategy.id)}
              className={cn(
                "flex items-center gap-3 px-4 py-4 last:max-sm:col-span-2 lg:px-5 text-left font-medium transition-colors -outline-offset-2 lg:flex-1",
                isSelected ? "bg-primary/10 text-primary" : "text-subtle hover:bg-elevated hover:text-foreground"
              )}
            >
              <Icon className="h-4 w-4" />
              {strategy.name}
            </button>
          );
        })}
      </div>

      <div className="min-w-0 space-y-5 p-5 sm:p-7">
        <p className="max-w-3xl leading-relaxed text-subtle">{selected.description}</p>
        <ArchitectureDiagram key={selected.id} strategy={selected.id} />
        <div className="flex flex-wrap items-end justify-between gap-5">
          {facts && (
            <dl className="flex flex-wrap gap-x-10 gap-y-3 text-sm">
              <div>
                <dt className="text-muted-foreground">Best for</dt>
                <dd className="mt-0.5">{facts.bestFor}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">LLM calls</dt>
                <dd className="mt-0.5">{facts.llmCalls}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Latency</dt>
                <dd className="mt-0.5">{facts.latencyProfile}</dd>
              </div>
            </dl>
          )}
          <Button variant="outline" asChild>
            <Link href={`/playground?strategy=${selected.id}`}>
              Run {selected.name}
              <ArrowRight />
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
