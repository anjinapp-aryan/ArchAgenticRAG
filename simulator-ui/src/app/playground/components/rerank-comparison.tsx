"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertTriangle, ArrowDown, ArrowRight, ArrowUp, Minus, Sparkles } from "lucide-react";
import { JINA_EXPERIMENTAL_NOTICE } from "../helpers";
import type { BeforeAfterRanking } from "../types";

export function RerankComparison({ data }: { data: BeforeAfterRanking }) {
  const promoted = data.comparisons.filter((c) => c.status === "promoted").length;
  const demoted = data.comparisons.filter((c) => c.status === "demoted").length;
  const dropped = data.comparisons.filter((c) => c.status === "dropped").length;
  const added = data.comparisons.filter((c) => c.status === "new").length;
  const isExperimentalJina = data.final_method.includes("jina-reranker-v1-tiny-en");

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Before vs. After Reranking</CardTitle>
            <CardDescription>
              {data.candidate_method} ({data.candidates.length} candidates) → {data.final_method} ({data.reranked.length} selected)
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300">
              ↑ {promoted} promoted
            </span>
            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-amber-700 dark:text-amber-300">
              ↓ {demoted} demoted
            </span>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-muted-foreground">
              {dropped} filtered
            </span>
            {added > 0 && (
              <span className="rounded-full bg-blue-500/15 px-2.5 py-0.5 text-blue-700 dark:text-blue-300">
                +{added} added
              </span>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {isExperimentalJina && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{JINA_EXPERIMENTAL_NOTICE}</span>
          </div>
        )}
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-xs">
            <thead className="bg-muted/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Passage & Selection Reason</th>
                <th className="px-2 py-2 text-center">Before</th>
                <th className="px-2 py-2 text-center">→</th>
                <th className="px-2 py-2 text-center">After</th>
                <th className="px-2 py-2 text-center">Delta</th>
                <th className="px-2 py-2 text-right">Cand. Score</th>
                <th className="px-3 py-2 text-right">
                  {data.final_method.includes("rerank") ? "Rerank Score" : "Final Score"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.comparisons.map((row) => {
                const isSelected = row.final_rank !== null;
                return (
                  <tr
                    key={row.chunk_id}
                    className={
                      isSelected
                        ? "bg-background hover:bg-muted/30"
                        : "bg-muted/20 text-muted-foreground/75"
                    }
                  >
                    <td className="px-3 py-2 max-w-[340px]" title={row.why_selected || undefined}>
                      <div className="font-medium text-foreground truncate">
                        {row.doc_id}
                        {row.section ? ` › ${row.section}` : ""}
                        <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
                          {row.chunk_id}
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">{row.text_preview}</div>
                      {row.why_selected && (
                        <div className="mt-0.5 text-[10px] text-primary/80 leading-snug">
                          {row.why_selected}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2 text-center font-mono">
                      {row.candidate_rank !== null ? `#${row.candidate_rank}` : "—"}
                    </td>
                    <td className="px-2 py-2 text-center">
                      <ArrowRight className="mx-auto h-3.5 w-3.5 text-muted-foreground" />
                    </td>
                    <td className="px-2 py-2 text-center font-mono font-semibold">
                      {row.final_rank !== null ? `#${row.final_rank}` : "cut"}
                    </td>
                    <td className="px-2 py-2 text-center">
                      {row.status === "promoted" && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                          <ArrowUp className="h-3 w-3" />+{row.rank_delta}
                        </span>
                      )}
                      {row.status === "demoted" && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                          <ArrowDown className="h-3 w-3" />{row.rank_delta}
                        </span>
                      )}
                      {row.status === "unchanged" && (
                        <span className="inline-flex items-center gap-0.5 text-muted-foreground">
                          <Minus className="h-3 w-3" />0
                        </span>
                      )}
                      {row.status === "dropped" && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          dropped
                        </span>
                      )}
                      {row.status === "new" && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                          <Sparkles className="h-3 w-3" />new
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right font-mono text-muted-foreground">
                      {row.candidate_score !== null ? row.candidate_score.toFixed(4) : "—"}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-medium">
                      {row.final_score !== null ? row.final_score.toFixed(4) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
