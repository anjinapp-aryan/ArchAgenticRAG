import { Notice } from "@/components/ui/notice";

const VISIBLE_WARNINGS = 2;

/** Backend warnings. A long list is folded, so the answer stays in view. */
export function RunWarnings({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  const hidden = warnings.slice(VISIBLE_WARNINGS);

  return (
    <Notice tone="warning">
      <ul className="space-y-1 break-words">
        {warnings.slice(0, VISIBLE_WARNINGS).map((warning, index) => (
          <li key={index}>{warning}</li>
        ))}
      </ul>
      {hidden.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer font-medium">Show {hidden.length} more</summary>
          <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto break-words" tabIndex={0} aria-label="More warnings">
            {hidden.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
    </Notice>
  );
}
