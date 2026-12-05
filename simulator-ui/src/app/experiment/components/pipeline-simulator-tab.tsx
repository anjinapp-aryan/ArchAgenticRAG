"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import {
  CheckCircle2,
  Database,
  Play,
  RotateCw,
  SkipForward,
  Sparkles,
} from "lucide-react";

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
  const [chunkOverlap, setChunkOverlap] = useState<number>(storeOverlap || 50);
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
      toast.error("Please enter a query first.");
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
      const payload = await response.json();
      if (!response.ok) {
        const detail = payload?.detail || `HTTP ${response.status}`;
        throw new Error(detail);
      }
      setResult(payload as SimulateResponse);
      toast.success(`Simulation complete (${payload.strategy})`, {
        description: `${payload.provider_used}/${payload.model_used} · ${payload.latency_ms} ms`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      toast.error("Simulation failed", { description: msg });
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

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-primary" />
                <span>FlashRAG End-to-End Pipeline Simulator</span>
              </CardTitle>
              <CardDescription>
                Run Naive, BM25+Dense Hybrid, Adaptive-RAG, or Self-RAG against custom text, the PEP corpus, or local Qdrant.
              </CardDescription>
            </div>
            <Button onClick={handleRun} disabled={isRunning} className="min-w-[160px]">
              {isRunning ? (
                <span className="flex items-center gap-2">
                  <RotateCw className="h-4 w-4 animate-spin" />
                  Running...
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <Play className="h-4 w-4" />
                  Run Simulation
                </span>
              )}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1.5 lg:col-span-2">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                RAG Strategy
              </label>
              <Select
                value={strategy}
                onValueChange={(v) => setStrategy(v as PipelineInfo["id"])}
              >
                <SelectTrigger>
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
              {selectedPipeline && (
                <p className="text-xs text-muted-foreground">
                  {selectedPipeline.description}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Chunk Size
              </label>
              <Input
                type="number"
                min={64}
                max={4096}
                step={50}
                value={chunkSize}
                onChange={(e) => setChunkSize(Number(e.target.value) || 500)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Top-K
              </label>
              <Input
                type="number"
                min={1}
                max={20}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value) || 3)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Corpus Source
              </label>
              <Select
                value={corpusMode}
                onValueChange={(v) =>
                  setCorpusMode(v as "custom" | "qdrant" | "default")
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="custom">Custom Document Text</SelectItem>
                  <SelectItem value="default">Local PEP Corpus</SelectItem>
                  <SelectItem value="qdrant">Local Qdrant Collection</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="space-y-1.5 md:col-span-2">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Query
              </label>
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ask a question to simulate retrieval and generation..."
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Provider Override (optional)
              </label>
              <Input
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                placeholder="auto (.env) or ollama / gemini / groq"
              />
            </div>
          </div>

          {corpusMode === "custom" && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Source Document Text
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setCustomText(text)}
                >
                  Sync from Text Splitting tab
                </Button>
              </div>
              <Textarea
                rows={4}
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder="Paste document text to chunk, embed, retrieve, and generate..."
              />
            </div>
          )}

          {errorMessage && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
        </CardContent>
      </Card>

      {result && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Retrieved Chunks ({result.retrieved_chunks.length} of{" "}
                {result.chunks.length})
              </CardTitle>
              <CardDescription>
                Ranked by {result.strategy} · {result.provider_used}/
                {result.model_used} · {result.latency_ms} ms
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Execution Trace
                </p>
                <div className="space-y-1.5">
                  {result.trace.map((step, i) => (
                    <div
                      key={`${step.step}-${i}`}
                      className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs"
                    >
                      {step.status === "skipped" ? (
                        <SkipForward className="mt-0.5 h-3.5 w-3.5 text-amber-500 shrink-0" />
                      ) : step.status === "retried" ? (
                        <RotateCw className="mt-0.5 h-3.5 w-3.5 text-blue-500 shrink-0" />
                      ) : (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 text-emerald-500 shrink-0" />
                      )}
                      <div>
                        <span className="font-semibold uppercase">
                          {step.step}:
                        </span>{" "}
                        <span className="text-muted-foreground">
                          {step.detail}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <ScrollArea className="h-[340px] pr-3">
                <div className="space-y-2.5">
                  {result.retrieved_chunks.map((chunk) => (
                    <div
                      key={chunk.id}
                      className="rounded-lg border bg-muted/30 p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold flex items-center gap-1">
                          <Database className="h-3.5 w-3.5 text-primary" />
                          Chunk {chunk.index + 1} ({chunk.source})
                        </span>
                        <div className="flex items-center gap-2 text-muted-foreground">
                          <span>Score: {chunk.score.toFixed(4)}</span>
                          {chunk.dense_score !== null && (
                            <span>Dense: {chunk.dense_score.toFixed(3)}</span>
                          )}
                          {chunk.bm25_score !== null && (
                            <span>BM25: {chunk.bm25_score.toFixed(2)}</span>
                          )}
                        </div>
                      </div>
                      <p className="text-sm leading-relaxed">{chunk.text}</p>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>

          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Generated Answer & Assembled Prompt
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="rounded-lg border bg-primary/5 p-3 text-sm leading-relaxed whitespace-pre-wrap">
                  {result.answer}
                </div>
                <details className="rounded-lg border p-3 text-xs">
                  <summary className="cursor-pointer font-medium">
                    Inspect exact prompt sent to {result.model_used}
                  </summary>
                  <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap text-muted-foreground">
                    {result.prompt}
                  </pre>
                </details>
              </CardContent>
            </Card>

            {umapVectors.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    UMAP Vector Space (FastEmbed)
                  </CardTitle>
                  <CardDescription>
                    Dashed lines connect the query to the retrieved Top-{topK}{" "}
                    chunks.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <LowVectorVisualization
                    data={umapVectors}
                    query={umapQuery}
                    title="UMAP Projection"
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
