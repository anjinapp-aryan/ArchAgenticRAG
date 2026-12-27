"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  BookOpen,
  Bot,
  Boxes,
  Clock,
  Coins,
  Database,
  GitCompare,
  Layers,
  Network,
  Play,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type {
  CompareResponse,
  ContextBuilderKind,
  CorpusMode,
  GraphExtractorKind,
  PlaygroundMetaResponse,
  PlaygroundResponse,
  QueryTransformKind,
  RetrieverKind,
  StrategyId,
} from "../types";
import {
  FALLBACK_STRATEGIES,
  JINA_EXPERIMENTAL_NOTICE,
  JINA_RERANKER_ID,
  getModularCompatibilityWarnings,
} from "../helpers";
import { useVisualizationStore } from "@/app/stores/playground/visualization-store";
import type { AgenticPlanConfig, PlaybackOutcome } from "../visualization/types";
import {
  buildExecutionId,
  multiAgentRunToTraceEvents,
  toMetricsSnapshot,
  type MultiAgentRunViewResponse,
} from "../visualization/plans";
import { AgentTracePanel } from "./agent-trace-panel";
import { ArchitectureRenderer } from "./architecture-renderer";
import { ComparisonView } from "./comparison-view";
import { EducationPanel } from "./education-panel";
import { GraphVisualizer } from "./graph-visualizer";
import { RerankComparison } from "./rerank-comparison";

const STRATEGY_ICONS: Record<StrategyId, React.ComponentType<{ className?: string }>> = {
  naive: Zap,
  advanced: Layers,
  modular: Boxes,
  graph: Network,
  agentic: Bot,
};

function formatApiErrorDetail(detail: unknown, status: number): string {
  if (typeof detail === "string" && detail.trim()) {
    return detail;
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const messages = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "msg" in item) {
          const loc = Array.isArray((item as { loc?: unknown }).loc)
            ? (item as { loc: unknown[] }).loc.filter((p) => p !== "body").join(".")
            : "";
          const msg = String((item as { msg: unknown }).msg);
          return loc ? `${loc}: ${msg}` : msg;
        }
        return JSON.stringify(item);
      })
      .filter(Boolean);
    if (messages.length > 0) return messages.join("; ");
  }
  if (detail && typeof detail === "object") {
    return JSON.stringify(detail);
  }
  return `HTTP ${status}`;
}

export function PlaygroundWorkspace() {
  const [meta, setMeta] = useState<PlaygroundMetaResponse | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);

  // Core shared settings (kept identical in comparison mode)
  const [mode, setMode] = useState<"single" | "compare" | "learn" | "multi_agent">("single");
  const [strategy, setStrategy] = useState<StrategyId>("naive");
  const [compareSelection, setCompareSelection] = useState<StrategyId[]>([
    "naive",
    "advanced",
    "graph",
    "agentic",
  ]);
  const [query, setQuery] = useState<string>(
    "What file does PEP 518 specify for declaring build-system requirements?"
  );
  const [corpusMode, setCorpusMode] = useState<CorpusMode>("demo_peps");
  const [customText, setCustomText] = useState<string>("");
  const [qdrantCollection, setQdrantCollection] = useState<string>("");
  const [topK, setTopK] = useState<number>(4);
  const [chunkMaxTokens, setChunkMaxTokens] = useState<number>(480);
  const [embeddingModel, setEmbeddingModel] = useState<string>("BAAI/bge-small-en-v1.5");
  const [provider, setProvider] = useState<string>("");
  const [model, setModel] = useState<string>("");
  const [temperature, setTemperature] = useState<number>(0);
  const [maxTokens, setMaxTokens] = useState<number>(512);
  const [timeoutS, setTimeoutS] = useState<number>(45);
  const [enableFallback, setEnableFallback] = useState<boolean>(false);

  // Advanced RAG options
  const [advCandidateK, setAdvCandidateK] = useState<number>(12);
  const [advDenseWeight, setAdvDenseWeight] = useState<number>(0.5);
  const [advUseReranker, setAdvUseReranker] = useState<boolean>(true);
  const [advContextMode, setAdvContextMode] = useState<ContextBuilderKind>("compressed");

  // Modular RAG options
  const [modRetriever, setModRetriever] = useState<RetrieverKind>("hybrid_rrf");
  const [modTransform, setModTransform] = useState<QueryTransformKind>("none");
  const [modReranker, setModReranker] = useState<string>("none");
  const [modContext, setModContext] = useState<ContextBuilderKind>("standard");

  // Graph RAG options
  const [graphMaxChunks, setGraphMaxChunks] = useState<number>(8);
  const [graphHops, setGraphHops] = useState<number>(1);
  const [graphExtractor, setGraphExtractor] = useState<GraphExtractorKind>("llm");
  const [graphBackfill, setGraphBackfill] = useState<boolean>(true);

  // Agentic RAG options
  const [agentMaxIter, setAgentMaxIter] = useState<number>(2);
  const [agentMaxCalls, setAgentMaxCalls] = useState<number>(8);

  // Execution state
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [isIndexingGraph, setIsIndexingGraph] = useState<boolean>(false);
  const [result, setResult] = useState<PlaygroundResponse | null>(null);
  const [compareResult, setCompareResult] = useState<CompareResponse | null>(null);
  const [multiAgentResult, setMultiAgentResult] = useState<MultiAgentRunViewResponse | null>(null);
  const [multiAgentFailurePolicy, setMultiAgentFailurePolicy] = useState<"fail_fast" | "continue_independent">("fail_fast");
  const [multiAgentMaxParallel, setMultiAgentMaxParallel] = useState<number>(2);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
    };
  }, []);

  const setVizArchitectureId = useVisualizationStore((s) => s.setArchitectureId);
  const syncVizExecution = useVisualizationStore((s) => s.syncExecution);

  const strategies = meta?.strategies ?? FALLBACK_STRATEGIES;
  const activeMeta = useMemo(
    () => strategies.find((s) => s.id === strategy) || strategies[0],
    [strategies, strategy]
  );

  const activeResult = useMemo(
    () => (result?.strategy === strategy ? result : null),
    [result, strategy]
  );

  const executionOutcome = useMemo<PlaybackOutcome | null>(() => {
    if (isRunning) return null;
    if (errorMessage === "Execution cancelled by user.") return "cancelled";
    if (errorMessage || activeResult?.error) return "failed";
    if (activeResult) return "completed";
    return null;
  }, [isRunning, errorMessage, activeResult]);

  const multiAgentTrace = useMemo(
    () => multiAgentRunToTraceEvents(multiAgentResult),
    [multiAgentResult]
  );

  // Keep shared visualization store synchronized from the single execution owner.
  useEffect(() => {
    setVizArchitectureId(mode === "multi_agent" ? "multi_agent" : strategy);
  }, [mode, strategy, setVizArchitectureId]);

  useEffect(() => {
    if (mode === "multi_agent") {
      const maOutcome: PlaybackOutcome | null = isRunning
        ? null
        : multiAgentResult?.status === "COMPLETED"
        ? "completed"
        : multiAgentResult?.status === "CANCELLED"
        ? "cancelled"
        : multiAgentResult?.status === "APPROVAL_PENDING"
        ? null
        : multiAgentResult || errorMessage
        ? "failed"
        : null;
      syncVizExecution({
        architectureId: "multi_agent",
        executionId: multiAgentResult?.execution_id ?? null,
        isRunning,
        events: multiAgentTrace,
        metrics: null,
        graphPayload: null,
        executionOutcome: maOutcome,
      });
      return;
    }
    const singleRunning = mode === "single" ? isRunning : false;
    const syncedOutcome: PlaybackOutcome | null = singleRunning
      ? null
      : mode === "single"
      ? executionOutcome
      : activeResult?.error
      ? "failed"
      : activeResult
      ? "completed"
      : null;
    syncVizExecution({
      architectureId: strategy,
      executionId: buildExecutionId(activeResult),
      isRunning: singleRunning,
      events: activeResult?.trace ?? [],
      metrics: toMetricsSnapshot(activeResult),
      graphPayload: activeResult?.graph ?? null,
      executionOutcome: syncedOutcome,
    });
  }, [
    strategy,
    activeResult,
    multiAgentResult,
    multiAgentTrace,
    isRunning,
    mode,
    executionOutcome,
    errorMessage,
    syncVizExecution,
  ]);

  const configuredProviders = useMemo(
    () => (meta?.providers || []).filter((p) => p.configured),
    [meta]
  );
  const selectedProviderInfo = useMemo(
    () => (meta?.providers || []).find((p) => p.id === provider) || null,
    [meta, provider]
  );
  const modularWarnings = useMemo(
    () =>
      getModularCompatibilityWarnings({
        retriever: modRetriever,
        queryTransform: modTransform,
        reranker: modReranker,
        contextBuilder: modContext,
        candidateK: Number(advCandidateK),
        topK: Number(topK),
        corpusMode,
      }),
    [modRetriever, modTransform, modReranker, modContext, advCandidateK, topK, corpusMode]
  );

  const agenticConfig = useMemo<AgenticPlanConfig | undefined>(
    () =>
      strategy === "agentic"
        ? {
            maxIterations: agentMaxIter,
            maxLlmCalls: agentMaxCalls,
            timeoutS,
            topK: Number(topK),
            corpusMode,
            embeddingModel,
            chunkMaxTokens: Number(chunkMaxTokens),
            model: model || undefined,
            provider: provider || undefined,
          }
        : undefined,
    [
      strategy,
      agentMaxIter,
      agentMaxCalls,
      timeoutS,
      topK,
      corpusMode,
      embeddingModel,
      chunkMaxTokens,
      model,
      provider,
    ]
  );

  useEffect(() => {
    let active = true;
    fetch("/api/playground/meta")
      .then(async (res) => {
        if (!res.ok) {
          const text = await res.text();
          throw new Error(text || `HTTP ${res.status}`);
        }
        return res.json();
      })
      .then((data: PlaygroundMetaResponse) => {
        if (!active) return;
        setMeta(data);
        setMetaError(null);
        setQdrantCollection(data.default_qdrant_collection || "");
        const firstCloud = data.providers.find((p) => p.configured && p.id !== "ollama");
        if (firstCloud) {
          setProvider(firstCloud.id);
          setModel(firstCloud.default_model || "");
        }
        if (data.demo_questions.length > 0) {
          const pep518 = data.demo_questions.find((q) =>
            q.question.toLowerCase().includes("518")
          );
          if (pep518) setQuery(pep518.question);
          else setQuery(data.demo_questions[0].question);
        }
      })
      .catch(() => {
        if (!active) return;
        setMetaError(
          "Playground backend is unavailable or waking up (hosted free-tier cold starts can take up to 60s). Static and Demo visualization modes remain available."
        );
      });
    return () => {
      active = false;
    };
  }, []);

  const handleProviderChange = (nextId: string) => {
    setProvider(nextId);
    const info = meta?.providers.find((p) => p.id === nextId);
    setModel(info?.default_model || "");
  };

  const buildSharedPayload = () => {
    const fallbacks = enableFallback
      ? configuredProviders
          .filter((p) => p.id !== provider && p.id !== "ollama" && p.default_model)
          .slice(0, 2)
          .map((p) => ({ provider: p.id, model: p.default_model as string }))
      : [];

    return {
      query: query.trim(),
      corpus_mode: corpusMode,
      document_text: corpusMode === "custom" ? customText : null,
      qdrant_collection: corpusMode === "qdrant" ? qdrantCollection || null : null,
      chunk_max_tokens: Number(chunkMaxTokens),
      top_k: Number(topK),
      embedding_model: embeddingModel,
      provider: provider || null,
      model: model || null,
      enable_fallback: enableFallback,
      fallback_providers: fallbacks,
      temperature: Number(temperature),
      max_tokens: Number(maxTokens),
      timeout_s: Number(timeoutS),
      advanced: {
        candidate_k: Number(advCandidateK),
        dense_weight: Number(advDenseWeight),
        use_reranker: advUseReranker,
        reranker_model: "jinaai/jina-reranker-v1-tiny-en",
        context_mode: advContextMode,
      },
      modular: {
        retriever: modRetriever,
        embedding_model: embeddingModel,
        query_transform: modTransform,
        reranker: modReranker,
        context_builder: modContext,
        candidate_k: Number(advCandidateK),
        dense_weight: Number(advDenseWeight),
      },
      graph: {
        max_chunks: Number(graphMaxChunks),
        hops: Number(graphHops),
        max_nodes: 18,
        extractor: graphExtractor,
        force_rebuild: false,
        hybrid_backfill: graphBackfill,
      },
      agentic: {
        max_iterations: Number(agentMaxIter),
        max_llm_calls: Number(agentMaxCalls),
        timeout_s: Number(timeoutS),
      },
    };
  };

  const handleCancelRun = () => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
    }
  };

  const handleRunSingle = async () => {
    if (!query.trim()) {
      toast.error("Please enter a question.");
      return;
    }
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setIsRunning(true);
    setErrorMessage(null);
    setResult(null);
    try {
      const res = await fetch("/api/playground/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...buildSharedPayload(), strategy }),
        signal: controller.signal,
      });
      const rawText = await res.text();
      let data: Record<string, unknown> = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(`Unexpected response from server (HTTP ${res.status})`);
      }
      if (!res.ok) throw new Error(formatApiErrorDetail(data?.detail, res.status));
      const typed = data as unknown as PlaygroundResponse;
      if (activeAbortRef.current !== controller) return;
      setResult(typed);
      if (typed.error) {
        toast.error(`${typed.strategy_name} returned an error`, {
          description: typed.error,
        });
      } else {
        toast.success(`${typed.strategy_name} complete`, {
          description: `${typed.provider_used}/${typed.model_used} · ${typed.total_latency_ms} ms`,
        });
      }
    } catch (err) {
      if (activeAbortRef.current !== controller) return;
      if (err instanceof DOMException && err.name === "AbortError") {
        const msg = "Execution cancelled by user.";
        setErrorMessage(msg);
        toast.info(msg);
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMessage(msg);
        toast.error("Run failed", { description: msg });
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
        setIsRunning(false);
      }
    }
  };

  const handleRunCompare = async () => {
    if (!query.trim()) {
      toast.error("Please enter a question.");
      return;
    }
    if (compareSelection.length === 0) {
      toast.error("Select at least one architecture to compare.");
      return;
    }
    setIsRunning(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/playground/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...buildSharedPayload(), strategies: compareSelection }),
      });
      const rawText = await res.text();
      let data: Record<string, unknown> = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(`Unexpected response from server (HTTP ${res.status})`);
      }
      if (!res.ok) throw new Error(formatApiErrorDetail(data?.detail, res.status));
      const typed = data as unknown as CompareResponse;
      setCompareResult(typed);
      toast.success(`Compared ${typed.rows.length} architectures`, {
        description: `Shared generator: ${typed.provider_used}/${typed.model_used}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      toast.error("Comparison failed", { description: msg });
    } finally {
      setIsRunning(false);
    }
  };

  const handleRebuildGraph = async (force = true) => {
    setIsIndexingGraph(true);
    try {
      const res = await fetch("/api/playground/graph/index", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          corpus_mode: corpusMode,
          document_text: corpusMode === "custom" ? customText : null,
          chunk_max_tokens: Number(chunkMaxTokens),
          max_chunks: Number(graphMaxChunks),
          extractor: graphExtractor,
          force_rebuild: force,
          provider: provider || null,
          model: model || null,
          timeout_s: Number(timeoutS),
        }),
      });
      const raw = await res.text();
      let data: {
        detail?: string;
        graph: { cache_hit: boolean; total_nodes: number; total_edges: number };
        extraction_latency_ms: number;
      } | null = null;
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
      }
      if (!res.ok || !data) {
        throw new Error(data?.detail || `HTTP ${res.status}`);
      }
      toast.success(
        data.graph.cache_hit ? "Loaded cached graph" : "Graph extracted & cached",
        {
          description: `${data.graph.total_nodes} nodes, ${data.graph.total_edges} edges (${data.extraction_latency_ms} ms)`,
        }
      );
      if (mode === "single" && strategy === "graph") {
        handleRunSingle();
      }
    } catch (err) {
      toast.error("Graph indexing failed", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsIndexingGraph(false);
    }
  };

  const handleRunMultiAgent = async () => {
    if (!query.trim()) {
      toast.error("Please enter a question.");
      return;
    }
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setIsRunning(true);
    setErrorMessage(null);
    setMultiAgentResult(null);
    try {
      const maCorpus = corpusMode === "qdrant" ? "demo_peps" : corpusMode;
      const res = await fetch("/api/playground/agents/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: query.trim(),
          corpus_mode: maCorpus,
          document_text: maCorpus === "custom" ? customText : null,
          top_k: Number(topK),
          failure_policy: multiAgentFailurePolicy,
          budget: {
            max_agents: 5,
            max_depth: 2,
            max_parallel_agents: Number(multiAgentMaxParallel),
            max_duration_s: Number(timeoutS),
            max_tool_calls: 8,
            max_retries: 1,
          },
        }),
        signal: controller.signal,
      });
      const rawText = await res.text();
      let data: Record<string, unknown> = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(`Unexpected response from server (HTTP ${res.status})`);
      }
      const isApprovalPending409 =
        res.status === 409 &&
        data?.status === "APPROVAL_PENDING" &&
        Array.isArray(data?.completed_tasks);
      if (!res.ok && !isApprovalPending409) {
        throw new Error(formatApiErrorDetail(data?.detail, res.status));
      }
      if (activeAbortRef.current !== controller) return;
      const typed = data as unknown as MultiAgentRunViewResponse;
      setMultiAgentResult(typed);
      if (typed.status === "COMPLETED") {
        toast.success(`Multi-Agent Coordinator complete`, {
          description: `${typed.completed_tasks.length} tasks · ${typed.total_latency_ms} ms`,
        });
      } else {
        toast.info(`Multi-Agent ended: ${typed.status}`, {
          description: typed.error || `Completed=${typed.completed_tasks.length}`,
        });
      }
    } catch (err) {
      if (activeAbortRef.current !== controller) return;
      if (err instanceof DOMException && err.name === "AbortError") {
        setErrorMessage("Execution cancelled by user.");
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMessage(msg);
        toast.error("Multi-Agent run failed", { description: msg });
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
        setIsRunning(false);
      }
    }
  };

  const toggleCompareStrategy = (id: StrategyId) => {
    setCompareSelection((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl border bg-gradient-to-br from-background via-background to-primary/5 p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-full border bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
              <Sparkles className="h-3 w-3" />
              ArchAgenticRAG Learning Lab
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              Five RAG Architectures Playground
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Explore, visualize, and compare Naive, Advanced, Modular, Graph, and Agentic RAG using
              the project&apos;s existing Docling chunks, FastEmbed embeddings, Qdrant store, LangGraph,
              provider registry, and ir-measures evaluation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={mode === "single" ? "default" : "outline"}
              size="sm"
              onClick={() => setMode("single")}
            >
              <Play className="mr-1.5 h-3.5 w-3.5" />
              Explore Single
            </Button>
            <Button
              variant={mode === "compare" ? "default" : "outline"}
              size="sm"
              onClick={() => setMode("compare")}
            >
              <GitCompare className="mr-1.5 h-3.5 w-3.5" />
              Compare All
            </Button>
            <Button
              variant={mode === "learn" ? "default" : "outline"}
              size="sm"
              onClick={() => setMode("learn")}
            >
              <BookOpen className="mr-1.5 h-3.5 w-3.5" />
              Learn Architectures
            </Button>
            <Button
              variant={mode === "multi_agent" ? "default" : "outline"}
              size="sm"
              onClick={() => setMode("multi_agent")}
            >
              <Network className="mr-1.5 h-3.5 w-3.5" />
              Multi-Agent (P12)
            </Button>
          </div>
        </div>
        {metaError && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{metaError}</span>
          </div>
        )}
      </div>

      {mode === "multi_agent" && (
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4 text-primary" />
                Phase 12 Bounded Multi-Agent Coordination
              </CardTitle>
              <CardDescription>
                Server-authorized Coordinator delegating bounded tasks (max_depth=2, max_agents=5) with strict child capability intersection, untrusted output isolation, and versioned SQLite ownership.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col gap-3 md:flex-row">
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Enter a multi-agent question..."
                  className="flex-1"
                />
                <Select
                  value={multiAgentFailurePolicy}
                  onValueChange={(v) => setMultiAgentFailurePolicy(v as "fail_fast" | "continue_independent")}
                >
                  <SelectTrigger className="w-[195px]">
                    <SelectValue placeholder="Failure policy" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="fail_fast">Policy: fail_fast</SelectItem>
                    <SelectItem value="continue_independent">Policy: continue_independent</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={String(multiAgentMaxParallel)}
                  onValueChange={(v) => setMultiAgentMaxParallel(Number(v))}
                >
                  <SelectTrigger className="w-[165px]">
                    <SelectValue placeholder="Parallel cap" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">Parallel max: 1</SelectItem>
                    <SelectItem value="2">Parallel max: 2</SelectItem>
                    <SelectItem value="3">Parallel max: 3</SelectItem>
                  </SelectContent>
                </Select>
                <Button onClick={handleRunMultiAgent} disabled={isRunning}>
                  {isRunning ? (
                    <>
                      <RotateCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      Coordinating...
                    </>
                  ) : (
                    <>
                      <Play className="mr-1.5 h-3.5 w-3.5" />
                      Run Multi-Agent
                    </>
                  )}
                </Button>
              </div>
              {errorMessage && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
                  {errorMessage}
                </div>
              )}
            </CardContent>
          </Card>

          <ArchitectureRenderer
            strategy="multi_agent"
            trace={multiAgentTrace}
            isRunning={isRunning}
            executionError={errorMessage ?? multiAgentResult?.error ?? null}
            query={query}
          />

          {multiAgentResult && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">
                  Execution {multiAgentResult.execution_id} · Status: {multiAgentResult.status} (v{multiAgentResult.ownership?.version ?? 1})
                </CardTitle>
                <CardDescription>
                  Coordinator {multiAgentResult.coordinator_agent_id} · {multiAgentResult.completed_tasks.length} completed, {multiAgentResult.failed_tasks.length} failed, {multiAgentResult.cancelled_tasks.length} cancelled
                  {multiAgentResult.partial_completion ? " · Partial Completion" : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-lg border bg-muted/30 p-3 text-sm">
                  {multiAgentResult.answer || multiAgentResult.error}
                </div>
                {multiAgentResult.waiting_approval_tasks && multiAgentResult.waiting_approval_tasks.length > 0 && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                    <div className="font-semibold">Awaiting Bound Human Approval</div>
                    <div>
                      Parent Execution: <code className="font-mono">{multiAgentResult.execution_id}</code>
                    </div>
                    {multiAgentResult.waiting_approval_tasks.map((w, idx) => (
                      <div key={String(w.task_id ?? idx)} className="font-mono text-[11px]">
                        task={String(w.task_id ?? "")} · child_exec={String(w.child_execution_id ?? "")} · approval_id={String((w.approval as Record<string, unknown> | undefined)?.approval_id ?? "pending")}
                      </div>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {multiAgentResult.tasks.map((t) => (
                    <div key={t.task_id} className="rounded-lg border p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between font-semibold">
                        <span>{t.task_id} ({t.agent_type})</span>
                        <span className="font-mono text-[10px]">{t.status} · d={t.depth}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground font-mono">
                        agent_id={t.agent_id} {t.parent_task_id ? `parent=${t.parent_task_id}` : "root"}
                        {t.tool_used ? ` · tool=${t.tool_used}` : ""}
                      </div>
                      {t.status === "WAITING_FOR_APPROVAL" && (
                        <div className="rounded bg-amber-500/10 px-2 py-1 font-mono text-[11px] text-amber-700 dark:text-amber-300">
                          child_exec={t.child_execution_id ?? `${multiAgentResult.execution_id}::${t.task_id}`} · approval_id={String(t.approval_required?.approval_id ?? "")}
                        </div>
                      )}
                      <p className="text-muted-foreground">
                        {t.untrusted_output?.summary || t.error_detail || "No output"}
                      </p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {mode === "learn" && (
        <EducationPanel
          strategies={strategies}
          onTryStrategy={(id) => {
            setStrategy(id);
            setMode("single");
          }}
        />
      )}

      {mode !== "learn" && mode !== "multi_agent" && (
      <>
      {/* Strategy Selector Cards (Single Mode) or Checkboxes (Compare Mode) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {strategies.map((s) => {
          const Icon = STRATEGY_ICONS[s.id];
          const isSelected = mode === "single" ? strategy === s.id : compareSelection.includes(s.id);
          return (
            <button
              key={s.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => {
                if (mode === "single") {
                  if (s.id !== strategy) setErrorMessage(null);
                  setStrategy(s.id);
                } else {
                  toggleCompareStrategy(s.id);
                }
              }}
              className={`group rounded-xl border p-3.5 text-left transition-all ${
                isSelected
                  ? "border-primary bg-primary/5 shadow-sm ring-1 ring-primary/40"
                  : "bg-background hover:border-primary/40 hover:bg-muted/30"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span
                  className={`inline-flex rounded-lg p-2 ${
                    isSelected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    isSelected ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
                  }`}
                >
                  {mode === "compare" ? (isSelected ? "Selected" : "Off") : isSelected ? "Active" : "Select"}
                </span>
              </div>
              <div className="font-semibold text-sm">{s.name}</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground line-clamp-2">{s.tagline}</div>
            </button>
          );
        })}
      </div>

      {/* Controls Card */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">
                {mode === "single" ? `${activeMeta.name} — Configuration` : "Fair Multi-Architecture Comparison Setup"}
              </CardTitle>
              <CardDescription>
                {mode === "single"
                  ? activeMeta.description
                  : "Every selected architecture runs on the exact same question, corpus, embedding model, and generator model."}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {mode === "single" && isRunning && (
                <Button
                  type="button"
                  size="lg"
                  variant="outline"
                  onClick={handleCancelRun}
                  className="border-destructive/50 text-destructive hover:bg-destructive/10"
                >
                  Cancel
                </Button>
              )}
              <Button
                size="lg"
                onClick={mode === "single" ? handleRunSingle : handleRunCompare}
                disabled={isRunning}
                className="min-w-[175px]"
              >
                {isRunning ? (
                  <>
                    <RotateCw className="mr-2 h-4 w-4 animate-spin" />
                    Running...
                  </>
                ) : (
                  <>
                    <Play className="mr-2 h-4 w-4" />
                    {mode === "single" ? `Run ${activeMeta.name}` : `Compare (${compareSelection.length})`}
                  </>
                )}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Question & Example Picker */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <div className="space-y-1.5 lg:col-span-2">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Question
              </label>
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ask a question about the corpus..."
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Example Golden Questions (enables qrels metrics)
              </label>
              <Select onValueChange={(v) => setQuery(v)}>
                <SelectTrigger>
                  <SelectValue placeholder="Pick a demo question..." />
                </SelectTrigger>
                <SelectContent>
                  {(meta?.demo_questions || []).map((dq) => (
                    <SelectItem key={dq.id} value={dq.question}>
                      [{dq.evidence_doc_ids.join(",")}] {dq.question.slice(0, 62)}
                      {dq.question.length > 62 ? "…" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Shared Provider / Corpus / Retrieval Controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Provider
              </label>
              <Select value={provider} onValueChange={handleProviderChange}>
                <SelectTrigger>
                  <SelectValue placeholder="Auto configured" />
                </SelectTrigger>
                <SelectContent>
                  {(meta?.providers || []).map((p) => (
                    <SelectItem key={p.id} value={p.id} disabled={!p.configured}>
                      {p.id} {p.configured ? "" : `(missing ${p.missing_env[0]})`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Model
              </label>
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger>
                  <SelectValue placeholder="Select model" />
                </SelectTrigger>
                <SelectContent>
                  {(selectedProviderInfo?.supported_models || []).map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Corpus
              </label>
              <Select value={corpusMode} onValueChange={(v) => setCorpusMode(v as CorpusMode)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="demo_peps">Demo PEPs (5 docs, fast)</SelectItem>
                  <SelectItem value="all_peps">All PEPs (13 docs)</SelectItem>
                  <SelectItem value="custom">Custom Text</SelectItem>
                  <SelectItem value="qdrant" disabled={!meta?.qdrant_available}>
                    Qdrant Server {meta?.qdrant_available ? "(live)" : "(offline)"}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Top-K
              </label>
              <Input
                type="number"
                min={1}
                max={12}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value) || 4)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Embedding Model
              </label>
              <Select value={embeddingModel} onValueChange={setEmbeddingModel}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(meta?.embedding_models || [{ id: "BAAI/bge-small-en-v1.5", label: "BGE-small-en-v1.5" }]).map((em) => (
                    <SelectItem key={em.id} value={em.id}>
                      {em.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {corpusMode === "custom" && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Custom Document Text
              </label>
              <Textarea
                rows={4}
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder="Paste your document text here..."
              />
            </div>
          )}

          {corpusMode === "qdrant" && meta?.qdrant_available && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Qdrant Collection (read-only)
              </label>
              <Select value={qdrantCollection} onValueChange={setQdrantCollection}>
                <SelectTrigger className="max-w-md">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {meta.qdrant_collections.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Strategy-Specific Configuration Panels */}
          {strategy === "advanced" && (
            <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Candidate Pool (K)</label>
                  <Input type="number" min={4} max={40} value={advCandidateK} onChange={(e) => setAdvCandidateK(Number(e.target.value) || 12)} />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Dense Weight ({advDenseWeight.toFixed(1)})</label>
                  <Input type="number" min={0.1} max={0.9} step={0.1} value={advDenseWeight} onChange={(e) => setAdvDenseWeight(Number(e.target.value) || 0.5)} />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Cross-Encoder Reranker</label>
                  <Select value={advUseReranker ? "on" : "off"} onValueChange={(v) => setAdvUseReranker(v === "on")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="on">Enabled (jina-reranker-v1-tiny-en — experimental, Exp 03 regressed vs Exp 02)</SelectItem>
                      <SelectItem value="off">Disabled (hybrid only)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Context Mode</label>
                  <Select value={advContextMode} onValueChange={(v) => setAdvContextMode(v as ContextBuilderKind)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="compressed">Extractive Compression</SelectItem>
                      <SelectItem value="neighbor_window">Neighbor Window (±1)</SelectItem>
                      <SelectItem value="standard">Standard Passages</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {advUseReranker && (
                <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{JINA_EXPERIMENTAL_NOTICE}</span>
                </div>
              )}
            </div>
          )}

          {strategy === "modular" && (
            <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Retriever</label>
                  <Select value={modRetriever} onValueChange={(v) => setModRetriever(v as RetrieverKind)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(meta?.modular_options?.retrievers || [
                        { id: "dense", label: "Dense Cosine (Qdrant)" },
                        { id: "mmr", label: "MMR (Diverse Dense)" },
                        { id: "hybrid_rrf", label: "Hybrid Dense + BM25 (RRF)" },
                      ]).map((o) => (
                        <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Query Transform</label>
                  <Select value={modTransform} onValueChange={(v) => setModTransform(v as QueryTransformKind)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(meta?.modular_options?.query_transforms || [
                        { id: "none", label: "None" },
                        { id: "rewrite", label: "Rewrite (LLM)" },
                        { id: "decompose", label: "Decompose (SubQuestions)" },
                        { id: "hyde", label: "HyDE" },
                      ]).map((o) => (
                        <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Reranker</label>
                  <Select value={modReranker} onValueChange={setModReranker}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(meta?.modular_options?.rerankers || [
                        { id: "none", label: "None" },
                        { id: JINA_RERANKER_ID, label: "jina-reranker-v1-tiny-en" },
                        { id: "BAAI/bge-reranker-base", label: "BAAI/bge-reranker-base" },
                      ]).map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                          {o.id === JINA_RERANKER_ID && !o.label.toLowerCase().includes("experimental")
                            ? `${o.label} (experimental — Exp 03 regressed vs Exp 02)`
                            : o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Context Builder</label>
                  <Select value={modContext} onValueChange={(v) => setModContext(v as ContextBuilderKind)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(meta?.modular_options?.context_builders || [
                        { id: "standard", label: "Standard" },
                        { id: "compressed", label: "Extractive Compression" },
                        { id: "neighbor_window", label: "Neighbor Window (±1)" },
                      ]).map((o) => (
                        <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {modReranker === JINA_RERANKER_ID && (
                <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{JINA_EXPERIMENTAL_NOTICE}</span>
                </div>
              )}
              {modularWarnings.length > 0 && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-300 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Modular Compatibility Hints
                  </div>
                  {modularWarnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {strategy === "graph" && (
            <div className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Extractor</label>
                <Select value={graphExtractor} onValueChange={(v) => setGraphExtractor(v as GraphExtractorKind)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="llm">LLM Structured (cached)</SelectItem>
                    <SelectItem value="heuristic">Heuristic (0 LLM cost)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Max Chunks Indexed</label>
                <Input type="number" min={1} max={24} value={graphMaxChunks} onChange={(e) => setGraphMaxChunks(Number(e.target.value) || 8)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Traversal Hops</label>
                <Input type="number" min={1} max={3} value={graphHops} onChange={(e) => setGraphHops(Number(e.target.value) || 1)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Hybrid Backfill</label>
                <Select value={graphBackfill ? "on" : "off"} onValueChange={(v) => setGraphBackfill(v === "on")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="on">On (fill up to Top-K)</SelectItem>
                    <SelectItem value="off">Graph-only</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button variant="outline" size="sm" onClick={() => handleRebuildGraph(false)} disabled={isIndexingGraph}>
                <Network className="mr-1.5 h-3.5 w-3.5" />
                {isIndexingGraph ? "Indexing..." : "Pre-Index Graph"}
              </Button>
            </div>
          )}

          {strategy === "agentic" && (
            <div className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Max Iterations (loop bound)</label>
                <Input type="number" min={1} max={4} value={agentMaxIter} onChange={(e) => setAgentMaxIter(Number(e.target.value) || 2)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Max LLM Calls (quota guard, 4–16)</label>
                <Input
                  type="number"
                  min={4}
                  max={16}
                  value={agentMaxCalls}
                  onChange={(e) => setAgentMaxCalls(Math.min(16, Math.max(4, Number(e.target.value) || 8)))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Timeout (seconds)</label>
                <Input type="number" min={10} max={180} value={timeoutS} onChange={(e) => setTimeoutS(Number(e.target.value) || 45)} />
              </div>
            </div>
          )}

          {/* Advanced Provider Guardrails (collapsed) */}
          <details className="rounded-md border px-3 py-2 text-xs">
            <summary className="cursor-pointer font-medium text-muted-foreground">
              Advanced guardrails (temperature, max tokens, chunk size, opt-in provider fallback)
            </summary>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Temperature</label>
                <Input type="number" min={0} max={1.5} step={0.1} value={temperature} onChange={(e) => setTemperature(Number(e.target.value) || 0)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Max Output Tokens</label>
                <Input type="number" min={32} max={2048} value={maxTokens} onChange={(e) => setMaxTokens(Number(e.target.value) || 512)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Chunk Max Tokens</label>
                <Input type="number" min={64} max={1024} step={32} value={chunkMaxTokens} onChange={(e) => setChunkMaxTokens(Number(e.target.value) || 480)} />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Provider Fallback (opt-in)</label>
                <Select value={enableFallback ? "on" : "off"} onValueChange={(v) => setEnableFallback(v === "on")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="off">Off (single provider)</SelectItem>
                    <SelectItem value="on">On (fallback chain)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </details>

          {errorMessage && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {errorMessage}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Live Architecture Diagram (Single Mode) */}
      {mode === "single" && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center justify-between gap-2">
              <span>{activeMeta.name} Architecture Flow</span>
              <span className="text-xs font-normal text-muted-foreground">
                When to use: {activeMeta.when_to_use}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <ArchitectureRenderer
              strategy={strategy}
              strategyMeta={activeMeta}
              trace={activeResult ? activeResult.trace : []}
              isRunning={isRunning}
              executionError={errorMessage || (activeResult ? activeResult.error : null)}
              executionOutcome={
                strategy === activeResult?.strategy || errorMessage
                  ? executionOutcome
                  : null
              }
              modularConfig={
                strategy === "modular"
                  ? {
                      retriever: modRetriever,
                      queryTransform: modTransform,
                      reranker: modReranker,
                      contextBuilder: modContext,
                      model: model || undefined,
                      provider: provider || undefined,
                      embeddingModel,
                      candidateK: Number(advCandidateK),
                      denseWeight: Number(advDenseWeight),
                      topK: Number(topK),
                      corpusMode,
                      chunkMaxTokens: Number(chunkMaxTokens),
                      compatibilityWarnings: modularWarnings,
                    }
                  : undefined
              }
              advancedConfig={
                strategy === "advanced"
                  ? {
                      candidateK: Number(advCandidateK),
                      denseWeight: Number(advDenseWeight),
                      useReranker: advUseReranker,
                      rerankerModel: "jinaai/jina-reranker-v1-tiny-en",
                      contextMode: advContextMode,
                      topK: Number(topK),
                    }
                  : undefined
              }
              graphConfig={
                strategy === "graph"
                  ? {
                      extractor: graphExtractor,
                      maxChunks: Number(graphMaxChunks),
                      hops: Number(graphHops),
                      maxNodes: 18,
                      hybridBackfill: graphBackfill,
                      corpusMode,
                      topK: Number(topK),
                      model: model || undefined,
                      provider: provider || undefined,
                    }
                  : undefined
              }
              agenticConfig={agenticConfig}
              query={result?.strategy === strategy ? result.query : query}
              effectiveQueries={
                result?.strategy === strategy ? result.effective_queries : []
              }
              graphPayload={
                strategy === "graph" && result?.strategy === "graph"
                  ? result.graph ?? null
                  : null
              }
              onToggleAdvancedReranker={
                strategy === "advanced" ? setAdvUseReranker : undefined
              }
            />
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-[11px]">
              <div className="rounded-md border bg-muted/20 p-2.5 space-y-1.5">
                <span className="font-semibold text-foreground uppercase tracking-wide text-[10px]">
                  Pipeline Steps
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {activeMeta.steps.map((step, i) => (
                    <span
                      key={`${activeMeta.id}-step-${i}`}
                      className="rounded-full border bg-background px-2 py-0.5 text-muted-foreground"
                    >
                      <span className="font-mono font-semibold text-primary mr-1">{i + 1}.</span>
                      {step}
                    </span>
                  ))}
                </div>
              </div>
              <div className="rounded-md border bg-muted/20 p-2.5 space-y-1.5">
                <span className="font-semibold text-foreground uppercase tracking-wide text-[10px]">
                  Repository Modules Used
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {activeMeta.uses_existing_modules.map((mod) => (
                    <span
                      key={mod}
                      className="rounded border bg-background px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
                    >
                      {mod}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
              <span className="font-medium text-foreground">Trade-offs:</span>
              {activeMeta.trade_offs.map((t) => (
                <span key={t} className="rounded-full border bg-muted/40 px-2.5 py-0.5">
                  {t}
                </span>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Results: Compare Mode */}
      {mode === "compare" && compareResult && <ComparisonView data={compareResult} />}

      {/* Results: Single Mode */}
      {mode === "single" && result && (
        <div className="space-y-4">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Card className="p-3">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                <Clock className="h-3 w-3" /> Total Time
              </div>
              <div className="mt-1 text-lg font-bold font-mono">{result.total_latency_ms.toFixed(0)} ms</div>
              <div className="text-[10px] text-muted-foreground">Retrieval: {result.retrieval_latency_ms.toFixed(0)} ms</div>
            </Card>
            <Card className="p-3">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                <Database className="h-3 w-3" /> Context Size
              </div>
              <div className="mt-1 text-lg font-bold font-mono">{result.context_tokens_approx} tok</div>
              <div className="text-[10px] text-muted-foreground">{result.context_chars} chars ({result.retrieved_chunks.length} chunks)</div>
            </Card>
            <Card className="p-3">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                <ShieldCheck className="h-3 w-3" /> LLM Usage
              </div>
              <div className="mt-1 text-lg font-bold font-mono">{result.usage.total_tokens ?? "—"}</div>
              <div className="text-[10px] text-muted-foreground">{result.usage.llm_calls} call(s)</div>
            </Card>
            <Card className="p-3">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                <Coins className="h-3 w-3" /> Est. Cost
              </div>
              <div className="mt-1 text-lg font-bold font-mono">
                {result.usage.estimated_cost_usd !== null ? `$${result.usage.estimated_cost_usd.toFixed(5)}` : "n/a"}
              </div>
              <div className="text-[10px] text-muted-foreground truncate" title={result.usage.cost_note}>
                {result.usage.cost_note}
              </div>
            </Card>
            <Card className="p-3">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                Recall@{result.metrics.k} (qrels)
              </div>
              <div className="mt-1 text-lg font-bold font-mono">
                {result.metrics.available && result.metrics.recall_at_k !== null
                  ? result.metrics.recall_at_k.toFixed(3)
                  : "—"}
              </div>
              <div className="text-[10px] text-muted-foreground truncate">
                {result.metrics.available ? `Doc: ${result.metrics.doc_recall_at_k?.toFixed(3) ?? "—"}` : "No qrels match"}
              </div>
            </Card>
            <Card className="p-3">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                MRR / nDCG@{result.metrics.k}
              </div>
              <div className="mt-1 text-lg font-bold font-mono">
                {result.metrics.available
                  ? `${result.metrics.mrr?.toFixed(2) ?? "—"} / ${result.metrics.ndcg_at_k?.toFixed(2) ?? "—"}`
                  : "—"}
              </div>
              <div className="text-[10px] text-muted-foreground">Retrieval-only</div>
            </Card>
          </div>

          {result.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-1">
              {result.warnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          {/* Main Answer + Citations */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Generated Answer</CardTitle>
                <CardDescription>
                  {result.provider_used}/{result.model_used} · Mode: <span className="font-mono">{result.retriever_mode}</span>
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {result.error ? (
                  <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                    {result.error}
                  </div>
                ) : (
                  <div className="rounded-lg border bg-primary/5 p-4 text-sm leading-relaxed whitespace-pre-wrap">
                    {result.answer}
                  </div>
                )}
                <details className="rounded-md border p-2.5 text-xs">
                  <summary className="cursor-pointer font-medium text-muted-foreground">
                    Inspect exact prompt & effective queries ({result.effective_queries.length})
                  </summary>
                  <div className="mt-2 space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {result.effective_queries.map((q, i) => (
                        <span key={i} className="rounded bg-muted px-2 py-0.5 font-mono text-[11px]">
                          Q{i + 1}: {q}
                        </span>
                      ))}
                    </div>
                    <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 text-[11px] text-muted-foreground">
                      {result.prompt_preview}
                    </pre>
                  </div>
                </details>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Source Citations ({result.citations.length})</CardTitle>
                <CardDescription>Grounded passage references</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[260px] pr-2">
                  <div className="space-y-2">
                    {result.citations.map((c) => (
                      <div key={c.chunk_id} className="rounded-md border bg-muted/30 p-2.5 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">
                            [{c.index}] {c.doc_id}
                            {c.section ? ` › ${c.section}` : ""}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">{c.chunk_id}</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground line-clamp-3">{c.excerpt}</p>
                      </div>
                    ))}
                    {result.citations.length === 0 && (
                      <p className="text-xs text-muted-foreground">No passages retrieved (e.g., direct answer path).</p>
                    )}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>

          {/* Strategy-Specific Interactive Panels */}
          {result.graph && (
            <GraphVisualizer
              graph={result.graph}
              onRebuild={() => handleRebuildGraph(true)}
              isRebuilding={isIndexingGraph}
            />
          )}

          {result.before_after && <RerankComparison data={result.before_after} />}

          {result.strategy === "agentic" && (
            <AgentTracePanel
              trace={result.trace}
              llmCalls={result.usage.llm_calls}
              maxIterations={agentMaxIter}
              maxLlmCalls={agentMaxCalls}
            />
          )}

          {/* Evidence Chunks & Execution Trace Tabs */}
          <Tabs defaultValue="chunks">
            <TabsList>
              <TabsTrigger value="chunks">Retrieved Evidence ({result.retrieved_chunks.length})</TabsTrigger>
              <TabsTrigger value="trace">Execution Trace ({result.trace.length})</TabsTrigger>
            </TabsList>
            <TabsContent value="chunks" className="mt-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {result.retrieved_chunks.map((ch) => (
                  <Card key={ch.chunk_id} className="p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold flex items-center gap-1.5">
                        <span className="rounded bg-primary/15 px-1.5 py-0.5 font-mono text-primary">
                          #{ch.rank}
                        </span>
                        {ch.doc_id}
                        {ch.section ? ` › ${ch.section}` : ""}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        {ch.score !== null && (
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono">
                            {ch.score_key}: {ch.score.toFixed(4)}
                          </span>
                        )}
                        {ch.compressed && (
                          <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-blue-700 dark:text-blue-300 font-medium">
                            compressed {ch.original_chars}→{ch.final_chars}
                          </span>
                        )}
                        {ch.is_neighbor && (
                          <span className="rounded bg-purple-500/15 px-1.5 py-0.5 text-purple-700 dark:text-purple-300 font-medium">
                            neighbor of {ch.neighbor_of}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground whitespace-pre-wrap max-h-[180px] overflow-y-auto">
                      {ch.text}
                    </p>
                  </Card>
                ))}
              </div>
            </TabsContent>
            <TabsContent value="trace" className="mt-3">
              <Card className="p-4">
                <div className="space-y-2">
                  {result.trace.map((ev, i) => (
                    <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs">
                      <div>
                        <span className="font-mono font-semibold uppercase">{ev.step}</span>{" "}
                        <span className="text-muted-foreground">({ev.node})</span> — {ev.detail}
                      </div>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {ev.status} · {ev.latency_ms.toFixed(1)} ms
                      </span>
                    </div>
                  ))}
                </div>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      )}
      </>
      )}
    </div>
  );
}
