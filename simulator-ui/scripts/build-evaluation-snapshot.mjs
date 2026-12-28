/**
 * Condenses the benchmark output into the snapshot shown on /evaluation. Run from the repo root:
 *
 *   .venv/Scripts/python eval/runners/benchmark.py --all --json <tmp>/all.json
 *   node simulator-ui/scripts/build-evaluation-snapshot.mjs <tmp>/all.json
 *
 * Values are copied, never computed here. Experiments without a run stay `null`.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const [input] = process.argv.slice(2);
if (!input) throw new Error("Usage: build-evaluation-snapshot.mjs <benchmark.json>");

const source = JSON.parse(fs.readFileSync(input, "utf8"));
const answerMetric = (row, key) => row.answer?.metrics?.[key] ?? null;

const experiments = source.rows.map((row) => {
  const ranking = row.ranking?.paired?.chunk?.mean;
  return {
    id: row.experiment_id,
    name: row.experiment_name,
    role: row.role,
    status: row.status,
    runId: row.run_id ?? null,
    fingerprint: row.config_fingerprint ?? null,
    report: row.report ?? null,
    topK: row.retrieval_config?.top_k ?? null,
    latencyP50S: row.answer?.latency_p50_s ?? null,
    ranking: ranking
      ? {
          recallAt4: ranking["recall@4"],
          recallAt8: ranking["recall@8"],
          mrr: ranking.mrr,
          ndcgAt4: ranking["ndcg@4"],
        }
      : null,
    answer: {
      judged: row.answer?.judged_items ?? 0,
      items: row.answer?.items ?? 0,
      faithfulness: answerMetric(row, "faithfulness"),
      correctness: answerMetric(row, "answer_correctness"),
    },
  };
});

const pairedItems = source.rows.find((row) => row.ranking)?.ranking.paired_items.length ?? 0;
const snapshot = {
  generatedAt: source.generated_at,
  pairedItems,
  excludedItems: source.paired_excluded_items,
  experiments,
};

const output = fileURLToPath(new URL("../src/app/evaluation/data/experiments.json", import.meta.url));
fs.writeFileSync(output, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`Wrote ${experiments.length} experiments to ${output}`);
