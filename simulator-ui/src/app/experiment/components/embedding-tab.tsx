"use client";

import LowVectorVisualization from "@/app/experiment/components/low-vector-visualization";
import { useMemo } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useTextSplittingStore } from "@/app/stores/experiment/text-splitting-store";
import { useEmbeddingStore } from "@/app/stores/experiment/embedding-store";
import type { UseEmbeddingWorkerReturn } from "@/app/hooks/useEmbeddingWorker";
import { StageShell } from "./stage-shell";
import { ModelSelector } from "./embedding/ModelSelector";
import { LoadingPanel } from "./embedding/LoadingPanel";
import { EMBEDDING_CONSTANTS } from "@/app/hooks";
import { useChunkHighlight } from "@/app/hooks/useChunkHighlight";
import { cn, embedTo2D } from "@/lib/utils";

interface EmbeddingTabProps {
  embeddingWorker: UseEmbeddingWorkerReturn;
}

export function EmbeddingTab({ embeddingWorker }: EmbeddingTabProps) {
  const { blocks, strategy } = useTextSplittingStore();
  const { blocksEmbedding, blocksEmbeddingTexts, model, setModel } =
    useEmbeddingStore();

  const {
    loadingState,
    fileProgresses,
    embeddingProgress,
    loadingProgress,
    isLoadingExpanded,
    setIsLoadingExpanded,
  } = embeddingWorker;

  const { highlightedIndex, getChunkElementId, highlightChunk } =
    useChunkHighlight("embedding-chunk");

  // Vectors count only if they were computed from exactly these chunk texts;
  // otherwise they belong to an earlier split and must not be shown or plotted.
  const hasCurrentVectors =
    blocks.length > 0 &&
    blocksEmbeddingTexts.length === blocks.length &&
    blocks.every((block, index) => block.text === blocksEmbeddingTexts[index]);

  const embedding2d = useMemo(() => {
    if (
      !hasCurrentVectors ||
      blocksEmbedding.length < EMBEDDING_CONSTANTS.MIN_EMBEDDING_POINTS
    ) {
      return [];
    }

    try {
      return embedTo2D(blocksEmbedding.map((embedding) => embedding[0])).map(
        (point, index) => ({
          ...point,
          title: `Chunk ${index + 1}`,
        })
      );
    } catch {
      return [];
    }
  }, [blocksEmbedding, hasCurrentVectors]);

  const getVectorStatus = (): string | null => {
    if (hasCurrentVectors) {
      return null;
    }
    if (loadingState.status === "embedding") {
      return `Embedding chunks… ${embeddingProgress}%`;
    }
    if (loadingState.status === "error") {
      return `Couldn't create vectors. ${loadingState.error}`;
    }
    return "Waiting for the model…";
  };

  const vectorStatus = blocks.length > 0 ? getVectorStatus() : null;

  const handleModelChange = (newModel: string) => {
    setModel(newModel as "Snowflake/snowflake-arctic-embed-xs");
  };

  return (
    <StageShell
      title="Embedding"
      description="See each chunk next to its vector: the numbers a model uses to capture meaning."
      intro={
        <p className="text-xs text-muted-foreground">
          Similar meanings get nearby vectors. Famously, king − man + woman ≈ queen.
        </p>
      }
    >
      <ModelSelector model={model} onModelChange={handleModelChange} />

      <LoadingPanel
        loadingState={loadingState}
        loadingProgress={loadingProgress}
        fileProgresses={fileProgresses}
        isLoadingExpanded={isLoadingExpanded}
        onToggleExpanded={() => setIsLoadingExpanded(!isLoadingExpanded)}
      />

      <div
        className={cn(
          "grid grid-cols-1 items-start gap-6",
          embedding2d.length > 0 && "lg:grid-cols-2"
        )}
      >
        <section className="space-y-2" aria-labelledby="chunks-vectors-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h3 id="chunks-vectors-heading" className="field-label">
              Chunks and vectors
            </h3>
            {vectorStatus && (
              <p role="status" className="text-xs text-subtle">
                {vectorStatus}
              </p>
            )}
          </div>
          <div className="h-[26rem] rounded-md border bg-background sm:h-[600px]">
            <ScrollArea label="Chunks and vectors" className="h-full">
              {blocks.length > 0 ? (
                <ol className="divide-y">
                  {blocks.map((block, index) => {
                    const vector = hasCurrentVectors
                      ? blocksEmbedding[index]?.[0]
                      : undefined;

                    return (
                      <li
                        key={index}
                        id={getChunkElementId(index)}
                        className={cn(
                          "space-y-2 p-4 transition-colors",
                          highlightedIndex === index && "bg-primary/10"
                        )}
                      >
                        <p className="text-sm">{block.text}</p>
                        <p className="break-all font-mono text-xs text-subtle">
                          {vector
                            ? `[${vector
                                .slice(0, EMBEDDING_CONSTANTS.EMBEDDING_PREVIEW_COUNT)
                                .map((v) => v.toFixed(4))
                                .join(", ")}, …]`
                            : loadingState.status === "error"
                              ? "No vector"
                              : "Vector pending…"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Chunk {index + 1} · {block.text.length} chars
                          {vector && ` · ${vector.length} dimensions`}
                          {strategy === "parent-child" &&
                            block.parentId !== undefined &&
                            ` · Child of parent ${block.parentId + 1}`}
                        </p>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="p-4 text-sm text-subtle">
                  No chunks yet. Add text in Text splitting.
                </p>
              )}
            </ScrollArea>
          </div>
        </section>

        {embedding2d.length > 0 && (
          <figure className="mx-auto w-full max-w-2xl space-y-2 lg:max-w-none">
            <h3 className="field-label">Chunks in 2D</h3>
            <LowVectorVisualization
              data={embedding2d}
              title="Chunks in 2D"
              datasetLabel="Chunks"
              className="h-[360px] sm:h-[500px]"
              onPointClick={highlightChunk}
            />
            <figcaption className="space-y-2 pt-1 text-sm text-subtle">
              <p>
                UMAP squeezes hundreds of dimensions into 2D so you can see them. Treat
                it as a rough map. Click a point to find its chunk.
              </p>
              <ul className="list-inside list-disc space-y-0.5">
                <li>Distances here are approximate, not exact similarity scores.</li>
                <li>The layout can shift each run. That&apos;s normal.</li>
                <li>
                  Only chunks appear here. Your question shows up in Semantic search.
                </li>
              </ul>
            </figcaption>
          </figure>
        )}
      </div>
    </StageShell>
  );
}
