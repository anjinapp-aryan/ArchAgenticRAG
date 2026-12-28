"use client";
import { useMemo } from "react";
import { useTextSplittingStore } from "@/app/stores/experiment/text-splitting-store";
import { useDebouncedCallback } from "use-debounce";
import { EnhancedTextBlock } from "@/app/experiment/types/text-splitting";
import { splitText } from "@/app/utils/split-text";
import { toast } from "sonner";
import { useEffect } from "react";
import { ParentGroup } from "./ParentGroup";
import { ChunkBlock } from "./ChunkBlock";
import { ScrollArea } from "@/components/ui/scroll-area";

export const GeneratedChunks = () => {
  const {
    text,
    textareaRef,
    blocks,
    strategy,
    chunkSize,
    overlap,
    parentChunkSize,
    fixedSeparator,
    recursiveSeparators,
    setBlocks,
    setHoveredChunkIndex,
  } = useTextSplittingStore();
  const separators =
    strategy === "character" ? fixedSeparator : recursiveSeparators;

  // Modify the chunk hover handler to include scrolling
  const handleChunkHover = (index: number | null) => {
    setHoveredChunkIndex(index);

    if (index !== null && textareaRef?.current) {
      const block = blocks[index];
      const textarea = textareaRef.current;

      // Create a temporary div to measure text dimensions
      const measureDiv = document.createElement("div");
      measureDiv.style.cssText = window.getComputedStyle(textarea).cssText;
      measureDiv.style.height = "auto";
      measureDiv.style.width = `${textarea.clientWidth}px`;
      measureDiv.style.position = "absolute";
      measureDiv.style.visibility = "hidden";
      measureDiv.style.whiteSpace = "pre-wrap";

      // Get text before the highlighted chunk
      const textBeforeChunk = text.substring(0, block.startIndex);
      measureDiv.textContent = textBeforeChunk;

      document.body.appendChild(measureDiv);
      const textHeight = measureDiv.offsetHeight;
      document.body.removeChild(measureDiv);

      // Calculate optimal scroll position
      const scrollPosition = Math.max(
        0,
        textHeight - textarea.clientHeight / 3
      );

      // Smooth scroll to position
      textarea.scrollTo({
        top: scrollPosition,
        behavior: "smooth",
      });
    }
  };

  const findOverlap = (
    block: EnhancedTextBlock,
    previousBlock: EnhancedTextBlock | null
  ) => {
    if (!previousBlock) return "";

    const blockText = block.text;
    const previousBlockText = previousBlock.text;

    let overlapText = "";
    const maxLength = Math.min(
      blockText.length,
      previousBlockText.length,
      overlap
    );

    // Find the longest overlapping substring between blocks
    for (let i = maxLength; i >= 1; i--) {
      const blockStart = blockText.substring(0, i);
      const previousBlockEnd = previousBlockText.substring(
        previousBlockText.length - i
      );

      if (blockStart === previousBlockEnd) {
        overlapText = blockStart;
        break;
      }
    }
    return overlapText;
  };

  const debouncedSplitText = useDebouncedCallback(async () => {
    try {
      const { blocks: newBlocks, error } = await splitText(text, strategy, {
        chunkSize,
        overlap,
        separators,
        parentChunkSize,
      });
      if (error) {
        throw error;
      }
      const updatedBlocks = newBlocks.map((block, index) => {
        // For parent-child strategy, only calculate overlap within same parent
        if (strategy === "parent-child") {
          const previousBlock = newBlocks[index - 1];
          if (previousBlock && block.parentId === previousBlock.parentId) {
            const overlapText = findOverlap(block, previousBlock);
            return { ...block, overlapText };
          }
          return block;
        }
        const overlapText = findOverlap(block, newBlocks[index - 1]);
        return { ...block, overlapText: overlapText };
      });
      setBlocks(updatedBlocks);
    } catch (error) {
      toast.error("Couldn't split this text. " + error);
      console.error("Error splitting text:", error);
      setBlocks([]);
    }
  }, 500);

  useEffect(() => {
    debouncedSplitText();
  }, [debouncedSplitText, text, strategy, chunkSize, overlap, parentChunkSize, separators]);

  const overlapStats = useMemo(() => {
    return {
      total: blocks.filter(
        (block) => block.overlapText && block.overlapText.length > 0
      ).length,
      average: (() => {
        const overlappingBlocks = blocks.filter(
          (block) => block.overlapText && block.overlapText.length > 0
        );
        return overlappingBlocks.length > 0
          ? Math.round(
              overlappingBlocks.reduce(
                (acc, block) => acc + (block.overlapText?.length || 0),
                0
              ) / overlappingBlocks.length
            )
          : 0;
      })(),
    };
  }, [blocks]);

  const parentChildStats = useMemo(() => {
    if (strategy !== "parent-child") return null;

    const parentCount =
      blocks.length > 0
        ? Math.max(...blocks.map((b) => b.parentId ?? 0)) + 1
        : 0;
    const childCount = blocks.length;
    const avgChildrenPerParent =
      parentCount > 0 ? Math.round((childCount / parentCount) * 10) / 10 : 0;

    return {
      parentCount,
      childCount,
      avgChildrenPerParent,
    };
  }, [blocks, strategy]);
  const stats =
    strategy === "parent-child" && parentChildStats
      ? [
          { label: "Parents", value: parentChildStats.parentCount },
          { label: "Children", value: parentChildStats.childCount },
          {
            label: "Children per parent",
            value: parentChildStats.avgChildrenPerParent,
          },
          { label: "Avg. overlap", value: `${overlapStats.average} chars` },
        ]
      : [
          { label: "Chunks", value: blocks.length },
          {
            label: "Avg. size",
            value: `${
              blocks.length > 0
                ? Math.round(
                    blocks.reduce((acc, block) => acc + block.text.length, 0) /
                      blocks.length
                  )
                : 0
            } chars`,
          },
          { label: "Overlapping", value: overlapStats.total },
          { label: "Avg. overlap", value: `${overlapStats.average} chars` },
        ];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 className="field-label">Split result</h3>
        <p className="text-xs text-muted-foreground">
          Hover a chunk to find it in your text.
        </p>
      </div>
      <div className="flex h-[28rem] flex-col rounded-md border bg-background lg:h-[36rem]">
        <dl className="grid shrink-0 grid-cols-2 gap-x-4 gap-y-2 border-b px-4 py-3 sm:grid-cols-4">
          {stats.map((stat) => (
            <div key={stat.label}>
              <dt className="text-xs text-subtle">{stat.label}</dt>
              <dd className="text-sm font-semibold tabular-nums">{stat.value}</dd>
            </div>
          ))}
        </dl>
        <ScrollArea label="Split chunks" className="min-h-0 flex-1">
          <div className="space-y-3 p-4 text-sm leading-loose">
            {blocks.length === 0 && (
              <p className="text-subtle">No chunks yet. Add text to split.</p>
            )}
            {strategy === "parent-child"
              ? (() => {
                  const parentGroups: { [key: number]: EnhancedTextBlock[] } = {};
                  blocks.forEach((block) => {
                    const parentId = block.parentId ?? 0;
                    if (!parentGroups[parentId]) {
                      parentGroups[parentId] = [];
                    }
                    parentGroups[parentId].push(block);
                  });

                  return Object.entries(parentGroups).map(
                    ([parentId, childBlocks]) => (
                      <ParentGroup
                        key={`parent-${parentId}`}
                        parentId={parseInt(parentId)}
                        childBlocks={childBlocks}
                        blocks={blocks}
                        onChunkHover={handleChunkHover}
                      />
                    )
                  );
                })()
              : blocks.map((block, index) => (
                  <ChunkBlock
                    key={index}
                    block={block}
                    index={index}
                    onHover={handleChunkHover}
                  />
                ))}
          </div>
        </ScrollArea>
      </div>
    </div>
  );
};
