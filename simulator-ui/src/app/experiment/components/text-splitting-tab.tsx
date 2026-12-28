import { StrategySelector } from "@/app/experiment/components/text-splitting/StrategySelector";
import { SeparatorManager } from "@/app/experiment/components/separator-manager";
import { ChunkSizeInput } from "@/app/experiment/components/text-splitting/ChunkSizeInput";
import { OverlapSizeInput } from "@/app/experiment/components/text-splitting/OverlapSizeInput";
import { SourceDocumentInput } from "@/app/experiment/components/text-splitting/SourceDocumentInput";
import { GeneratedChunks } from "@/app/experiment/components/text-splitting/GeneratedChunks";
import { Field, StageShell } from "./stage-shell";

const STRATEGY_NOTES = [
  {
    name: "Fixed character",
    text: "Cuts at one separator you pick. By default, every N characters, even mid-word.",
  },
  {
    name: "Recursive character",
    text: "Tries each separator in order, so chunks break at natural spots. A good default.",
  },
  {
    name: "Parent-child",
    text: "Searches small chunks for precision, then answers with their larger parent for context.",
  },
] as const;

export function TextSplittingTab() {
  return (
    <StageShell
      title="Text splitting"
      description="See how a document is cut into chunks that still make sense."
      intro={
        <div className="space-y-3">
          <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-3">
            {STRATEGY_NOTES.map((note) => (
              <div key={note.name}>
                <dt className="font-medium text-foreground">{note.name}</dt>
                <dd className="text-subtle">{note.text}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            Some chunks may go over the size limit when text can&apos;t be cut cleanly.
          </p>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field id="split-strategy" label="Strategy">
          <StrategySelector id="split-strategy" />
        </Field>
        <ChunkSizeInput />
        <OverlapSizeInput />
      </div>

      <SeparatorManager />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SourceDocumentInput />
        <GeneratedChunks />
      </div>
    </StageShell>
  );
}
