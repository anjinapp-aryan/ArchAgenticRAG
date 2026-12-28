"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { StageShell, Field } from "./stage-shell";
import { InlineError } from "./inline-error";
import { describeProviderError } from "@/app/experiment/utils/provider-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import LowVectorVisualization from "@/app/experiment/components/low-vector-visualization";
import { useTextSplittingStore } from "@/app/stores/experiment/text-splitting-store";
import { useEmbeddingStore } from "@/app/stores/experiment/embedding-store";
import type { Vector } from "@/app/experiment/types/chart";
import { toast } from "sonner";
import { CheckCircle2, Play, RotateCw, SkipForward } from "lucide-react";

interface PipelineInfo {
  id: "naive" | "hybrid" | "adaptive" | "self_rag";
  name: string;
  description: string;
  flashrag_class: string;
  retrieval_mode: string;
}

interface ChunkItem {
  index: number;
  id: string;
  text: string;
  source: string;
  score: number;
  dense_score: number | null;
  bm25_score: number | null;
  is_retrieved: boolean;
}

interface UmapPoint {
  index: number;
  x: number;
  y: number;
  title: string;
  is_retrieved: boolean;
  score: number;
}

interface TraceStep {
  step: string;
  status: "completed" | "skipped" | "retried";
  detail: string;
}

interface SimulateResponse {
  strategy: string;
  query: string;
  answer: string;
  prompt: string;
  chunks: ChunkItem[];
  retrieved_chunks: ChunkItem[];
  umap: {
    query: UmapPoint;
    chunks: UmapPoint[];
  };
  trace: TraceStep[];
  provider_used: string;
  model_used: string;
  latency_ms: number;
}

const FALLBACK_PIPELINES: PipelineInfo[] = [
  {
    id: "naive",
    name: "Naive (Dense)",
    description: "FlashRAG SequentialPipeline with FastEmbed dense cosine retrieval.",
    flashrag_class: "flashrag.pipeline.SequentialPipeline",
    retrieval_mode: "dense",
  },
  {
    id: "hybrid",
    name: "BM25 + Dense Hybrid",
    description: "FlashRAG SequentialPipeline fusing bm25s sparse + FastEmbed dense scores via RRF.",
    flashrag_class: "flashrag.pipeline.SequentialPipeline",
    retrieval_mode: "hybrid(dense+bm25s,rrf)",
  },
  {
    id: "adaptive",
    name: "Adaptive-RAG (Conditional)",
    description: "FlashRAG ConditionalPipeline pattern: routes query to direct LLM, single-step dense, or multi-query hybrid.",
    flashrag_class: "flashrag.pipeline.ConditionalPipeline",
    retrieval_mode: "adaptive(router+hybrid)",
  },
  {
    id: "self_rag",
    name: "Self-RAG (Reflective Loop)",
    description: "FlashRAG SelfRAGPipeline pattern: grades relevance, generates, and checks grounding.",
    flashrag_class: "flashrag.pipeline.SelfRAGPipeline",
    retrieval_mode: "reflective(hybrid+grader)",
  },
];

export function PipelineSimulatorTab() {
  const { text, chunkSize: storeChunkSize, overlap: storeOverlap } =
    useTextSplittingStore();
  const { question: storeQuestion } = useEmbeddingStore();

  const [pipelines, setPipelines] = useState<PipelineInfo[]>(FALLBACK_PIPELINES);
  const [strategy, setStrategy] = useState<PipelineInfo["id"]>("naive");
  const [query, setQuery] = useState<string>(
    storeQuestion || "What are the main challenges of RAG systems?"
  );
  const [chunkSize, setChunkSize] = useState<number>(storeChunkSize || 500);
  const [chunkOverlap] = useState<number>(storeOverlap || 50);
  const [topK, setTopK] = useState<number>(3);
  const [corpusMode, setCorpusMode] = useState<"custom" | "qdrant" | "default">(
    "custom"
  );
  const [customText, setCustomText] = useState<string>(text);
  const [provider, setProvider] = useState<string>("");
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [result, setResult] = useState<SimulateResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/pipelines")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PipelineInfo[] | null) => {
        if (active && Array.isArray(data) && data.length > 0) {
          setPipelines(data);
        }
      })
      .catch(() => {
        // Keep fallback pipeline definitions until backend is started.
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedPipeline = useMemo(
    () => pipelines.find((p) => p.id === strategy) || pipelines[0],
    [pipelines, strategy]
  );

  const handleRun = async () => {
    if (!query.trim()) {
      setErrorMessage("Enter a query first.");
      return;
    }
    setIsRunning(true);
    setErrorMessage(null);
    try {
      const response = await fetch("/api/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: query.trim(),
          strategy,
          chunk_size: Number(chunkSize),
          chunk_overlap: Number(chunkOverlap),
          top_k: Number(topK),
          document_text: corpusMode === "custom" ? customText : null,
          use_qdrant: corpusMode === "qdrant",
          provider: provider.trim() || null,
        }),
      });
      // A gateway error can come back as HTML, so a failed parse is not itself the error.
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const detail =
          typeof payload?.detail === "string" && payload.detail
            ? payload.detail
            : `HTTP ${response.status}`;
        throw new Error(detail);
      }
      setResult(payload as SimulateResponse);
      toast.success(`Simulation complete (${payload.strategy})`, {
        description: `${payload.provider_used}/${payload.model_used} · ${payload.latency_ms} ms`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      toast.error("Simulation failed", {
        description: describeProviderError(msg, "").title || msg,
      });
    } finally {
      setIsRunning(false);
    }
  };

  const umapVectors: Vector[] = useMemo(() => {
    if (!result) return [];
    return result.umap.chunks.map((pt) => {
      const chunk = result.chunks[pt.index];
      const preview = chunk ? chunk.text.slice(0, 90) + "..." : "";
      return {
        x: pt.x,
        y: pt.y,
        title: `${pt.title}${pt.is_retrieved ? " (Top-K)" : ""}`,
        details: [
          `Score: ${pt.score.toFixed(4)}`,
          preview,
        ],
      };
    });
  }, [result]);

  const umapQuery: Vector | undefined = useMemo(() => {
    if (!result) return undefined;
    return {
      x: result.umap.query.x,
      y: result.umap.query.y,
      title: "Query",
      details: [result.query],
    };
  }, [result]);

  const linkedIndices = useMemo(() => {
    if (!result) return [];
    return result.umap.chunks
      .filter((pt) => pt.is_retrieved)
      .map((pt) => pt.index);
  }, [result]);

  const described = errorMessage
    ? describeProviderError(errorMessage, "Simulation failed")
    : null;

  return (
    <div className="space-y-6">
      <StageShell
        title="Pipeline simulator"
        description="Run a full retrieval pipeline end to end on custom text, the local PEP corpus or local Qdrant. It does not need the other stages."
        actions={
          <Button onClick={handleRun} disabled={isRunning} className="min-w-[160px]">
            {isRunning ? (
              <>
                <RotateCw className="animate-spin" aria-hidden />
                Running…
              </>
            ) : (
              <>
                <Play aria-hidden />
                Run simulation
              </>
            )}
          </Button>
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5">
          <Field
            id="sim-strategy"
            label="RAG strategy"
            hint={selectedPipeline?.description}
            className="lg:col-span-2"
          >
            <Select
              value={strategy}
              onValueChange={(v) => setStrategy(v as PipelineInfo["id"])}
            >
              <SelectTrigger id="sim-strategy" aria-describedby="sim-strategy-hint">
                <SelectValue placeholder="Select strategy" />
              </SelectTrigger>
              <SelectContent>
                {pipelines.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field id="sim-chunk-size" label="Chunk size">
            <Input
              id="sim-chunk-size"
              type="number"
              min={64}
              max={4096}
              step={50}
              value={chunkSize}
              onChange={(e) => setChunkSize(Number(e.target.value) || 500)}
            />
          </Field>

          <Field id="sim-top-k" label="Top-K">
            <Input
              id="sim-top-k"
              type="number"
              min={1}
              max={20}
              value={topK}
              onChange={(e) => setTopK(Number(e.target.value) || 3)}
            />
          </Field>

          <Field id="sim-corpus" label="Corpus source">
            <Select
              value={corpusMode}
              onValueChange={(v) =>
                setCorpusMode(v as "custom" | "qdrant" | "default")
              }
            >
              <SelectTrigger id="sim-corpus">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="custom">Custom document text</SelectItem>
                <SelectItem value="default">Local PEP corpus</SelectItem>
                <SelectItem value="qdrant">Local Qdrant collection</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Field id="sim-query" label="Query" className="md:col-span-2">
            <Input
              id="sim-query"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask a question to simulate retrieval and generation…"
            />
          </Field>
          <Field id="sim-provider" label="Provider override (optional)">
            <Input
              id="sim-provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="auto (.env) or ollama / gemini / groq"
            />
          </Field>
        </div>

        {corpusMode === "custom" && (
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="sim-document" className="field-label">
                Source document text
              </label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setCustomText(text)}
              >
                Use text from Text splitting
              </Button>
            </div>
            <Textarea
              id="sim-document"
              rows={4}
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              placeholder="Paste document text to chunk, embed, retrieve and generate…"
            />
          </div>
        )}

        {described && <InlineError error={described} />}
      </StageShell>

      {result && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-lg">
                Retrieved chunks ({result.retrieved_chunks.length} of{" "}
                {result.chunks.length})
              </CardTitle>
              <CardDescription className="text-subtle">
                Ranked by {result.strategy} · {result.provider_used}/
                {result.model_used} · {result.latency_ms} ms
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5 p-4 pt-0 sm:p-6 sm:pt-0">
              <div className="space-y-2">
                <h4 className="field-label">Execution trace</h4>
                <ol className="divide-y rounded-md border">
                  {result.trace.map((step, i) => (
                    <li
                      key={`${step.step}-${i}`}
                      className="flex items-start gap-2 px-3 py-2 text-sm"
                    >
                      {step.status === "skipped" ? (
                        <SkipForward className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-label="Skipped" />
                      ) : step.status === "retried" ? (
                        <RotateCw className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-label="Retried" />
                      ) : (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Completed" />
                      )}
                      <p className="min-w-0">
                        <span className="font-medium">{formatStep(step.step)}:</span>{" "}
                        <span className="text-subtle">{step.detail}</span>
                      </p>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="h-[340px] rounded-md border bg-background">
                <ScrollArea label="Retrieved chunks" className="h-full">
                  <ol className="divide-y">
                    {result.retrieved_chunks.map((chunk) => (
                      <li key={chunk.id} className="space-y-1.5 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                          <span className="font-medium text-foreground">
                            Chunk {chunk.index + 1} ({chunk.source})
                          </span>
                          <span className="flex flex-wrap items-center gap-x-3 text-subtle">
                            <span>Score {chunk.score.toFixed(4)}</span>
                            {chunk.dense_score !== null && (
                              <span>Dense {chunk.dense_score.toFixed(3)}</span>
                            )}
                            {chunk.bm25_score !== null && (
                              <span>BM25 {chunk.bm25_score.toFixed(2)}</span>
                            )}
                          </span>
                        </div>
                        <p className="text-sm leading-relaxed">{chunk.text}</p>
                      </li>
                    ))}
                  </ol>
                </ScrollArea>
              </div>
            </CardContent>
          </Card>

          <div className="space-y-4">
            <Card>
              <CardHeader className="p-4 sm:p-6">
                <CardTitle className="text-lg">Answer and prompt</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 p-4 pt-0 sm:p-6 sm:pt-0">
                <div className="whitespace-pre-wrap break-words rounded-md border bg-background p-3 text-sm leading-relaxed">
                  {result.answer}
                </div>
                <details className="rounded-md border p-3 text-sm">
                  <summary className="cursor-pointer font-medium">
                    Inspect the exact prompt sent to {result.model_used}
                  </summary>
                  <pre
                    tabIndex={0}
                    aria-label="Prompt sent to the model"
                    className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap text-xs text-subtle"
                  >
                    {result.prompt}
                  </pre>
                </details>
              </CardContent>
            </Card>

            {umapVectors.length > 0 && (
              <Card>
                <CardHeader className="p-4 sm:p-6">
                  <CardTitle className="text-lg">Vector space (UMAP)</CardTitle>
                  <CardDescription className="text-subtle">
                    Dashed lines connect the query to the retrieved Top-{topK}{" "}
                    chunks.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
                  <LowVectorVisualization
                    data={umapVectors}
                    query={umapQuery}
                    title="UMAP projection"
                    datasetLabel="Chunks"
                    queryLabel="Query"
                    className="h-[300px]"
                    linkedIndices={linkedIndices}
                  />
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Backend step ids are snake_case; show them as a sentence. */
function formatStep(step: string): string {
  const spaced = step.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
