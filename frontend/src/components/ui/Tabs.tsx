"use client";

import type { KeyboardEvent, ReactNode } from "react";

export interface TabItem<V extends string> {
  value: V;
  label: string;
  icon?: ReactNode;
  count?: number;
}

interface Props<V extends string> {
  items: TabItem<V>[];
  value: V;
  onChange: (value: V) => void;
  label: string;
}

// Vertical tab list styled as the Figma sidebar nav. Arrow keys move between tabs (WAI-ARIA tabs pattern).
export function Tabs<V extends string>({ items, value, onChange, label }: Props<V>) {
  // Moves selection with Up/Down arrows, wrapping around.
  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = items.findIndex((t) => t.value === value);
    const next = items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]!;
    onChange(next.value);
    document.getElementById(`tab-${next.value}`)?.focus();
  }

  return (
    <div role="tablist" aria-label={label} aria-orientation="vertical" onKeyDown={onKeyDown} className="flex flex-col gap-1">
      {items.map((t) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            id={`tab-${t.value}`}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.value)}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-green-600 ${
              active ? "bg-green-50 font-semibold text-zinc-900" : "text-zinc-600 hover:bg-zinc-50"
            }`}
          >
            <span className={active ? "text-zinc-900" : "text-zinc-500"}>{t.icon}</span>
            <span className="flex-1 text-left">{t.label}</span>
            {t.count !== undefined && <span className="text-xs font-normal tabular-nums text-zinc-500">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
