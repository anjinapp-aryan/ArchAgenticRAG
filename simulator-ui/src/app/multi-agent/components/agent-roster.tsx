import { formatAgentName, type RegisteredAgent } from "../types";

/** Registered agents and their permissions, as reported by the backend registry. */
export function AgentRoster({ agents }: { agents: RegisteredAgent[] }) {
  return (
    <div
      className="overflow-x-auto rounded-lg border"
      tabIndex={0}
      role="region"
      aria-label="Registered agents and their permissions"
    >
      <table className="w-full min-w-[52rem] text-sm">
        <thead className="border-b bg-card text-left text-subtle">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">Agent</th>
            <th scope="col" className="px-4 py-3 font-medium">Capabilities</th>
            <th scope="col" className="px-4 py-3 font-medium">Tools it may call</th>
            <th scope="col" className="px-4 py-3 font-medium">May delegate to</th>
            <th scope="col" className="px-4 py-3 text-right font-medium">Time limit</th>
          </tr>
        </thead>
        <tbody className="divide-y align-top">
          {agents.map((agent) => (
            <tr key={agent.agent_type}>
              <th scope="row" className="max-w-xs px-4 py-3 text-left font-normal">
                <span className="font-medium">{formatAgentName(agent.agent_type)}</span>
                <span className="mt-1 block text-xs leading-relaxed text-subtle">{agent.description}</span>
              </th>
              <td className="px-4 py-3 font-mono text-xs leading-relaxed text-subtle">
                {agent.capabilities.join(", ")}
              </td>
              <td className="px-4 py-3 font-mono text-xs leading-relaxed text-subtle">
                {agent.allowed_tools.join(", ") || "None"}
              </td>
              <td className="px-4 py-3 text-subtle">
                {agent.can_delegate ? agent.allowed_delegate_targets.map(formatAgentName).join(", ") : "No one"}
              </td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">{agent.default_timeout_s} s</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
