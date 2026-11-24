"use client";

import { BottomSheetModal } from "@/components/ui/BottomSheetModal";
import { CompactSelect } from "@/components/ui/CompactSelect";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DatePicker } from "@/components/ui/DatePicker";
import { useToast } from "@/components/ui/ToastProvider";

import { Calendar, Check, Clock, History, Lock, MessageSquare, Save, ShieldAlert, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatSantiagoDate, formatSantiagoDateTime, isSundayYmd } from "@/lib/timezone";
import { StudentAttendanceCalendar } from "./StudentAttendanceCalendar";
import type { AttendanceStudentRow, HistoryStudentOption, TeacherAttendanceResponse, TeacherClassItem } from "./types";

function checkSelectedSunday(dateYmd: string, defaultSundayYmd: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) return "Selecciona una fecha de domingo válida.";
  if (!isSundayYmd(dateYmd)) return "La fecha seleccionada debe corresponder estrictamente a un domingo.";
  if (dateYmd > defaultSundayYmd) return "No se puede registrar asistencia en un domingo futuro.";
  return null;
}

type DraftEntry = { isPresent: boolean | null; observation: string; showNote: boolean };

export function TeacherAttendanceView({
  scope = "assigned",
  canAdminOverride = false,
  defaultSundayYmd,
}: {
  scope?: "assigned" | "all";
  canAdminOverride?: boolean;
  defaultSundayYmd: string;
}) {
  const [classes, setClasses] = useState<TeacherClassItem[]>([]);
  const [selectedClassId, setSelectedClassId] = useState("");
  const [selectedDate, setSelectedDate] = useState(defaultSundayYmd);
  const [tab, setTab] = useState<"take" | "history">("take");
  const [historyMode, setHistoryMode] = useState<"dates" | "student">("dates");
  const [selectedStudentId, setSelectedStudentId] = useState("");

  const [attendanceData, setAttendanceData] = useState<TeacherAttendanceResponse | null>(null);
  const [drafts, setDrafts] = useState<Record<string, DraftEntry>>({});
  const [missingHighlightIds, setMissingHighlightIds] = useState<Set<string>>(() => new Set());
  const [pendingDiscardAction, setPendingDiscardAction] = useState<(() => void) | null>(null);
  const [historyModalDate, setHistoryModalDate] = useState<string | null>(null);
  const [historyModalRecords, setHistoryModalRecords] = useState<AttendanceStudentRow[]>([]);
  const [historyModalLoading, setHistoryModalLoading] = useState(false);
  const [historyModalSummary, setHistoryModalSummary] = useState<{ presentCount: number; totalCount: number } | null>(
    null,
  );
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [loadingData, setLoadingData] = useState(false);
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const historyModalAbortRef = useRef<AbortController | null>(null);
  const loadedRef = useRef<{ classId: string; dateYmd: string | null; studentId: string | null } | null>(null);
  const cardRefs = useRef<Record<string, HTMLLIElement | null>>({});

  const loadClasses = useCallback(async () => {
    setLoadingClasses(true);
    try {
      const res = await fetch(`/api/teacher/classes?scope=${scope}`);
      const body = (await res.json().catch(() => ({}))) as { classes?: TeacherClassItem[]; error?: string };
      if (!res.ok || !body.classes) {
        toast.error(body.error ?? "No se pudieron cargar tus clases");
        return;
      }
      setClasses(body.classes);
      const preferred = body.classes.find((c) => c.status === "ACTIVE") ?? body.classes[0];
      if (preferred) {
        setSelectedClassId((prev) => prev || preferred.id);
        if (preferred.students[0]) {
          setSelectedStudentId((prev) => prev || preferred.students[0].id);
        }
      }
    } catch {
      toast.error("Error de conexión al cargar clases");
    } finally {
      setLoadingClasses(false);
    }
  }, [scope, toast]);

  useEffect(() => {
    void loadClasses();
  }, [loadClasses]);

  const loadAttendance = useCallback(
    async (
      classId: string,
      dateYmd: string,
      studentId?: string,
      includeDate = true,
      options?: { silent?: boolean },
    ) => {
      if (!classId) return;
      if (includeDate) {
        const dateError = checkSelectedSunday(dateYmd, defaultSundayYmd);
        if (dateError) {
          fetchAbortRef.current?.abort();
          loadedRef.current = null;
          setLoadingData(false);
          setDrafts({});
          setMissingHighlightIds(new Set());
          setAttendanceData((prev) => (prev ? { ...prev, selectedDate: null } : null));
          toast.error(dateError);
          return;
        }
      }

      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      if (!options?.silent) setLoadingData(true);
      try {
        const params = new URLSearchParams({ classId, scope });
        if (includeDate) params.set("date", dateYmd);
        if (studentId) params.set("studentId", studentId);
        const res = await fetch(`/api/teacher/attendance?${params.toString()}`, {
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as TeacherAttendanceResponse & { error?: string };
        if (controller.signal.aborted) return;
        if (!res.ok) {
          toast.error(body.error ?? "No se pudo cargar la asistencia");
          return;
        }
        setAttendanceData(body);
        loadedRef.current = {
          classId,
          dateYmd: includeDate ? dateYmd : null,
          studentId: studentId ?? null,
        };
        if (body.historyStudents?.length) {
          setSelectedStudentId((prev) =>
            prev && body.historyStudents.some((s) => s.id === prev) ? prev : body.historyStudents[0].id,
          );
        }
        const nextDrafts: Record<string, DraftEntry> = {};
        for (const r of body.selectedDate?.records ?? []) {
          nextDrafts[r.studentId] = {
            isPresent: r.isPresent,
            observation: r.observation ?? "",
            showNote: Boolean(r.observation),
          };
        }
        setDrafts(nextDrafts);
        setMissingHighlightIds(new Set());
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        toast.error("Error de conexión al cargar la asistencia");
      } finally {
        if (!controller.signal.aborted) setLoadingData(false);
      }
    },
    [defaultSundayYmd, scope, toast],
  );

  useEffect(() => {
    if (!selectedClassId) return;
    const includeDate = tab === "take" || checkSelectedSunday(selectedDate, defaultSundayYmd) === null;
    const studentParam = tab === "history" && historyMode === "student" ? selectedStudentId : undefined;

    const loaded = loadedRef.current;
    const hasClass = loaded?.classId === selectedClassId;
    const hasDate = !includeDate || loaded?.dateYmd === selectedDate;
    const hasStudent = !studentParam || loaded?.studentId === studentParam;
    if (hasClass && hasDate && hasStudent) return;

    void loadAttendance(selectedClassId, selectedDate, studentParam, includeDate);
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [selectedClassId, selectedDate, tab, historyMode, selectedStudentId, defaultSundayYmd, loadAttendance]);

  const dateValidationError = checkSelectedSunday(selectedDate, defaultSundayYmd);
  const isValidSelectedDate = dateValidationError === null;
  const currentClass = classes.find((c) => c.id === selectedClassId) ?? null;
  const historyStudents: HistoryStudentOption[] =
    attendanceData?.historyStudents ??
    (currentClass?.students.map((s) => ({ ...s, status: "ACTIVE", transferredOut: false })) ?? []);
  const rows: AttendanceStudentRow[] = isValidSelectedDate ? (attendanceData?.selectedDate?.records ?? []) : [];
  const canEdit = isValidSelectedDate && (attendanceData?.selectedDate?.canEdit ?? true);
  const firstCreatedAt = isValidSelectedDate ? (attendanceData?.selectedDate?.firstCreatedAt ?? null) : null;
  const editDeadlineYmd = isValidSelectedDate ? (attendanceData?.selectedDate?.editDeadlineYmd ?? null) : null;
  const withinTeacherWindow = isValidSelectedDate && (attendanceData?.selectedDate?.withinTeacherWindow ?? true);

  const markedCount = rows.filter(
    (r) => drafts[r.studentId]?.isPresent !== null && drafts[r.studentId]?.isPresent !== undefined,
  ).length;
  const allPresent = rows.length > 0 && rows.every((r) => drafts[r.studentId]?.isPresent === true);

  const isDirty = useMemo(() => {
    if (!canEdit || rows.length === 0) return false;
    return rows.some((r) => {
      const d = drafts[r.studentId];
      if (!d) return false;
      const savedPresent = r.isPresent ?? null;
      const savedObs = (r.observation ?? "").trim();
      return d.isPresent !== savedPresent || d.observation.trim() !== savedObs;
    });
  }, [canEdit, rows, drafts]);

  const runOrConfirmDiscard = useCallback(
    (action: () => void) => {
      if (!isDirty) {
        action();
        return;
      }
      setPendingDiscardAction(() => action);
    },
    [isDirty],
  );

  const updateDraft = useCallback((studentId: string, updater: (current: DraftEntry) => DraftEntry) => {
    setDrafts((prev) => {
      const current = prev[studentId] ?? { isPresent: null, observation: "", showNote: false };
      return { ...prev, [studentId]: updater(current) };
    });
  }, []);

  function setPresence(studentId: string, isPresent: boolean) {
    if (!canEdit) return;
    updateDraft(studentId, (current) => ({ ...current, isPresent }));
    setMissingHighlightIds((prev) => {
      if (!prev.has(studentId)) return prev;
      const next = new Set(prev);
      next.delete(studentId);
      return next;
    });
  }

  function markAllPresent() {
    if (!canEdit || allPresent) return;
    const hasUnmarked = rows.some((r) => drafts[r.studentId]?.isPresent === null || drafts[r.studentId]?.isPresent === undefined);
    setDrafts((prev) => {
      const next = { ...prev };
      for (const r of rows) {
        const current = prev[r.studentId] ?? { isPresent: null, observation: "", showNote: false };
        if (hasUnmarked && current.isPresent === false) {
          continue;
        }
        next[r.studentId] = { ...current, isPresent: true };
      }
      return next;
    });
    setMissingHighlightIds(new Set());
  }

  const openHistoryDateModal = useCallback(
    async (attendanceDate: string, presentCount: number, totalCount: number) => {
      if (!selectedClassId) return;
      historyModalAbortRef.current?.abort();
      const controller = new AbortController();
      historyModalAbortRef.current = controller;

      setHistoryModalDate(attendanceDate);
      setHistoryModalSummary({ presentCount, totalCount });
      setHistoryModalRecords([]);
      setHistoryModalLoading(true);
      try {
        const params = new URLSearchParams({
          classId: selectedClassId,
          scope,
          date: attendanceDate,
        });
        const res = await fetch(`/api/teacher/attendance?${params.toString()}`, {
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as TeacherAttendanceResponse & { error?: string };
        if (controller.signal.aborted) return;
        if (!res.ok) {
          toast.error(body.error ?? "No se pudo cargar el detalle de asistencia");
          setHistoryModalDate(null);
          return;
        }
        setHistoryModalRecords(body.selectedDate?.records ?? []);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        toast.error("Error de conexión al cargar el detalle de asistencia");
        setHistoryModalDate(null);
      } finally {
        if (!controller.signal.aborted) setHistoryModalLoading(false);
      }
    },
    [selectedClassId, scope, toast],
  );

  const closeHistoryDateModal = useCallback(() => {
    historyModalAbortRef.current?.abort();
    setHistoryModalDate(null);
    setHistoryModalLoading(false);
  }, []);

  async function handleSave() {
    if (!selectedClassId || !canEdit) return;
    const unmarkedRows = rows.filter((r) => typeof drafts[r.studentId]?.isPresent !== "boolean");
    const recordsToSend = rows
      .map((r) => ({
        studentId: r.studentId,
        isPresent: drafts[r.studentId]?.isPresent,
        observation: drafts[r.studentId]?.observation ?? "",
      }))
      .filter((r): r is { studentId: string; isPresent: boolean; observation: string } => typeof r.isPresent === "boolean");

    if (recordsToSend.length === 0) {
      setMissingHighlightIds(new Set(unmarkedRows.map((r) => r.studentId)));
      toast.error("Marca al menos un alumno como Presente o Ausente antes de guardar.");
      if (unmarkedRows[0]) {
        cardRefs.current[unmarkedRows[0].studentId]?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }
    if (unmarkedRows.length > 0) {
      setMissingHighlightIds(new Set(unmarkedRows.map((r) => r.studentId)));
      toast.error(
        unmarkedRows.length === 1
          ? "Falta 1 alumno por marcar."
          : `Faltan ${unmarkedRows.length} alumnos por marcar.`,
      );
      cardRefs.current[unmarkedRows[0].studentId]?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/teacher/attendance?scope=${scope}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classId: selectedClassId,
          attendanceDate: selectedDate,
          records: recordsToSend,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; override?: boolean; savedCount?: number };
      if (!res.ok) {
        toast.error(body.error ?? "No se pudo guardar la asistencia");
        return;
      }
      toast.success(
        body.override
          ? `Asistencia guardada como Administrador (${body.savedCount ?? recordsToSend.length} alumnos).`
          : `Asistencia del ${formatSantiagoDate(selectedDate)} guardada correctamente.`,
      );
      await loadAttendance(selectedClassId, selectedDate, undefined, true, { silent: true });
    } catch {
      toast.error("Error de conexión al guardar la asistencia");
    } finally {
      setSaving(false);
    }
  }

  if (loadingClasses) {
    return (
      <div className="space-y-3">
        <div className="h-24 animate-pulse rounded-2xl bg-border/60" />
        <div className="h-40 animate-pulse rounded-2xl bg-border/60" />
      </div>
    );
  }

  if (classes.length === 0) {
    return (
      <section className="rounded-2xl border border-border bg-surface p-5">
        <h1 className="text-lg font-bold text-fg">Asistencia dominical</h1>
        <p className="mt-2 text-sm text-fg-muted">No tienes clases asignadas por el momento.</p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-fg">Asistencia dominical</h1>
          <div className="grid grid-cols-2 gap-1.5" role="tablist" aria-label="Modo de asistencia">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "take"}
              onClick={() => setTab("take")}
              className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                tab === "take" ? "bg-primary text-white" : "border border-border bg-bg text-fg-muted hover:text-fg"
              }`}
            >
              <Calendar className="h-4 w-4" />
              Lista
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "history"}
              onClick={() => {
                if (tab === "history") return;
                runOrConfirmDiscard(() => setTab("history"));
              }}
              className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                tab === "history" ? "bg-primary text-white" : "border border-border bg-bg text-fg-muted hover:text-fg"
              }`}
            >
              <History className="h-4 w-4" />
              Historial
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          <div>
            <label htmlFor="att-class" className="mb-1 block text-xs font-semibold text-fg-muted">
              Clase
            </label>
            <CompactSelect
              id="att-class"
              ariaLabel="Clase"
              value={selectedClassId}
              onChange={(cid) => {
                if (cid === selectedClassId) return;
                const applyChange = () => {
                  setSelectedClassId(cid);
                  const cls = classes.find((c) => c.id === cid);
                  setSelectedStudentId(cls?.students[0]?.id ?? "");
                };
                if (tab === "take") {
                  runOrConfirmDiscard(applyChange);
                } else {
                  applyChange();
                }
              }}
              className="w-full"
              triggerClassName="min-h-11 bg-bg text-sm font-medium"
              options={classes.map((c) => ({
                value: c.id,
                label: c.status === "ARCHIVED" ? `${c.name} (Archivada)` : c.name,
              }))}
            />
          </div>

          {tab === "take" && (
            <div>
              <label htmlFor="att-date" className="mb-1 block text-xs font-semibold text-fg-muted">
                Domingo
              </label>
              <DatePicker
                id="att-date"
                ariaLabel="Domingo"
                sundaysOnly
                max={defaultSundayYmd}
                value={selectedDate}
                onChange={(nextDate) => {
                  if (nextDate === selectedDate) return;
                  runOrConfirmDiscard(() => setSelectedDate(nextDate));
                }}
              />
            </div>
          )}
        </div>
      </section>

      {tab === "take" ? (
        !isValidSelectedDate ? (
          <section className="rounded-2xl border border-border bg-surface p-5 text-sm text-fg-muted">
            {dateValidationError ?? "Selecciona un domingo válido para cargar la lista de asistencia."}
          </section>
        ) : (
        <section className="space-y-3 rounded-2xl border border-border bg-surface p-4 sm:p-5">
          {attendanceData?.selectedDate?.specialSundayNotice && (
            <div
              className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
                attendanceData.selectedDate.specialSundayNotice.mode === "NA"
                  ? "border-warning/30 bg-warning/10 text-fg"
                  : "border-tint-border bg-tint text-tint-text"
              }`}
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div>
                <p className="font-bold">
                  {attendanceData.selectedDate.specialSundayNotice.mode === "NA"
                    ? "Domingo marcado como Sin clase (N/A)"
                    : "Domingo de Clase libre"}
                </p>
                {attendanceData.selectedDate.specialSundayNotice.note && (
                  <p className="mt-0.5 text-fg-muted">
                    Motivo: {attendanceData.selectedDate.specialSundayNotice.note}
                  </p>
                )}
              </div>
            </div>
          )}

          {!canEdit && firstCreatedAt && (
            <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs text-fg">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div>
                <p className="font-bold">Solo lectura — plazo de 3 días finalizado</p>
                <p className="mt-0.5 text-fg-muted">
                  Lista creada el {formatSantiagoDateTime(firstCreatedAt)}. El plazo venció el{" "}
                  {editDeadlineYmd ? formatSantiagoDate(editDeadlineYmd) : ""}. Solicita corrección al Administrador si es necesario.
                </p>
              </div>
            </div>
          )}

          {canEdit && firstCreatedAt && withinTeacherWindow && (
            <div className="flex items-start gap-2 rounded-xl border border-tint-border bg-tint p-3 text-xs text-tint-text">
              <Clock className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Editable dentro de la ventana de 3 días (hasta el{" "}
                <strong>{editDeadlineYmd ? formatSantiagoDate(editDeadlineYmd) : ""}</strong>).
              </span>
            </div>
          )}

          {canEdit && canAdminOverride && firstCreatedAt && !withinTeacherWindow && (
            <div className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs text-fg">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>
                Plazo de 3 días del profesor vencido ({editDeadlineYmd ? formatSantiagoDate(editDeadlineYmd) : ""}). Como{" "}
                <strong>Administrador</strong> puedes corregir sin límite de tiempo.
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 truncate text-xs font-semibold tabular-nums text-fg-muted">
              {rows.length === 1 ? "1 alumno" : `${rows.length} alumnos`} · {markedCount}/{rows.length}
            </p>
            {canEdit && rows.length > 0 && (
              <button
                type="button"
                disabled={allPresent}
                onClick={markAllPresent}
                className="min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-fg transition-colors hover:border-primary/50 disabled:opacity-50"
              >
                Todos presentes
              </button>
            )}
          </div>

          {loadingData ? (
            <div className="space-y-2.5">
              <div className="h-[120px] animate-pulse rounded-2xl bg-border/50 sm:h-[68px]" />
              <div className="h-[120px] animate-pulse rounded-2xl bg-border/50 sm:h-[68px]" />
            </div>
          ) : rows.length === 0 ? (
            <p className="rounded-xl border border-border bg-bg p-4 text-sm text-fg-muted">
              No hay alumnos activos o históricos registrados para esta clase en esa fecha.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {rows.map((row) => {
                const draft = drafts[row.studentId] ?? { isPresent: null, observation: "", showNote: false };
                const hasNoteText = draft.observation.trim().length > 0;
                const isMissingHighlight = missingHighlightIds.has(row.studentId);
                const cardTone = isMissingHighlight
                  ? "border-warning bg-warning/10 ring-2 ring-warning/40"
                  : draft.isPresent === true
                    ? "border-success/35 bg-success-bg/35"
                    : draft.isPresent === false
                      ? "border-danger/30 bg-danger-bg/35"
                      : "border-border bg-bg";
                return (
                  <li
                    key={row.studentId}
                    ref={(el) => {
                      cardRefs.current[row.studentId] = el;
                    }}
                    className={`rounded-2xl border p-3.5 transition-colors sm:py-3 ${cardTone}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2.5 sm:flex-nowrap sm:gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold leading-snug text-fg">{row.fullName}</p>
                        {row.transferredOut && (
                          <span className="mt-1 inline-block rounded-md bg-locked-bg px-1.5 py-0.5 text-[11px] font-medium text-fg-muted">
                            Trasladado de clase
                          </span>
                        )}
                      </div>

                      <div
                        role="group"
                        aria-label={`Asistencia de ${row.fullName}`}
                        className="order-3 grid w-full grid-cols-2 gap-2 sm:order-2 sm:flex sm:w-auto sm:shrink-0"
                      >
                        <button
                          type="button"
                          disabled={!canEdit}
                          aria-pressed={draft.isPresent === true}
                          onClick={() => setPresence(row.studentId, true)}
                          className={`inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors disabled:opacity-60 sm:w-auto sm:min-w-[106px] ${
                            draft.isPresent === true
                              ? "border-success bg-success text-white shadow-xs"
                              : "border-border bg-surface text-fg-muted hover:border-success/50 hover:text-fg"
                          }`}
                        >
                          <Check className="h-4 w-4 shrink-0" />
                          <span>Presente</span>
                        </button>
                        <button
                          type="button"
                          disabled={!canEdit}
                          aria-pressed={draft.isPresent === false}
                          onClick={() => setPresence(row.studentId, false)}
                          className={`inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors disabled:opacity-60 sm:w-auto sm:min-w-[106px] ${
                            draft.isPresent === false
                              ? "border-danger bg-danger text-white shadow-xs"
                              : "border-border bg-surface text-fg-muted hover:border-danger/50 hover:text-fg"
                          }`}
                        >
                          <X className="h-4 w-4 shrink-0" />
                          <span>Ausente</span>
                        </button>
                      </div>

                      {(canEdit || hasNoteText) && (
                        <button
                          type="button"
                          aria-label={`Observación de ${row.fullName}`}
                          aria-expanded={draft.showNote}
                          onClick={() =>
                            updateDraft(row.studentId, (current) => ({
                              ...current,
                              showNote: !current.showNote,
                            }))
                          }
                          className={`order-2 relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-colors sm:order-3 ${
                            hasNoteText || draft.showNote
                              ? "border-tint-border bg-tint text-tint-text"
                              : "border-border bg-surface text-fg-muted hover:text-fg"
                          }`}
                        >
                          <MessageSquare className="h-4 w-4" />
                          {hasNoteText && !draft.showNote && (
                            <span
                              className="absolute top-2 right-2 h-2 w-2 rounded-full bg-primary"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      )}
                    </div>

                    {draft.showNote && (
                      <div className="mt-2.5">
                        <input
                          type="text"
                          disabled={!canEdit}
                          maxLength={200}
                          aria-label={`Observación de ${row.fullName}`}
                          placeholder="Observación opcional (máx. 200 caracteres)"
                          value={draft.observation}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateDraft(row.studentId, (current) => ({
                              ...current,
                              observation: val,
                            }));
                          }}
                          className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 text-base text-fg outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-70 sm:text-xs"
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {canEdit && rows.length > 0 && (
            <button
              type="button"
              disabled={saving || loadingData}
              onClick={handleSave}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-white transition-colors hover:bg-primary-hover disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? "Guardando..." : "Guardar Asistencia"}
            </button>
          )}
        </section>
        )
      ) : (
        <section className="space-y-3 rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <div className="flex gap-2" role="tablist" aria-label="Vista de historial">
            <button
              type="button"
              role="tab"
              aria-selected={historyMode === "dates"}
              onClick={() => setHistoryMode("dates")}
              className={`min-h-11 flex-1 rounded-xl border text-xs font-semibold ${
                historyMode === "dates"
                  ? "border-tint-border bg-tint text-tint-text"
                  : "border-border bg-bg text-fg-muted"
              }`}
            >
              Por domingo
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={historyMode === "student"}
              onClick={() => setHistoryMode("student")}
              className={`min-h-11 flex-1 rounded-xl border text-xs font-semibold ${
                historyMode === "student"
                  ? "border-tint-border bg-tint text-tint-text"
                  : "border-border bg-bg text-fg-muted"
              }`}
            >
              Por alumno
            </button>
          </div>

          {historyMode === "dates" ? (
            attendanceData?.recordedDates.length ? (
              <ul className="space-y-2">
                {attendanceData.recordedDates.map((d) => (
                  <li key={d.attendanceDate}>
                    <button
                      type="button"
                      onClick={() => void openHistoryDateModal(d.attendanceDate, d.presentCount, d.totalCount)}
                      className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border border-border bg-bg px-3.5 py-2.5 text-left transition-colors hover:border-primary/40"
                    >
                      <p className="text-sm font-bold tabular-nums text-fg">
                        Domingo {formatSantiagoDate(d.attendanceDate)}
                      </p>
                      <span className="shrink-0 rounded-full bg-success-bg px-2.5 py-1 text-xs font-bold tabular-nums text-success">
                        {d.presentCount}/{d.totalCount} presentes
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-fg-muted">Aún no hay domingos con asistencia registrada en esta clase.</p>
            )
          ) : (
            <div className="space-y-3">
              <CompactSelect
                ariaLabel="Seleccionar alumno"
                value={selectedStudentId}
                onChange={(val) => setSelectedStudentId(val)}
                className="w-full"
                triggerClassName="min-h-11 bg-bg text-sm font-medium"
                options={historyStudents.map((s) => ({
                  value: s.id,
                  label: `${s.fullName}${s.transferredOut ? " (Trasladado)" : s.status !== "ACTIVE" ? " (Inactivo)" : ""}`,
                }))}
              />

              {loadingData && attendanceData?.studentHistory?.studentId !== selectedStudentId ? (
                <div className="h-[360px] animate-pulse rounded-2xl bg-border/50" />
              ) : (
                <StudentAttendanceCalendar
                  key={selectedStudentId}
                  records={attendanceData?.studentHistory?.records ?? []}
                  maxYmd={defaultSundayYmd}
                />
              )}
            </div>
          )}
        </section>
      )}

      <BottomSheetModal
        open={historyModalDate !== null}
        title={historyModalDate ? `Domingo ${formatSantiagoDate(historyModalDate)}` : "Detalle de asistencia"}
        subtitle={
          historyModalSummary
            ? `${currentClass?.name ? `${currentClass.name} · ` : ""}${historyModalSummary.presentCount}/${historyModalSummary.totalCount} presentes`
            : undefined
        }
        onClose={closeHistoryDateModal}
        footer={
          <button
            type="button"
            onClick={closeHistoryDateModal}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-border bg-bg px-4 text-sm font-semibold text-fg transition-colors hover:bg-tint"
          >
            Cerrar
          </button>
        }
      >
        {historyModalLoading ? (
          <div className="space-y-2">
            <div className="h-14 animate-pulse rounded-xl bg-border/50" />
            <div className="h-14 animate-pulse rounded-xl bg-border/50" />
            <div className="h-14 animate-pulse rounded-xl bg-border/50" />
          </div>
        ) : historyModalRecords.length === 0 ? (
          <p className="rounded-xl border border-border bg-bg p-4 text-sm text-fg-muted">
            No hay registros de alumnos para este domingo.
          </p>
        ) : (
          <ul className="space-y-2">
            {historyModalRecords.map((rec) => (
              <li
                key={rec.studentId}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-bg px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-fg">{rec.fullName}</p>
                  {rec.transferredOut && (
                    <span className="mt-0.5 inline-block rounded-md bg-locked-bg px-1.5 py-0.5 text-[11px] font-medium text-fg-muted">
                      Trasladado de clase
                    </span>
                  )}
                  {rec.observation && (
                    <p className="mt-0.5 text-xs text-fg-muted">{rec.observation}</p>
                  )}
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${
                    rec.isPresent === true
                      ? "bg-success-bg text-success"
                      : rec.isPresent === false
                        ? "bg-danger-bg text-danger"
                        : "bg-locked-bg text-fg-muted"
                  }`}
                >
                  {rec.isPresent === true ? "Presente" : rec.isPresent === false ? "Ausente" : "Sin registro"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </BottomSheetModal>

      <ConfirmDialog
        open={pendingDiscardAction !== null}
        title="Cambios sin guardar"
        description="Tienes cambios de asistencia sin guardar. Si continúas, se descartarán."
        confirmLabel="Descartar"
        cancelLabel="Cancelar"
        variant="danger"
        onClose={() => setPendingDiscardAction(null)}
        onConfirm={() => {
          const action = pendingDiscardAction;
          setPendingDiscardAction(null);
          const restored: Record<string, DraftEntry> = {};
          for (const r of attendanceData?.selectedDate?.records ?? []) {
            restored[r.studentId] = {
              isPresent: r.isPresent,
              observation: r.observation ?? "",
              showNote: Boolean(r.observation),
            };
          }
          setDrafts(restored);
          setMissingHighlightIds(new Set());
          action?.();
        }}
      />
    </div>
  );
}
