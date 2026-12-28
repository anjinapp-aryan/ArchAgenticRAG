import { ArrowRight } from "lucide-react";
import { Notice } from "@/components/ui/notice";
import { cn } from "@/lib/utils";
import { PROVIDER_LABELS, getFailoverOrder, getProviderStatus } from "../providers";
import type { PlaygroundMetaResponse, ProviderStatusKind } from "../types";

const STATUS_COPY: Record<ProviderStatusKind, { label: string; dot: string }> = {
  ready: { label: "key set", dot: "bg-success" },
  cooling_down: { label: "rate limited, resting", dot: "bg-warning" },
  missing_credentials: { label: "no key", dot: "bg-muted-foreground" },
  disabled: { label: "disabled", dot: "bg-muted-foreground" },
  local_only: { label: "local only", dot: "bg-muted-foreground" },
};

/** The automatic failover order with what the backend reports for each provider. */
export function ProviderStatus({ meta }: { meta: PlaygroundMetaResponse }) {
  const order = getFailoverOrder(meta);
  const hasUsableProvider = meta.providers.some((provider) =>
    ["ready", "cooling_down"].includes(getProviderStatus(provider))
  );

  if (!hasUsableProvider) {
    return (
      <Notice tone="warning" title="Runs will fail: the backend has no LLM key">
        Add GEMINI_API_KEY, GROQ_API_KEY or OPENROUTER_API_KEY to the backend service environment. The
        diagrams, demo playback and Multi-Agent Lab work without one.
      </Notice>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-subtle">
      <span>Automatic order:</span>
      {order.map((id, index) => {
        const provider = meta.providers.find((p) => p.id === id);
        const status = STATUS_COPY[provider ? getProviderStatus(provider) : "missing_credentials"];
        return (
          <span key={id} className="inline-flex items-center gap-2">
            {index > 0 && <ArrowRight className="h-3 w-3 text-muted-foreground" aria-label="then" />}
            <span className="inline-flex items-center gap-1.5">
              <span className={cn("h-2 w-2 rounded-full", status.dot)} aria-hidden />
              <span className="font-medium text-foreground">{PROVIDER_LABELS[id] ?? id}</span>
              {status.label}
            </span>
          </span>
        );
      })}
    </div>
  );
}
