import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/app/components/page-header";
import { ExperimentContent } from "./components/experiment-content";

export const metadata: Metadata = {
  title: "Pipeline Lab",
  description: "Step through text splitting, embedding, semantic search and context generation.",
};

export default function ExperimentPage() {
  return (
    <div className="page-shell">
      <PageHeader
        title="Pipeline Lab"
        description="Work through retrieval one stage at a time. Each stage feeds the next."
      />
      <Suspense fallback={<p className="text-sm text-subtle">Loading the lab…</p>}>
        <ExperimentContent />
      </Suspense>
    </div>
  );
}
