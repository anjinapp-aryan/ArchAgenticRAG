import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  EMBEDDING_MODELS,
  EmbeddingModel,
} from "@/app/experiment/types/embedding";
import { EMBEDDING_CONSTANTS } from "@/app/hooks";
import { Field } from "@/app/experiment/components/stage-shell";

interface ModelSelectorProps {
  model: EmbeddingModel;
  onModelChange: (model: EmbeddingModel) => void;
}

export function ModelSelector({ model, onModelChange }: ModelSelectorProps) {
  return (
    <Field
      id="embedding-model"
      label="Embedding model"
      hint="Runs in your browser. Its files download when you open this stage."
      className="w-full"
    >
      <div style={{ maxWidth: EMBEDDING_CONSTANTS.SELECTOR_WIDTH }}>
        <Select value={model} onValueChange={(value) => onModelChange(value as EmbeddingModel)}>
          <SelectTrigger id="embedding-model" aria-describedby="embedding-model-hint">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EMBEDDING_MODELS.map((item) => (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </Field>
  );
}
