// Small spinning ring that inherits the text color; labelled for screen readers.
export function Spinner({ className = "size-4", label = "Loading" }: { className?: string; label?: string }) {
  return (
    <span role="status" aria-label={label} className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${className}`} />
  );
}
