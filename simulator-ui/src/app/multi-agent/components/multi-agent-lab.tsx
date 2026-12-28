"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Play, RotateCw, Square } from "lucide-react";
import { toast } from "sonner";
import { formatApiErrorDetail, readJsonObject } from "@/app/playground/api-error";
import { ArchitectureRenderer } from "@/app/playground/components/architecture-renderer";
import type { PlaybackOutcome } from "@/app/playground/visualization/types";
import {
  multiAgentRunToTraceEvents,
  type MultiAgentRunViewResponse,
} from "@/app/playground/visualization/plans";
import { useVisualizationStore } from "@/app/stores/playground/visualization-store";
import { Button } from "@/components/ui/button";
import { Field, NumberField, SelectField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import type { FailurePolicy, RegisteredAgent } from "../types";
import { AgentRoster } from "./agent-roster";
import { RunReport } from "./run-report";

const DEFAULT_QUESTION = "What file does PEP 518 specify for declaring build-system requirements?";
const CANCELLED_MESSAGE = "Execution cancelled by user.";

const getOutcome = (
  run: MultiAgentRunViewResponse | null,
  isRunning: boolean,
  error: string | null
): PlaybackOutcome | null => {
  if (isRunning || run?.status === "APPROVAL_PENDING") return null;
  if (run?.status === "COMPLETED") return "completed";
  if (run?.status === "CANCELLED" || error === CANCELLED_MESSAGE) return "cancelled";
  return run || error ? "failed" : null;
};

export function MultiAgentLab() {
  const [query, setQuery] = useState(DEFAULT_QUESTION);
  const [corpusMode, setCorpusMode] = useState("demo_peps");
  const [topK, setTopK] = useState(4);
  const [timeoutS, setTimeoutS] = useState(45);
  const [failurePolicy, setFailurePolicy] = useState<FailurePolicy>("fail_fast");
  const [maxParallel, setMaxParallel] = useState(2);

  const [agents, setAgents] = useState<RegisteredAgent[] | null>(null);
  const [agentsError, setAgentsError] = useState(false);
  const [run, setRun] = useState<MultiAgentRunViewResponse | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const setArchitectureId = useVisualizationStore((s) => s.setArchitectureId);
  const syncExecution = useVisualizationStore((s) => s.syncExecution);
  const trace = useMemo(() => multiAgentRunToTraceEvents(run), [run]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/playground/agents", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: { agents?: RegisteredAgent[] }) => setAgents(data.agents ?? []))
      .catch(() => {
        if (!controller.signal.aborted) setAgentsError(true);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setArchitectureId("multi_agent");
  }, [setArchitectureId]);

  useEffect(() => {
    syncExecution({
      architectureId: "multi_agent",
      executionId: run?.execution_id ?? null,
      isRunning,
      events: trace,
      metrics: null,
      graphPayload: null,
      executionOutcome: getOutcome(run, isRunning, error),
    });
  }, [run, trace, isRunning, error, syncExecution]);

  const handleRun = async () => {
    if (!query.trim()) {
      setError("Enter a question first.");
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);
    setError(null);
    setRun(null);
    try {
      const res = await fetch("/api/playground/agents/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: query.trim(),
          corpus_mode: corpusMode,
          document_text: null,
          top_k: topK,
          failure_policy: failurePolicy,
          budget: {
            max_agents: 5,
            max_depth: 2,
            max_parallel_agents: maxParallel,
            max_duration_s: timeoutS,
            max_tool_calls: 8,
            max_retries: 1,
          },
        }),
        signal: controller.signal,
      });
      const data = await readJsonObject(res);
      // A 409 with this shape is a normal pause for a human decision, not a failure.
      const isApprovalPending409 =
        res.status === 409 && data.status === "APPROVAL_PENDING" && Array.isArray(data.completed_tasks);
      if (!res.ok && !isApprovalPending409) {
        throw new Error(formatApiErrorDetail(data.detail, res.status));
      }
      if (abortRef.current !== controller) return;
      setRun(data as unknown as MultiAgentRunViewResponse);
    } catch (err) {
      if (abortRef.current !== controller) return;
      if (err instanceof DOMException && err.name === "AbortError") {
        setError(CANCELLED_MESSAGE);
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      toast.error("The run failed", { description: message });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsRunning(false);
      }
    }
  };

  return (
    <div className="space-y-10">
      <form
        className="space-y-5 rounded-lg border bg-card p-4 sm:p-6"
        onSubmit={(event) => {
          event.preventDefault();
          handleRun();
        }}
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <Field label="Question" id="agent-question" className="flex-1">
            <Input
              id="agent-question"
              className="h-11"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="lg" className="h-11 flex-1 px-6" disabled={isRunning}>
              {isRunning ? <RotateCw className="animate-spin" /> : <Play />}
              {isRunning ? "Running…" : "Run agents"}
            </Button>
            {isRunning && (
              <Button
                type="button"
                size="lg"
                variant="outline"
                className="h-11 px-4"
                onClick={() => abortRef.current?.abort()}
              >
                <Square />
                Cancel
              </Button>
            )}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <SelectField
            label="Corpus"
            value={corpusMode}
            onValueChange={setCorpusMode}
            options={[
              { value: "demo_peps", label: "Demo PEPs (5 documents)" },
              { value: "all_peps", label: "All PEPs (13 documents)" },
            ]}
          />
          <SelectField
            label="If a task fails"
            value={failurePolicy}
            onValueChange={(value) => setFailurePolicy(value as FailurePolicy)}
            options={[
              { value: "fail_fast", label: "Stop the run" },
              { value: "continue_independent", label: "Finish unrelated tasks" },
            ]}
          />
          <NumberField label="Agents at once" min={1} max={3} fallback={2} value={maxParallel} onValueChange={setMaxParallel} />
          <NumberField label="Chunks to retrieve" min={1} max={12} fallback={4} value={topK} onValueChange={setTopK} />
          <NumberField label="Time limit (seconds)" min={10} max={180} fallback={45} value={timeoutS} onValueChange={setTimeoutS} />
        </div>
        {error && <Notice tone={error === CANCELLED_MESSAGE ? "info" : "error"}>{error}</Notice>}
      </form>

      {run && <RunReport run={run} />}

      <section aria-labelledby="coordination" className="space-y-4">
        <h2 id="coordination" className="text-xl font-semibold">
          How the agents coordinate
        </h2>
        <ArchitectureRenderer
          strategy="multi_agent"
          trace={trace}
          isRunning={isRunning}
          executionError={error ?? run?.error ?? null}
          query={query}
        />
      </section>

      <section aria-labelledby="roster" className="space-y-4">
        <div className="max-w-3xl space-y-1">
          <h2 id="roster" className="text-xl font-semibold">
            Agents and permissions
          </h2>
          <p className="text-sm text-subtle">
            Read from the server registry. An agent never gets more than the caller is allowed to do.
          </p>
        </div>
        {agents && agents.length > 0 && <AgentRoster agents={agents} />}
        {agents?.length === 0 && <p className="text-sm text-subtle">The server reported no registered agents.</p>}
        {agentsError && (
          <Notice tone="warning">The agent registry could not be loaded. The backend may still be waking up.</Notice>
        )}
        {!agents && !agentsError && <p className="text-sm text-subtle">Loading the registry…</p>}
      </section>
    </div>
  );
}
