"use client";
import { useState } from "react";
import { Plus, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTextSplittingStore } from "@/app/stores/experiment/text-splitting-store";
import { FIXED_SEPARATOR_PRESETS } from "../types/text-splitting";
import { createCustomSeparator } from "@/app/utils/separators";
import { cn } from "@/lib/utils";

export function SeparatorManager() {
  const {
    strategy,
    fixedSeparator,
    recursiveSeparators,
    setFixedSeparator,
    addRecursiveSeparator,
    removeRecursiveSeparator,
    resetFixedSeparator,
    resetRecursiveSeparators,
  } = useTextSplittingStore();
  const [customInput, setCustomInput] = useState("");
  const isFixed = strategy === "character";

  // A custom pick for Fixed Character shows up as an extra option.
  const fixedOptions = FIXED_SEPARATOR_PRESETS.some(
    ({ char }) => char === fixedSeparator.char
  )
    ? FIXED_SEPARATOR_PRESETS
    : [...FIXED_SEPARATOR_PRESETS, fixedSeparator];

  const handleAddCustom = () => {
    if (!customInput) {
      return;
    }

    const separator = createCustomSeparator(customInput);
    if (isFixed) {
      setFixedSeparator(separator);
    } else {
      addRecursiveSeparator(separator);
    }
    setCustomInput("");
  };

  const handleCustomKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter that confirms an IME candidate (e.g. typing 。) must not submit.
    // Safari reports isComposing as false here, hence the keyCode 229 check.
    if (
      e.key !== "Enter" ||
      e.nativeEvent.isComposing ||
      e.keyCode === 229
    ) {
      return;
    }
    e.preventDefault();
    handleAddCustom();
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-1">
        <p id="separator-heading" className="field-label">
          {isFixed ? "Separator" : "Separators"}
        </p>
        <p className="text-xs text-muted-foreground">
          {isFixed
            ? "Text is cut only here. Pick one."
            : "Where text can be cut, tried in order. New ones go last."}{" "}
          <span className="font-mono">¶ line break</span>
          {" · "}
          <span className="font-mono">␣ space</span>
          {" · "}
          Type <span className="font-mono">\n</span> for a line break.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {isFixed ? (
          <div
            role="radiogroup"
            aria-labelledby="separator-heading"
            className="flex flex-wrap items-center gap-2"
          >
            {fixedOptions.map((separator) => {
              const isSelected = separator.char === fixedSeparator.char;

              return (
                <button
                  key={separator.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  aria-label={`Cut at ${separator.display}`}
                  onClick={() => setFixedSeparator(separator)}
                  className={cn(
                    "h-8 rounded-md border px-3 font-mono text-xs transition-colors",
                    isSelected
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-input text-subtle hover:border-foreground/40 hover:text-foreground"
                  )}
                >
                  {separator.display}
                </button>
              );
            })}
          </div>
        ) : (
          <ul
            aria-labelledby="separator-heading"
            className="flex flex-wrap items-center gap-2"
          >
            {recursiveSeparators.map((separator) => (
              <li
                key={separator.id}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-input pl-3 pr-1 font-mono text-xs text-foreground"
              >
                {separator.display}
                <button
                  type="button"
                  onClick={() => removeRecursiveSeparator(separator.char)}
                  disabled={recursiveSeparators.length <= 1}
                  aria-label={`Remove ${separator.display} separator`}
                  className="rounded p-1 text-subtle hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <X className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            onKeyDown={handleCustomKeyDown}
            placeholder="e.g. 。 or \n"
            aria-label={isFixed ? "Custom separator" : "New separator"}
            className="h-8 w-32 font-mono text-xs"
          />
          <Button
            size="sm"
            variant="outline"
            onClick={handleAddCustom}
            disabled={!customInput}
          >
            {isFixed ? (
              "Use"
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                Add
              </>
            )}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-subtle"
            onClick={isFixed ? resetFixedSeparator : resetRecursiveSeparators}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </Button>
        </div>
      </div>
    </div>
  );
}
