import type { InputHTMLAttributes } from "react";

type Variant = "filled" | "underline" | "box";

const VARIANTS: Record<Variant, string> = {
  filled: "rounded-full bg-zinc-100 px-4 py-2.5 focus:bg-white focus:ring-2 focus:ring-green-600/30",
  underline: "border-b border-zinc-200 px-1 py-2.5 focus:border-green-600",
  box: "rounded-md border border-zinc-200 px-2.5 py-1.5 focus:border-green-600",
};

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  variant?: Variant;
}

// Text input in one of the Figma styles: filled (search), underline (compose rows), box (small numbers).
export function Input({ variant = "underline", className = "", ...rest }: Props) {
  return (
    <input
      className={`w-full bg-transparent text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 ${VARIANTS[variant]} ${className}`}
      {...rest}
    />
  );
}
