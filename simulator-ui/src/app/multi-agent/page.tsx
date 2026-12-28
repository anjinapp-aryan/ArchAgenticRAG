import type { Metadata } from "next";
import { PageHeader } from "@/app/components/page-header";
import { MultiAgentLab } from "./components/multi-agent-lab";

export const metadata: Metadata = {
  title: "Multi-Agent Lab",
  description: "Watch a coordinator delegate bounded tasks to specialist agents, with limits and approvals enforced on the server.",
};

export default function MultiAgentPage() {
  return (
    <div className="page-shell">
      <PageHeader
        title="Multi-Agent Lab"
        description="A coordinator splits a question into tasks and hands them to specialist agents. The server limits what each agent may do and treats everything an agent returns as untrusted."
      />
      <MultiAgentLab />
    </div>
  );
}
