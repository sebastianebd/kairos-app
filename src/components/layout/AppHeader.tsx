"use client";

import { Check, Menu, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MODE_MENU_LABELS, ROLE_DISPLAY_LABELS } from "@/lib/role-labels";
import { modeHomePath, type Role } from "@/lib/roles";

export function AppHeader({ activeMode, roles }: { activeMode: Role; roles: Role[] }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const hasMultipleRoles = roles.length > 1;

  useEffect(() => {
    if (!menuOpen) return;
    function handleOutside(event: MouseEvent) {
      if (menuWrapRef.current && !menuWrapRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [menuOpen]);

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-2 px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icons/logo-acym.png"
            alt="Logo ACyM"
            className="h-8 w-8 shrink-0 object-contain"
          />
          <span className="truncate text-sm font-bold text-fg sm:text-base">Escuela Dominical 5ta ACyM</span>
        </div>

        <div ref={menuWrapRef} className="relative flex shrink-0 items-center gap-2">
          <span className="rounded-full bg-tint px-2.5 py-1 text-xs font-semibold text-tint-text">
            {ROLE_DISPLAY_LABELS[activeMode]}
          </span>

          {hasMultipleRoles && (
            <>
              <button
                type="button"
                aria-label="Cambiar modo"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((prev) => !prev)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface text-fg transition-colors hover:border-primary/50 hover:bg-tint/60"
              >
                {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  aria-label="Seleccionar modo de vista"
                  className="absolute top-12 right-0 z-40 w-60 rounded-2xl border border-border bg-surface p-1.5 shadow-lg"
                >
                  <p className="px-3 py-1.5 text-[11px] font-semibold tracking-wide text-fg-muted uppercase">
                    Cambiar modo
                  </p>
                  <div className="space-y-1">
                    {roles.map((mode) => {
                      const isCurrent = mode === activeMode;
                      return (
                        <Link
                          key={mode}
                          role="menuitem"
                          href={modeHomePath(mode)}
                          onClick={() => setMenuOpen(false)}
                          className={`flex min-h-11 items-center justify-between rounded-xl px-3 text-sm font-semibold transition-colors ${
                            isCurrent
                              ? "bg-tint text-tint-text"
                              : "text-fg hover:bg-bg"
                          }`}
                        >
                          <span>{MODE_MENU_LABELS[mode]}</span>
                          {isCurrent && <Check className="h-4 w-4 text-primary" />}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </header>
  );
}
