import { EnhancedTextBlock } from "@/app/experiment/types/text-splitting";
import { ChunkColor, getChunkColor } from "@/app/experiment/constants/chunk-colors";
import { cn } from "@/lib/utils";

interface ChunkBlockProps {
  block: EnhancedTextBlock;
  index: number;
  onHover: (index: number | null) => void;
  /** Overrides the colour picked from the index, e.g. to colour children by their parent. */
  color?: ChunkColor;
}

export function ChunkBlock({ block, index, onHover, color }: ChunkBlockProps) {
  const { bg, border } = color ?? getChunkColor(index);
  const overlapLength = block.overlapText?.length ?? 0;

  return (
    <span
      className={cn(
        "mx-0.5 my-0.5 inline rounded-sm border-l-2 px-1.5 py-0.5 text-foreground",
        "box-decoration-clone transition-colors hover:brightness-125",
        bg,
        border
      )}
      onMouseEnter={() => onHover(index)}
      onMouseLeave={() => onHover(null)}
    >
      <span
        className="mr-1.5 font-mono text-xs text-subtle"
        title={`Chunk ${index + 1}, ${block.text.length} characters`}
      >
        {index + 1}
        <span className="text-muted-foreground"> · {block.text.length}</span>
      </span>
      {overlapLength > 0 && (
        <span
          className="mr-1 rounded-sm border border-dashed border-warning/60 bg-warning/15 px-1 text-xs font-medium text-warning"
          title={`${overlapLength} characters shared with previous chunk`}
        >
          ↪ {block.overlapText}
        </span>
      )}
      <span>{block.text.slice(overlapLength)}</span>
    </span>
  );
}
