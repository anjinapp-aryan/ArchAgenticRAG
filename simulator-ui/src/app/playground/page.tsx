import type { Metadata } from "next";
import { Suspense } from "react";
import { PlaygroundWorkspace } from "./components/playground-workspace";

export const metadata: Metadata = {
  title: "Five RAG Playground",
  description: "Run and compare Naive, Advanced, Modular, Graph and Agentic RAG on the same question.",
};

export default function PlaygroundPage() {
  return (
    <div className="page-shell">
      <Suspense fallback={<p className="text-sm text-subtle">Loading the playground…</p>}>
        <PlaygroundWorkspace />
      </Suspense>
    </div>
  );
}
