import { Ban, CheckCircle2, Clock, Hand, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

const STATUS = {
  COMPLETED: { label: "Completed", icon: CheckCircle2, className: "text-success" },
  WAITING_FOR_APPROVAL: { label: "Waiting for approval", icon: Hand, className: "text-warning" },
  APPROVAL_PENDING: { label: "Waiting for approval", icon: Hand, className: "text-warning" },
  CANCELLED: { label: "Cancelled", icon: Ban, className: "text-subtle" },
  FAILED: { label: "Failed", icon: XCircle, className: "text-destructive" },
  TIMED_OUT: { label: "Timed out", icon: Clock, className: "text-destructive" },
} as const;

export function StatusBadge({ status }: { status: string }) {
  const known = STATUS[status as keyof typeof STATUS];
  const Icon = known?.icon ?? Clock;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium", known?.className ?? "text-subtle")}>
      <Icon className="h-4 w-4" aria-hidden />
      {known?.label ?? status.toLowerCase().replaceAll("_", " ")}
    </span>
  );
}
