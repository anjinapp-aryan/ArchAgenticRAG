import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { UILoadingState, UIFileProgress } from "@/app/experiment/types/embedding";

interface LoadingPanelProps {
  loadingState: UILoadingState;
  loadingProgress: number;
  fileProgresses: Map<string, UIFileProgress>;
  isLoadingExpanded: boolean;
  onToggleExpanded: () => void;
}

export function LoadingPanel({
  loadingState,
  loadingProgress,
  fileProgresses,
  isLoadingExpanded,
  onToggleExpanded,
}: LoadingPanelProps) {
  if (loadingState.status === "initiate") {
    return null;
  }

  const isReady = ["idle", "embedding", "loading-model-complete"].includes(
    loadingState.status
  );

  return (
    <div className="space-y-3 rounded-md border bg-background p-4" role="status">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">
            {loadingState.status === "loading-model" && "Loading the model in your browser…"}
            {isReady && "Model ready"}
            {loadingState.status === "error" && "Model failed to load"}
          </span>
          {isReady && <Check className="h-4 w-4 text-success" aria-hidden />}
        </div>
        {loadingProgress > 0 && loadingProgress < 100 && (
          <span className="text-sm tabular-nums text-subtle">{loadingProgress}%</span>
        )}
      </div>

      {loadingState.status === "error" && loadingState.error && (
        <p className="text-sm text-destructive">{loadingState.error}</p>
      )}

      {loadingState.status === "loading-model" && (
        <Progress
          value={loadingProgress}
          aria-label="Model download progress"
          className="w-full"
        />
      )}

      {fileProgresses.size > 0 && (
        <div className="space-y-2 text-xs text-subtle">
          <div className="flex items-center justify-between text-sm text-foreground">
            <span>Model files</span>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 px-2"
              onClick={onToggleExpanded}
              aria-expanded={isLoadingExpanded}
              aria-label={isLoadingExpanded ? "Hide model files" : "Show model files"}
            >
              {isLoadingExpanded ? (
                <ChevronUp aria-hidden />
              ) : (
                <ChevronDown aria-hidden />
              )}
            </Button>
          </div>
          {isLoadingExpanded &&
            Array.from(fileProgresses.values()).map((file) => (
              <div key={file.filename} className="flex justify-between gap-2">
                <span className="min-w-0 break-all">{file.filename}</span>
                <div className="flex shrink-0 items-center gap-2">
                  {file.status === "done" ? (
                    <Check className="h-4 w-4 text-success" aria-label="Done" />
                  ) : (
                    <span className="tabular-nums">{`${file.progress}%`}</span>
                  )}
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
