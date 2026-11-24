"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { lockBodyScroll } from "./body-scroll-lock";

/**
 * Sheet modal animado desde encima del BottomNav (`bottom-[57px]`), con transición
 * smooth al abrir y cerrar y fondo difuminado (`backdrop-blur-md`).
 */
export function BottomSheetModal({
  open,
  title,
  subtitle,
  closeOnBackdrop = true,
  preventClose = false,
  onClose,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  closeOnBackdrop?: boolean;
  preventClose?: boolean;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open) {
      setRendered(true);
      return;
    }
    setVisible(false);
    const timer = window.setTimeout(() => setRendered(false), 320);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open || !rendered) return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => setVisible(true));
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [open, rendered]);

  useEffect(() => {
    if (!rendered) return;
    return lockBodyScroll();
  }, [rendered]);

  useEffect(() => {
    if (!open || !rendered) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !preventClose && closeOnBackdrop) {
        onCloseRef.current();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, rendered, preventClose, closeOnBackdrop]);

  if (!rendered) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={`fixed inset-x-0 top-0 bottom-[57px] z-30 flex items-end justify-center overflow-hidden bg-fg/40 backdrop-blur-md transition-opacity duration-300 ease-out sm:items-center sm:p-4 ${
        visible ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
      onClick={(e) => {
        if (e.target === e.currentTarget && closeOnBackdrop && !preventClose) {
          onClose();
        }
      }}
    >
      <div
        className={`flex max-h-[calc(100%-3.75rem)] w-full flex-col rounded-t-3xl bg-surface shadow-2xl ring-1 ring-black/10 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] sm:max-h-[82dvh] sm:max-w-xl sm:rounded-3xl ${
          visible
            ? "translate-y-0 opacity-100 sm:scale-100"
            : "translate-y-full opacity-0 sm:translate-y-8 sm:scale-[0.97]"
        }`}
      >
        <div className="flex justify-center pt-2.5 sm:hidden" aria-hidden="true">
          <span className="h-1.5 w-10 rounded-full bg-border" />
        </div>

        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold text-fg sm:text-lg">{title}</h2>
            {subtitle && <p className="mt-0.5 truncate text-xs text-fg-muted">{subtitle}</p>}
          </div>
          <button
            type="button"
            aria-label="Cerrar modal"
            disabled={preventClose}
            onClick={onClose}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border text-fg-muted transition-colors hover:bg-bg hover:text-fg disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer && (
          <div className="shrink-0 border-t border-border bg-surface px-5 py-3.5 sm:rounded-b-3xl">{footer}</div>
        )}
      </div>
    </div>
  );
}
