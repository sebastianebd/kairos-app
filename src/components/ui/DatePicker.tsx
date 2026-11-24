"use client";

import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  currentWeekSundayInSantiago,
  formatSantiagoDate,
  isSundayYmd,
  todayInSantiago,
} from "@/lib/timezone";
import { lockBodyScroll } from "./body-scroll-lock";

const MONTHS_ES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const MONTHS_SHORT_ES = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Sep",
  "Oct",
  "Nov",
  "Dic",
];

const WEEKDAYS_ES = ["Lu", "Ma", "Mi", "Ju", "Vi", "Sá", "Do"];

const TOP_CLEARANCE_PX = 64;
const BOTTOM_CLEARANCE_PX = 65;
const POPOVER_WIDTH_PX = 312;
const POPOVER_EST_HEIGHT_PX = 348;

type PopoverBox = {
  left: number;
  top?: number;
  bottom?: number;
};

type DayCell = {
  ymd: string;
  day: number;
  inMonth: boolean;
};

function isValidYmd(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function parseYmd(ymd: string): { year: number; month: number; day: number } {
  const [y, m, d] = ymd.split("-").map(Number);
  return { year: y, month: m - 1, day: d };
}

function toYmd(year: number, monthIndex: number, day: number): string {
  const dt = new Date(Date.UTC(year, monthIndex, day));
  return dt.toISOString().slice(0, 10);
}

function buildCalendarGrid(year: number, monthIndex: number): DayCell[] {
  const firstDow = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay(); // 0=Sun..6=Sat
  const mondayOffset = (firstDow + 6) % 7; // 0=Mon..6=Sun
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const prevMonthDays = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();

  const cells: DayCell[] = [];
  for (let i = mondayOffset - 1; i >= 0; i--) {
    const d = prevMonthDays - i;
    cells.push({ ymd: toYmd(year, monthIndex - 1, d), day: d, inMonth: false });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ ymd: toYmd(year, monthIndex, d), day: d, inMonth: true });
  }
  const remaining = (7 - (cells.length % 7)) % 7;
  for (let d = 1; d <= remaining; d++) {
    cells.push({ ymd: toYmd(year, monthIndex + 1, d), day: d, inMonth: false });
  }
  return cells;
}

export function DatePicker({
  id,
  ariaLabel,
  value,
  onChange,
  min,
  max,
  sundaysOnly = false,
  clearable = false,
  disabled = false,
  placeholder = "Seleccionar fecha",
  className = "",
  triggerClassName = "",
}: {
  id?: string;
  ariaLabel?: string;
  value: string;
  onChange: (ymd: string) => void;
  min?: string;
  max?: string;
  sundaysOnly?: boolean;
  clearable?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  triggerClassName?: string;
}) {
  const todayYmd = useMemo(() => todayInSantiago(), []);
  const latestSundayYmd = useMemo(() => currentWeekSundayInSantiago(), []);

  const [open, setOpen] = useState(false);
  const [pickerView, setPickerView] = useState<"days" | "months">("days");
  const [popoverBox, setPopoverBox] = useState<PopoverBox | null>(null);
  const [isDesktop, setIsDesktop] = useState(false);

  const initialRefYmd = isValidYmd(value) ? value : max && isValidYmd(max) && max < todayYmd ? max : todayYmd;
  const initialParsed = parseYmd(initialRefYmd);
  const [viewYear, setViewYear] = useState(initialParsed.year);
  const [viewMonth, setViewMonth] = useState(initialParsed.month);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  function computePlacement() {
    const desktop = window.innerWidth >= 640;
    setIsDesktop(desktop);
    if (!desktop) {
      setPopoverBox(null);
      return;
    }
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = Math.max(0, window.innerHeight - BOTTOM_CLEARANCE_PX - rect.bottom - 6);
    const spaceAbove = Math.max(0, rect.top - TOP_CLEARANCE_PX - 6);
    const openUp = spaceBelow < POPOVER_EST_HEIGHT_PX && spaceAbove > spaceBelow;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - POPOVER_WIDTH_PX - 8));

    setPopoverBox(
      openUp
        ? { left, bottom: window.innerHeight - rect.top + 6 }
        : { left, top: rect.bottom + 6 },
    );
  }

  function openPicker() {
    if (disabled) return;
    const refYmd = isValidYmd(value) ? value : max && isValidYmd(max) && max < todayYmd ? max : todayYmd;
    const parsed = parseYmd(refYmd);
    setViewYear(parsed.year);
    setViewMonth(parsed.month);
    setPickerView("days");
    computePlacement();
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    computePlacement();

    const unlockScroll = window.innerWidth < 640 ? lockBodyScroll() : undefined;

    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!panelRef.current || !panelRef.current.contains(target))
      ) {
        setOpen(false);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    }

    function handleViewportChange() {
      computePlacement();
    }

    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("resize", handleViewportChange);
    return () => {
      unlockScroll?.();
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("resize", handleViewportChange);
    };
  }, [open]);

  function isDateDisabled(ymd: string): boolean {
    if (min && isValidYmd(min) && ymd < min) return true;
    if (max && isValidYmd(max) && ymd > max) return true;
    if (sundaysOnly && !isSundayYmd(ymd)) return true;
    return false;
  }

  function handleSelectDay(ymd: string) {
    if (isDateDisabled(ymd)) return;
    onChange(ymd);
    setOpen(false);
  }

  function shiftMonth(delta: number) {
    const dt = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(dt.getUTCFullYear());
    setViewMonth(dt.getUTCMonth());
  }

  const cells = useMemo(() => buildCalendarGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const quickTargetYmd = sundaysOnly
    ? max && isValidYmd(max) && isSundayYmd(max) && max < latestSundayYmd
      ? max
      : latestSundayYmd
    : todayYmd;
  const quickTargetLabel = sundaysOnly ? "Último domingo" : "Hoy";
  const quickTargetDisabled = isDateDisabled(quickTargetYmd);

  const displayText = isValidYmd(value) ? formatSantiagoDate(value) : "";

  const calendarCard = (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal={!isDesktop}
      aria-label={ariaLabel ?? "Selector de fecha"}
      style={
        isDesktop && popoverBox
          ? {
              position: "fixed",
              left: popoverBox.left,
              width: POPOVER_WIDTH_PX,
              ...(popoverBox.top !== undefined ? { top: popoverBox.top } : {}),
              ...(popoverBox.bottom !== undefined ? { bottom: popoverBox.bottom } : {}),
            }
          : undefined
      }
      className={
        isDesktop
          ? "z-[55] rounded-2xl border border-border bg-surface p-3.5 shadow-xl ring-1 ring-black/5"
          : "w-full max-w-[340px] rounded-2xl border border-border bg-surface p-4 shadow-2xl ring-1 ring-black/10"
      }
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-1.5">
        <button
          type="button"
          aria-label={pickerView === "days" ? "Mes anterior" : "Año anterior"}
          onClick={() => (pickerView === "days" ? shiftMonth(-1) : setViewYear((y) => y - 1))}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-bg text-fg-muted transition-colors hover:border-primary/40 hover:text-fg"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => setPickerView((v) => (v === "days" ? "months" : "days"))}
          className="inline-flex min-h-9 flex-1 items-center justify-center gap-1 rounded-xl px-2 text-sm font-bold text-fg transition-colors hover:bg-tint hover:text-primary"
        >
          <span>
            {pickerView === "days" ? `${MONTHS_ES[viewMonth]} ${viewYear}` : `${viewYear}`}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 text-fg-muted transition-transform ${
              pickerView === "months" ? "rotate-180 text-primary" : ""
            }`}
          />
        </button>

        <button
          type="button"
          aria-label={pickerView === "days" ? "Mes siguiente" : "Año siguiente"}
          onClick={() => (pickerView === "days" ? shiftMonth(1) : setViewYear((y) => y + 1))}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-bg text-fg-muted transition-colors hover:border-primary/40 hover:text-fg"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {pickerView === "months" ? (
        <div className="mt-3 space-y-2.5">
          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS_SHORT_ES.map((label, idx) => {
              const isCurrent = idx === viewMonth;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setViewMonth(idx);
                    setPickerView("days");
                  }}
                  className={`min-h-10 rounded-xl text-xs font-semibold transition-colors ${
                    isCurrent
                      ? "bg-primary text-white shadow-xs"
                      : "border border-border/70 bg-bg text-fg hover:border-primary/40 hover:bg-tint hover:text-primary"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setViewYear((y) => y - 5)}
              className="min-h-8 rounded-lg border border-border bg-bg px-2.5 text-[11px] font-semibold tabular-nums text-fg-muted hover:text-fg"
            >
              −5 años
            </button>
            <span className="text-[11px] font-medium text-fg-muted">Elige mes y año</span>
            <button
              type="button"
              onClick={() => setViewYear((y) => y + 5)}
              className="min-h-8 rounded-lg border border-border bg-bg px-2.5 text-[11px] font-semibold tabular-nums text-fg-muted hover:text-fg"
            >
              +5 años
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Weekday headers */}
          <div className="mt-3 grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS_ES.map((wd, idx) => (
              <span
                key={wd}
                className={`py-1 text-[11px] font-bold ${
                  sundaysOnly && idx === 6 ? "text-primary" : "text-fg-muted"
                }`}
              >
                {wd}
              </span>
            ))}
          </div>

          {/* Days grid */}
          <div className="mt-1 grid grid-cols-7 gap-1">
            {cells.map((cell) => {
              const isSelected = isValidYmd(value) && cell.ymd === value;
              const isToday = cell.ymd === todayYmd;
              const dayDisabled = isDateDisabled(cell.ymd);
              const isSunday = isSundayYmd(cell.ymd);

              let cellCls =
                "inline-flex h-9 w-full items-center justify-center rounded-xl text-xs tabular-nums transition-colors ";
              if (isSelected) {
                cellCls += "bg-primary font-bold text-white shadow-xs";
              } else if (dayDisabled) {
                cellCls += "cursor-not-allowed text-fg-muted/30";
              } else if (!cell.inMonth) {
                cellCls += "text-fg-muted/45 hover:bg-tint hover:text-primary";
              } else if (isToday) {
                cellCls += "font-bold text-primary ring-1 ring-primary/50 hover:bg-tint";
              } else if (sundaysOnly && isSunday) {
                cellCls += "font-semibold text-fg hover:bg-tint hover:text-primary";
              } else {
                cellCls += "font-medium text-fg hover:bg-tint hover:text-primary";
              }

              return (
                <button
                  key={cell.ymd}
                  type="button"
                  disabled={dayDisabled}
                  aria-label={formatSantiagoDate(cell.ymd)}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectDay(cell.ymd)}
                  className={cellCls}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Footer */}
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5">
        <div className="flex items-center gap-1.5">
          {clearable && value && (
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className="inline-flex min-h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-fg-muted transition-colors hover:bg-bg hover:text-danger"
            >
              <X className="h-3.5 w-3.5" />
              Limpiar
            </button>
          )}
          {!isDesktop && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex min-h-9 items-center rounded-xl px-2.5 text-xs font-semibold text-fg-muted transition-colors hover:bg-bg hover:text-fg"
            >
              Cerrar
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={quickTargetDisabled}
          onClick={() => handleSelectDay(quickTargetYmd)}
          className="inline-flex min-h-9 items-center rounded-xl bg-tint px-3 text-xs font-semibold text-tint-text transition-colors hover:bg-tint-border/60 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {quickTargetLabel}
        </button>
      </div>
    </div>
  );

  return (
    <div ref={containerRef} className={`relative min-w-0 ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openPicker())}
        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-border bg-bg px-3 text-left text-sm font-medium tabular-nums text-fg outline-none transition-colors hover:border-primary/40 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:bg-locked-bg disabled:opacity-60 ${triggerClassName}`}
      >
        <span className={displayText ? "truncate text-fg" : "truncate text-fg-muted"}>
          {displayText || placeholder}
        </span>
        <Calendar className="h-4 w-4 shrink-0 text-fg-muted" />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          isDesktop ? (
            calendarCard
          ) : (
            <div
              className="fixed inset-0 z-[55] flex items-center justify-center bg-fg/35 p-4 backdrop-blur-[2px]"
              onClick={(e) => {
                if (e.target === e.currentTarget) setOpen(false);
              }}
            >
              {calendarCard}
            </div>
          ),
          document.body,
        )}
    </div>
  );
}
