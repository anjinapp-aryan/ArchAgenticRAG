"use client";

import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { useEmbeddingStore } from "@/app/stores/experiment/embedding-store";
import { useTextSplittingStore } from "@/app/stores/experiment/text-splitting-store";
import { SYSTEM_PROMPT_TEMPLATE, USER_PROMPT_TEMPLATE } from "@/app/experiment/constants/prompt-templates";
import { useAnswerStream } from "@/app/experiment/hooks/useAnswerStream";
import { describeProviderError } from "@/app/experiment/utils/provider-error";
import { MessageDisplay } from "./message-display";
import { InlineError } from "./inline-error";
import { Field, StageShell } from "./stage-shell";
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Circle, Square } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Side by side on wide screens the two columns share a viewport-aware height; stacked, each sizes itself. */
const GENERATION_SPLIT_HEIGHT_CLASS =
  "lg:h-[max(38rem,min(56rem,calc(100vh-12.5rem)))]";

const notifyGenerationError = (message: string) => {
  toast.error("Couldn't generate an answer", { description: message });
};

export function GenerationTab() {
  const { blocks, strategy } = useTextSplittingStore();
  const { similarities, question } = useEmbeddingStore();
  const {
    answer,
    error: generationError,
    isLoading,
    stopped,
    generate,
    stop,
  } = useAnswerStream(notifyGenerationError);
  
  // For parent-child strategy, use parent chunks as context (deduplicated)
  const topSimilarBlocks = useMemo(() => {
    if (strategy === "parent-child") {
      const topSimilarities = similarities.slice(0, 3);
      const parentChunksMap = new Map<number, string>();
      
      // Collect parent chunks in order of first appearance
      topSimilarities.forEach(({ index }) => {
        const block = blocks[index];
        if (block?.parentId !== undefined && block.parentText) {
          if (!parentChunksMap.has(block.parentId)) {
            parentChunksMap.set(block.parentId, block.parentText);
          }
        }
      });
      
      return Array.from(parentChunksMap.values());
    }

    return similarities
      .slice(0, 3)
      .map(({ index }) => blocks[index]?.text)
      .filter((text): text is string => Boolean(text));
  }, [blocks, similarities, strategy]);
  
  const [systemMessage, setSystemMessage] = useState(SYSTEM_PROMPT_TEMPLATE(topSimilarBlocks.join("\n\n")));
  const [userMessage, setUserMessage] = useState(USER_PROMPT_TEMPLATE(question || ""));
  const [temperature, setTemperature] = useState(0.3);
  const [maxTokens, setMaxTokens] = useState(1000);
  const hasGeneratedAnswer = answer.length > 0;
  const hasGenerationInput = topSimilarBlocks.length > 0 && Boolean(question);
  const thinkingSteps = [
    {
      label: `Got ${topSimilarBlocks.length} matching chunk${
        topSimilarBlocks.length === 1 ? "" : "s"
      }`,
      isComplete: hasGenerationInput,
    },
    {
      label: "Built the prompt",
      isComplete: hasGenerationInput,
    },
    {
      label: generationError
        ? "Couldn't get an answer"
        : stopped
          ? "Stopped"
          : hasGeneratedAnswer
            ? "Answer ready"
          : isLoading
            ? "Writing the answer…"
            : "Ready to answer",
      isComplete: hasGeneratedAnswer,
    },
  ];

  useEffect(() => {
    setSystemMessage(SYSTEM_PROMPT_TEMPLATE(topSimilarBlocks.join("\n\n")));
  }, [topSimilarBlocks]);

  useEffect(() => {
    setUserMessage(USER_PROMPT_TEMPLATE(question || ""));
  }, [question]);

  const handleGenerate = async () => {
    if (!topSimilarBlocks.length || !question) return;
    await generate({
      prompt: userMessage,
      body: { system: systemMessage, modelConfig: { temperature, maxTokens } },
    });
  };

  const isDisabled = !hasGenerationInput || isLoading;
  const described = generationError
    ? describeProviderError(generationError, "Couldn't generate an answer")
    : null;

  return (
    <StageShell
      title="Generation"
      description={
        <>
          See how the LLM uses the top 3 chunks as context to answer your question.
          {strategy === "parent-child" && topSimilarBlocks.length > 0 && (
            <span className="mt-1 block text-xs text-muted-foreground">
              Using parent chunks for fuller context.
            </span>
          )}
        </>
      }
      actions={
        isLoading ? (
          <Button variant="outline" onClick={stop} className="min-w-[140px]">
            <Square className="fill-current" aria-hidden />
            Stop
          </Button>
        ) : (
          <Button
            disabled={isDisabled}
            onClick={handleGenerate}
            className="min-w-[140px]"
            aria-describedby={isDisabled ? "generation-needs-input" : undefined}
          >
            Generate answer
          </Button>
        )
      }
    >
      {!hasGenerationInput && (
        <p id="generation-needs-input" className="text-sm text-subtle">
          Ask a question in Semantic search first.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:max-w-xl">
        <Field
          id="gen-temperature"
          label="Temperature"
          hint="Higher is more creative, lower more focused. Try 0.2–0.5 for facts."
        >
          <Input
            id="gen-temperature"
            aria-describedby="gen-temperature-hint"
            type="number"
            value={temperature}
            onChange={(e) => {
              const value = Number(e.target.value);
              if (value > 1) {
                setTemperature(1);
              } else {
                setTemperature(value);
              }
            }}
            min="0"
            max="1"
            step="0.1"
          />
        </Field>
        <Field
          id="gen-max-tokens"
          label="Max tokens"
          hint="Caps answer length. Higher allows longer answers but takes more time."
        >
          <Input
            id="gen-max-tokens"
            aria-describedby="gen-max-tokens-hint"
            type="number"
            value={maxTokens}
            onChange={(e) => {
              const value = Number(e.target.value);
              if (value > 4096) {
                setMaxTokens(4096);
              } else {
                setMaxTokens(value);
              }
            }}
            min="1"
            max="4096"
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-2" aria-labelledby="gen-prompt-heading">
          <h3 id="gen-prompt-heading" className="field-label">
            Prompt preview
          </h3>
          <div
            className={cn(
              GENERATION_SPLIT_HEIGHT_CLASS,
              "h-[28rem] rounded-md border bg-background"
            )}
          >
            <ScrollArea label="Prompt preview" className="h-full">
              <div className="p-4">
                {hasGenerationInput ? (
                  <div className="space-y-4">
                    <MessageDisplay
                      message={systemMessage}
                      showOriginal
                      isEditable
                      onEdit={(newMessage) => {
                        setSystemMessage(newMessage);
                      }}
                      label="System message"
                    />
                    <MessageDisplay
                      message={userMessage}
                      showOriginal
                      isEditable
                      onEdit={(newMessage) => {
                        setUserMessage(newMessage);
                      }}
                      label="User message"
                    />
                  </div>
                ) : (
                  <p className="text-sm text-subtle">
                    The prompt appears here once you have matches.
                  </p>
                )}
              </div>
            </ScrollArea>
          </div>
        </section>

        <section className="space-y-2" aria-labelledby="gen-answer-heading">
          <h3 id="gen-answer-heading" className="field-label">
            Model answer
          </h3>
          <div className={cn(GENERATION_SPLIT_HEIGHT_CLASS, "flex flex-col gap-4")}>
            {hasGenerationInput && (
              <ol className="space-y-2 text-sm" aria-label="Steps">
                {thinkingSteps.map((step) => {
                  const Icon = step.isComplete ? CheckCircle2 : Circle;

                  return (
                    <li key={step.label} className="flex items-start gap-2">
                      <Icon
                        aria-hidden
                        className={cn(
                          "mt-0.5 h-4 w-4 shrink-0",
                          step.isComplete ? "text-success" : "text-muted-foreground"
                        )}
                      />
                      <span
                        className={
                          step.isComplete || isLoading
                            ? "text-foreground"
                            : "text-subtle"
                        }
                      >
                        {step.label}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
            <div className="h-[22rem] min-h-0 rounded-md border bg-background lg:h-auto lg:flex-1">
              <ScrollArea label="Model answer" className="h-full">
                <div className="p-4" aria-live="off">
                  {hasGeneratedAnswer || generationError ? (
                    <div className="flex flex-col gap-4">
                      {hasGeneratedAnswer && (
                        <MessageDisplay message={answer} isStreaming={isLoading} />
                      )}
                      {stopped && (
                        <p role="status" className="text-sm text-warning">
                          {hasGeneratedAnswer
                            ? "Stopped. This is the partial answer received so far."
                            : "Stopped before any text arrived."}
                        </p>
                      )}
                      {described && <InlineError error={described} />}
                    </div>
                  ) : (
                    <p className="text-sm text-subtle">
                      {stopped
                        ? "Stopped before any text arrived."
                        : isLoading
                          ? "Waiting for the first words…"
                          : "Select Generate answer to see the reply."}
                    </p>
                  )}
                </div>
              </ScrollArea>
            </div>
          </div>
        </section>
      </div>
    </StageShell>
  );
}
