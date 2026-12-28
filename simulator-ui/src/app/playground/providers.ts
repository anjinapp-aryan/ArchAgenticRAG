import type { PlaygroundMetaResponse, ProviderInfo, ProviderStatusKind } from "./types";

/** Select value that means "let the backend walk the failover order". */
export const AUTO_PROVIDER = "auto";

const DEFAULT_ORDER = ["gemini", "groq", "openrouter"];

export const PROVIDER_LABELS: Record<string, string> = {
  gemini: "Gemini",
  groq: "Groq",
  openrouter: "OpenRouter",
  nvidia: "NVIDIA",
  openai: "OpenAI",
  cerebras: "Cerebras",
  sambanova: "SambaNova",
  cloudflare: "Cloudflare",
  xai: "xAI",
  ollama: "Ollama",
};

/** Older backends report only `configured`; map that to the status vocabulary. */
export function getProviderStatus(provider: ProviderInfo): ProviderStatusKind {
  if (provider.status) return provider.status;
  if (provider.id === "ollama") return "local_only";
  return provider.configured ? "ready" : "missing_credentials";
}

export function getFailoverOrder(meta: PlaygroundMetaResponse | null): string[] {
  const order = meta?.failover?.order;
  return order && order.length > 0 ? order : DEFAULT_ORDER;
}

export type AttemptOutcome = "success" | "error" | "skipped";

export interface ProviderAttempt {
  provider: string;
  model: string;
  outcome: AttemptOutcome;
  errorKind: string | null;
  latencyMs: number | null;
}

export interface AttemptGroup extends ProviderAttempt {
  count: number;
}

type UnknownRecord = Record<string, unknown>;

const asText = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

const isRecord = (value: unknown): value is UnknownRecord => typeof value === "object" && value !== null;

const toAttempt = (record: UnknownRecord): ProviderAttempt[] => {
  const provider = asText(record.provider);
  if (!provider) return [];
  const errorKind = asText(record.error_kind);
  const reported = asText(record.outcome) ?? asText(record.status);
  const outcome: AttemptOutcome =
    reported === "skipped" ? "skipped" : reported === "success" || (!reported && !errorKind) ? "success" : "error";
  return [
    {
      provider,
      model: asText(record.model) ?? "",
      outcome,
      errorKind,
      latencyMs: typeof record.latency_ms === "number" ? record.latency_ms : null,
    },
  ];
};

/**
 * Flatten `usage.provider_calls` (untyped in the API) into one row per attempt:
 * each LLM request lists every provider it tried, in order.
 */
export function parseProviderAttempts(calls: UnknownRecord[]): ProviderAttempt[] {
  return calls.flatMap((call) => {
    const attempts = Array.isArray(call.attempts) ? call.attempts.filter(isRecord) : [];
    return attempts.length > 0 ? attempts.flatMap(toAttempt) : toAttempt(call);
  });
}

/** `provider_used` is the provider asked first; these are the ones that answered. */
export function getAnsweringProviders(calls: UnknownRecord[]): string[] {
  const answered = parseProviderAttempts(calls).filter((a) => a.outcome === "success");
  return Array.from(new Set(answered.map((a) => a.provider)));
}

/** Merge identical attempts, so a run with many LLM calls stays readable. */
export function groupProviderAttempts(attempts: ProviderAttempt[]): AttemptGroup[] {
  const groups = new Map<string, AttemptGroup>();
  for (const attempt of attempts) {
    const key = [attempt.provider, attempt.model, attempt.outcome, attempt.errorKind].join("|");
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { ...attempt, count: 1 });
      continue;
    }
    group.count += 1;
    if (attempt.latencyMs !== null) group.latencyMs = (group.latencyMs ?? 0) + attempt.latencyMs;
  }
  return Array.from(groups.values());
}

/** Who wrote the answer, e.g. "Groq (openai/gpt-oss-120b)". Falls back to the provider asked first. */
export function describeAnsweringModel(result: {
  provider_used: string;
  model_used: string;
  usage: { provider_calls: UnknownRecord[] };
}): string {
  const answered = parseProviderAttempts(result.usage.provider_calls).filter((a) => a.outcome === "success");
  const last = answered[answered.length - 1];
  const provider = last?.provider ?? result.provider_used;
  return `${PROVIDER_LABELS[provider] ?? provider} (${last?.model || result.model_used})`;
}
