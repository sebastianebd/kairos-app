"use client";

import { CompactSelect } from "@/components/ui/CompactSelect";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

import { CheckCircle2, ChevronDown, ChevronRight, Loader2, RefreshCw, Save, Sparkles, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatSantiagoDate } from "@/lib/timezone";
import { adminUpdateLessonSchema, isLessonParentContentReady } from "@/lib/validators";
import {
  buildLessonEditorDraft,
  parseLessonDraftArrays,
  type AdminLessonItem,
  type AdminUnitItem,
  type LessonEditorDraft,
  type ScheduleSlotDraft,
} from "./types";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const LESSON_STATUS_LABELS: Record<AdminLessonItem["scheduleStatus"], string> = {
  SCHEDULED: "Programada (Lunes 00:01)",
  PAUSED: "Pausada",
  FORCE_UNLOCKED: "Desbloqueo manual",
  FORCE_LOCKED: "Bloqueo manual",
};

function isLessonDraftReady(lesson: AdminLessonItem, draft: LessonEditorDraft): boolean {
  const { parentSummary, reinforcementQuestions } = parseLessonDraftArrays(draft);
  return isLessonParentContentReady({
    title: draft.title || lesson.title,
    biblePassage: draft.biblePassage,
    parentSummary,
    reinforcementQuestions,
  });
}

function needsManualSourceText(lesson: AdminLessonItem): boolean {
  return (lesson.sourceText ?? "").trim().length < 30;
}

export function ParentContentTab({
  unit,
  slots,
  drafts,
  invalidLessonIds,
  busy,
  onSetBusy,
  onUpdateDraft,
  onMarkLessonClean,
  onLessonUpdated,
  onReloadUnit,
  onChangeLessonStatus,
  onError,
  onNotice,
}: {
  unit: AdminUnitItem;
  slots: ScheduleSlotDraft[];
  drafts: Record<string, LessonEditorDraft>;
  invalidLessonIds?: Set<string>;
  busy: boolean;
  onSetBusy: (val: boolean) => void;
  onUpdateDraft: (lesson: AdminLessonItem, patch: Partial<LessonEditorDraft>) => void;
  onMarkLessonClean: (lessonId: string) => void;
  onLessonUpdated: (lesson: AdminLessonItem) => void;
  onReloadUnit: () => Promise<void>;
  onChangeLessonStatus: (lessonId: string, scheduleStatus: AdminLessonItem["scheduleStatus"]) => Promise<void>;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [failedLessonIds, setFailedLessonIds] = useState<string[]>([]);
  const [aiProgress, setAiProgress] = useState<string | null>(null);
  const [pendingRegenerateLesson, setPendingRegenerateLesson] = useState<AdminLessonItem | null>(null);

  const batchAbortRef = useRef<AbortController | null>(null);
  const batchCancelledRef = useRef(false);

  useEffect(() => {
    return () => {
      batchCancelledRef.current = true;
      batchAbortRef.current?.abort();
    };
  }, []);

  const lessonById = new Map(unit.lessons.map((l) => [l.id, l]));
  const orderedLessons = slots
    .map((s) => lessonById.get(s.lessonId))
    .filter((l): l is AdminLessonItem => Boolean(l));
  const listToRender = orderedLessons.length === unit.lessons.length ? orderedLessons : unit.lessons;
  const totalCount = listToRender.length;
  const getDraft = (lesson: AdminLessonItem) => drafts[lesson.id] ?? buildLessonEditorDraft(lesson);
  const pendingLessons = listToRender.filter((l) => !isLessonDraftReady(l, getDraft(l)));
  const pendingCount = pendingLessons.length;
  const hasFailedPending = pendingLessons.some((l) => failedLessonIds.includes(l.id));
  const isFinished = unit.status === "FINISHED";

  function updateDraft(lesson: AdminLessonItem, patch: Partial<LessonEditorDraft>) {
    onUpdateDraft(lesson, patch);
  }

  function toggleExpand(lessonId: string) {
    setExpandedIds((prev) => ({ ...prev, [lessonId]: !prev[lessonId] }));
  }

  function stopAiBatch() {
    batchCancelledRef.current = true;
    batchAbortRef.current?.abort();
  }

  async function postGenerateLesson(
    lesson: AdminLessonItem,
    parentSignal?: AbortSignal,
  ): Promise<{ ok: true; item?: AdminLessonItem } | { ok: false; status: number; error: string }> {
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    if (parentSignal) {
      if (parentSignal.aborted) controller.abort();
      else parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
    const timer = window.setTimeout(() => controller.abort(), 75_000);
    const currentDraft = getDraft(lesson);
    const rawText = currentDraft.sourceText.trim();

    try {
      const res = await fetch(`/api/admin/lessons/${lesson.id}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(rawText.length >= 30 ? { rawText } : {}),
          hintTitle: (currentDraft.title || lesson.title) ?? undefined,
        }),
        signal: controller.signal,
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; item?: AdminLessonItem };
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: body.error ?? `Error HTTP ${res.status} en lección ${lesson.lessonNumber}`,
        };
      }
      return { ok: true, item: body.item };
    } catch (err) {
      const aborted = err instanceof Error && err.name === "AbortError";
      return {
        ok: false,
        status: aborted ? 504 : 0,
        error: aborted ? "Tiempo de espera agotado o generación cancelada." : "Error de conexión al generar con IA",
      };
    } finally {
      window.clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener("abort", onParentAbort);
    }
  }

  async function runAiBatch(targetLessons: AdminLessonItem[]) {
    const eligible = targetLessons.filter((l) => (getDraft(l).sourceText || "").trim().length >= 30);
    if (eligible.length === 0) {
      onError(
        "Ninguna lección tiene texto fuente suficiente (>= 30 caracteres) en Contenido. Abre Contenido y pega el texto si el PDF era escaneado.",
      );
      return;
    }

    batchCancelledRef.current = false;
    onError(null);
    onNotice(null);
    onSetBusy(true);
    const failures: string[] = [];
    let firstError: string | null = null;
    let completed = 0;

    try {
      for (let i = 0; i < eligible.length; i++) {
        if (batchCancelledRef.current) {
          for (let j = i; j < eligible.length; j++) failures.push(eligible[j].id);
          break;
        }
        const l = eligible[i];
        setAiProgress(`Generando: lección ${l.lessonNumber} (${i + 1}/${eligible.length})...`);
        const controller = new AbortController();
        batchAbortRef.current = controller;

        const result = await postGenerateLesson(l, controller.signal);
        batchAbortRef.current = null;

        if (batchCancelledRef.current) {
          for (let j = i; j < eligible.length; j++) failures.push(eligible[j].id);
          break;
        }

        if (result.ok) {
          completed++;
          onMarkLessonClean(l.id);
          if (result.item) onLessonUpdated(result.item);
        } else {
          failures.push(l.id);
          if (!firstError) firstError = result.error;
        }

        if (i + 1 < eligible.length && !batchCancelledRef.current) {
          const pauseMs = !result.ok && [429, 503, 504].includes(result.status) ? 4500 : 2000;
          await sleep(pauseMs);
        }
      }

      await onReloadUnit();
      setFailedLessonIds(failures);
      if (batchCancelledRef.current) {
        onNotice(
          `Generación detenida: ${completed} completadas; ${failures.length} pendientes (usa "Reintentar fallidas").`,
        );
      } else if (failures.length > 0) {
        onError(
          `Se completaron ${completed} lecciones; fallaron ${failures.length} (${firstError ?? "error temporal"}). Usa "Reintentar fallidas".`,
        );
      } else {
        onNotice(`Generación IA completada (${eligible.length}/${eligible.length} lecciones).`);
      }
    } finally {
      batchAbortRef.current = null;
      batchCancelledRef.current = false;
      setAiProgress(null);
      onSetBusy(false);
    }
  }

  function requestRegenerate(lesson: AdminLessonItem) {
    const raw = getDraft(lesson).sourceText.trim();
    if (raw.length < 30 && !(lesson.sourceText && lesson.sourceText.trim().length >= 30)) {
      onError(`Pega al menos 30 caracteres en el texto base de la Lección ${lesson.lessonNumber}.`);
      return;
    }
    setPendingRegenerateLesson(lesson);
  }

  async function handleGenerateSingle(lesson: AdminLessonItem) {
    const raw = getDraft(lesson).sourceText.trim();
    if (raw.length < 30 && !(lesson.sourceText && lesson.sourceText.trim().length >= 30)) {
      onError(`Pega al menos 30 caracteres en el texto base de la Lección ${lesson.lessonNumber}.`);
      return;
    }
    onError(null);
    onNotice(null);
    onSetBusy(true);
    try {
      const result = await postGenerateLesson(lesson);
      if (!result.ok) {
        onError(result.error);
        return;
      }
      onMarkLessonClean(lesson.id);
      if (result.item) onLessonUpdated(result.item);
      setFailedLessonIds((prev) => prev.filter((id) => id !== lesson.id));
      await onReloadUnit();
      onNotice(`Lección ${lesson.lessonNumber} generada con IA.`);
    } finally {
      onSetBusy(false);
    }
  }

  async function handleSaveManual(lesson: AdminLessonItem) {
    onError(null);
    onNotice(null);
    const d = getDraft(lesson);
    const { parentSummary: summaryArr, reinforcementQuestions: questionsArr } = parseLessonDraftArrays(d);

    const payload =
      unit.status === "ACTIVE"
        ? {
            title: d.title,
            biblePassage: d.biblePassage,
            parentSummary: summaryArr,
            reinforcementQuestions: questionsArr,
            ...(needsManualSourceText(lesson) ? { sourceText: d.sourceText.trim() || null } : {}),
          }
        : {
            ...(d.title.trim() ? { title: d.title } : {}),
            biblePassage: d.biblePassage.trim() ? d.biblePassage : null,
            parentSummary: summaryArr.length > 0 ? summaryArr : null,
            reinforcementQuestions: questionsArr.length > 0 ? questionsArr : null,
            ...(needsManualSourceText(lesson) ? { sourceText: d.sourceText.trim() || null } : {}),
          };

    const parsed = adminUpdateLessonSchema.safeParse(payload);
    if (!parsed.success) {
      onError(parsed.error.issues[0]?.message ?? "Revisa los campos de la lección");
      return;
    }

    onSetBusy(true);
    try {
      const res = await fetch(`/api/admin/lessons/${lesson.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; item?: AdminLessonItem };
      if (!res.ok) {
        onError(body.error ?? "No se pudo guardar el contenido de la lección");
        return;
      }
      onMarkLessonClean(lesson.id);
      if (body.item) onLessonUpdated(body.item);
      await onReloadUnit();
      onNotice(`Contenido de Lección ${lesson.lessonNumber} guardado.`);
    } catch {
      onError("Error de conexión al guardar el contenido");
    } finally {
      onSetBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {!isFinished && totalCount > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {pendingCount === totalCount ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAiBatch(pendingLessons)}
              className="flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
            >
              <Sparkles className="h-4 w-4" /> Generar {totalCount} lecciones
            </button>
          ) : pendingCount > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAiBatch(pendingLessons)}
              className={
                hasFailedPending
                  ? "flex min-h-11 items-center gap-2 rounded-xl border border-danger/40 bg-danger-bg px-4 text-xs font-semibold text-danger disabled:opacity-60"
                  : "flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
              }
            >
              {hasFailedPending ? (
                <>
                  <RefreshCw className="h-4 w-4" /> Reintentar fallidas ({pendingCount})
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" /> Generar {pendingCount}{" "}
                  {pendingCount === 1 ? "pendiente" : "pendientes"}
                </>
              )}
            </button>
          ) : (
            <div className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-success-bg px-3 text-xs font-semibold text-success">
              <CheckCircle2 className="h-4 w-4" /> {totalCount}/{totalCount} resúmenes listos
            </div>
          )}
        </div>
      )}

      {aiProgress && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-tint-border bg-tint p-3.5 text-xs font-semibold text-tint-text">
          <span className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            {aiProgress}
          </span>
          <button
            type="button"
            onClick={stopAiBatch}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-danger/40 bg-danger-bg px-3 text-xs font-semibold text-danger"
          >
            <Square className="h-3.5 w-3.5 fill-current" /> Detener
          </button>
        </div>
      )}

      <div className="space-y-2.5">
        {listToRender.map((l) => {
          const d = getDraft(l);
          const isGenerated = isLessonDraftReady(l, d);
          const isExpanded = Boolean(expandedIds[l.id]);
          const hasInvalid = Boolean(invalidLessonIds?.has(l.id));
          return (
            <article
              key={l.id}
              className={`rounded-2xl border p-4 ${
                hasInvalid ? "border-danger/60 bg-danger-bg/20 ring-1 ring-danger/20" : "border-border bg-bg"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-fg">
                    L{l.lessonNumber}: {l.title ?? `Lección ${l.lessonNumber}`}
                  </p>
                  <p className="mt-0.5 text-[11px] text-fg-muted">
                    {l.classSundayDate ? formatSantiagoDate(l.classSundayDate) : "Sin fecha"}
                    {l.biblePassage ? ` · ${l.biblePassage}` : ""}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    isGenerated ? "bg-success-bg text-success" : "bg-tint text-warning"
                  }`}
                >
                  {isGenerated ? "Lista" : "Pendiente"}
                </span>
              </div>

              <button
                type="button"
                onClick={() => toggleExpand(l.id)}
                className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
              >
                {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                Contenido
              </button>

              {isExpanded && (
                <div className="mt-3 space-y-3 border-t border-border pt-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Título de lección</label>
                    <input
                      type="text"
                      maxLength={120}
                      disabled={isFinished || busy}
                      value={d.title}
                      onChange={(e) => updateDraft(l, { title: e.target.value })}
                      className="min-h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs text-fg disabled:bg-locked-bg"
                    />
                  </div>

                  {needsManualSourceText(l) && (
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-fg-muted">
                        Texto base para IA (PDF sin texto seleccionable)
                      </label>
                      <textarea
                        rows={3}
                        disabled={isFinished || busy}
                        value={d.sourceText}
                        onChange={(e) => updateDraft(l, { sourceText: e.target.value })}
                        placeholder="Pega aquí el texto de esta lección (mínimo 30 caracteres) para habilitar la generación con IA..."
                        className="w-full rounded-xl border border-border bg-surface p-2.5 text-xs text-fg disabled:bg-locked-bg"
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Cita bíblica base</label>
                    <input
                      type="text"
                      maxLength={80}
                      disabled={isFinished || busy}
                      value={d.biblePassage}
                      onChange={(e) => updateDraft(l, { biblePassage: e.target.value })}
                      placeholder="Ej. Génesis 1:1-31"
                      className="min-h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs text-fg disabled:bg-locked-bg"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-fg-muted">
                      Resumen para padres (separa párrafos con línea en blanco)
                    </label>
                    <textarea
                      rows={4}
                      disabled={isFinished || busy}
                      value={d.parentSummary}
                      onChange={(e) => updateDraft(l, { parentSummary: e.target.value })}
                      placeholder={isGenerated ? "" : "Aún no generado. Presiona el botón de abajo para generar con IA..."}
                      className="w-full rounded-xl border border-border bg-surface p-2.5 text-xs text-fg disabled:bg-locked-bg"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-fg-muted">
                      Preguntas de refuerzo (una por línea, 2 a 5)
                    </label>
                    <textarea
                      rows={3}
                      disabled={isFinished || busy}
                      value={d.reinforcementQuestions}
                      onChange={(e) => updateDraft(l, { reinforcementQuestions: e.target.value })}
                      placeholder="Ej. ¿Cómo podemos mostrar el amor de Dios esta semana?"
                      className="w-full rounded-xl border border-border bg-surface p-2.5 text-xs text-fg disabled:bg-locked-bg"
                    />
                  </div>

                  {unit.status === "ACTIVE" && (
                    <div>
                      <label htmlFor={`vis-${l.id}`} className="mb-1 block text-[11px] font-semibold text-fg-muted">
                        Visibilidad familias y Push
                      </label>
                      <CompactSelect
                        id={`vis-${l.id}`}
                        ariaLabel={`Visibilidad familias lección ${l.lessonNumber}`}
                        disabled={busy}
                        value={l.scheduleStatus}
                        onChange={(val) =>
                          void onChangeLessonStatus(l.id, val as AdminLessonItem["scheduleStatus"])
                        }
                        className="w-full min-w-0"
                        triggerClassName="min-h-10 bg-surface text-xs font-medium"
                        options={Object.entries(LESSON_STATUS_LABELS).map(([val, label]) => ({
                          value: val,
                          label,
                        }))}
                      />
                    </div>
                  )}

                  {!isFinished && (
                    <div className="flex flex-wrap gap-2">
                      {!isGenerated ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleGenerateSingle(l)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
                        >
                          <Sparkles className="h-3.5 w-3.5" /> Generar Lección {l.lessonNumber}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => requestRegenerate(l)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-tint px-3.5 text-xs font-semibold text-tint-text hover:bg-tint-border/50 disabled:opacity-60"
                        >
                          <RefreshCw className="h-3.5 w-3.5" /> Regenerar
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveManual(l)}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-surface px-3.5 text-xs font-semibold text-fg hover:bg-bg disabled:opacity-60"
                      >
                        <Save className="h-3.5 w-3.5" /> Guardar lección
                      </button>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      <ConfirmDialog
        open={Boolean(pendingRegenerateLesson)}
        title={`¿Regenerar Lección ${pendingRegenerateLesson?.lessonNumber ?? ""} con IA?`}
        description="Se volverán a generar el resumen para padres y las preguntas de refuerzo, sobrescribiendo el contenido actual de esta lección."
        confirmLabel="Sí, regenerar"
        variant="primary"
        busy={busy}
        onClose={() => setPendingRegenerateLesson(null)}
        onConfirm={async () => {
          if (!pendingRegenerateLesson) return;
          try {
            await handleGenerateSingle(pendingRegenerateLesson);
          } finally {
            setPendingRegenerateLesson(null);
          }
        }}
      />
    </div>
  );
}
