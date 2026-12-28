import { EnhancedTextBlock } from "@/app/experiment/types/text-splitting";
import { getParentGroupColor } from "@/app/experiment/constants/chunk-colors";
import { cn } from "@/lib/utils";
import { ChunkBlock } from "./ChunkBlock";

interface ParentGroupProps {
  parentId: number;
  childBlocks: EnhancedTextBlock[];
  blocks: EnhancedTextBlock[];
  onChunkHover: (index: number | null) => void;
}

export function ParentGroup({
  parentId,
  childBlocks,
  blocks,
  onChunkHover,
}: ParentGroupProps) {
  const color = getParentGroupColor(parentId);
  const totalParentChars = childBlocks.reduce(
    (sum, block) => sum + block.text.length,
    0
  );

  return (
    <div className="border-b pb-4 last:border-b-0 last:pb-0">
      <div className="mb-2 flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">
          Parent {parentId + 1} ({childBlocks.length}{" "}
          {childBlocks.length === 1 ? "child" : "children"})
        </span>
        <span className="text-xs text-subtle">{totalParentChars} chars</span>
      </div>
      <div className={cn("border-l-2 pl-3", color.border)}>
        {childBlocks.map((block, childIndex) => (
          <ChunkBlock
            key={`child-${parentId}-${childIndex}`}
            block={block}
            index={blocks.indexOf(block)}
            onHover={onChunkHover}
            color={color}
          />
        ))}
      </div>
    </div>
  );
}
