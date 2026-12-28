import { Textarea } from "@/components/ui/textarea";
import { EMBEDDING_CONSTANTS } from "@/app/hooks";

interface EmbeddingDisplayProps {
  question: string;
  questionEmbedding: number[][];
  onQuestionChange: (question: string) => void;
}

export function EmbeddingDisplay({
  question,
  questionEmbedding,
  onQuestionChange,
}: EmbeddingDisplayProps) {
  return (
    <div className="space-y-2">
      <label htmlFor="search-question" className="field-label">
        Your question
      </label>
      <Textarea
        id="search-question"
        value={question}
        onChange={(e) => onQuestionChange(e.target.value)}
        style={{ minHeight: EMBEDDING_CONSTANTS.MIN_INPUT_HEIGHT }}
        placeholder="e.g. What is RAG?"
      />
      {questionEmbedding.length > 0 && (
        <div className="space-y-1 pt-1">
          <p className="break-all font-mono text-xs text-subtle">
            [
            {questionEmbedding[0]
              .slice(0, EMBEDDING_CONSTANTS.EMBEDDING_PREVIEW_COUNT)
              .map((v) => v.toFixed(4))
              .join(", ")}
            , …]
          </p>
          <p className="text-xs text-muted-foreground">
            Question vector · {questionEmbedding[0].length} dimensions
          </p>
        </div>
      )}
    </div>
  );
}
