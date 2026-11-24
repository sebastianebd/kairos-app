"use client";

import { CompactSelect } from "@/components/ui/CompactSelect";
import { ConfirmDialog, type ConfirmDialogVariant } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";

import { ArrowLeft, CheckCircle2, Download, FileUp, Loader2, Save, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addCalendarDays, currentWeekSundayInSantiago, isSundayYmd } from "@/lib/timezone";
import { adminUpdateLessonSchema, getUnitPublishReadinessIssues } from "@/lib/validators";
import { ParentContentTab } from "./ParentContentTab";
import { TeacherScheduleTab } from "./TeacherScheduleTab";
import { UploadMaterialModal } from "./UploadMaterialModal";
import {
  buildLessonEditorDraft,
  buildScheduleSlotsFromUnit,
  buildSpecialSundaysFromUnit,
  getUnitDisplayBadge,
  hasUnitSchedule,
  parseLessonDraftArrays,
  type AdminClassItem,
  type AdminLessonItem,
  type AdminUnitItem,
  type AdminUnitSummaryItem,
  type AssignedTeacherOption,
  type LessonEditorDraft,
  type ScheduleSlotDraft,
  type SpecialSundayDraft,
} from "./types";

type PendingUnitConfirm =
  | { kind: "publish" }
  | { kind: "finish" }
  | { kind: "delete" }
  | { kind: "shift"; direction: "postpone" | "unpostpone"; fromLessonNumber?: number }
  | {
      kind: "lessonStatus";
      lessonId: string;
      lessonNumber: number;
      scheduleStatus: AdminLessonItem["scheduleStatus"];
    };

const LESSON_VISIBILITY_DESCRIPTIONS: Record<AdminLessonItem["scheduleStatus"], string> = {
  SCHEDULED: "Volverá al desbloqueo automático programado para su lunes a las 00:01.",
  PAUSED: "Se pausará el desbloqueo automático hasta que vuelvas a activarla.",
  FORCE_UNLOCKED: "La lección quedará visible de inmediato para las familias sin esperar al lunes.",
  FORCE_LOCKED: "La lección quedará oculta manualmente para las familias.",
};

function getUnitConfirmDialogMeta(confirm: PendingUnitConfirm): {
  title: string;
  description: string;
  confirmLabel: string;
  variant: ConfirmDialogVariant;
} {
  if (confirm.kind === "publish") {
    return {
      title: "¿Publicar esta unidad?",
      description:
        "Pasará a estado activa: los profesores verán sus domingos asignados y las familias verán cada lección desde su lunes. Ya no podrás eliminar el borrador.",
      confirmLabel: "Sí, publicar",
      variant: "success",
    };
  }
  if (confirm.kind === "finish") {
    return {
      title: "¿Finalizar esta unidad?",
      description: "La unidad pasará al historial en modo solo lectura para profesores y familias.",
      confirmLabel: "Sí, finalizar",
      variant: "primary",
    };
  }
  if (confirm.kind === "delete") {
    return {
      title: "¿Eliminar borrador y su PDF?",
      description:
        "Esta acción no se puede deshacer: se eliminarán el borrador, sus lecciones extraídas y el archivo PDF asociado.",
      confirmLabel: "Sí, eliminar",
      variant: "danger",
    };
  }
  if (confirm.kind === "shift") {
    return confirm.direction === "postpone"
      ? {
          title: "¿Correr rotativa +7 días?",
          description: confirm.fromLessonNumber
            ? `Moverá la lección N°${confirm.fromLessonNumber} y las siguientes 1 domingo adelante, dejando el domingo liberado como N/A.`
            : "Moverá la próxima lección pendiente y las siguientes 1 domingo adelante, dejando ese domingo como N/A.",
          confirmLabel: "Sí, correr +7 días",
          variant: "primary",
        }
      : {
          title: "¿Revertir rotativa -7 días?",
          description: confirm.fromLessonNumber
            ? `Retrocederá 1 domingo desde la lección N°${confirm.fromLessonNumber} en adelante.`
            : "Retrocederá 1 domingo desde la próxima lección pendiente en adelante.",
          confirmLabel: "Sí, revertir -7 días",
          variant: "primary",
        };
  }
  return {
    title: `¿Cambiar visibilidad de la Lección ${confirm.lessonNumber}?`,
    description: LESSON_VISIBILITY_DESCRIPTIONS[confirm.scheduleStatus],
    confirmLabel: "Sí, aplicar cambio",
    variant: confirm.scheduleStatus === "FORCE_LOCKED" || confirm.scheduleStatus === "PAUSED" ? "danger" : "primary",
  };
}

function buildLessonDraftsMap(unit: AdminUnitItem | null): Record<string, LessonEditorDraft> {
  if (!unit) return {};
  const map: Record<string, LessonEditorDraft> = {};
  for (const l of unit.lessons) {
    map[l.id] = buildLessonEditorDraft(l);
  }
  return map;
}

function withDefaultSundays(slots: ScheduleSlotDraft[]): ScheduleSlotDraft[] {
  if (slots.length === 0) return slots;
  const hasAnyDate = slots.some((s) => Boolean(s.sundayDate));
  if (hasAnyDate) return slots;
  const firstSunday = addCalendarDays(currentWeekSundayInSantiago(), 7);
  return slots.map((s, idx) => ({
    ...s,
    sundayDate: addCalendarDays(firstSunday, idx * 7),
  }));
}

export function UnitScheduleWorkspace({
  unitSummaries: initialSummaries = [],
  initialUnit = null,
  initialClasses = [],
  initialTeachersByClass = {},
}: {
  unitSummaries?: AdminUnitSummaryItem[];
  initialUnit?: AdminUnitItem | null;
  initialClasses?: AdminClassItem[];
  initialTeachersByClass?: Record<string, AssignedTeacherOption[]>;
}) {
  const router = useRouter();
  const [summaries, setSummaries] = useState<AdminUnitSummaryItem[]>(() => initialSummaries ?? []);
  const [teachersByClass, setTeachersByClass] =
    useState<Record<string, AssignedTeacherOption[]>>(initialTeachersByClass);

  const isDirectUnitMode = Boolean(initialUnit);
  const [selectedClassId, setSelectedClassId] = useState<string>(() => initialUnit?.classId ?? "");
  const [selectedUnitId, setSelectedUnitId] = useState<string>(() => initialUnit?.id ?? "");
  const [selectedUnit, setSelectedUnit] = useState<AdminUnitItem | null>(initialUnit);
  const [loadingUnit, setLoadingUnit] = useState(false);

  const [tab, setTab] = useState<"teachers" | "parents">("teachers");
  const [slots, setSlots] = useState<ScheduleSlotDraft[]>(() => withDefaultSundays(buildScheduleSlotsFromUnit(initialUnit)));
  const [specialSundays, setSpecialSundays] = useState<SpecialSundayDraft[]>(() => buildSpecialSundaysFromUnit(initialUnit));
  const [lessonDrafts, setLessonDrafts] = useState<Record<string, LessonEditorDraft>>(() =>
    buildLessonDraftsMap(initialUnit),
  );
  const [dirtyLessonIds, setDirtyLessonIds] = useState<Set<string>>(() => new Set());
  const [showValidation, setShowValidation] = useState(false);
  const prevUnitIdRef = useRef<string | null>(initialUnit?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingUnitConfirm | null>(null);
  const toast = useToast();
  const [replaceModalOpen, setReplaceModalOpen] = useState(false);
  const setError = useCallback((msg: string | null) => {
    if (msg) toast.error(msg);
  }, [toast]);
  const setNotice = useCallback((msg: string | null) => {
    if (msg) toast.success(msg);
  }, [toast]);

  const unscheduledUnits = useMemo(
    () => summaries.filter((u) => u.status === "DRAFT" && !u.hasSchedule),
    [summaries],
  );
  const selectableUnits = useMemo(() => {
    if (isDirectUnitMode) return summaries;
    return selectedClassId ? unscheduledUnits.filter((u) => u.classId === selectedClassId) : unscheduledUnits;
  }, [isDirectUnitMode, summaries, unscheduledUnits, selectedClassId]);

  const activeClasses = initialClasses.filter((c) => c.status === "ACTIVE");

  useEffect(() => {
    setSlots(withDefaultSundays(buildScheduleSlotsFromUnit(selectedUnit)));
    setSpecialSundays(buildSpecialSundaysFromUnit(selectedUnit));

    const nextUnitId = selectedUnit?.id ?? null;
    if (prevUnitIdRef.current !== nextUnitId) {
      prevUnitIdRef.current = nextUnitId;
      setPendingConfirm(null);
      setLessonDrafts(buildLessonDraftsMap(selectedUnit));
      setDirtyLessonIds(new Set());
      setShowValidation(false);
      return;
    }

    if (selectedUnit) {
      setLessonDrafts((prev) => {
        const next: Record<string, LessonEditorDraft> = {};
        for (const l of selectedUnit.lessons) {
          next[l.id] = dirtyLessonIds.has(l.id) && prev[l.id] ? prev[l.id] : buildLessonEditorDraft(l);
        }
        return next;
      });
    }
  }, [selectedUnit, dirtyLessonIds]);

  async function fetchUnitDetail(unitId: string) {
    if (!unitId) {
      setSelectedUnit(null);
      return;
    }
    setLoadingUnit(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/units/${unitId}`);
      const body = (await res.json().catch(() => ({}))) as { item?: AdminUnitItem; error?: string };
      if (!res.ok || !body.item) {
        setError(body.error ?? "No se pudo cargar la unidad");
        return;
      }
      setSelectedUnit(body.item);
    } catch {
      setError("Error de conexión al cargar la unidad");
    } finally {
      setLoadingUnit(false);
    }
  }

  async function reloadCurrentAndSummaries(preferredId?: string) {
    const targetId = preferredId ?? selectedUnitId;
    const [sumRes, detailRes] = await Promise.all([
      fetch("/api/admin/units?view=summary"),
      targetId ? fetch(`/api/admin/units/${targetId}`) : Promise.resolve(null),
    ]);
    if (sumRes.ok) {
      const sumBody = (await sumRes.json()) as { items: AdminUnitSummaryItem[] };
      setSummaries(sumBody.items);
    }
    if (detailRes && detailRes.ok) {
      const detailBody = (await detailRes.json()) as { item?: AdminUnitItem };
      if (detailBody.item) setSelectedUnit(detailBody.item);
    }
  }

  function handleUnitLessonPatched(updatedLesson: AdminLessonItem) {
    setSelectedUnit((prev) =>
      prev && prev.id === updatedLesson.unitId
        ? { ...prev, lessons: prev.lessons.map((item) => (item.id === updatedLesson.id ? updatedLesson : item)) }
        : prev,
    );
    setLessonDrafts((prev) => ({
      ...prev,
      [updatedLesson.id]: buildLessonEditorDraft(updatedLesson),
    }));
  }

  function handleUpdateLessonDraft(lesson: AdminLessonItem, patch: Partial<LessonEditorDraft>) {
    setLessonDrafts((prev) => ({
      ...prev,
      [lesson.id]: { ...(prev[lesson.id] ?? buildLessonEditorDraft(lesson)), ...patch },
    }));
    setDirtyLessonIds((prev) => {
      const next = new Set(prev);
      next.add(lesson.id);
      return next;
    });
  }

  function handleMarkLessonClean(lessonId: string) {
    setDirtyLessonIds((prev) => {
      if (!prev.has(lessonId)) return prev;
      const next = new Set(prev);
      next.delete(lessonId);
      return next;
    });
  }

  function handleSlotChange(slotIdx: number, patch: Partial<ScheduleSlotDraft>) {
    setSlots((prev) => {
      const next = [...prev];
      if (patch.lessonId && patch.lessonId !== next[slotIdx].lessonId) {
        const existingIdx = next.findIndex((s) => s.lessonId === patch.lessonId);
        const prevLessonId = next[slotIdx].lessonId;
        if (existingIdx !== -1 && existingIdx !== slotIdx) {
          next[existingIdx] = { ...next[existingIdx], lessonId: prevLessonId };
        }
      }
      next[slotIdx] = { ...next[slotIdx], ...patch };
      return next;
    });
  }

  function handleSpecialSundayChange(specialIdx: number, patch: Partial<SpecialSundayDraft>) {
    setSpecialSundays((prev) =>
      prev.map((item, idx) => {
        if (idx !== specialIdx) return item;
        const next = { ...item, ...patch };
        if (next.mode === "NA") {
          next.assignedTeacherId = "";
          next.note = "";
        }
        return next;
      }),
    );
  }

  function handleAddSpecialSunday() {
    const usedDates = new Set([
      ...slots.map((s) => s.sundayDate).filter((d) => isSundayYmd(d)),
      ...specialSundays.map((sp) => sp.sundayDate).filter((d) => isSundayYmd(d)),
    ]);
    const sortedUsed = Array.from(usedDates).sort();
    let candidate =
      sortedUsed.length > 0
        ? addCalendarDays(sortedUsed[sortedUsed.length - 1], 7)
        : addCalendarDays(currentWeekSundayInSantiago(), 7);
    while (usedDates.has(candidate)) {
      candidate = addCalendarDays(candidate, 7);
    }
    const clientKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `sp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setSpecialSundays((prev) => [
      ...prev,
      {
        clientKey,
        sundayDate: candidate,
        mode: "NA",
        assignedTeacherId: "",
        note: "",
      },
    ]);
  }

  function handleRemoveSpecialSunday(specialIdx: number) {
    setSpecialSundays((prev) => prev.filter((_, idx) => idx !== specialIdx));
  }

  function handleApplyConsecutiveSundays(startSundayYmd: string) {
    setError(null);
    if (!startSundayYmd || !isSundayYmd(startSundayYmd)) {
      setError("La fecha inicial debe corresponder estrictamente a un domingo.");
      return;
    }
    const specialDateSet = new Set(specialSundays.map((sp) => sp.sundayDate).filter((d) => isSundayYmd(d)));
    setSlots((prev) => {
      let cursor = startSundayYmd;
      return prev.map((s) => {
        while (specialDateSet.has(cursor)) {
          cursor = addCalendarDays(cursor, 7);
        }
        const assignedDate = cursor;
        cursor = addCalendarDays(cursor, 7);
        return {
          ...s,
          sundayDate: assignedDate,
        };
      });
    });
    setNotice(`Se calcularon ${slots.length} domingos consecutivos. Presiona Guardar para confirmar.`);
  }

  const unitTeachers = useMemo(
    () => (selectedUnit ? (teachersByClass[selectedUnit.classId] ?? []) : []),
    [selectedUnit, teachersByClass],
  );

  const readinessIssues = useMemo(() => {
    if (!selectedUnit) return [];
    const slotByLessonId = new Map(slots.map((s) => [s.lessonId, s]));
    const activeTeacherIds = new Set(unitTeachers.map((t) => t.id));
    const mergedLessons = selectedUnit.lessons.map((l) => {
      const slot = slotByLessonId.get(l.id);
      const d = lessonDrafts[l.id] ?? buildLessonEditorDraft(l);
      const parsedArr = parseLessonDraftArrays(d);
      return {
        id: l.id,
        lessonNumber: l.lessonNumber,
        title: d.title || l.title,
        biblePassage: d.biblePassage,
        parentSummary: parsedArr.parentSummary,
        reinforcementQuestions: parsedArr.reinforcementQuestions,
        classSundayDate: slot ? slot.sundayDate || null : l.classSundayDate,
        assignedTeacherId: slot ? slot.assignedTeacherId || null : l.assignedTeacherId,
      };
    });

    return getUnitPublishReadinessIssues({
      lessons: mergedLessons,
      specialSundays: specialSundays.map((sp) => ({
        key: sp.clientKey,
        sundayDate: sp.sundayDate || null,
        mode: sp.mode,
        assignedTeacherId: sp.mode === "NA" ? null : sp.assignedTeacherId || null,
      })),
      activeTeacherIds,
    });
  }, [selectedUnit, slots, specialSundays, lessonDrafts, unitTeachers]);

  const teacherIssues = useMemo(() => readinessIssues.filter((i) => i.tab === "teachers"), [readinessIssues]);
  const parentIssues = useMemo(() => readinessIssues.filter((i) => i.tab === "parents"), [readinessIssues]);
  const highlightValidation = showValidation && selectedUnit?.status !== "FINISHED";
  const invalidTeacherLessonIds = useMemo(
    () =>
      highlightValidation
        ? new Set(teacherIssues.map((i) => i.lessonId).filter((id): id is string => Boolean(id)))
        : undefined,
    [highlightValidation, teacherIssues],
  );
  const invalidSpecialKeys = useMemo(
    () =>
      highlightValidation
        ? new Set(teacherIssues.map((i) => i.specialKey).filter((k): k is string => Boolean(k)))
        : undefined,
    [highlightValidation, teacherIssues],
  );
  const invalidParentLessonIds = useMemo(
    () =>
      highlightValidation
        ? new Set(parentIssues.map((i) => i.lessonId).filter((id): id is string => Boolean(id)))
        : undefined,
    [highlightValidation, parentIssues],
  );

  function validateDraftSlots(): string | null {
    if (!selectedUnit) return "Selecciona una unidad";
    if (slots.length === 0 || slots.length !== selectedUnit.lessons.length) {
      return `La programación debe cubrir las ${selectedUnit.lessons.length} lecciones de la unidad.`;
    }
    for (let i = 0; i < slots.length; i += 1) {
      if (slots[i].sundayDate && !isSundayYmd(slots[i].sundayDate)) {
        return `La fecha de la Lección ${i + 1} debe corresponder a un domingo.`;
      }
    }
    for (let i = 0; i < specialSundays.length; i += 1) {
      if (!specialSundays[i].sundayDate || !isSundayYmd(specialSundays[i].sundayDate)) {
        return "Todo domingo especial (N/A o Libre) debe tener una fecha de domingo válida.";
      }
    }
    const allDates = [
      ...slots.map((s) => s.sundayDate).filter(Boolean),
      ...specialSundays.map((sp) => sp.sundayDate),
    ];
    if (new Set(allDates).size !== allDates.length) {
      return "Cada card con fecha debe tener un domingo distinto.";
    }
    return null;
  }

  async function flushDirtyParentDrafts(strictMode: boolean): Promise<boolean> {
    if (!selectedUnit || dirtyLessonIds.size === 0) return true;
    const cleanedIds: string[] = [];

    for (const lesson of selectedUnit.lessons) {
      if (!dirtyLessonIds.has(lesson.id)) continue;
      const d = lessonDrafts[lesson.id] ?? buildLessonEditorDraft(lesson);
      const { parentSummary: summaryArr, reinforcementQuestions: questionsArr } = parseLessonDraftArrays(d);
      const needsManualText = (lesson.sourceText ?? "").trim().length < 30;

      const payload = strictMode
        ? {
            title: d.title,
            biblePassage: d.biblePassage,
            parentSummary: summaryArr,
            reinforcementQuestions: questionsArr,
            ...(needsManualText ? { sourceText: d.sourceText.trim() || null } : {}),
          }
        : {
            ...(d.title.trim() ? { title: d.title } : {}),
            biblePassage: d.biblePassage.trim() ? d.biblePassage : null,
            parentSummary: summaryArr.length > 0 ? summaryArr : null,
            reinforcementQuestions: questionsArr.length > 0 ? questionsArr : null,
            ...(needsManualText ? { sourceText: d.sourceText.trim() || null } : {}),
          };

      const parsed = adminUpdateLessonSchema.safeParse(payload);
      if (!parsed.success) {
        setTab("parents");
        setError(`L${lesson.lessonNumber} (Padres): ${parsed.error.issues[0]?.message ?? "revisa los campos"}`);
        return false;
      }

      const res = await fetch(`/api/admin/lessons/${lesson.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setTab("parents");
        setError(body.error ?? `No se pudo guardar la Lección ${lesson.lessonNumber}`);
        return false;
      }
      cleanedIds.push(lesson.id);
    }

    if (cleanedIds.length > 0) {
      setDirtyLessonIds((prev) => {
        const next = new Set(prev);
        for (const id of cleanedIds) next.delete(id);
        return next;
      });
    }
    return true;
  }

  async function saveScheduleRequest(skipDraftValidation = false): Promise<boolean> {
    if (!selectedUnit) return false;
    if (!skipDraftValidation) {
      const validationErr = validateDraftSlots();
      if (validationErr) {
        setError(validationErr);
        return false;
      }
    }
    const res = await fetch(`/api/admin/units/${selectedUnit.id}/schedule`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slots: slots.map((s) => ({
          sundayDate: s.sundayDate || null,
          lessonId: s.lessonId,
          assignedTeacherId: s.assignedTeacherId || null,
        })),
        specialSundays: specialSundays.map((sp) => ({
          ...(sp.id ? { id: sp.id } : {}),
          sundayDate: sp.sundayDate,
          mode: sp.mode,
          assignedTeacherId: sp.mode === "NA" ? null : sp.assignedTeacherId || null,
          note: sp.note.trim() || null,
        })),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(body.error ?? "No se pudo guardar la programación");
      return false;
    }
    return true;
  }

  async function handleSaveDraftOrChanges() {
    if (!selectedUnit) return;
    setError(null);
    setNotice(null);

    const isActiveUnit = selectedUnit.status === "ACTIVE";
    if (isActiveUnit) {
      setShowValidation(true);
      if (readinessIssues.length > 0) {
        setTab(readinessIssues[0].tab);
        setError("Completa todos los campos requeridos antes de guardar");
        return;
      }
    }

    setBusy(true);
    try {
      const flushed = await flushDirtyParentDrafts(isActiveUnit);
      if (!flushed) return;

      const ok = await saveScheduleRequest(isActiveUnit);
      if (!ok) return;
      await reloadCurrentAndSummaries(selectedUnit.id);
      setShowValidation(false);
      if (!isDirectUnitMode) {
        router.replace(`/admin/clases/programacion?unitId=${encodeURIComponent(selectedUnit.id)}`);
      }
      setNotice(
        selectedUnit.status === "DRAFT"
          ? "Borrador guardado. Puedes volver a abrirlo desde su clase o publicarlo cuando estés listo."
          : "Cambios de programación guardados.",
      );
    } catch {
      setError("Error de conexión al guardar la programación");
    } finally {
      setBusy(false);
    }
  }

  function requestPublishUnit() {
    if (!selectedUnit || selectedUnit.status !== "DRAFT") return;
    setError(null);
    setNotice(null);
    setShowValidation(true);

    if (readinessIssues.length > 0) {
      setTab(readinessIssues[0].tab);
      setError("Completa todos los campos requeridos antes de publicar");
      return;
    }

    setPendingConfirm({ kind: "publish" });
  }

  async function handlePublishUnit() {
    if (!selectedUnit || selectedUnit.status !== "DRAFT") return;
    setError(null);
    setNotice(null);
    setShowValidation(true);

    if (readinessIssues.length > 0) {
      setTab(readinessIssues[0].tab);
      setError("Completa todos los campos requeridos antes de publicar");
      return;
    }

    setBusy(true);
    let scheduleSaved = false;
    try {
      const flushed = await flushDirtyParentDrafts(true);
      if (!flushed) return;

      scheduleSaved = await saveScheduleRequest(true);
      if (!scheduleSaved) return;

      const res = await fetch(`/api/admin/units/${selectedUnit.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ACTIVE" }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "No se pudo publicar la unidad");
        return;
      }
      setShowValidation(false);
      await reloadCurrentAndSummaries(selectedUnit.id);
      if (!isDirectUnitMode) {
        router.replace(`/admin/clases/programacion?unitId=${encodeURIComponent(selectedUnit.id)}`);
      }
      setNotice("Unidad publicada: profesores ya ven sus turnos y padres verán cada lección desde su lunes.");
    } catch {
      setError("Error de conexión al publicar la unidad");
    } finally {
      if (scheduleSaved) {
        await reloadCurrentAndSummaries(selectedUnit.id).catch(() => {});
      }
      setBusy(false);
    }
  }

  async function handleFinishUnit() {
    if (!selectedUnit || selectedUnit.status !== "ACTIVE") return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/units/${selectedUnit.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "FINISHED" }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "No se pudo finalizar la unidad");
        return;
      }
      await reloadCurrentAndSummaries(selectedUnit.id);
      setNotice("Unidad finalizada y movida al historial.");
    } catch {
      setError("Error de conexión al finalizar la unidad");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteDraft() {
    if (!selectedUnit || selectedUnit.status !== "DRAFT") return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/units/${selectedUnit.id}`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "No se pudo eliminar el borrador");
        return;
      }
      toast.success("Borrador eliminado.");
      router.push("/admin/clases");
      router.refresh();
    } catch {
      setError("Error de conexión al eliminar el borrador");
    } finally {
      setBusy(false);
    }
  }

  async function requestShiftSchedule(direction: "postpone" | "unpostpone", fromLessonNumber?: number) {
    if (!selectedUnit) return;
    setPendingConfirm({ kind: "shift", direction, fromLessonNumber });
  }

  async function requestChangeLessonStatus(
    lessonId: string,
    scheduleStatus: AdminLessonItem["scheduleStatus"],
  ) {
    if (!selectedUnit) return;
    const lesson = selectedUnit.lessons.find((l) => l.id === lessonId);
    if (lesson?.scheduleStatus === scheduleStatus) return;
    setPendingConfirm({
      kind: "lessonStatus",
      lessonId,
      lessonNumber: lesson?.lessonNumber ?? 0,
      scheduleStatus,
    });
  }

  async function executePendingConfirm() {
    if (!pendingConfirm) return;
    try {
      if (pendingConfirm.kind === "publish") await handlePublishUnit();
      else if (pendingConfirm.kind === "finish") await handleFinishUnit();
      else if (pendingConfirm.kind === "delete") await handleDeleteDraft();
      else if (pendingConfirm.kind === "shift") {
        await handleShiftSchedule(pendingConfirm.direction, pendingConfirm.fromLessonNumber);
      } else if (pendingConfirm.kind === "lessonStatus") {
        await handleChangeLessonStatus(pendingConfirm.lessonId, pendingConfirm.scheduleStatus);
      }
    } finally {
      setPendingConfirm(null);
    }
  }

  async function handleShiftSchedule(direction: "postpone" | "unpostpone", fromLessonNumber?: number) {
    if (!selectedUnit) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const payload = fromLessonNumber ? { fromLessonNumber } : {};
      const res = await fetch(`/api/admin/units/${selectedUnit.id}/${direction}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        fromLessonNumber?: number;
        shiftedCount?: number;
      };
      if (!res.ok) {
        setError(body.error ?? "No se pudo correr la programación");
        return;
      }
      await reloadCurrentAndSummaries(selectedUnit.id);
      setNotice(
        direction === "postpone"
          ? `Programación corrida +7 días desde L${body.fromLessonNumber} (${body.shiftedCount} lecciones).`
          : `Programación revertida -7 días desde L${body.fromLessonNumber} (${body.shiftedCount} lecciones).`,
      );
    } catch {
      setError("Error de conexión al correr la programación");
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeLessonStatus(
    lessonId: string,
    scheduleStatus: AdminLessonItem["scheduleStatus"],
  ) {
    if (!selectedUnit) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/lessons/${lessonId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleStatus }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; item?: AdminLessonItem };
      if (!res.ok) {
        setError(body.error ?? "No se pudo actualizar la visibilidad");
        return;
      }
      if (body.item) handleUnitLessonPatched(body.item);
      await reloadCurrentAndSummaries(selectedUnit.id);
      setNotice("Estado de visibilidad actualizado.");
    } catch {
      setError("Error de conexión al actualizar la lección");
    } finally {
      setBusy(false);
    }
  }

  const badge = selectedUnit ? getUnitDisplayBadge(selectedUnit) : null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          href="/admin/clases"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-fg hover:bg-bg"
        >
          <ArrowLeft className="h-4 w-4" /> Volver a Clases
        </Link>
        {badge && (
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${badge.cls}`}>{badge.label}</span>
        )}
      </div>

      <section className="space-y-3 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div>
          <h1 className="text-lg font-bold text-fg">
            {isDirectUnitMode ? "Editar programación" : "Nueva programación"}
          </h1>
          <p className="mt-0.5 text-xs text-fg-muted">
            {isDirectUnitMode
              ? "Revisa o ajusta domingos, profesores a cargo y el resumen para padres."
              : "Parte desde cero eligiendo la clase y el material recién cargado para armar los turnos."}
          </p>
        </div>

        {!isDirectUnitMode && unscheduledUnits.length === 0 ? (
          <div className="space-y-3 rounded-2xl border border-border bg-bg p-5 text-center">
            <p className="text-sm font-medium text-fg">No hay materiales nuevos pendientes de programar.</p>
            <p className="text-xs text-fg-muted">
              Para retomar un <strong>Borrador guardado</strong>, una unidad <strong>Publicada</strong> o ver el{" "}
              <strong>Historial</strong>, ábrela desde la tarjeta de su clase, o sube un PDF nuevo en{" "}
              <strong>Cargar material</strong>.
            </p>
            <Link
              href="/admin/clases"
              className="inline-flex min-h-10 items-center justify-center rounded-xl bg-primary px-4 text-xs font-semibold text-white hover:bg-primary-hover"
            >
              Ir a Clases
            </Link>
          </div>
        ) : (
          <div className="space-y-2.5">
            {!isDirectUnitMode && (
              <div>
                <label htmlFor="sched-class-select" className="mb-1 block text-xs font-bold text-fg">
                  Clase
                </label>
                <CompactSelect
                  id="sched-class-select"
                  ariaLabel="Filtrar por clase"
                  disabled={busy}
                  value={selectedClassId}
                  onChange={(val) => {
                    setSelectedClassId(val);
                    setSelectedUnitId("");
                    setSelectedUnit(null);
                    setError(null);
                    setNotice(null);
                  }}
                  className="w-full"
                  triggerClassName="min-h-11 bg-bg text-sm"
                  options={[
                    { value: "", label: "Todas las clases con material pendiente" },
                    ...activeClasses.map((c) => ({ value: c.id, label: c.name })),
                  ]}
                />
              </div>
            )}

            <div>
              <label htmlFor="sched-unit-select" className="mb-1 block text-xs font-bold text-fg">
                Material / Unidad
              </label>
              <CompactSelect
                id="sched-unit-select"
                ariaLabel="Material o unidad"
                disabled={busy || isDirectUnitMode}
                value={selectedUnitId}
                onChange={(val) => {
                  setSelectedUnitId(val);
                  setError(null);
                  setNotice(null);
                  void fetchUnitDetail(val);
                }}
                className="w-full"
                triggerClassName="min-h-11 bg-bg text-sm font-medium"
                options={[
                  ...(isDirectUnitMode ? [] : [{ value: "", label: "-- Selecciona un material --" }]),
                  ...selectableUnits.map((u) => ({
                    value: u.id,
                    label: `${u.className} · U${u.orderNumber}: ${u.title} (${u.lessonCount} lecc.)`,
                  })),
                ]}
              />
            </div>

            {selectedUnit && (
              <div className="flex flex-wrap gap-2">
                {selectedUnit.status === "DRAFT" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setReplaceModalOpen(true)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-fg hover:bg-tint disabled:opacity-60"
                  >
                    <FileUp className="h-3.5 w-3.5" /> Reemplazar PDF
                  </button>
                )}
                {selectedUnit.pdfStorageKey && selectedUnit.status !== "DRAFT" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      try {
                        const res = await fetch(`/api/teacher/units/${selectedUnit.id}/pdf?scope=all`);
                        const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
                        if (!res.ok || !body.url) {
                          toast.error(body.error ?? "No se pudo obtener el enlace del PDF");
                          return;
                        }
                        const link = document.createElement("a");
                        link.href = body.url;
                        link.rel = "noopener noreferrer";
                        document.body.appendChild(link);
                        link.click();
                        link.remove();
                      } catch {
                        toast.error("Error de conexión al descargar el PDF");
                      }
                    }}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-fg hover:bg-tint disabled:opacity-60"
                  >
                    <Download className="h-3.5 w-3.5" /> Descargar PDF
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {loadingUnit && (
        <div className="flex items-center gap-2 rounded-2xl border border-border bg-surface p-4 text-xs text-fg-muted">
          <Loader2 className="h-4 w-4 animate-spin text-primary" /> Cargando lecciones del material...
        </div>
      )}

      {selectedUnit && !loadingUnit && (
        <>
          <section className="space-y-4 rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-bg p-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setTab("teachers")}
                className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${
                  tab === "teachers" ? "bg-surface text-primary shadow-sm" : "text-fg-muted hover:text-fg"
                }`}
              >
                <span>
                  Profesores ({selectedUnit.lessons.length + specialSundays.filter((sp) => sp.mode === "FREE").length})
                </span>
                {(showValidation || selectedUnit.status === "ACTIVE") && teacherIssues.length > 0 && (
                  <span className="rounded-full bg-danger-bg px-1.5 py-0.5 text-[10px] font-bold text-danger">
                    {teacherIssues.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setTab("parents")}
                className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${
                  tab === "parents" ? "bg-surface text-primary shadow-sm" : "text-fg-muted hover:text-fg"
                }`}
              >
                <span>Padres ({selectedUnit.lessons.length})</span>
                {(showValidation || selectedUnit.status === "ACTIVE") && parentIssues.length > 0 && (
                  <span className="rounded-full bg-danger-bg px-1.5 py-0.5 text-[10px] font-bold text-danger">
                    {parentIssues.length}
                  </span>
                )}
              </button>
            </div>

            {tab === "teachers" ? (
              <TeacherScheduleTab
                unit={selectedUnit}
                slots={slots}
                specialSundays={specialSundays}
                teachers={unitTeachers}
                invalidLessonIds={invalidTeacherLessonIds}
                invalidSpecialKeys={invalidSpecialKeys}
                busy={busy}
                onChangeSlot={handleSlotChange}
                onChangeSpecialSunday={handleSpecialSundayChange}
                onAddSpecialSunday={handleAddSpecialSunday}
                onRemoveSpecialSunday={handleRemoveSpecialSunday}
                onApplyConsecutiveSundays={handleApplyConsecutiveSundays}
                onShiftSchedule={requestShiftSchedule}
              />
            ) : (
              <ParentContentTab
                unit={selectedUnit}
                slots={slots}
                drafts={lessonDrafts}
                invalidLessonIds={invalidParentLessonIds}
                busy={busy}
                onSetBusy={setBusy}
                onUpdateDraft={handleUpdateLessonDraft}
                onMarkLessonClean={handleMarkLessonClean}
                onLessonUpdated={handleUnitLessonPatched}
                onReloadUnit={() => reloadCurrentAndSummaries(selectedUnit.id)}
                onChangeLessonStatus={requestChangeLessonStatus}
                onError={setError}
                onNotice={setNotice}
              />
            )}
            {selectedUnit.status !== "FINISHED" && (
              <div className="border-t border-border pt-4">
                {selectedUnit.status === "DRAFT" ? (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {hasUnitSchedule(selectedUnit) ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setPendingConfirm({ kind: "delete" })}
                        className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-danger/30 bg-danger-bg px-3 text-xs font-semibold text-danger disabled:opacity-60"
                      >
                        <Trash2 className="h-4 w-4 shrink-0" /> Eliminar Borrador
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => router.push("/admin/clases")}
                        className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-fg hover:bg-tint disabled:opacity-60"
                      >
                        <X className="h-4 w-4 shrink-0" /> Cancelar
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveDraftOrChanges()}
                      className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-fg hover:bg-tint disabled:opacity-60"
                    >
                      <Save className="h-4 w-4 shrink-0" /> Guardar borrador
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={requestPublishUnit}
                      className="col-span-2 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-success px-3 text-xs font-semibold text-white disabled:opacity-60 sm:col-span-1"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0" /> Publicar
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setPendingConfirm({ kind: "finish" })}
                      className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-fg hover:bg-tint disabled:opacity-60"
                    >
                      Finalizar unidad
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveDraftOrChanges()}
                      className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
                    >
                      <Save className="h-4 w-4 shrink-0" /> Guardar cambios
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}

      <UploadMaterialModal
        open={replaceModalOpen}
        activeClasses={activeClasses}
        replacingUnit={selectedUnit}
        onClose={() => setReplaceModalOpen(false)}
        onProcessed={async ({ unitId, lessonCount, scannedWarning }) => {
          setError(null);
          await reloadCurrentAndSummaries(unitId);
          setNotice(
            scannedWarning
              ? `PDF reemplazado (${lessonCount} lecciones), pero parece escaneado: pega el texto en Padres → Contenido.`
              : `PDF reemplazado con ${lessonCount} lecciones actualizadas.`,
          );
        }}
      />

      {(() => {
        const meta = pendingConfirm ? getUnitConfirmDialogMeta(pendingConfirm) : null;
        return (
          <ConfirmDialog
            open={Boolean(meta)}
            title={meta?.title ?? ""}
            description={meta?.description ?? ""}
            confirmLabel={meta?.confirmLabel ?? "Confirmar"}
            variant={meta?.variant ?? "primary"}
            busy={busy}
            onClose={() => setPendingConfirm(null)}
            onConfirm={executePendingConfirm}
          />
        );
      })()}
    </div>
  );
}
