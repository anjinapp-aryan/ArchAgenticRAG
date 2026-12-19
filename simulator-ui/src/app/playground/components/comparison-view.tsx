"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import type { CompareResponse } from "../types";

export function ComparisonView({ data }: { data: CompareResponse }) {
  const anyMetrics = data.rows.some((r) => r.metrics_available);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Side-by-Side Architecture Comparison</CardTitle>
          <CardDescription>
            Corpus: <span className="font-medium">{data.corpus_label}</span> · Embedding:{" "}
            <span className="font-mono">{data.embedding_model}</span> · Generator:{" "}
            <span className="font-mono">{data.provider_used}/{data.model_used}</span> · Top-{data.top_k}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-2 rounded-md border bg-muted/40 p-2.5 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            <span>{data.shared_settings_note}</span>
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              1. Retrieval Ranking Metrics (ir-measures — separate from answer quality)
            </p>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-xs">
                <thead className="bg-muted/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Architecture</th>
                    <th className="px-2 py-2 text-right">Recall@{data.top_k}</th>
                    <th className="px-2 py-2 text-right">MRR</th>
                    <th className="px-2 py-2 text-right">nDCG@{data.top_k}</th>
                    <th className="px-2 py-2 text-right">Doc Recall@{data.top_k}</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.rows.map((row) => (
                    <tr key={`ret-${row.strategy}`}>
                      <td className="px-3 py-2 font-medium">{row.strategy_name}</td>
                      <td className="px-2 py-2 text-right font-mono">
                        {row.recall_at_k !== null ? row.recall_at_k.toFixed(3) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right font-mono">
                        {row.mrr !== null ? row.mrr.toFixed(3) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right font-mono">
                        {row.ndcg_at_k !== null ? row.ndcg_at_k.toFixed(3) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right font-mono">
                        {row.doc_recall_at_k !== null ? row.doc_recall_at_k.toFixed(3) : "—"}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {row.metrics_available ? "Scored vs qrels" : "No qrels for query"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!anyMetrics && (
              <p className="text-[11px] text-muted-foreground">
                Tip: pick one of the Example Golden Questions to compute Recall@K, MRR, and nDCG against repository qrels.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              2. Operational Metrics (Latency, Context Size, Token Usage, Cost)
            </p>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-xs">
                <thead className="bg-muted/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Architecture</th>
                    <th className="px-2 py-2 text-right">Chunks</th>
                    <th className="px-2 py-2 text-right">Context (~tok)</th>
                    <th className="px-2 py-2 text-right">Retrieval (ms)</th>
                    <th className="px-2 py-2 text-right">Total (ms)</th>
                    <th className="px-2 py-2 text-right">LLM Calls</th>
                    <th className="px-2 py-2 text-right">Tokens</th>
                    <th className="px-3 py-2 text-right">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.rows.map((row) => (
                    <tr key={`ops-${row.strategy}`}>
                      <td className="px-3 py-2 font-medium">
                        <span className="inline-flex items-center gap-1.5">
                          {row.ok ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <AlertCircle className="h-3.5 w-3.5 text-red-500" />
                          )}
                          {row.strategy_name}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right font-mono">{row.chunks_count}</td>
                      <td className="px-2 py-2 text-right font-mono">
                        {row.context_chars} ({row.context_tokens_approx})
                      </td>
                      <td className="px-2 py-2 text-right font-mono">{row.retrieval_latency_ms.toFixed(0)}</td>
                      <td className="px-2 py-2 text-right font-mono font-semibold">{row.total_latency_ms.toFixed(0)}</td>
                      <td className="px-2 py-2 text-right font-mono">{row.llm_calls}</td>
                      <td className="px-2 py-2 text-right font-mono">
                        {row.total_tokens !== null ? row.total_tokens : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">
                        {row.estimated_cost_usd !== null ? `$${row.estimated_cost_usd.toFixed(6)}` : "n/a"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.results.map((res) => (
          <Card key={res.strategy} className="flex flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center justify-between gap-2">
                <span>{res.strategy_name}</span>
                <span className="font-mono text-[11px] font-normal text-muted-foreground">
                  {res.total_latency_ms.toFixed(0)} ms
                </span>
              </CardTitle>
              <CardDescription className="text-[11px] font-mono truncate">
                {res.retriever_mode}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex-1 space-y-3 text-xs">
              {res.error ? (
                <div className="rounded border border-destructive/40 bg-destructive/10 p-2 text-destructive">
                  {res.error}
                </div>
              ) : (
                <div className="rounded-md border bg-primary/5 p-2.5 leading-relaxed whitespace-pre-wrap max-h-[220px] overflow-y-auto">
                  {res.answer}
                </div>
              )}
              <div>
                <p className="text-[10px] uppercase tracking-wide font-semibold text-muted-foreground mb-1">
                  Citations ({res.citations.length})
                </p>
                <div className="flex flex-wrap gap-1">
                  {res.citations.map((c) => (
                    <span
                      key={c.chunk_id}
                      className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px]"
                      title={c.excerpt}
                    >
                      [{c.index}] {c.doc_id}
                    </span>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
