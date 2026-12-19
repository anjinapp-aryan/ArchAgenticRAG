import { Suspense } from "react";
import { Header } from "@/app/components/header";
import { Footer } from "@/app/components/footer";
import { PlaygroundWorkspace } from "./components/playground-workspace";

export default function PlaygroundPage() {
  return (
    <>
      <Header />
      <main className="min-h-screen bg-background pt-20 pb-16">
        <div className="container max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Suspense fallback={<div className="p-8 text-sm text-muted-foreground">Loading RAG Playground...</div>}>
            <PlaygroundWorkspace />
          </Suspense>
        </div>
      </main>
      <Footer />
    </>
  );
}
