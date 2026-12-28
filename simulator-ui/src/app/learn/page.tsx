import type { Metadata } from "next";
import { PageHeader } from "@/app/components/page-header";
import { FALLBACK_STRATEGIES } from "@/app/playground/helpers";
import { EducationPanel } from "@/app/playground/components/education-panel";

export const metadata: Metadata = {
  title: "Learn",
  description: "How the five RAG architectures work, where each one helps, and what it costs.",
};

export default function LearnPage() {
  return (
    <div className="page-shell">
      <PageHeader
        title="Learn the five architectures"
        description="Start with Naive RAG and move right. Each architecture adds one idea to fix a weakness of the simpler ones, and each addition has a cost."
      />
      <EducationPanel strategies={FALLBACK_STRATEGIES} />
    </div>
  );
}
