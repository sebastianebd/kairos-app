"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type CompactSelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

const TOP_CLEARANCE_PX = 64; // AppHeader (56px) + margen
const BOTTOM_CLEARANCE_PX = 65; // BottomNav (57px) + margen
const IDEAL_MAX_HEIGHT_PX = 256;
const FLIP_UP_THRESHOLD_PX = 200;

type MenuBox = {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
};

/**
 * Dropdown accesible posicionado contra el viewport (`position: fixed`),
 * voltea hacia arriba antes del BottomNav y limita su altura con scroll interno.
 */
export function CompactSelect({
  id,
  ariaLabel,
  value,
  options,
  disabled = false,
  className = "",
  triggerClassName = "",
  onChange,
}: {
  id?: string;
  ariaLabel?: string;
  value: string;
  options: CompactSelectOption[];
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [menuBox, setMenuBox] = useState<MenuBox | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);

  const selected = options.find((o) => o.value === value) ?? options[0];

  function computePlacement() {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = Math.max(0, window.innerHeight - BOTTOM_CLEARANCE_PX - rect.bottom - 6);
    const spaceAbove = Math.max(0, rect.top - TOP_CLEARANCE_PX - 6);
    const openUp = spaceBelow < FLIP_UP_THRESHOLD_PX && spaceAbove > spaceBelow;
    const available = openUp ? spaceAbove : spaceBelow;
    const width = Math.min(Math.max(rect.width, 140), window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const maxHeight = Math.max(88, Math.min(IDEAL_MAX_HEIGHT_PX, available));

    setMenuBox(
      openUp
        ? { left, width, maxHeight, bottom: window.innerHeight - rect.top + 6 }
        : { left, width, maxHeight, top: rect.bottom + 6 },
    );
  }

  useEffect(() => {
    if (!open) return;
    computePlacement();

    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function handleViewportChange() {
      computePlacement();
    }

    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("resize", handleViewportChange);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("resize", handleViewportChange);
    };
  }, [open]);

  return (
    <div ref={containerRef} className={`relative min-w-0 ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (!open) computePlacement();
          setOpen((v) => !v);
        }}
        className={`flex min-h-10 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 text-left text-xs text-fg transition-colors hover:border-primary/50 disabled:bg-locked-bg disabled:opacity-60 ${triggerClassName}`}
      >
        <span className="truncate">{selected?.label ?? ""}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-fg-muted transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open &&
        menuBox &&
        typeof document !== "undefined" &&
        createPortal(
          <ul
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              left: `${menuBox.left}px`,
              width: `${menuBox.width}px`,
              maxHeight: `${menuBox.maxHeight}px`,
              ...(menuBox.top !== undefined ? { top: `${menuBox.top}px` } : {}),
              ...(menuBox.bottom !== undefined ? { bottom: `${menuBox.bottom}px` } : {}),
            }}
            className="fixed z-50 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface p-1 shadow-xl ring-1 ring-black/5"
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <li key={opt.value} role="option" aria-selected={active}>
                  <button
                    type="button"
                    disabled={opt.disabled}
                    onClick={() => {
                      if (opt.disabled) return;
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`flex min-h-9 w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      active ? "bg-tint font-semibold text-tint-text" : "text-fg hover:bg-bg"
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                  </button>
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </div>
  );
}
