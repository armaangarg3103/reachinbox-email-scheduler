"use client";

import { useEffect, useRef, type ReactNode } from "react";

interface Props {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  children: ReactNode;
}

// Accessible modal on the native <dialog>: showModal() gives focus trapping, Escape-to-close and the backdrop.
export function Modal({ open, onClose, labelledBy, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault(); // let the parent decide (keeps state in React)
        onClose();
      }}
      className="m-auto h-[min(860px,calc(100dvh-2rem))] w-[min(1100px,calc(100vw-2rem))] max-w-none rounded-2xl bg-white p-0 shadow-2xl backdrop:bg-zinc-900/30 backdrop:backdrop-blur-[2px]"
    >
      {open && children}
    </dialog>
  );
}
