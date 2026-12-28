import snapshot from "./experiments.json";

export interface AnswerMetric {
  mean: number | null;
  n: number;
}

export interface Experiment {
  id: string;
  name: string;
  role: string;
  status: string;
  runId: string | null;
  fingerprint: string | null;
  report: string | null;
  topK: number | null;
  latencyP50S: number | null;
  ranking: { recallAt4: number; recallAt8: number; mrr: number; ndcgAt4: number } | null;
  answer: {
    judged: number;
    items: number;
    faithfulness: AnswerMetric | null;
    correctness: AnswerMetric | null;
  };
}

export type RankedExperiment = Experiment & { ranking: NonNullable<Experiment["ranking"]> };

export const EXPERIMENTS = snapshot.experiments as Experiment[];
export const RANKED_EXPERIMENTS = EXPERIMENTS.filter(
  (experiment): experiment is RankedExperiment => experiment.ranking !== null
);
export const SNAPSHOT_DATE = snapshot.generatedAt.slice(0, 10);
export const PAIRED_ITEMS = snapshot.pairedItems;
export const EXCLUDED_ITEMS = snapshot.excludedItems.length;
export const BASELINE_ID = "01";
