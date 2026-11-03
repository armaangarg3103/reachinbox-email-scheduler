"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

type Tone = "success" | "error";
interface ToastItem {
  id: number;
  tone: Tone;
  message: string;
}

const ToastContext = createContext<(tone: Tone, message: string) => void>(() => {});

// Returns toast(tone, message). Must be used under <ToastProvider>.
export function useToast() {
  return useContext(ToastContext);
}

let nextId = 1;

// Holds the toast stack and renders it bottom-right in a polite live region; each toast closes after 5 s.
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (tone: Tone, message: string) => {
      const id = nextId++;
      setToasts((t) => [...t, { id, tone, message }]);
      setTimeout(() => dismiss(id), 5000);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div aria-live="polite" className="fixed right-4 bottom-4 z-50 flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            className={`flex items-start gap-3 rounded-xl border bg-white px-4 py-3 text-sm shadow-lg ${
              t.tone === "error" ? "border-red-200" : "border-green-200"
            }`}
          >
            <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${t.tone === "error" ? "bg-red-500" : "bg-green-600"}`} />
            <p className="flex-1 text-zinc-800">{t.message}</p>
            <button onClick={() => dismiss(t.id)} className="text-zinc-400 hover:text-zinc-700" aria-label="Dismiss">
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
