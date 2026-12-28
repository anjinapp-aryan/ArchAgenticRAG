import { ScrollArea } from "@/components/ui/scroll-area";
import { Notice } from "@/components/ui/notice";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ChunkResult, PlaygroundResponse } from "../types";
import { AgentTracePanel } from "./agent-trace-panel";
import { GraphVisualizer } from "./graph-visualizer";
import { describeAnsweringModel } from "../providers";
import { ProviderAttempts } from "./provider-attempts";
import { RunWarnings } from "./run-warnings";
import { RerankComparison } from "./rerank-comparison";

const formatScore = (value: number | null | undefined, digits = 3) =>
  value === null || value === undefined ? "–" : value.toFixed(digits);

const getStats = ({ metrics, usage, ...run }: PlaygroundResponse) => [
  {
    label: "Total time",
    value: `${run.total_latency_ms.toFixed(0)} ms`,
    note: `Retrieval ${run.retrieval_latency_ms.toFixed(0)} ms`,
  },
  {
    label: "Context",
    value: `${run.context_tokens_approx} tokens`,
    note: `${run.retrieved_chunks.length} chunks, approximate`,
  },
  {
    label: "LLM usage",
    value: usage.total_tokens !== null ? `${usage.total_tokens} tokens` : "Not reported",
    note: `${usage.llm_calls} call${usage.llm_calls === 1 ? "" : "s"}`,
  },
  {
    label: "Cost",
    value: usage.estimated_cost_usd !== null ? `$${usage.estimated_cost_usd.toFixed(5)}` : "Unknown",
    note: usage.cost_note,
  },
  {
    label: `Recall@${metrics.k}`,
    value: metrics.available ? formatScore(metrics.recall_at_k) : "–",
    note: metrics.available ? `By document ${formatScore(metrics.doc_recall_at_k)}` : "Needs an example question",
  },
  {
    label: `MRR, nDCG@${metrics.k}`,
    value: metrics.available ? `${formatScore(metrics.mrr, 2)}, ${formatScore(metrics.ndcg_at_k, 2)}` : "–",
    note: "Retrieval only, not answer quality",
  },
];

const ChunkItem = ({ chunk }: { chunk: ChunkResult }) => (
  <li className="space-y-2 rounded-lg border bg-card p-4">
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="font-mono text-sm text-primary">{chunk.rank}</span>
      <span className="text-sm font-medium">
        {chunk.doc_id}
        {chunk.section ? ` › ${chunk.section}` : ""}
      </span>
      {chunk.score !== null && (
        <span className="ml-auto font-mono text-xs text-subtle">
          {chunk.score_key} {chunk.score.toFixed(4)}
        </span>
      )}
    </div>
    {(chunk.compressed || chunk.is_neighbor) && (
      <p className="text-xs text-info">
        {chunk.compressed && `Compressed from ${chunk.original_chars} to ${chunk.final_chars} characters. `}
        {chunk.is_neighbor && `Neighbor of ${chunk.neighbor_of}.`}
      </p>
    )}
    <p
      tabIndex={0}
      role="region"
      aria-label={`Text of result ${chunk.rank}`}
      className="max-h-44 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-subtle"
    >
      {chunk.text}
    </p>
  </li>
);

interface RunResultsProps {
  result: PlaygroundResponse;
  maxIterations: number;
  maxLlmCalls: number;
  isIndexingGraph: boolean;
  onRebuildGraph: () => void;
}

export function RunResults({
  result,
  maxIterations,
  maxLlmCalls,
  isIndexingGraph,
  onRebuildGraph,
}: RunResultsProps) {
  return (
    <section aria-label="Run result" className="animate-rise-in space-y-6">
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold">Answer</h2>
            <p className="mt-1 text-sm text-subtle">
              {describeAnsweringModel(result)}, {result.retriever_mode} retrieval
            </p>
          </div>
          {result.error ? (
            <Notice tone="error" title="The run failed">
              {result.error}
            </Notice>
          ) : (
            <p className="whitespace-pre-wrap rounded-lg border border-primary/30 bg-card p-5 leading-relaxed">
              {result.answer}
            </p>
          )}
          <RunWarnings warnings={result.warnings} />
          <ProviderAttempts calls={result.usage.provider_calls} />
          <details className="rounded-lg border px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium text-subtle">Prompt and search queries</summary>
            <ul className="mt-3 space-y-1 font-mono text-xs">
              {result.effective_queries.map((query, index) => (
                <li key={index}>{query}</li>
              ))}
            </ul>
            <pre
              tabIndex={0}
              className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-background p-3 text-xs text-subtle"
            >
              {result.prompt_preview}
            </pre>
          </details>
        </div>

        <div className="space-y-3">
          <h2 className="text-xl font-semibold">Sources ({result.citations.length})</h2>
          {result.citations.length === 0 ? (
            <p className="text-sm text-subtle">No passages were used for this answer.</p>
          ) : (
            <ScrollArea className="h-72 rounded-lg border">
              <ul className="divide-y">
                {result.citations.map((citation) => (
                  <li key={citation.chunk_id} className="space-y-1 p-3 text-sm">
                    <p className="font-medium">
                      [{citation.index}] {citation.doc_id}
                      {citation.section ? ` › ${citation.section}` : ""}
                    </p>
                    <p className="line-clamp-3 text-xs leading-relaxed text-subtle">{citation.excerpt}</p>
                  </li>
                ))}
              </ul>
            </ScrollArea>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-3 xl:grid-cols-6">
        {getStats(result).map((stat) => (
          <div key={stat.label} className="bg-card p-4">
            <dt className="text-xs text-subtle">{stat.label}</dt>
            <dd className="mt-1 font-mono text-lg font-medium">{stat.value}</dd>
            <dd className="mt-1 line-clamp-2 text-xs text-muted-foreground" title={stat.note}>
              {stat.note}
            </dd>
          </div>
        ))}
      </dl>

      {result.graph && (
        <GraphVisualizer graph={result.graph} onRebuild={onRebuildGraph} isRebuilding={isIndexingGraph} />
      )}
      {result.before_after && <RerankComparison data={result.before_after} />}
      {result.strategy === "agentic" && (
        <AgentTracePanel
          trace={result.trace}
          llmCalls={result.usage.llm_calls}
          maxIterations={maxIterations}
          maxLlmCalls={maxLlmCalls}
        />
      )}

      <Tabs defaultValue="chunks">
        <TabsList>
          <TabsTrigger value="chunks">Retrieved chunks ({result.retrieved_chunks.length})</TabsTrigger>
          <TabsTrigger value="trace">Execution trace ({result.trace.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="chunks" className="mt-4">
          <ul className="grid gap-3 md:grid-cols-2">
            {result.retrieved_chunks.map((chunk) => (
              <ChunkItem key={chunk.chunk_id} chunk={chunk} />
            ))}
          </ul>
        </TabsContent>
        <TabsContent value="trace" className="mt-4">
          <ol className="divide-y rounded-lg border">
            {result.trace.map((event, index) => (
              <li key={index} className="grid gap-x-4 gap-y-1 px-4 py-3 text-sm md:grid-cols-[11rem_1fr_auto]">
                <span className="font-mono text-xs leading-5">{event.step}</span>
                <span className="text-subtle">{event.detail}</span>
                <span className="font-mono text-xs leading-5 text-muted-foreground">
                  {event.status}, {event.latency_ms.toFixed(1)} ms
                </span>
              </li>
            ))}
          </ol>
        </TabsContent>
      </Tabs>
    </section>
  );
}
