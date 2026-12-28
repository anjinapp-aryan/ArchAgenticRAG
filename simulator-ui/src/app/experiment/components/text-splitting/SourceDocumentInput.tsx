"use client";
import { useTextSplittingStore } from "@/app/stores/experiment/text-splitting-store";
import { Textarea } from "@/components/ui/textarea";
import { useEffect, useRef } from "react";

export const SourceDocumentInput = () => {
  const { text, blocks, hoveredChunkIndex, setText, setTextareaRef } =
    useTextSplittingStore();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Modify the textarea content to show highlighted original text
  const getHighlightedText = () => {
    if (hoveredChunkIndex === null) return text;

    const block = blocks[hoveredChunkIndex];
    return (
      text.slice(0, block.startIndex) +
      `[${text.slice(block.startIndex, block.endIndex)}]` +
      text.slice(block.endIndex)
    );
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value);
  };

  useEffect(() => {
    // Share the local ref through the store so other components can scroll the textarea.
    setTextareaRef(textareaRef);
  }, [setTextareaRef, textareaRef]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <label htmlFor="split-source" className="field-label">
          Your text
        </label>
        <p className="text-xs text-muted-foreground">
          Sample from{" "}
          <a
            href="https://aws.amazon.com/what-is/retrieval-augmented-generation/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-2"
          >
            AWS docs
          </a>
        </p>
      </div>
      <Textarea
        id="split-source"
        ref={textareaRef}
        value={getHighlightedText()}
        onChange={handleTextChange}
        className="h-[28rem] resize-y font-mono text-sm lg:h-[36rem]"
        placeholder="Paste or type text to split…"
      />
    </div>
  );
};
