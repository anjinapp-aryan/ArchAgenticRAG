import { ScrollArea } from "@/components/ui/scroll-area";
import { EnhancedTextBlock } from "@/app/experiment/types/text-splitting";
import { EMBEDDING_CONSTANTS } from "@/app/hooks";
import { cn } from "@/lib/utils";

interface SimilarityResult {
  index: number;
  similarity: number;
}

interface SimilarityPanelProps {
  similarities: SimilarityResult[];
  blocks: EnhancedTextBlock[];
  isLoading: boolean;
  highlightedIndex?: number | null;
  getChunkElementId?: (index: number) => string;
}

export function SimilarityPanel({
  similarities,
  blocks,
  isLoading,
  highlightedIndex = null,
  getChunkElementId,
}: SimilarityPanelProps) {
  const matches = similarities
    .slice(0, EMBEDDING_CONSTANTS.SIMILARITY_TOP_N)
    .filter(({ index }) => index < blocks.length && blocks[index]);

  return (
    <section className="space-y-2" aria-labelledby="top-matches-heading">
      <h3 id="top-matches-heading" className="field-label">
        Top matches
      </h3>
      <div
        className="h-[26rem] rounded-md border bg-background sm:h-[600px]"
      >
        <ScrollArea label="Top matches" className="h-full">
          {isLoading ? (
            <p role="status" className="p-4 text-sm text-subtle">
              Searching…
            </p>
          ) : similarities.length > 0 && blocks.length > 0 ? (
            <ol className="divide-y">
              {matches.map(({ index, similarity }, rank) => (
                <li
                  key={index}
                  id={getChunkElementId?.(index)}
                  className={cn(
                    "space-y-1 p-4 transition-colors",
                    highlightedIndex === index && "bg-primary/10"
                  )}
                >
                  <p className="text-sm">{blocks[index].text}</p>
                  <p className="text-xs text-subtle">
                    #{rank + 1} · Chunk {index + 1} · Similarity {similarity.toFixed(4)}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="p-4 text-sm text-subtle">
              {blocks.length === 0
                ? "No chunks yet. Add text in Text splitting."
                : "Ask a question to see matches."}
            </p>
          )}
        </ScrollArea>
      </div>
    </section>
  );
}
