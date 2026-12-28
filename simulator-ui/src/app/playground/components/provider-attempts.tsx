import { CheckCircle2, MinusCircle, XCircle } from "lucide-react";
import { type AttemptOutcome, groupProviderAttempts, parseProviderAttempts, PROVIDER_LABELS } from "../providers";

const OUTCOME_ICONS: Record<AttemptOutcome, React.ReactNode> = {
  success: <CheckCircle2 className="h-4 w-4 text-success" aria-label="Succeeded" />,
  error: <XCircle className="h-4 w-4 text-destructive" aria-label="Failed" />,
  skipped: <MinusCircle className="h-4 w-4 text-warning" aria-label="Skipped" />,
};

/** Every provider call of a run, so an automatic switch is never hidden. */
export function ProviderAttempts({ calls }: { calls: Array<Record<string, unknown>> }) {
  const attempts = groupProviderAttempts(parseProviderAttempts(calls));
  if (attempts.length === 0) return null;

  return (
    <ol className="divide-y rounded-lg border text-sm">
      {attempts.map((attempt, index) => (
        <li key={index} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
          {OUTCOME_ICONS[attempt.outcome]}
          <span className="font-medium">{PROVIDER_LABELS[attempt.provider] ?? attempt.provider}</span>
          <span className="font-mono text-xs text-subtle">{attempt.model}</span>
          <span className="ml-auto text-xs text-subtle">
            {[
              `${attempt.count} ${attempt.count === 1 ? "call" : "calls"}`,
              attempt.errorKind?.replaceAll("_", " "),
              attempt.outcome === "success" && attempt.latencyMs !== null && `${attempt.latencyMs.toFixed(0)} ms`,
            ]
              .filter(Boolean)
              .join(", ")}
          </span>
        </li>
      ))}
    </ol>
  );
}
