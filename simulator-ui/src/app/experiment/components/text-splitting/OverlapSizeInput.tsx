"use client";
import { Input } from "@/components/ui/input";
import { useTextSplittingStore } from "@/app/stores/experiment/text-splitting-store";
import { Field } from "@/app/experiment/components/stage-shell";

export const OverlapSizeInput = () => {
  const { chunkSize, overlap, setOverlap, blocks, strategy } =
    useTextSplittingStore();
  // Parent-Child only overlaps within a parent, so an empty result there isn't a size problem.
  const hasNoOverlap =
    strategy !== "parent-child" &&
    overlap > 0 &&
    blocks.length > 1 &&
    blocks.every((block) => !block.overlapText);

  const handleOverlapChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setOverlap(Number(e.target.value));
  };

  return (
    <Field
      id="split-overlap"
      label="Overlap"
      hint={
        hasNoOverlap ? (
          <span role="status" className="text-warning">
            No overlap: pieces are longer than the overlap. Try a smaller separator.
          </span>
        ) : (
          "Characters shared by neighboring chunks, so ideas aren't cut in half."
        )
      }
    >
      <Input
        id="split-overlap"
        aria-describedby="split-overlap-hint"
        type="number"
        value={overlap}
        onChange={handleOverlapChange}
        min="0"
        max={chunkSize - 1}
      />
    </Field>
  );
};
