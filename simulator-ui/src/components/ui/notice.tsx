import { AlertTriangle, Info, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

const TONES = {
  info: { icon: Info, box: "border-info/40 bg-info/10", iconColor: "text-info" },
  warning: { icon: AlertTriangle, box: "border-warning/40 bg-warning/10", iconColor: "text-warning" },
  error: { icon: XCircle, box: "border-destructive/50 bg-destructive/10", iconColor: "text-destructive" },
} as const;

interface NoticeProps {
  tone?: keyof typeof TONES;
  title?: string;
  children: React.ReactNode;
  className?: string;
}

/** Inline message. Errors are announced to assistive technology. */
export function Notice({ tone = "info", title, children, className }: NoticeProps) {
  const { icon: Icon, box, iconColor } = TONES[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn("flex items-start gap-2.5 rounded-lg border p-3 text-sm", box, className)}
    >
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", iconColor)} aria-hidden />
      <div className="min-w-0 space-y-1 break-words">
        {title && <p className="font-medium">{title}</p>}
        <div className="text-foreground/90">{children}</div>
      </div>
    </div>
  );
}
