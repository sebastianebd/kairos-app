"use client";

import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

export type ToastVariant = "success" | "error" | "info";

export type ToastOptions = {
  variant?: ToastVariant;
  durationMs?: number;
  persistent?: boolean;
};

type ToastItem = {
  id: string;
  message: string;
  variant: ToastVariant;
};

type ToastApi = {
  showToast: (message: string, options?: ToastOptions) => string;
  success: (message: string, options?: Omit<ToastOptions, "variant">) => string;
  error: (message: string, options?: Omit<ToastOptions, "variant">) => string;
  info: (message: string, options?: Omit<ToastOptions, "variant">) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
};

const NOOP_TOAST_API: ToastApi = {
  showToast: () => "",
  success: () => "",
  error: () => "",
  info: () => "",
  dismissToast: () => {},
  clearToasts: () => {},
};

const ToastContext = createContext<ToastApi>(NOOP_TOAST_API);

const VARIANT_STYLES: Record<ToastVariant, string> = {
  success: "border-success/35 bg-success-bg text-success",
  error: "border-danger/35 bg-danger-bg text-danger",
  info: "border-tint-border bg-tint text-tint-text",
};

const DEFAULT_DURATION_MS: Record<ToastVariant, number> = {
  success: 4000,
  info: 4500,
  error: 7000,
};

function ToastIcon({ variant }: { variant: ToastVariant }) {
  if (variant === "success") return <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />;
  if (variant === "error") return <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />;
  return <Info className="mt-0.5 h-4 w-4 shrink-0" />;
}

/**
 * Proveedor global de notificaciones flotantes (Toast) bajo el AppHeader.
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const counterRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    for (const timer of timersRef.current.values()) {
      window.clearTimeout(timer);
    }
    timersRef.current.clear();
    setToasts([]);
  }, []);

  const showToast = useCallback(
    (message: string, options: ToastOptions = {}) => {
      const trimmed = message.trim();
      if (!trimmed) return "";

      const variant: ToastVariant = options.variant ?? "info";
      counterRef.current += 1;
      const id = `toast-${counterRef.current}`;

      setToasts((prev) => {
        const filtered = prev.filter((t) => !(t.message === trimmed && t.variant === variant));
        const dropped = filtered.slice(0, Math.max(0, filtered.length - 1));
        for (const old of dropped) {
          const oldTimer = timersRef.current.get(old.id);
          if (oldTimer !== undefined) {
            window.clearTimeout(oldTimer);
            timersRef.current.delete(old.id);
          }
        }
        return [...filtered.slice(-1), { id, message: trimmed, variant }];
      });

      if (!options.persistent) {
        const duration = options.durationMs ?? DEFAULT_DURATION_MS[variant];
        const timer = window.setTimeout(() => {
          timersRef.current.delete(id);
          setToasts((prev) => prev.filter((item) => item.id !== id));
        }, duration);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      showToast,
      success: (msg, opts) => showToast(msg, { ...opts, variant: "success" }),
      error: (msg, opts) => showToast(msg, { ...opts, variant: "error" }),
      info: (msg, opts) => showToast(msg, { ...opts, variant: "info" }),
      dismissToast,
      clearToasts,
    }),
    [showToast, dismissToast, clearToasts],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed top-[68px] left-1/2 z-[60] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 flex-col gap-2"
        >
          {toasts.map((item) => (
            <div
              key={item.id}
              role={item.variant === "error" ? "alert" : "status"}
              className={`pointer-events-auto flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 text-xs font-medium leading-snug shadow-lg ring-1 ring-black/5 backdrop-blur-sm ${VARIANT_STYLES[item.variant]}`}
            >
              <ToastIcon variant={item.variant} />
              <p className="min-w-0 flex-1 break-words">{item.message}</p>
              <button
                type="button"
                aria-label="Cerrar aviso"
                onClick={() => dismissToast(item.id)}
                className="-mr-1 -mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg opacity-70 transition-opacity hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

/** Hook estable para disparar avisos y errores flotantes desde cualquier vista cliente. */
export function useToast(): ToastApi {
  return useContext(ToastContext);
}
