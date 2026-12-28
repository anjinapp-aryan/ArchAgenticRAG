import { Notice } from "@/components/ui/notice";
import type {
  MultiAgentRunViewResponse,
  MultiAgentTaskView,
} from "@/app/playground/visualization/multi-agent-3d";
import { formatAgentName } from "../types";
import { StatusBadge } from "./status-badge";

const TaskRow = ({ task, longestMs }: { task: MultiAgentTaskView; longestMs: number }) => {
  const latency = task.latency_ms ?? 0;
  return (
    <li className="grid gap-x-6 gap-y-2 px-4 py-4 lg:grid-cols-[15rem_1fr_11rem]">
      <div style={{ paddingLeft: `${(task.depth - 1) * 1}rem` }}>
        <p className="font-medium">{formatAgentName(task.agent_type)}</p>
        <p className="mt-0.5 font-mono text-xs text-muted-foreground">
          {task.task_id}
          {task.parent_task_id ? `, child of ${task.parent_task_id}` : ""}
        </p>
      </div>
      <div className="min-w-0 space-y-2 text-sm">
        <p className="break-words text-subtle">
          {task.untrusted_output?.summary || task.error_detail || "No output"}
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="font-mono">{task.agent_id}</span>
          {task.tool_used && <span>Tool: {task.tool_used}</span>}
          {(task.retry_count ?? 0) > 0 && <span>Retries: {task.retry_count}</span>}
          {task.replayed && <span>Reused an earlier result</span>}
        </p>
      </div>
      <div className="space-y-2">
        <StatusBadge status={task.status} />
        <div className="flex items-center gap-2">
          <span className="h-1.5 flex-1 rounded-full bg-elevated" aria-hidden>
            <span
              className="block h-full origin-left animate-grow-x rounded-full bg-primary"
              style={{ width: `${Math.max(2, (latency / longestMs) * 100)}%` }}
            />
          </span>
          <span className="font-mono text-xs tabular-nums text-subtle">{latency.toFixed(0)} ms</span>
        </div>
      </div>
    </li>
  );
};

const OwnershipTable = ({ run }: { run: MultiAgentRunViewResponse }) => {
  const { ownership } = run;
  const rows = [
    { scope: "User session", owner: "The caller", keys: Object.keys(ownership.user_session_scope) },
    { scope: "Coordinator", owner: run.coordinator_agent_id, keys: Object.keys(ownership.parent_agent_scope) },
    { scope: "Shared context", owner: "Coordinator writes, agents read", keys: Object.keys(ownership.shared_task_context) },
    ...Object.entries(ownership.child_agent_scopes).map(([owner, scope]) => ({
      scope: "Agent",
      owner,
      keys: Object.keys(scope),
    })),
  ];
  return (
    <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label="State ownership">
      <table className="w-full min-w-[36rem] text-sm">
        <thead className="border-b bg-card text-left text-subtle">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">Scope</th>
            <th scope="col" className="px-4 py-3 font-medium">Owner</th>
            <th scope="col" className="px-4 py-3 font-medium">Fields held</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <tr key={`${row.scope}-${row.owner}`}>
              <td className="px-4 py-2.5">{row.scope}</td>
              <td className="px-4 py-2.5 text-subtle">{row.owner}</td>
              <td className="px-4 py-2.5 font-mono text-xs text-subtle">{row.keys.join(", ") || "None"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export function RunReport({ run }: { run: MultiAgentRunViewResponse }) {
  const longestMs = Math.max(1, ...run.tasks.map((task) => task.latency_ms ?? 0));

  return (
    <section aria-label="Run result" className="animate-rise-in space-y-8">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <h2 className="text-xl font-semibold">Answer</h2>
          <StatusBadge status={run.status} />
          <span className="text-sm text-subtle">
            {run.completed_tasks.length} completed, {run.failed_tasks.length} failed,{" "}
            {run.cancelled_tasks.length} cancelled in {run.total_latency_ms.toFixed(0)} ms
            {run.partial_completion ? " (partial result)" : ""}
          </span>
        </div>
        {run.answer && (
          <p className="whitespace-pre-wrap rounded-lg border border-primary/30 bg-card p-5 leading-relaxed">
            {run.answer}
          </p>
        )}
        {run.error && <Notice tone="error">{run.error}</Notice>}
        {run.warnings.map((warning) => (
          <Notice key={warning} tone="warning">
            {warning}
          </Notice>
        ))}
        {run.waiting_approval_tasks.length > 0 && (
          <Notice tone="warning" title="A person must approve this before it continues">
            <ul className="space-y-1 font-mono text-xs">
              {run.waiting_approval_tasks.map((task, index) => (
                <li key={String(task.task_id ?? index)}>
                  {String(task.task_id ?? "")}, approval{" "}
                  {String((task.approval as Record<string, unknown> | undefined)?.approval_id ?? "pending")}
                </li>
              ))}
            </ul>
          </Notice>
        )}
      </div>

      <div className="space-y-3">
        <h2 className="text-xl font-semibold">Delegated tasks</h2>
        <ol className="divide-y rounded-lg border">
          {run.tasks.map((task) => (
            <TaskRow key={task.task_id} task={task} longestMs={longestMs} />
          ))}
        </ol>
        <p className="text-xs text-muted-foreground">
          Bars show how long each task took, not when it started. Tasks at the same level can overlap.
        </p>
      </div>

      <div className="space-y-3">
        <h2 className="text-xl font-semibold">Who owns which state</h2>
        <OwnershipTable run={run} />
        <p className="font-mono text-xs text-muted-foreground">
          {run.execution_id}, state version {run.ownership.version}
        </p>
      </div>
    </section>
  );
}
