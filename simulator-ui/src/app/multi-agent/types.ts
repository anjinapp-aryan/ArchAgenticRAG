export interface RegisteredAgent {
  agent_type: string;
  role: string;
  description: string;
  capabilities: string[];
  allowed_tools: string[];
  can_delegate: boolean;
  allowed_delegate_targets: string[];
  default_timeout_s: number;
}

export type FailurePolicy = "fail_fast" | "continue_independent";

/** `planner_agent` reads better as "Planner". */
export const formatAgentName = (agentType: string): string => {
  const words = agentType.replace(/_agent$/, "").replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
