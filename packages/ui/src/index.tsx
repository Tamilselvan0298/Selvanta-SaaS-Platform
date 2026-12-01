import type { ReactNode } from "react";

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

export interface StatusBadgeProps {
  children: ReactNode;
  tone?: "violet" | "emerald" | "amber" | "slate";
  className?: string;
}

const TONE_CLASSES: Record<NonNullable<StatusBadgeProps["tone"]>, string> = {
  violet: "bg-violet-500/15 text-violet-200 ring-1 ring-inset ring-violet-400/30",
  emerald: "bg-emerald-500/15 text-emerald-200 ring-1 ring-inset ring-emerald-400/30",
  amber: "bg-amber-500/15 text-amber-200 ring-1 ring-inset ring-amber-400/30",
  slate: "bg-slate-500/15 text-slate-200 ring-1 ring-inset ring-slate-400/30",
};

export function StatusBadge({ children, tone = "violet", className }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-3 py-1 text-xs font-medium tracking-wide",
        TONE_CLASSES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
