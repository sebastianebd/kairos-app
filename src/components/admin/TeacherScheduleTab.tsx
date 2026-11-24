"use client";

import { AlertTriangle, CalendarClock, CalendarDays, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { CompactSelect } from "@/components/ui/CompactSelect";
import { DatePicker } from "@/components/ui/DatePicker";
import { addCalendarDays, currentWeekSundayInSantiago, formatSantiagoDate, isSundayYmd } from "@/lib/timezone";
import {
  hasUnitSchedule,
  type AdminUnitItem,
  type AssignedTeacherOption,
  type ScheduleSlotDraft,
  type SpecialSundayDraft,
  type SpecialSundayMode,
} from "./types";

type TimelineCard =
  | { kind: "LESSON"; sundayDate: string; slotIdx: number; slot: ScheduleSlotDraft; classNumber: number }
  | { kind: "SPECIAL"; sundayDate: string; specialIdx: number; special: SpecialSundayDraft; classNumber: number | null };

export function TeacherScheduleTab({
  unit,
  slots,
  specialSundays,
  teachers,
  invalidLessonIds,
  invalidSpecialKeys,
  busy,
  onChangeSlot,
  onChangeSpecialSunday,
  onAddSpecialSunday,
  onRemoveSpecialSunday,
  onApplyConsecutiveSundays,
  onShiftSchedule,
}: {
  unit: AdminUnitItem;
  slots: ScheduleSlotDraft[];
  specialSundays: SpecialSundayDraft[];
  teachers: AssignedTeacherOption[];
  invalidLessonIds?: Set<string>;
  invalidSpecialKeys?: Set<string>;
  busy: boolean;
  onChangeSlot: (slotIdx: number, patch: Partial<ScheduleSlotDraft>) => void;
  onChangeSpecialSunday: (specialIdx: number, patch: Partial<SpecialSundayDraft>) => void;
  onAddSpecialSunday: () => void;
  onRemoveSpecialSunday: (specialIdx: number) => void;
  onApplyConsecutiveSundays: (startSundayYmd: string) => void;
  onShiftSchedule: (direction: "postpone" | "unpostpone", fromLessonNumber?: number) => Promise<void>;
}) {
  const defaultSunday = useMemo(() => {
    const firstAssigned = slots.find((s) => isSundayYmd(s.sundayDate))?.sundayDate;
    return firstAssigned ?? addCalendarDays(currentWeekSundayInSantiago(), 7);
  }, [slots]);

  const [startSunday, setStartSunday] = useState(defaultSunday);
  const [shiftFromLesson, setShiftFromLesson] = useState<string>("");

  const isFinished = unit.status === "FINISHED";
  const count = unit.lessons.length;

  const pendingLessons = useMemo(
    () => unit.lessons.filter((l) => l.scheduleStatus === "SCHEDULED" && !l.pushSent),
    [unit.lessons],
  );

  const showConsecutiveHelper = unit.status === "DRAFT" && !hasUnitSchedule(unit);
  const activeTeacherIdSet = useMemo(() => new Set(teachers.map((t) => t.id)), [teachers]);
  const maxLessonSunday = useMemo(
    () => slots.reduce((max, s) => (s.sundayDate && s.sundayDate > max ? s.sundayDate : max), ""),
    [slots],
  );

  const timelineCards = useMemo<TimelineCard[]>(() => {
    const merged: (
      | { kind: "LESSON"; sundayDate: string; order: number; slotIdx: number; slot: ScheduleSlotDraft }
      | { kind: "SPECIAL"; sundayDate: string; order: number; specialIdx: number; special: SpecialSundayDraft }
    )[] = [
      ...slots.map((slot, slotIdx) => ({
        kind: "LESSON" as const,
        sundayDate: slot.sundayDate,
        order: slotIdx,
        slotIdx,
        slot,
      })),
      ...specialSundays.map((special, specialIdx) => ({
        kind: "SPECIAL" as const,
        sundayDate: special.sundayDate,
        order: specialIdx,
        specialIdx,
        special,
      })),
    ];

    merged.sort((a, b) => {
      const da = a.sundayDate || "9999-99-99";
      const dbStr = b.sundayDate || "9999-99-99";
      if (da !== dbStr) return da.localeCompare(dbStr);
      if (a.kind !== b.kind) return a.kind === "LESSON" ? -1 : 1;
      return a.order - b.order;
    });

    let classSeq = 0;
    return merged.map((entry) => {
      if (entry.kind === "LESSON") {
        classSeq += 1;
        return {
          kind: "LESSON",
          sundayDate: entry.sundayDate,
          slotIdx: entry.slotIdx,
          slot: entry.slot,
          classNumber: classSeq,
        };
      }
      if (entry.special.mode === "FREE") {
        classSeq += 1;
        return {
          kind: "SPECIAL",
          sundayDate: entry.sundayDate,
          specialIdx: entry.specialIdx,
          special: entry.special,
          classNumber: classSeq,
        };
      }
      return {
        kind: "SPECIAL",
        sundayDate: entry.sundayDate,
        specialIdx: entry.specialIdx,
        special: entry.special,
        classNumber: null,
      };
    });
  }, [slots, specialSundays]);

  return (
    <div className="space-y-4">
      {showConsecutiveHelper && (
        <div className="rounded-2xl border border-border bg-bg p-3.5">
          <p className="text-xs font-bold text-fg">Domingos consecutivos ({count} clases)</p>
          <p className="mt-0.5 text-[11px] text-fg-muted">
            Elige el primer domingo para autocompletar las {count} fechas seguidas (luego puedes ajustar cualquier domingo si es feriado).
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <DatePicker
              ariaLabel="Primer domingo de la programación"
              sundaysOnly
              disabled={busy}
              value={startSunday}
              onChange={(val) => setStartSunday(val)}
              className="w-40"
              triggerClassName="min-h-10 bg-surface px-3 text-xs"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => onApplyConsecutiveSundays(startSunday)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-tint px-3.5 text-xs font-semibold text-tint-text hover:bg-tint-border/50 disabled:opacity-60"
            >
              <CalendarDays className="h-4 w-4" />
              Generar {count} domingos consecutivos
            </button>
          </div>
        </div>
      )}

      {unit.status === "ACTIVE" && (
        <div className="space-y-2 rounded-2xl border border-tint-border bg-tint p-3.5">
          <div className="flex items-start gap-2">
            <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-tint-text" />
            <div>
              <p className="text-xs font-bold text-tint-text">Correr rotativa por domingo libre o reemplazo (+7 días)</p>
              <p className="text-[11px] text-fg-muted">
                Corre las lecciones restantes +7 días y deja ese domingo marcado como N/A (puedes cambiarlo a Libre y asignar profesor).
              </p>
            </div>
          </div>
          <div className="space-y-2 sm:flex sm:items-center sm:gap-2 sm:space-y-0">
            <CompactSelect
              ariaLabel="Correr programación desde lección"
              disabled={busy}
              value={shiftFromLesson}
              onChange={setShiftFromLesson}
              className="w-full sm:flex-1"
              options={[
                { value: "", label: "Desde próxima pendiente (auto)" },
                ...(pendingLessons.length > 0 ? pendingLessons : unit.lessons).map((l) => ({
                  value: String(l.lessonNumber),
                  label: `Desde Lección N°${l.lessonNumber}${l.classSundayDate ? ` (${formatSantiagoDate(l.classSundayDate)})` : ""}`,
                })),
              ]}
            />
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void onShiftSchedule("postpone", shiftFromLesson ? Number(shiftFromLesson) : undefined)}
                className="min-h-10 flex-1 rounded-xl bg-primary px-3 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-60 sm:flex-none"
              >
                +7 días
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onShiftSchedule("unpostpone", shiftFromLesson ? Number(shiftFromLesson) : undefined)}
                className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-fg disabled:opacity-60 sm:flex-none"
              >
                <RotateCcw className="h-3.5 w-3.5" /> -7 días
              </button>
            </div>
          </div>
        </div>
      )}

      {teachers.length === 0 && (
        <div className="rounded-xl border border-tint-border bg-tint p-3 text-xs text-tint-text">
          Esta clase aún no tiene profesores asignados. Puedes editar la clase en <strong>Clases registradas</strong> para asignar profesores.
        </div>
      )}

      {!isFinished && teachers.length === 0 && (
        <div className="flex items-start gap-2 rounded-2xl border border-warning/30 bg-warning/10 p-3 text-xs text-fg">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <p>
            Esta clase no tiene profesores activos asignados. Puedes guardar el borrador, pero necesitarás vincular al
            menos un profesor en <strong>Clases</strong> antes de publicar.
          </p>
        </div>
      )}

      <div className="space-y-2.5">
        {timelineCards.map((card) => {
          if (card.kind === "SPECIAL") {
            const sp = card.special;
            const isFree = sp.mode === "FREE";
            const isTrailing = Boolean(maxLessonSunday && sp.sundayDate > maxLessonSunday);
            const hasInvalid = Boolean(invalidSpecialKeys?.has(sp.clientKey));
            const staleFreeTeacher = Boolean(
              isFree && sp.assignedTeacherId && !activeTeacherIdSet.has(sp.assignedTeacherId),
            );
            return (
              <div
                key={`special-${sp.clientKey}`}
                className={`rounded-2xl border p-3.5 ${
                  hasInvalid
                    ? "border-danger/60 bg-danger-bg/20 ring-1 ring-danger/20"
                    : isFree
                      ? "border-tint-border bg-tint/40"
                      : "border-dashed border-border bg-bg/70"
                }`}
              >
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className={`text-xs font-bold ${isFree ? "text-primary" : "text-fg-muted"}`}>
                    {isFree ? `Clase ${card.classNumber}` : "Domingo sin clase"}
                  </span>
                  {(isFree || (!isFinished && isTrailing)) && (
                    <div className="flex items-center gap-1.5">
                      {isFree && (
                        <span className="rounded-full border border-tint-border bg-tint px-2 py-0.5 text-[11px] font-semibold text-tint-text">
                          Clase libre
                        </span>
                      )}
                      {!isFinished && isTrailing && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onRemoveSpecialSunday(card.specialIdx)}
                          aria-label="Quitar domingo especial"
                          className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-border bg-surface px-2 text-[11px] font-semibold text-fg-muted hover:border-danger/40 hover:text-danger disabled:opacity-60"
                        >
                          <Trash2 className="h-3 w-3" /> Quitar
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div className="min-w-0">
                    <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Domingo</label>
                    <DatePicker
                      ariaLabel="Domingo especial"
                      sundaysOnly
                      disabled={isFinished || busy}
                      value={sp.sundayDate}
                      onChange={(val) => onChangeSpecialSunday(card.specialIdx, { sundayDate: val })}
                      className="w-full"
                      triggerClassName="min-h-10 bg-surface px-2.5 text-xs"
                    />
                  </div>

                  <div className="min-w-0">
                    <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Lección</label>
                    <CompactSelect
                      ariaLabel="Tipo de domingo especial"
                      disabled={isFinished || busy}
                      value={sp.mode}
                      onChange={(val) =>
                        onChangeSpecialSunday(card.specialIdx, { mode: val as SpecialSundayMode })
                      }
                      className="w-full"
                      triggerClassName="min-h-10 bg-surface px-2.5 text-xs"
                      options={[
                        { value: "NA", label: "N/A (Sin clase)" },
                        { value: "FREE", label: "Clase libre" },
                      ]}
                    />
                  </div>

                  <div className="min-w-0">
                    <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Profesor a cargo</label>
                    <CompactSelect
                      ariaLabel="Profesor para domingo especial"
                      disabled={isFinished || busy || !isFree}
                      value={isFree ? sp.assignedTeacherId : ""}
                      onChange={(val) => onChangeSpecialSunday(card.specialIdx, { assignedTeacherId: val })}
                      className="w-full"
                      triggerClassName="min-h-10 bg-surface px-2.5 text-xs"
                      options={[
                        { value: "", label: "Sin asignar" },
                        ...(staleFreeTeacher
                          ? [{ value: sp.assignedTeacherId, label: "Profesor inactivo/removido (reasignar)" }]
                          : []),
                        ...(isFree ? teachers.map((t) => ({ value: t.id, label: t.fullName })) : []),
                      ]}
                    />
                  </div>
                </div>

                {isFree && (
                  <div className="mt-2.5">
                    <input
                      type="text"
                      maxLength={100}
                      disabled={isFinished || busy}
                      value={sp.note}
                      onChange={(e) => onChangeSpecialSunday(card.specialIdx, { note: e.target.value })}
                      placeholder="Motivo o tema opcional (ej. Culto misionero, Repaso)"
                      className="min-h-9 w-full rounded-xl border border-border bg-surface px-3 text-xs text-fg disabled:bg-locked-bg"
                    />
                  </div>
                )}
              </div>
            );
          }

          const { slot, slotIdx, classNumber } = card;
          const hasInvalid = Boolean(invalidLessonIds?.has(slot.lessonId));
          const staleTeacher = Boolean(slot.assignedTeacherId && !activeTeacherIdSet.has(slot.assignedTeacherId));
          return (
            <div
              key={`lesson-${slot.lessonId}`}
              className={`rounded-2xl border p-3.5 ${
                hasInvalid ? "border-danger/60 bg-danger-bg/20 ring-1 ring-danger/20" : "border-border bg-bg"
              }`}
            >
              <div className="mb-2.5">
                <span className="text-xs font-bold text-primary">Clase {classNumber}</span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="min-w-0">
                  <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Domingo</label>
                  <DatePicker
                    ariaLabel={`Domingo clase ${classNumber}`}
                    sundaysOnly
                    disabled={isFinished || busy}
                    value={slot.sundayDate}
                    onChange={(val) => onChangeSlot(slotIdx, { sundayDate: val })}
                    className="w-full"
                    triggerClassName="min-h-10 bg-surface px-2.5 text-xs"
                  />
                </div>

                <div className="min-w-0">
                  <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Lección</label>
                  <CompactSelect
                    ariaLabel={`Lección clase ${classNumber}`}
                    disabled={isFinished || busy}
                    value={slot.lessonId}
                    onChange={(val) => onChangeSlot(slotIdx, { lessonId: val })}
                    className="w-full"
                    triggerClassName="min-h-10 bg-surface px-2.5 text-xs"
                    options={unit.lessons.map((opt) => ({
                      value: opt.id,
                      label: `L${opt.lessonNumber}. ${opt.title ?? `Lección ${opt.lessonNumber}`}`,
                    }))}
                  />
                </div>

                <div className="min-w-0">
                  <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Profesor a cargo</label>
                  <CompactSelect
                    ariaLabel={`Profesor clase ${classNumber}`}
                    disabled={isFinished || busy}
                    value={slot.assignedTeacherId}
                    onChange={(val) => onChangeSlot(slotIdx, { assignedTeacherId: val })}
                    className="w-full"
                    triggerClassName="min-h-10 bg-surface px-2.5 text-xs"
                    options={[
                      { value: "", label: "Sin asignar" },
                      ...(staleTeacher
                        ? [{ value: slot.assignedTeacherId, label: "Profesor inactivo/removido (reasignar)" }]
                        : []),
                      ...teachers.map((t) => ({ value: t.id, label: t.fullName })),
                    ]}
                  />
                </div>
              </div>
            </div>
          );
        })}

        {!isFinished && (
          <button
            type="button"
            disabled={busy}
            onClick={onAddSpecialSunday}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border bg-bg px-3 text-xs font-semibold text-fg-muted hover:border-primary/50 hover:text-primary disabled:opacity-60"
          >
            <Plus className="h-4 w-4" /> Agregar domingo N/A o Libre
          </button>
        )}
      </div>
    </div>
  );
}
