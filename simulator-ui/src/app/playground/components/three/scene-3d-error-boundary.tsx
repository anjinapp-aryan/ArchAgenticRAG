"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Scene3DErrorBoundaryProps {
  children: React.ReactNode;
  onFallbackTo2D: (message?: string) => void;
  onError?: (message: string) => void;
}

interface Scene3DErrorBoundaryState {
  hasError: boolean;
  message: string | null;
}

export class Scene3DErrorBoundary extends React.Component<
  Scene3DErrorBoundaryProps,
  Scene3DErrorBoundaryState
> {
  constructor(props: Scene3DErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: null };
  }

  static getDerivedStateFromError(error: Error): Scene3DErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || "Unexpected 3D rendering error.",
    };
  }

  componentDidCatch(error: Error): void {
    this.props.onError?.(error.message || "Unexpected 3D rendering error.");
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, message: null });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div
        role="alert"
        className="flex min-h-[380px] flex-col items-center justify-center gap-3 rounded-lg border border-amber-500/40 bg-slate-950 p-6 text-center text-slate-200"
      >
        <AlertTriangle className="h-8 w-8 text-amber-400" />
        <div className="space-y-1 max-w-md">
          <h3 className="text-sm font-semibold">3D View Unavailable</h3>
          <p className="text-xs text-slate-400">
            {this.state.message ||
              "The interactive 3D renderer failed to initialize in this browser."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() =>
              this.props.onFallbackTo2D(this.state.message ?? undefined)
            }
          >
            Switch to 2D View
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="border-slate-700 text-slate-200 hover:bg-slate-900"
            onClick={this.handleRetry}
          >
            Retry 3D
          </Button>
        </div>
      </div>
    );
  }
}
