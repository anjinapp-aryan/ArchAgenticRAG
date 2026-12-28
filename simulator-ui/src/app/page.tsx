import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ArchitectureExplorer } from "@/app/components/architecture-explorer";
import { NeuralBackdrop } from "@/app/components/neural-backdrop";
import { BASELINE_ID, RANKED_EXPERIMENTS } from "@/app/evaluation/data";
import { SITE } from "@/app/site";
import { Button } from "@/components/ui/button";

const PIPELINE_STAGES = [
  { label: "Split", href: "/experiment?step=text-splitting", text: "Cut a document into chunks and see where the borders fall." },
  { label: "Embed", href: "/experiment?step=embedding", text: "Turn chunks into vectors in your browser and see which land close together." },
  { label: "Search", href: "/experiment?step=semantic-search", text: "Rank chunks against a question by similarity." },
  { label: "Generate", href: "/experiment?step=generation", text: "Edit the prompt and watch the answer build from the retrieved chunks." },
];

const JOURNEY = [
  { title: "Learn the ideas", text: "Read how the five architectures differ and what each one costs.", href: "/learn" },
  { title: "Take the pipeline apart", text: "Run each retrieval stage by hand on your own text.", href: "/experiment" },
  { title: "Run the architectures", text: "Ask one question and compare what each architecture retrieves and answers.", href: "/playground?mode=compare" },
  { title: "Check the evidence", text: "See which changes improved retrieval in controlled experiments.", href: "/evaluation" },
];

const HEADLINE_EXPERIMENTS = RANKED_EXPERIMENTS.filter((e) => ["01", "02", "03"].includes(e.id));

const SectionHeading = ({ title, text }: { title: string; text: string }) => (
  <div className="max-w-2xl space-y-3">
    <h2 className="text-balance text-3xl font-semibold tracking-tight">{title}</h2>
    <p className="text-lg leading-relaxed text-subtle">{text}</p>
  </div>
);

export default function Home() {
  return (
    <>
      <section className="relative isolate overflow-hidden border-b pt-[var(--header-height)]">
        <NeuralBackdrop className="-z-10 [mask-image:linear-gradient(100deg,transparent_38%,black_72%)] max-md:opacity-50" />
        <div className="container py-20 sm:py-28 lg:py-32">
          <div className="max-w-2xl">
            <h1 className="text-balance text-4xl font-semibold leading-[1.08] tracking-tight sm:text-6xl">
              See how RAG architectures find an answer
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-subtle">
              {SITE.name} runs five retrieval architectures on your question and shows every step: what was
              retrieved, what the model decided, and how long it took.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <Button size="lg" className="h-12 px-6 text-base" asChild>
                <Link href="/playground">
                  Explore Five RAG Playground
                  <ArrowRight />
                </Link>
              </Button>
              <Button size="lg" variant="outline" className="h-12 px-6 text-base" asChild>
                <Link href="/learn">Start Learning</Link>
              </Button>
            </div>
          </div>
        </div>
      </section>

      <div className="container space-y-24 py-20 sm:space-y-28 sm:py-24">
        <section aria-label="Five architectures" className="space-y-8">
          <SectionHeading
            title="Five architectures, one question"
            text="From a single vector search to an agent that grades its own evidence and tries again."
          />
          <ArchitectureExplorer />
        </section>

        <section aria-label="Pipeline Lab" className="space-y-8">
          <SectionHeading
            title="Take the pipeline apart"
            text="The Pipeline Lab lets you change one stage at a time and see what it does to the next."
          />
          <ol className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {PIPELINE_STAGES.map((stage, index) => (
              <li key={stage.label} className="bg-card">
                <Link href={stage.href} className="group block h-full p-6 transition-colors -outline-offset-2 hover:bg-elevated">
                  <span className="flex items-center justify-between font-display text-xl font-medium">
                    {stage.label}
                    {index < PIPELINE_STAGES.length - 1 && (
                      <ArrowRight className="h-4 w-4 text-muted-foreground transition-colors group-hover:text-primary" aria-hidden />
                    )}
                  </span>
                  <span className="mt-2 block text-sm leading-relaxed text-subtle">{stage.text}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>

        <div className="grid gap-16 lg:grid-cols-2 lg:gap-14">
          <section aria-label="Evaluation" className="space-y-7">
            <SectionHeading
              title="Measured, not assumed"
              text="Hybrid search found more of the right chunks than the baseline. Adding a small reranker gave part of that gain back."
            />
            <ul className="space-y-4">
              {HEADLINE_EXPERIMENTS.map((experiment) => (
                <li key={experiment.id}>
                  <div className="flex items-baseline justify-between gap-4 text-sm">
                    <span>{experiment.name}</span>
                    <span className="font-mono tabular-nums">{experiment.ranking.recallAt4.toFixed(3)}</span>
                  </div>
                  <div className="mt-1.5 h-2 rounded-r bg-elevated" aria-hidden>
                    <div
                      className={`h-full rounded-r ${experiment.id === BASELINE_ID ? "bg-slate-500" : "bg-primary"}`}
                      style={{ width: `${experiment.ranking.recallAt4 * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">Recall@4 on the PEP question set. Higher is better, 1.0 is the maximum.</p>
            <Button variant="outline" asChild>
              <Link href="/evaluation">
                See all experiments
                <ArrowRight />
              </Link>
            </Button>
          </section>

          <section aria-label="Multi-Agent Lab" className="space-y-7">
            <SectionHeading
              title="Agents with limits"
              text="A coordinator hands tasks to specialist agents. The server caps their number, depth, time and permissions."
            />
            <dl className="divide-y rounded-xl border bg-card text-sm">
              {[
                ["Permissions", "An agent never gets more than its caller has"],
                ["Agent output", "Always treated as untrusted data"],
                ["Risky tools", "Wait for a person to approve them"],
                ["Failures", "Stop the run, or finish unrelated tasks"],
              ].map(([term, detail]) => (
                <div key={term} className="grid grid-cols-[7.5rem_1fr] gap-4 px-5 py-3.5">
                  <dt className="font-medium">{term}</dt>
                  <dd className="text-subtle">{detail}</dd>
                </div>
              ))}
            </dl>
            <Button variant="outline" asChild>
              <Link href="/multi-agent">
                Open the Multi-Agent Lab
                <ArrowRight />
              </Link>
            </Button>
          </section>
        </div>

        <section aria-label="Learning path" className="space-y-8">
          <SectionHeading title="A path through it" text="New to RAG? Follow these four steps in order." />
          <ol className="grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
            {JOURNEY.map((step, index) => (
              <li key={step.title} className="border-t-2 border-border pt-4">
                <Link href={step.href} className="group block rounded-md">
                  <span className="font-mono text-sm text-primary">{index + 1}</span>
                  <span className="mt-1 block text-lg font-medium underline-offset-4 group-hover:underline">{step.title}</span>
                  <span className="mt-1.5 block text-sm leading-relaxed text-subtle">{step.text}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
