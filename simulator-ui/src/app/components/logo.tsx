import { cn } from "@/lib/utils";

/** Product mark: an "A" drawn as a small graph, with one retrieved node in the accent color. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden className={cn("h-7 w-7", className)}>
      <path
        d="M16 6 6 26M16 6l10 20M10.5 18h11"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        className="text-foreground"
      />
      <circle cx="16" cy="6" r="3.5" className="fill-primary" />
      <circle cx="6" cy="26" r="3" className="fill-foreground" />
      <circle cx="26" cy="26" r="3" className="fill-neural" />
    </svg>
  );
}
