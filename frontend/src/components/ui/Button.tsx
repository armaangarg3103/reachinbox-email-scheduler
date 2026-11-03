import type { ButtonHTMLAttributes } from "react";
import { Spinner } from "./Spinner";

type Variant = "primary" | "outline" | "soft" | "ghost" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-green-600 text-white hover:bg-green-700 disabled:bg-green-600/50",
  outline: "border border-green-600 text-green-700 hover:bg-green-50 rounded-full",
  soft: "bg-green-50 text-zinc-900 hover:bg-green-100",
  ghost: "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900",
  danger: "text-red-600 hover:bg-red-50",
};

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  loading?: boolean;
}

// Button with the app's variants. While `loading` it shows a spinner and ignores clicks.
export function Button({ variant = "primary", loading = false, disabled, className = "", children, type = "button", ...rest }: Props) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-600 disabled:cursor-not-allowed disabled:opacity-60 ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {loading && <Spinner className="size-3.5" />}
      {children}
    </button>
  );
}
