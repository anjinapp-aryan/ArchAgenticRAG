import { AlertCircle } from "lucide-react";
import type { DescribedError } from "@/app/experiment/utils/provider-error";

/** Persistent error block. A toast alone disappears before it can be read or acted on. */
export function InlineError({ error }: { error: DescribedError }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="font-medium text-foreground">{error.title}</p>
        <p className="break-words text-subtle">{error.message}</p>
        {error.hint && <p className="text-subtle">{error.hint}</p>}
      </div>
    </div>
  );
}
