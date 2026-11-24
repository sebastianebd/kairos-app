"use client";

import { Check, ChevronLeft, ChevronRight, MessageSquare, X } from "lucide-react";
import { useMemo, useState } from "react";
import { formatSantiagoDate, isSundayYmd, todayInSantiago } from "@/lib/timezone";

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

const WEEKDAYS_ES = ["Lu", "Ma", "Mi", "Ju", "Vi", "Sá", "Do"];

type StudentAttendanceRecord = {
  attendanceDate: string;
  isPresent: boolean;
  observation: string | null;
};

type DayCell = {
  ymd: string;
  day: number;
  inMonth: boolean;
};

function parseYearMonth(ymd: string): { year: number; month: number } {
  const [y, m] = ymd.split("-").map(Number);
  return { year: y, month: m - 1 };
}

function toYmd(year: number, monthIndex: number, day: number): string {
  return new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);
}

function buildMonthGrid(year: number, monthIndex: number): DayCell[] {
  const firstDow = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const mondayOffset = (firstDow + 6) % 7;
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

export function StudentAttendanceCalendar({
  records,
  maxYmd,
}: {
  records: StudentAttendanceRecord[];
  maxYmd: string;
}) {
  const maxMonth = useMemo(() => parseYearMonth(maxYmd), [maxYmd]);
  const todayYmd = useMemo(() => todayInSantiago(), []);

  const [viewYear, setViewYear] = useState(maxMonth.year);
  const [viewMonth, setViewMonth] = useState(maxMonth.month);
  const [selectedYmd, setSelectedYmd] = useState<string | null>(null);

  const recordByDate = useMemo(() => {
    const map = new Map<string, StudentAttendanceRecord>();
    for (const r of records) {
      map.set(r.attendanceDate, r);
    }
    return map;
  }, [records]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const isAtMaxMonth = viewYear > maxMonth.year || (viewYear === maxMonth.year && viewMonth >= maxMonth.month);

  function shiftMonth(delta: number) {
    if (delta > 0 && isAtMaxMonth) return;
    const dt = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    const nextY = dt.getUTCFullYear();
    const nextM = dt.getUTCMonth();
    if (nextY > maxMonth.year || (nextY === maxMonth.year && nextM > maxMonth.month)) return;
    setViewYear(nextY);
    setViewMonth(nextM);
    setSelectedYmd(null);
  }

  const monthStats = useMemo(() => {
    let present = 0;
    let absent = 0;
    for (const cell of cells) {
      if (!cell.inMonth) continue;
      const rec = recordByDate.get(cell.ymd);
      if (!rec) continue;
      if (rec.isPresent) present += 1;
      else absent += 1;
    }
    return { present, absent };
  }, [cells, recordByDate]);

  const selectedRecord = selectedYmd ? recordByDate.get(selectedYmd) ?? null : null;

  return (
    <div className="rounded-2xl border border-border bg-bg p-3.5 sm:p-4">
      {/* Header mes + flechas */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label="Mes anterior"
          onClick={() => shiftMonth(-1)}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-fg-muted transition-colors hover:border-primary/40 hover:text-fg"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <p className="text-sm font-bold text-fg">
          {MONTHS_ES[viewMonth]} {viewYear}
        </p>

        <button
          type="button"
          aria-label="Mes siguiente"
          disabled={isAtMaxMonth}
          onClick={() => shiftMonth(1)}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-fg-muted transition-colors hover:border-primary/40 hover:text-fg disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-border disabled:hover:text-fg-muted"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {/* Días de la semana */}
      <div className="mt-3 grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS_ES.map((wd, idx) => (
          <span
            key={wd}
            className={`py-1 text-[11px] font-bold ${idx === 6 ? "text-primary" : "text-fg-muted"}`}
          >
            {wd}
          </span>
        ))}
      </div>

      {/* Grilla de días */}
      <div className="mt-1 grid grid-cols-7 gap-1.5">
        {cells.map((cell) => {
          const rec = cell.inMonth ? recordByDate.get(cell.ymd) : undefined;
          const isToday = cell.inMonth && cell.ymd === todayYmd;
          const isSunday = isSundayYmd(cell.ymd);
          const isSelected = Boolean(rec && selectedYmd === cell.ymd);
          const hasNote = Boolean(rec?.observation?.trim());

          const baseCls =
            "relative flex min-h-[54px] flex-col items-center justify-start gap-1 rounded-xl border px-1 py-1.5 transition-colors ";

          let toneCls: string;
          if (!cell.inMonth) {
            toneCls = "border-transparent bg-transparent text-fg-muted/25";
          } else if (rec?.isPresent === true) {
            toneCls = isSelected
              ? "border-success bg-success-bg text-fg ring-2 ring-success/40"
              : "border-success/35 bg-success-bg/70 text-fg hover:border-success/60";
          } else if (rec?.isPresent === false) {
            toneCls = isSelected
              ? "border-danger bg-danger-bg text-fg ring-2 ring-danger/40"
              : "border-danger/35 bg-danger-bg/70 text-fg hover:border-danger/60";
          } else if (isToday) {
            toneCls = "border-primary/45 bg-surface text-primary";
          } else if (isSunday) {
            toneCls = "border-border/70 bg-surface/80 text-fg-muted";
          } else {
            toneCls = "border-transparent bg-surface/40 text-fg-muted/60";
          }

          const content = (
            <>
              <span
                className={`text-xs leading-none tabular-nums ${
                  rec || isToday ? "font-bold" : "font-medium"
                }`}
              >
                {cell.day}
              </span>

              {rec ? (
                <span
                  aria-label={rec.isPresent ? "Presente" : "Ausente"}
                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-white ${
                    rec.isPresent ? "bg-success" : "bg-danger"
                  }`}
                >
                  {rec.isPresent ? (
                    <Check className="h-3 w-3 stroke-[3]" />
                  ) : (
                    <X className="h-3 w-3 stroke-[3]" />
                  )}
                </span>
              ) : (
                <span className="h-5 w-5" aria-hidden="true" />
              )}

              {hasNote && (
                <span
                  className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-primary"
                  aria-hidden="true"
                />
              )}
            </>
          );

          if (rec) {
            return (
              <button
                key={cell.ymd}
                type="button"
                aria-label={`${formatSantiagoDate(cell.ymd)}: ${rec.isPresent ? "Presente" : "Ausente"}`}
                aria-pressed={isSelected}
                onClick={() => setSelectedYmd((prev) => (prev === cell.ymd ? null : cell.ymd))}
                className={`${baseCls}${toneCls} cursor-pointer`}
              >
                {content}
              </button>
            );
          }

          return (
            <div key={cell.ymd} className={`${baseCls}${toneCls}`}>
              {content}
            </div>
          );
        })}
      </div>

      {/* Detalle del día tocado (si el usuario toca un día con registro) */}
      {selectedRecord && (
        <div className="mt-3 flex items-start justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 text-xs">
          <div className="min-w-0 flex-1">
            <p className="font-bold tabular-nums text-fg">
              Domingo {formatSantiagoDate(selectedRecord.attendanceDate)}
            </p>
            {selectedRecord.observation?.trim() ? (
              <p className="mt-1 flex items-start gap-1.5 text-fg-muted">
                <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                <span>{selectedRecord.observation}</span>
              </p>
            ) : (
              <p className="mt-0.5 text-fg-muted">Sin observación registrada.</p>
            )}
          </div>
          <span
            className={`shrink-0 rounded-full px-2.5 py-0.5 font-bold ${
              selectedRecord.isPresent ? "bg-success-bg text-success" : "bg-danger-bg text-danger"
            }`}
          >
            {selectedRecord.isPresent ? "Presente" : "Ausente"}
          </span>
        </div>
      )}

      {/* Leyenda y resumen del mes */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-fg-muted">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-success text-white">
              <Check className="h-2.5 w-2.5 stroke-[3]" />
            </span>
            Presente
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-danger text-white">
              <X className="h-2.5 w-2.5 stroke-[3]" />
            </span>
            Ausente
          </span>
        </div>

        <span className="font-semibold tabular-nums">
          {monthStats.present + monthStats.absent > 0
            ? `${monthStats.present} pres. · ${monthStats.absent} aus.`
            : "Sin registros en este mes"}
        </span>
      </div>
    </div>
  );
}
