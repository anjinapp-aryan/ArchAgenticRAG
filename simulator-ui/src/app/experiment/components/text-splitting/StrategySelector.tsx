"use client";
import { useTextSplittingStore } from "@/app/stores/experiment/text-splitting-store";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { SplitStrategyList } from "@/app/experiment/types/text-splitting";
import type { SplitStrategy, SplitStrategyItem } from "@/app/experiment/types/text-splitting";

/** `id` is the id its `<label htmlFor>` points at. */
export const StrategySelector = ({ id }: { id: string }) => {
  const { strategy, setStrategy } = useTextSplittingStore();

  const handleStrategyChange = (value: SplitStrategy) => {
    setStrategy(value);
  };

  return (
    <Select value={strategy} onValueChange={handleStrategyChange}>
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {SplitStrategyList.map((item: SplitStrategyItem) => {
          const { key, value, disabled } = item;
          return (
            <SelectItem key={key} value={key} disabled={disabled}>
              {value}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
};
