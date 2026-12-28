"use client";
import { Input } from "@/components/ui/input";
import { useTextSplittingStore } from "@/app/stores/experiment/text-splitting-store";
import { Field } from "@/app/experiment/components/stage-shell";

/** Renders its fields as siblings, so the parent grid lays them out. */
export const ChunkSizeInput = () => {
  const {
    chunkSize,
    parentChunkSize,
    strategy,
    setChunkSize,
    setParentChunkSize,
  } = useTextSplittingStore();

  const handleChunkSizeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setChunkSize(Number(e.target.value));
  };

  const handleParentChunkSizeChange = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    setParentChunkSize(Number(e.target.value));
  };

  return (
    <>
      {strategy === "parent-child" && (
        <Field
          id="split-parent-size"
          label="Parent chunk size"
          hint="Max characters per parent chunk."
        >
          <Input
            id="split-parent-size"
            aria-describedby="split-parent-size-hint"
            type="number"
            value={parentChunkSize}
            onChange={handleParentChunkSizeChange}
            min={chunkSize}
            max={10000}
          />
        </Field>
      )}
      <Field
        id="split-chunk-size"
        label={strategy === "parent-child" ? "Child chunk size" : "Chunk size"}
        hint="Max characters per chunk. Bigger keeps more context but uses more tokens."
      >
        <Input
          id="split-chunk-size"
          aria-describedby="split-chunk-size-hint"
          type="number"
          value={chunkSize}
          onChange={handleChunkSizeChange}
          min="1"
          max={10000}
        />
      </Field>
    </>
  );
};
