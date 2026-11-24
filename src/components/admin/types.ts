import type { Role } from "@/lib/roles";

export type TeacherRef = { id: string; teacherId?: string; fullName: string; rut: string; status: string };

export type AdminClassItem = {
  id: string;
  name: string;
  ageRange: string | null;
  status: string;
  activeStudentsCount: number;
  teachers: TeacherRef[];
};

export type TeacherOption = { id: string; fullName: string; roles: Role[]; status: string };

export type AssignedTeacherOption = { id: string; fullName: string; roles: Role[] };

export type AdminLessonItem = {
  id: string;
  unitId: string;
  lessonNumber: number;
  title: string | null;
  biblePassage: string | null;
  sourceText: string | null;
  parentSummary: string[] | null;
  reinforcementQuestions: string[] | null;
  classSundayDate: string | null;
  unlockAt: string | null;
  assignedTeacherId: string | null;
  assignedTeacherName: string | null;
  scheduleStatus: "SCHEDULED" | "PAUSED" | "FORCE_UNLOCKED" | "FORCE_LOCKED";
  pushSent: boolean;
};

export type SpecialSundayMode = "NA" | "FREE";

export type AdminSpecialSundayItem = {
  id: string;
  unitId: string;
  sundayDate: string;
  mode: SpecialSundayMode;
  assignedTeacherId: string | null;
  assignedTeacherName: string | null;
  note: string | null;
};

export type UnitStatus = "DRAFT" | "ACTIVE" | "FINISHED";

export type AdminUnitItem = {
  id: string;
  classId: string;
  className: string;
  orderNumber: number;
  title: string;
  pdfStorageKey: string | null;
  status: UnitStatus;
  createdAt: string;
  lessons: AdminLessonItem[];
  specialSundays?: AdminSpecialSundayItem[];
};

export type AdminUnitSummaryItem = {
  id: string;
  classId: string;
  className: string;
  orderNumber: number;
  title: string;
  pdfStorageKey: string | null;
  status: UnitStatus;
  createdAt: string;
  lessonCount: number;
  hasSchedule: boolean;
  firstSundayDate: string | null;
  lastSundayDate: string | null;
};

export type ScheduleSlotDraft = {
  sundayDate: string;
  lessonId: string;
  assignedTeacherId: string;
};

export type LessonEditorDraft = {
  title: string;
  biblePassage: string;
  sourceText: string;
  parentSummary: string;
  reinforcementQuestions: string;
};

export function buildLessonEditorDraft(lesson: AdminLessonItem): LessonEditorDraft {
  return {
    title: lesson.title ?? "",
    biblePassage: lesson.biblePassage ?? "",
    sourceText: lesson.sourceText ?? "",
    parentSummary: (lesson.parentSummary ?? []).join("\n\n"),
    reinforcementQuestions: (lesson.reinforcementQuestions ?? []).join("\n"),
  };
}

export function parseLessonDraftArrays(draft: LessonEditorDraft): {
  parentSummary: string[];
  reinforcementQuestions: string[];
} {
  return {
    parentSummary: draft.parentSummary
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean),
    reinforcementQuestions: draft.reinforcementQuestions
      .split("\n")
      .map((q) => q.trim())
      .filter(Boolean),
  };
}

export type SpecialSundayDraft = {
  clientKey: string;
  id?: string;
  sundayDate: string;
  mode: SpecialSundayMode;
  assignedTeacherId: string;
  note: string;
};

export const UNIT_STATUS_BADGE: Record<UnitStatus, { label: string; cls: string }> = {
  DRAFT: { label: "Borrador", cls: "bg-tint text-warning border border-tint-border" },
  ACTIVE: { label: "Publicada", cls: "bg-success-bg text-success" },
  FINISHED: { label: "Finalizada", cls: "bg-locked-bg text-locked" },
};

export function hasUnitSchedule(unit: Pick<AdminUnitSummaryItem, "hasSchedule"> | Pick<AdminUnitItem, "lessons">): boolean {
  if ("hasSchedule" in unit) return unit.hasSchedule;
  return unit.lessons.some((l) => Boolean(l.classSundayDate));
}

export function getUnitDisplayBadge(
  unit: Pick<AdminUnitSummaryItem, "status" | "hasSchedule"> | Pick<AdminUnitItem, "status" | "lessons">,
): { label: string; cls: string } {
  if (unit.status === "DRAFT") {
    return hasUnitSchedule(unit)
      ? { label: "Borrador guardado", cls: "bg-tint text-warning border border-tint-border" }
      : { label: "Sin programar", cls: "bg-surface text-fg-muted border border-border" };
  }
  return UNIT_STATUS_BADGE[unit.status];
}

const MONTHS_ES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

function parseYmdParts(ymd: string): { year: string; monthLabel: string } | null {
  const m = ymd.match(/^(\d{4})-(\d{2})-\d{2}/);
  if (!m) return null;
  const idx = Number(m[2]) - 1;
  return { year: m[1], monthLabel: MONTHS_ES[idx] ?? m[2] };
}

export function getUnitPeriodYear(unit: {
  lastSundayDate?: string | null;
  firstSundayDate?: string | null;
  createdAt: string;
}): string {
  const ref = unit.lastSundayDate ?? unit.firstSundayDate ?? unit.createdAt;
  return ref.slice(0, 4);
}

/** Formato determinista de período para distinguir unidades entre años (ej. "Nov 2026 – Feb 2027" o "2026"). */
export function formatUnitPeriodLabel(unit: {
  firstSundayDate: string | null;
  lastSundayDate: string | null;
  createdAt: string;
}): string {
  const start = unit.firstSundayDate ? parseYmdParts(unit.firstSundayDate) : null;
  const end = unit.lastSundayDate ? parseYmdParts(unit.lastSundayDate) : null;
  if (start && end) {
    if (start.year === end.year) {
      return start.monthLabel === end.monthLabel
        ? `${start.monthLabel} ${start.year}`
        : `${start.monthLabel}–${end.monthLabel} ${start.year}`;
    }
    return `${start.monthLabel} ${start.year} – ${end.monthLabel} ${end.year}`;
  }
  return unit.createdAt.slice(0, 4);
}

export function buildScheduleSlotsFromUnit(unit: AdminUnitItem | null): ScheduleSlotDraft[] {
  if (!unit) return [];
  const sorted = [...unit.lessons].sort((a, b) => {
    const da = a.classSundayDate ?? "9999-99-99";
    const dbStr = b.classSundayDate ?? "9999-99-99";
    if (da !== dbStr) return da.localeCompare(dbStr);
    return a.lessonNumber - b.lessonNumber;
  });
  return sorted.map((l) => ({
    sundayDate: l.classSundayDate ?? "",
    lessonId: l.id,
    assignedTeacherId: l.assignedTeacherId ?? "",
  }));
}

export function buildSpecialSundaysFromUnit(unit: AdminUnitItem | null): SpecialSundayDraft[] {
  if (!unit || !unit.specialSundays) return [];
  return [...unit.specialSundays]
    .sort((a, b) => a.sundayDate.localeCompare(b.sundayDate))
    .map((sp) => ({
      clientKey: sp.id,
      id: sp.id,
      sundayDate: sp.sundayDate,
      mode: sp.mode,
      assignedTeacherId: sp.mode === "NA" ? "" : sp.assignedTeacherId ?? "",
      note: sp.note ?? "",
    }));
}
