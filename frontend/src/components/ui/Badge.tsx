import type { ReactNode } from "react";

export type BadgeTone = "orange" | "amber" | "grey" | "red" | "blue";

const TONES: Record<BadgeTone, string> = {
  orange: "border-orange-200 bg-orange-50 text-orange-700",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  grey: "border-zinc-200 bg-zinc-100 text-zinc-600",
  red: "border-red-200 bg-red-50 text-red-700",
  blue: "border-sky-200 bg-sky-50 text-sky-700",
};

// Fully rounded status pill with an optional leading icon.
export function Badge({ tone, icon, children, title }: { tone: BadgeTone; icon?: ReactNode; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}>
      {icon}
      {children}
    </span>
  );
}
