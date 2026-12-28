import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/app/components/page-header";
import { SITE } from "@/app/site";
import { Button } from "@/components/ui/button";
import { RankingChart } from "./components/ranking-chart";
import {
  EXCLUDED_ITEMS,
  EXPERIMENTS,
  PAIRED_ITEMS,
  RANKED_EXPERIMENTS,
  SNAPSHOT_DATE,
  type AnswerMetric,
} from "./data";

export const metadata: Metadata = {
  title: "Evaluation",
  description: "Recorded retrieval and answer-quality results for the ArchAgenticRAG experiments.",
};

const MEASURED = EXPERIMENTS.filter((e) => e.status !== "NOT RUN");
const NOT_RUN = EXPERIMENTS.filter((e) => e.status === "NOT RUN");

/** Below this many judged answers a mean is not evidence yet. */
const MIN_JUDGED = 20;

const formatMetric = (metric: AnswerMetric | null) => {
  if (!metric || metric.mean === null || metric.n === 0) return "Not judged";
  return metric.n < MIN_JUDGED ? `Too few (n=${metric.n})` : `${metric.mean.toFixed(3)} (n=${metric.n})`;
};

export default function EvaluationPage() {
  return (
    <div className="page-shell space-y-14">
      <PageHeader
        title="Evaluation"
        description="Recorded results from the experiment lab. Each experiment changes one thing against its control, so a difference can be traced to its cause."
        actions={
          <Button asChild>
            <Link href="/playground?mode=compare">
              Compare live
              <ArrowRight />
            </Link>
          </Button>
        }
      />

      <section aria-labelledby="ranking" className="space-y-5">
        <div className="max-w-3xl space-y-1.5">
          <h2 id="ranking" className="text-2xl font-semibold tracking-tight">
            Retrieval ranking
          </h2>
          <p className="text-subtle">
            Did the retriever find the right chunks? Scored on the {PAIRED_ITEMS} questions every run
            completed; {EXCLUDED_ITEMS} are excluded because at least one run failed on them.
          </p>
        </div>
        <RankingChart experiments={RANKED_EXPERIMENTS} />
      </section>

      <section aria-labelledby="answers" className="space-y-5">
        <div className="max-w-3xl space-y-1.5">
          <h2 id="answers" className="text-2xl font-semibold tracking-tight">
            Answer quality
          </h2>
          <p className="text-subtle">
            A better ranking does not prove a better answer, so answers are judged separately with Ragas.
            Most of the baseline is judged; the other runs have too few judged answers to compare yet (see n).
          </p>
        </div>
        <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label="Answer quality table">
          <table className="w-full min-w-[46rem] text-sm">
            <thead className="border-b bg-card text-left text-subtle">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Experiment</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Judged</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Faithfulness</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Correctness</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Median latency</th>
                <th scope="col" className="px-4 py-3 font-medium">Report</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {MEASURED.map((e) => (
                <tr key={e.id}>
                  <th scope="row" className="px-4 py-3 text-left font-normal">{e.name}</th>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {e.answer.items > 0 ? `${e.answer.judged}/${e.answer.items}` : "Skipped"}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatMetric(e.answer.faithfulness)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatMetric(e.answer.correctness)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {e.latencyP50S !== null ? `${e.latencyP50S.toFixed(1)} s` : "Not measured"}
                  </td>
                  <td className="px-4 py-3">
                    {e.report && (
                      <a
                        href={`${SITE.repository}/blob/main/${e.report}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-info underline underline-offset-4 hover:text-foreground"
                        aria-label={`Report for ${e.name}`}
                      >
                        Read
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="planned" className="max-w-3xl space-y-3">
        <h2 id="planned" className="text-2xl font-semibold tracking-tight">
          Not measured yet
        </h2>
        <p className="text-subtle">
          {NOT_RUN.map((e) => e.name).join(", ")}. The playground can run some of these, but no controlled
          experiment has been recorded for them.
        </p>
        <p className="text-sm text-muted-foreground">
          Snapshot of the benchmark output from {SNAPSHOT_DATE}, on the PEP question set.
        </p>
      </section>
    </div>
  );
}
