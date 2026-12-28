import type { ReactNode } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

interface StageShellProps {
  title: string;
  description: ReactNode;
  /** Primary action for the stage, shown beside the title. */
  actions?: ReactNode;
  /** Extra reading material under the description. */
  intro?: ReactNode;
  children: ReactNode;
}

/** Common frame for every lab stage: one card, one heading, one optional action. */
export function StageShell({ title, description, actions, intro, children }: StageShellProps) {
  return (
    <Card>
      <CardHeader className="gap-3 p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-3xl space-y-1.5">
            <h2 className="font-display text-xl font-semibold tracking-tight">{title}</h2>
            <p className="text-sm leading-relaxed text-subtle">{description}</p>
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
        {intro}
      </CardHeader>
      <CardContent className="space-y-6 p-4 pt-0 sm:p-6 sm:pt-0">{children}</CardContent>
    </Card>
  );
}

interface FieldProps {
  id: string;
  label: string;
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Label tied to its control by `htmlFor`/`id`. The control must use the same `id`. */
export function Field({ id, label, hint, className, children }: FieldProps) {
  return (
    <div className={className}>
      <label htmlFor={id} className="field-label mb-1.5">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
