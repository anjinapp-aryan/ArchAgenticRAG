import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { EDUCATION_MATRIX_ROWS } from "../helpers";
import { STRATEGY_ICONS } from "../strategy-icons";
import type { StrategyId, StrategyMeta } from "../types";

interface ArchitecturePickerProps {
  strategies: StrategyMeta[];
  selected: StrategyId[];
  onSelect: (id: StrategyId) => void;
  /** Compare mode allows several selections. */
  multiple?: boolean;
}

export function ArchitecturePicker({ strategies, selected, onSelect, multiple = false }: ArchitecturePickerProps) {
  return (
    <div
      role="group"
      aria-label={multiple ? "Architectures to compare" : "Architecture"}
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
    >
      {strategies.map((strategy) => {
        const Icon = STRATEGY_ICONS[strategy.id];
        const isSelected = selected.includes(strategy.id);
        const llmCalls = EDUCATION_MATRIX_ROWS.find((row) => row.id === strategy.id)?.llmCalls;
        return (
          <button
            key={strategy.id}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onSelect(strategy.id)}
            className={cn(
              "flex flex-col rounded-lg border p-4 text-left transition-colors",
              isSelected ? "border-primary bg-primary/10" : "bg-card hover:border-input hover:bg-elevated"
            )}
          >
            <span className="flex w-full items-center gap-2">
              <Icon className={cn("h-4 w-4", isSelected ? "text-primary" : "text-subtle")} />
              <span className="font-medium">{strategy.name}</span>
              {isSelected && <Check className="ml-auto h-4 w-4 text-primary" aria-hidden />}
            </span>
            <span className="mt-2 line-clamp-3 text-xs leading-relaxed text-subtle">{strategy.tagline}</span>
            {llmCalls && (
              <span className="mt-auto pt-3 text-xs text-muted-foreground">LLM calls: {llmCalls}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
