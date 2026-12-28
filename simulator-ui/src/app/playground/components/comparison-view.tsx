"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import { getAnsweringProviders, PROVIDER_LABELS } from "../providers";
import { RunWarnings } from "./run-warnings";
import type { CompareResponse } from "../types";

/** Say so when another provider than the one asked first wrote the answer. */
function AnsweredBy({ asked, calls }: { asked: string; calls: Array<Record<string, unknown>> }) {
  const others = getAnsweringProviders(calls).filter((provider) => provider !== asked);
  if (others.length === 0) return null;
  return (
    <span className="rounded border border-warning/50 bg-warning/10 px-1.5 py-0.5 font-sans font-medium text-warning">
      Answered by {others.map((provider) => PROVIDER_LABELS[provider] ?? provider).join(", ")}
    </span>
  );
}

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
          <CardTitle className="text-base">Comparison</CardTitle>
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
            <p className="text-sm font-medium text-subtle">
              Retrieval quality
            </p>
            <div role="region" tabIndex={0} aria-label="Comparison table" className="overflow-x-auto rounded-md border">
              <table className="w-full whitespace-nowrap text-sm">
                <thead className="bg-muted/60 text-left text-xs text-subtle">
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
                        {row.metrics_available ? "Scored" : "No labels for this question"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!anyMetrics && (
              <p className="text-xs text-muted-foreground">
                Retrieval quality needs labeled answers. Pick an example question to see scores.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium text-subtle">
              Time, tokens and cost
            </p>
            <div role="region" tabIndex={0} aria-label="Comparison table" className="overflow-x-auto rounded-md border">
              <table className="w-full whitespace-nowrap text-sm">
                <thead className="bg-muted/60 text-left text-xs text-subtle">
                  <tr>
                    <th className="px-3 py-2">Architecture</th>
                    <th className="px-2 py-2 text-right">Chunks</th>
                    <th className="px-2 py-2 text-right">Context characters (tokens)</th>
                    <th className="px-2 py-2 text-right">Retrieval (ms)</th>
                    <th className="px-2 py-2 text-right">Total (ms)</th>
                    <th className="px-2 py-2 text-right">LLM calls</th>
                    <th className="px-2 py-2 text-right">Tokens</th>
                    <th className="px-3 py-2 text-right">Estimated cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.rows.map((row) => (
                    <tr key={`ops-${row.strategy}`}>
                      <td className="px-3 py-2 font-medium">
                        <span className="inline-flex items-center gap-1.5">
                          {row.ok ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                          ) : (
                            <AlertCircle className="h-3.5 w-3.5 text-destructive" />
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

      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.results.map((res) => (
          <Card key={res.strategy} className="flex flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center justify-between gap-2">
                <span>{res.strategy_name}</span>
                <span className="font-mono text-xs font-normal text-muted-foreground">
                  {res.total_latency_ms.toFixed(0)} ms
                </span>
              </CardTitle>
              <CardDescription className="text-xs font-mono truncate">
                {res.retriever_mode}
              </CardDescription>
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono text-muted-foreground pt-0.5">
                <span>{res.provider_used}/{res.model_used}</span>
                <AnsweredBy asked={res.provider_used} calls={res.usage.provider_calls} />
              </div>
            </CardHeader>
            <CardContent className="flex-1 space-y-3 text-xs">
              {res.error ? (
                <div className="rounded border border-destructive/40 bg-destructive/10 p-2 text-destructive">
                  {res.error}
                </div>
              ) : (
                <div role="region" tabIndex={0} aria-label="Scrollable details" className="rounded-md border bg-primary/5 p-2.5 text-sm leading-relaxed whitespace-pre-wrap max-h-[260px] overflow-y-auto">
                  {res.answer}
                </div>
              )}

              <RunWarnings warnings={res.warnings} />

              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-1">
                  Citations ({res.citations.length})
                </p>
                <div role="region" tabIndex={0} aria-label="Scrollable details" className="space-y-1.5 max-h-[170px] overflow-y-auto pr-1">
                  {res.citations.map((c) => (
                    <div
                      key={c.chunk_id}
                      className="rounded border bg-muted/40 p-2 space-y-0.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                        <span className="font-semibold text-foreground">
                          [{c.index}] {c.doc_id}
                          {c.section ? ` › ${c.section}` : ""}
                        </span>
                        <span className="font-mono text-muted-foreground">{c.chunk_id}</span>
                      </div>
                      <p className="text-xs text-muted-foreground line-clamp-2">{c.excerpt}</p>
                    </div>
                  ))}
                  {res.citations.length === 0 && (
                    <p className="text-xs text-muted-foreground">No citations.</p>
                  )}
                </div>
              </div>

              <details className="rounded-md border bg-background px-2.5 py-1.5">
                <summary className="cursor-pointer font-medium text-xs text-muted-foreground">
                  Retrieved chunks ({res.retrieved_chunks.length} chunks)
                </summary>
                <div role="region" tabIndex={0} aria-label="Scrollable details" className="mt-2 space-y-2 max-h-[220px] overflow-y-auto pr-1">
                  {res.retrieved_chunks.map((ch) => (
                    <div key={ch.chunk_id} className="rounded border bg-muted/20 p-2 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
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
                            <span className="rounded bg-blue-500/15 px-1 py-0.5 text-blue-300 font-medium">
                              compressed {ch.original_chars}→{ch.final_chars}
                            </span>
                          )}
                          {ch.is_neighbor && (
                            <span className="rounded bg-purple-500/15 px-1 py-0.5 text-purple-300 font-medium">
                              neighbor of {ch.neighbor_of}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground line-clamp-3 whitespace-pre-wrap">
                        {ch.text}
                      </p>
                    </div>
                  ))}
                  {res.retrieved_chunks.length === 0 && (
                    <p className="text-xs text-muted-foreground">No chunks retrieved.</p>
                  )}
                </div>
              </details>

              <details className="rounded-md border bg-background px-2.5 py-1.5">
                <summary className="cursor-pointer font-medium text-xs text-muted-foreground">
                  Execution trace ({res.trace.length} steps)
                </summary>
                <div role="region" tabIndex={0} aria-label="Scrollable details" className="mt-2 space-y-1.5 max-h-[200px] overflow-y-auto pr-1">
                  {res.trace.map((ev, i) => (
                    <div
                      key={`${ev.step}-${ev.iteration}-${i}`}
                      className="rounded border bg-muted/20 p-2 space-y-0.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="font-mono font-semibold text-foreground">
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
                      <p className="text-xs text-muted-foreground leading-snug">{ev.detail}</p>
                    </div>
                  ))}
                  {res.trace.length === 0 && (
                    <p className="text-xs text-muted-foreground">No trace events recorded.</p>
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
