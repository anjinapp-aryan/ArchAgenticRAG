"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import type { CompareResponse } from "../types";

export function ComparisonView({ data }: { data: CompareResponse }) {
  const anyMetrics = data.rows.some((r) => r.metrics_available);
  const showDocRankMetrics = data.rows.some(
    (r) =>
      (r.doc_mrr !== undefined && r.doc_mrr !== null) ||
      (r.doc_ndcg_at_k !== undefined && r.doc_ndcg_at_k !== null)
  );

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
                    {showDocRankMetrics && (
                      <>
                        <th className="px-2 py-2 text-right">Doc MRR</th>
                        <th className="px-2 py-2 text-right">Doc nDCG@{data.top_k}</th>
                      </>
                    )}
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
                      {showDocRankMetrics && (
                        <>
                          <td className="px-2 py-2 text-right font-mono">
                            {row.doc_mrr !== undefined && row.doc_mrr !== null
                              ? row.doc_mrr.toFixed(3)
                              : "—"}
                          </td>
                          <td className="px-2 py-2 text-right font-mono">
                            {row.doc_ndcg_at_k !== undefined && row.doc_ndcg_at_k !== null
                              ? row.doc_ndcg_at_k.toFixed(3)
                              : "—"}
                          </td>
                        </>
                      )}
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
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-muted-foreground pt-0.5">
                <span>
                  {res.provider_used}/{res.model_used}
                </span>
                {(res.provider_used !== data.provider_used ||
                  res.model_used !== data.model_used) && (
                  <span className="rounded border border-amber-500/50 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-sans font-semibold text-amber-700 dark:text-amber-300">
                    Fallback provider
                  </span>
                )}
              </div>
            </CardHeader>
            <CardContent className="flex-1 space-y-3 text-xs">
              {res.warnings.length > 0 && (
                <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-800 dark:text-amber-300 space-y-1">
                  {res.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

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
                <div className="space-y-1.5 max-h-[170px] overflow-y-auto pr-1">
                  {res.citations.map((c) => (
                    <div
                      key={c.chunk_id}
                      className="rounded border bg-muted/40 p-2 space-y-0.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                        <span className="font-semibold text-foreground">
                          [{c.index}] {c.doc_id}
                          {c.section ? ` › ${c.section}` : ""}
                        </span>
                        <span className="font-mono text-muted-foreground">{c.chunk_id}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground line-clamp-2">{c.excerpt}</p>
                    </div>
                  ))}
                  {res.citations.length === 0 && (
                    <p className="text-[11px] text-muted-foreground">No citations.</p>
                  )}
                </div>
              </div>

              <details className="rounded-md border bg-background px-2.5 py-1.5">
                <summary className="cursor-pointer font-medium text-[11px] text-muted-foreground">
                  Retrieved Evidence ({res.retrieved_chunks.length} chunks)
                </summary>
                <div className="mt-2 space-y-2 max-h-[220px] overflow-y-auto pr-1">
                  {res.retrieved_chunks.map((ch) => (
                    <div key={ch.chunk_id} className="rounded border bg-muted/20 p-2 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                        <span className="font-semibold text-foreground">
                          #{ch.rank} {ch.doc_id}
                          {ch.section ? ` › ${ch.section}` : ""}
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {ch.score !== null && (
                            <span className="rounded bg-muted px-1 py-0.5 font-mono">
                              {ch.score_key ? `${ch.score_key}: ` : ""}
                              {ch.score.toFixed(4)}
                            </span>
                          )}
                          {ch.compressed && (
                            <span className="rounded bg-blue-500/15 px-1 py-0.5 text-blue-700 dark:text-blue-300 font-medium">
                              compressed {ch.original_chars}→{ch.final_chars}
                            </span>
                          )}
                          {ch.is_neighbor && (
                            <span className="rounded bg-purple-500/15 px-1 py-0.5 text-purple-700 dark:text-purple-300 font-medium">
                              neighbor of {ch.neighbor_of}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-[11px] text-muted-foreground line-clamp-3 whitespace-pre-wrap">
                        {ch.text}
                      </p>
                    </div>
                  ))}
                  {res.retrieved_chunks.length === 0 && (
                    <p className="text-[11px] text-muted-foreground">No chunks retrieved.</p>
                  )}
                </div>
              </details>

              <details className="rounded-md border bg-background px-2.5 py-1.5">
                <summary className="cursor-pointer font-medium text-[11px] text-muted-foreground">
                  Execution Trace ({res.trace.length} steps)
                </summary>
                <div className="mt-2 space-y-1.5 max-h-[200px] overflow-y-auto pr-1">
                  {res.trace.map((ev, i) => (
                    <div
                      key={`${ev.step}-${ev.iteration}-${i}`}
                      className="rounded border bg-muted/20 p-2 space-y-0.5 text-[10px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="font-mono font-semibold uppercase text-foreground">
                            {ev.step}
                          </span>
                          {ev.decision && (
                            <span className="rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-primary">
                              {ev.decision}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-muted-foreground">
                          {ev.status} · {ev.latency_ms.toFixed(1)} ms
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-snug">{ev.detail}</p>
                    </div>
                  ))}
                  {res.trace.length === 0 && (
                    <p className="text-[11px] text-muted-foreground">No trace events recorded.</p>
                  )}
                </div>
              </details>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
