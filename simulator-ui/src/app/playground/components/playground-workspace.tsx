"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { GitCompare, Network, Play, RotateCw, Square } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/app/components/page-header";
import { useVisualizationStore } from "@/app/stores/playground/visualization-store";
import { Button } from "@/components/ui/button";
import { Field, NumberField, SelectField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { formatApiErrorDetail, readJsonObject } from "../api-error";
import {
  FALLBACK_STRATEGIES,
  JINA_EXPERIMENTAL_NOTICE,
  JINA_RERANKER_ID,
  getModularCompatibilityWarnings,
} from "../helpers";
import { AUTO_PROVIDER, PROVIDER_LABELS, getFailoverOrder, getProviderStatus, describeAnsweringModel } from "../providers";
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
import { buildExecutionId, toMetricsSnapshot } from "../visualization/plans";
import type { AgenticPlanConfig, PlaybackOutcome } from "../visualization/types";
import { ArchitecturePicker } from "./architecture-picker";
import { ArchitectureRenderer } from "./architecture-renderer";
import { ComparisonView } from "./comparison-view";
import { ProviderStatus } from "./provider-status";
import { RunResults } from "./run-results";

type PlaygroundMode = "single" | "compare";

const MODES: Array<{ id: PlaygroundMode; label: string; icon: typeof Play }> = [
  { id: "single", label: "Run one", icon: Play },
  { id: "compare", label: "Compare", icon: GitCompare },
];

const ON_OFF = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];

const isStrategyId = (value: string | null): value is StrategyId =>
  FALLBACK_STRATEGIES.some((strategy) => strategy.id === value);

const toOptions = (options: Array<{ id: string; label: string }>) =>
  options.map(({ id, label }) => ({ value: id, label }));

export function PlaygroundWorkspace() {
  const searchParams = useSearchParams();
  const requestedStrategy = searchParams.get("strategy");
  const [meta, setMeta] = useState<PlaygroundMetaResponse | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);

  // Core shared settings (kept identical in comparison mode)
  const [mode, setMode] = useState<PlaygroundMode>(
    searchParams.get("mode") === "compare" ? "compare" : "single"
  );
  const [strategy, setStrategy] = useState<StrategyId>(
    isStrategyId(requestedStrategy) ? requestedStrategy : "naive"
  );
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

  // Keep shared visualization store synchronized from the single execution owner.
  useEffect(() => {
    setVizArchitectureId(strategy);
  }, [strategy, setVizArchitectureId]);

  useEffect(() => {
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
    isRunning,
    mode,
    executionOutcome,
    syncVizExecution,
  ]);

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
          "The backend did not respond. It sleeps when idle and can take up to a minute to wake. Reload to try again; the diagrams and demo playback work without it."
        );
      });
    return () => {
      active = false;
    };
  }, []);

  const handleProviderChange = (nextId: string) => {
    setProvider(nextId === AUTO_PROVIDER ? "" : nextId);
    const info = meta?.providers.find((p) => p.id === nextId);
    setModel(info?.default_model || "");
  };

  const buildSharedPayload = () => {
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
      enable_fallback: provider ? enableFallback : true,
      // Empty means the backend applies its own failover order.
      fallback_providers: [],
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
      const data = await readJsonObject(res);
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
          description: `${describeAnsweringModel(typed)}, ${typed.total_latency_ms.toFixed(0)} ms`,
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
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setIsRunning(true);
    setErrorMessage(null);
    setCompareResult(null);
    try {
      const res = await fetch("/api/playground/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...buildSharedPayload(), strategies: compareSelection }),
        signal: controller.signal,
      });
      const data = await readJsonObject(res);
      if (!res.ok) throw new Error(formatApiErrorDetail(data?.detail, res.status));
      if (activeAbortRef.current !== controller) return;
      const typed = data as unknown as CompareResponse;
      setCompareResult(typed);
      toast.success(`Compared ${typed.rows.length} architectures`, {
        description: `Asked first: ${typed.provider_used}/${typed.model_used}`,
      });
    } catch (err) {
      if (activeAbortRef.current !== controller) return;
      if (err instanceof DOMException && err.name === "AbortError") {
        setErrorMessage("Execution cancelled by user.");
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      toast.error("Comparison failed", { description: msg });
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
        setIsRunning(false);
      }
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

  const toggleCompareStrategy = (id: StrategyId) => {
    setCompareSelection((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
    );
  };

  const options = meta?.modular_options;
  const isCompare = mode === "compare";
  const providerOptions = [
    {
      value: AUTO_PROVIDER,
      label: `Automatic (${getFailoverOrder(meta).map((id) => PROVIDER_LABELS[id] ?? id).join(", ")})`,
    },
    ...(meta?.providers ?? []).map((p) => {
      const status = getProviderStatus(p);
      const isUsable = status === "ready" || status === "cooling_down";
      return {
        value: p.id,
        label: `${PROVIDER_LABELS[p.id] ?? p.id}${isUsable ? "" : ` (${status.replace("_", " ")})`}`,
        disabled: !isUsable && !(status === "local_only" && p.configured),
      };
    }),
  ];

  const activeSettings: Record<StrategyId, React.ReactNode> = {
    naive: null,
    advanced: (
      <>
        <NumberField label="Candidate pool" min={4} max={40} fallback={12} value={advCandidateK} onValueChange={setAdvCandidateK} />
        <NumberField label="Dense weight" min={0.1} max={0.9} step={0.1} fallback={0.5} value={advDenseWeight} onValueChange={setAdvDenseWeight} />
        <SelectField label="Cross-encoder reranker" value={advUseReranker ? "on" : "off"} onValueChange={(v) => setAdvUseReranker(v === "on")} options={ON_OFF} />
        <SelectField
          label="Context"
          value={advContextMode}
          onValueChange={(v) => setAdvContextMode(v as ContextBuilderKind)}
          options={[
            { value: "compressed", label: "Extractive compression" },
            { value: "neighbor_window", label: "Neighbor window (±1)" },
            { value: "standard", label: "Standard passages" },
          ]}
        />
      </>
    ),
    modular: (
      <>
        <SelectField
          label="Retriever"
          value={modRetriever}
          onValueChange={(v) => setModRetriever(v as RetrieverKind)}
          options={toOptions(
            options?.retrievers ?? [
              { id: "dense", label: "Dense cosine" },
              { id: "mmr", label: "MMR" },
              { id: "hybrid_rrf", label: "Hybrid dense + BM25 (RRF)" },
            ]
          )}
        />
        <SelectField
          label="Query transform"
          value={modTransform}
          onValueChange={(v) => setModTransform(v as QueryTransformKind)}
          options={toOptions(
            options?.query_transforms ?? [
              { id: "none", label: "None" },
              { id: "rewrite", label: "Rewrite (LLM)" },
              { id: "decompose", label: "Decompose" },
              { id: "hyde", label: "HyDE" },
            ]
          )}
        />
        <SelectField
          label="Reranker"
          value={modReranker}
          onValueChange={setModReranker}
          options={toOptions(
            options?.rerankers ?? [
              { id: "none", label: "None" },
              { id: JINA_RERANKER_ID, label: "jina-reranker-v1-tiny-en" },
              { id: "BAAI/bge-reranker-base", label: "BAAI/bge-reranker-base" },
            ]
          )}
        />
        <SelectField
          label="Context builder"
          value={modContext}
          onValueChange={(v) => setModContext(v as ContextBuilderKind)}
          options={toOptions(
            options?.context_builders ?? [
              { id: "standard", label: "Standard" },
              { id: "compressed", label: "Extractive compression" },
              { id: "neighbor_window", label: "Neighbor window (±1)" },
            ]
          )}
        />
      </>
    ),
    graph: (
      <>
        <SelectField
          label="Entity extractor"
          value={graphExtractor}
          onValueChange={(v) => setGraphExtractor(v as GraphExtractorKind)}
          options={[
            { value: "llm", label: "LLM (cached)" },
            { value: "heuristic", label: "Heuristic (no LLM)" },
          ]}
        />
        <NumberField label="Chunks to index" min={1} max={24} fallback={8} value={graphMaxChunks} onValueChange={setGraphMaxChunks} />
        <NumberField label="Traversal hops" min={1} max={3} fallback={1} value={graphHops} onValueChange={setGraphHops} />
        <SelectField label="Fill gaps with hybrid search" value={graphBackfill ? "on" : "off"} onValueChange={(v) => setGraphBackfill(v === "on")} options={ON_OFF} />
      </>
    ),
    agentic: (
      <>
        <NumberField label="Max iterations" min={1} max={4} fallback={2} value={agentMaxIter} onValueChange={setAgentMaxIter} />
        <NumberField label="Max LLM calls" min={4} max={16} fallback={8} value={agentMaxCalls} onValueChange={setAgentMaxCalls} />
      </>
    ),
  };

  // Compare runs every selected architecture, so show the settings of each one that has any.
  const settingsShown = strategies.filter(
    ({ id }) => activeSettings[id] && (isCompare ? compareSelection.includes(id) : id === strategy)
  );
  const usesJina =
    (advUseReranker && settingsShown.some(({ id }) => id === "advanced")) ||
    (modReranker === JINA_RERANKER_ID && settingsShown.some(({ id }) => id === "modular"));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Five RAG Playground"
        description="Ask one question and see how each architecture retrieves, reasons and answers."
        actions={
          <div role="group" aria-label="Mode" className="inline-flex rounded-lg border bg-card p-1">
            {MODES.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                disabled={isRunning}
                onClick={() => {
                  setMode(id);
                  setErrorMessage(null);
                }}
                className={cn(
                  "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50",
                  mode === id ? "bg-primary/15 text-primary" : "text-subtle hover:text-foreground"
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
        }
      />

      {metaError && <Notice tone="warning">{metaError}</Notice>}
      {meta && <ProviderStatus meta={meta} />}

      <ArchitecturePicker
        strategies={strategies}
        multiple={isCompare}
        selected={isCompare ? compareSelection : [strategy]}
        onSelect={(id) => {
          if (isCompare) {
            toggleCompareStrategy(id);
            return;
          }
          if (id !== strategy) setErrorMessage(null);
          setStrategy(id);
        }}
      />

      <form
        className="space-y-5 rounded-lg border bg-card p-4 sm:p-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (isCompare) handleRunCompare();
          else handleRunSingle();
        }}
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <Field label="Question" id="playground-question" className="flex-1">
            <Input
              id="playground-question"
              className="h-11"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask a question about the corpus"
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="lg" className="h-11 flex-1 px-6 md:min-w-44" disabled={isRunning}>
              {isRunning ? <RotateCw className="animate-spin" /> : <Play />}
              {isRunning
                ? "Running…"
                : isCompare
                ? `Compare ${compareSelection.length}`
                : `Run ${activeMeta.name}`}
            </Button>
            {isRunning && (
              <Button type="button" size="lg" variant="outline" className="h-11 px-4" onClick={handleCancelRun}>
                <Square />
                Cancel
              </Button>
            )}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <SelectField
            label="Example question (scored)"
            value=""
            placeholder="Choose one"
            onValueChange={setQuery}
            disabled={!meta}
            options={(meta?.demo_questions ?? []).map((q) => ({ value: q.question, label: q.question }))}
          />
          <SelectField
            label="Corpus"
            value={corpusMode}
            onValueChange={(v) => setCorpusMode(v as CorpusMode)}
            options={[
              { value: "demo_peps", label: "Demo PEPs (5 documents)" },
              { value: "all_peps", label: "All PEPs (13 documents)" },
              { value: "custom", label: "Your own text" },
              {
                value: "qdrant",
                label: meta?.qdrant_available ? "Qdrant collection" : "Qdrant (not connected)",
                disabled: !meta?.qdrant_available,
              },
            ]}
          />
          <SelectField
            label="Provider"
            value={provider || AUTO_PROVIDER}
            onValueChange={handleProviderChange}
            options={providerOptions}
          />
          {selectedProviderInfo ? (
            <SelectField
              label="Model"
              value={model}
              onValueChange={setModel}
              placeholder="Choose a model"
              options={selectedProviderInfo.supported_models.map((m) => ({ value: m, label: m }))}
            />
          ) : (
            <NumberField label="Chunks to retrieve (top K)" min={1} max={12} fallback={4} value={topK} onValueChange={setTopK} />
          )}
        </div>

        {corpusMode === "custom" && (
          <Field label="Your text" id="playground-custom-text">
            <Textarea
              id="playground-custom-text"
              rows={5}
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              placeholder="Paste a document"
            />
          </Field>
        )}
        {corpusMode === "qdrant" && meta?.qdrant_available && (
          <SelectField
            label="Qdrant collection (read only)"
            className="max-w-md"
            value={qdrantCollection}
            onValueChange={setQdrantCollection}
            options={meta.qdrant_collections.map((c) => ({ value: c, label: c }))}
          />
        )}

        {settingsShown.map(({ id, name }) => (
          <fieldset key={id} className="border-t pt-4">
            <legend className="float-left mb-3 w-full text-sm font-medium">{name} settings</legend>
            <div className="clear-both grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{activeSettings[id]}</div>
            {id === "graph" && (
              <Button
                type="button"
                variant="outline"
                className="mt-4"
                onClick={() => handleRebuildGraph(false)}
                disabled={isIndexingGraph || isRunning}
              >
                <Network />
                {isIndexingGraph ? "Building the graph…" : "Build the graph first"}
              </Button>
            )}
            {id === "modular" && modularWarnings.length > 0 && (
              <Notice tone="warning" className="mt-4" title="These settings may not work well together">
                <ul className="space-y-1">
                  {modularWarnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </Notice>
            )}
          </fieldset>
        ))}
        {usesJina && <Notice tone="warning">{JINA_EXPERIMENTAL_NOTICE}</Notice>}

        <details className="border-t pt-4 text-sm">
          <summary className="cursor-pointer font-medium text-subtle hover:text-foreground">
            Generation and chunking
          </summary>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {selectedProviderInfo && (
              <NumberField label="Chunks to retrieve (top K)" min={1} max={12} fallback={4} value={topK} onValueChange={setTopK} />
            )}
            <NumberField label="Temperature" min={0} max={1.5} step={0.1} fallback={0} value={temperature} onValueChange={setTemperature} />
            <NumberField label="Max output tokens" min={32} max={2048} fallback={512} value={maxTokens} onValueChange={setMaxTokens} />
            <NumberField label="Max tokens per chunk" min={64} max={1024} step={32} fallback={480} value={chunkMaxTokens} onValueChange={setChunkMaxTokens} />
            <NumberField label="Timeout (seconds)" min={10} max={180} fallback={45} value={timeoutS} onValueChange={setTimeoutS} />
            <SelectField
              label="Embedding model"
              value={embeddingModel}
              onValueChange={setEmbeddingModel}
              options={(meta?.embedding_models ?? [{ id: "BAAI/bge-small-en-v1.5" }]).map(({ id }) => ({ value: id, label: id }))}
            />
            {provider && (
              <SelectField
                label="If this provider fails"
                value={enableFallback ? "on" : "off"}
                onValueChange={(v) => setEnableFallback(v === "on")}
                options={[
                  { value: "off", label: "Stop and show the error" },
                  { value: "on", label: "Try the automatic order" },
                ]}
              />
            )}
          </div>
        </details>

        {errorMessage && (
          <Notice tone={errorMessage === "Execution cancelled by user." ? "info" : "error"}>{errorMessage}</Notice>
        )}
      </form>

      {isCompare && compareResult && <ComparisonView data={compareResult} />}

      {!isCompare && (
        <>
          {result && (
            <RunResults
              result={result}
              maxIterations={agentMaxIter}
              maxLlmCalls={agentMaxCalls}
              isIndexingGraph={isIndexingGraph}
              onRebuildGraph={() => handleRebuildGraph(true)}
            />
          )}

          <section aria-labelledby="architecture-flow" className="space-y-4 pt-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="max-w-3xl space-y-1">
                <h2 id="architecture-flow" className="text-xl font-semibold">
                  How {activeMeta.name} works
                </h2>
                <p className="text-sm text-subtle">{activeMeta.when_to_use}</p>
              </div>
              <Button variant="outline" size="sm" asChild>
                <Link href="/learn">Learn more</Link>
              </Button>
            </div>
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
            <div className="text-sm">
              <h3 className="font-medium">Trade-offs</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-subtle marker:text-muted-foreground">
                {activeMeta.trade_offs.map((tradeOff) => (
                  <li key={tradeOff}>{tradeOff}</li>
                ))}
              </ul>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
