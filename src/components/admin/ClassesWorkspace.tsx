"use client";

import { CompactSelect } from "@/components/ui/CompactSelect";

import { Archive, CalendarDays, Edit3, FileUp, History, Plus, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { BottomSheetModal } from "@/components/ui/BottomSheetModal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";
import { ClassFormModal } from "./ClassFormModal";
import { UploadMaterialModal } from "./UploadMaterialModal";
import {
  formatUnitPeriodLabel,
  getUnitDisplayBadge,
  getUnitPeriodYear,
  type AdminClassItem,
  type AdminUnitSummaryItem,
  type TeacherOption,
} from "./types";

function UnitSummaryRow({ unit }: { unit: AdminUnitSummaryItem }) {
  const badge = getUnitDisplayBadge(unit);
  const period = formatUnitPeriodLabel(unit);
  return (
    <Link
      href={`/admin/clases/programacion?unitId=${encodeURIComponent(unit.id)}`}
      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-border bg-bg px-3 py-2 text-left transition-colors hover:border-primary/50"
    >
      <div className="min-w-0">
        <p className="truncate text-xs font-bold text-fg">
          U{unit.orderNumber}: {unit.title}
        </p>
        <p className="text-[11px] text-fg-muted">
          {period} · {unit.lessonCount} lecciones
        </p>
      </div>
      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
        {badge.label}
      </span>
    </Link>
  );
}

export function ClassesWorkspace({
  initialClasses = [],
  teacherOptions = [],
  initialUnitSummaries = [],
}: {
  initialClasses?: AdminClassItem[];
  teacherOptions?: TeacherOption[];
  initialUnitSummaries?: AdminUnitSummaryItem[];
}) {
  const [classesList, setClassesList] = useState<AdminClassItem[]>(() => initialClasses ?? []);
  const [unitsList, setUnitsList] = useState<AdminUnitSummaryItem[]>(() => initialUnitSummaries ?? []);

  const [classModalOpen, setClassModalOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<AdminClassItem | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const [historyClassId, setHistoryClassId] = useState<string | null>(null);
  const [historyYearFilter, setHistoryYearFilter] = useState<string>("ALL");
  const [expandedDraftClassIds, setExpandedDraftClassIds] = useState<Record<string, boolean>>({});

  const toast = useToast();
  const [busyClassId, setBusyClassId] = useState<string | null>(null);
  const [pendingClassToggle, setPendingClassToggle] = useState<AdminClassItem | null>(null);
  const setError = useCallback((msg: string | null) => {
    if (msg) toast.error(msg);
  }, [toast]);
  const setNotice = useCallback((msg: string | null) => {
    if (msg) toast.success(msg);
  }, [toast]);

  const activeClasses = classesList.filter((c) => c.status === "ACTIVE");
  const pendingMaterialsCount = unitsList.filter((u) => u.status === "DRAFT" && !u.hasSchedule).length;

  async function reloadWorkspace() {
    const [clsRes, unitsRes] = await Promise.all([
      fetch("/api/admin/classes"),
      fetch("/api/admin/units?view=summary"),
    ]);
    if (clsRes.ok) {
      const clsBody = (await clsRes.json()) as { items: AdminClassItem[] };
      setClassesList(clsBody.items);
    }
    if (unitsRes.ok) {
      const unitsBody = (await unitsRes.json()) as { items: AdminUnitSummaryItem[] };
      setUnitsList(unitsBody.items);
    }
  }

  async function toggleClassStatus(c: AdminClassItem) {
    setError(null);
    setNotice(null);
    setBusyClassId(c.id);
    try {
      const nextStatus = c.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE";
      const res = await fetch(`/api/admin/classes/${c.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "No se pudo cambiar el estado de la clase");
        return;
      }
      await reloadWorkspace();
      setNotice(nextStatus === "ARCHIVED" ? "Clase archivada" : "Clase reactivada");
    } catch {
      setError("Error de conexión al actualizar la clase");
    } finally {
      setBusyClassId(null);
    }
  }

  const historyClass = classesList.find((c) => c.id === historyClassId) ?? null;
  const historyUnitsAll = useMemo(() => {
    if (!historyClassId) return [];
    return unitsList
      .filter((u) => u.classId === historyClassId && u.status === "FINISHED")
      .sort((a, b) => {
        const ra = a.lastSundayDate ?? a.createdAt;
        const rb = b.lastSundayDate ?? b.createdAt;
        if (ra !== rb) return rb.localeCompare(ra);
        return b.orderNumber - a.orderNumber;
      });
  }, [historyClassId, unitsList]);

  const historyYears = useMemo(
    () => Array.from(new Set(historyUnitsAll.map((u) => getUnitPeriodYear(u)))).sort((a, b) => b.localeCompare(a)),
    [historyUnitsAll],
  );

  const visibleHistoryUnits = useMemo(
    () =>
      historyYearFilter === "ALL"
        ? historyUnitsAll
        : historyUnitsAll.filter((u) => getUnitPeriodYear(u) === historyYearFilter),
    [historyUnitsAll, historyYearFilter],
  );

  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div>
          <h1 className="text-lg font-bold text-fg">Clases y Programación</h1>
          <p className="mt-0.5 text-xs text-fg-muted">
            Administra cursos, carga materiales PDF y organiza domingos y contenido para padres.
          </p>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => {
              setEditingClass(null);
              setClassModalOpen(true);
            }}
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover"
          >
            <Plus className="h-4 w-4" /> Crear clase
          </button>

          <button
            type="button"
            onClick={() => setUploadModalOpen(true)}
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-tint-border bg-tint px-4 text-sm font-semibold text-tint-text hover:bg-tint-border/40"
          >
            <FileUp className="h-4 w-4" /> Cargar material
          </button>

          <Link
            href="/admin/clases/programacion"
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-bg px-4 text-sm font-semibold text-fg hover:border-primary/50"
          >
            <CalendarDays className="h-4 w-4 text-primary" />
            <span>Programación</span>
            {pendingMaterialsCount > 0 && (
              <span className="rounded-full bg-tint px-2 py-0.5 text-[11px] font-bold text-tint-text">
                {pendingMaterialsCount}
              </span>
            )}
          </Link>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-bold text-fg">Clases registradas ({classesList.length})</h2>
        {classesList.map((c) => {
          const classUnits = unitsList.filter((u) => u.classId === c.id);
          const activeUnits = classUnits
            .filter((u) => u.status === "ACTIVE")
            .sort((a, b) => (a.firstSundayDate ?? a.createdAt).localeCompare(b.firstSundayDate ?? b.createdAt));

          const draftUnits = classUnits
            .filter((u) => u.status === "DRAFT" && u.hasSchedule)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

          const finishedCount = classUnits.filter((u) => u.status === "FINISHED").length;
          const showAllDrafts = Boolean(expandedDraftClassIds[c.id]);
          const visibleDrafts = showAllDrafts ? draftUnits : draftUnits.slice(0, 2);

          return (
            <article key={c.id} className="space-y-3 rounded-2xl border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-bold text-fg">{c.name}</h3>
                  {c.ageRange && <p className="text-xs text-fg-muted">{c.ageRange}</p>}
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    c.status === "ACTIVE" ? "bg-success-bg text-success" : "bg-locked-bg text-locked"
                  }`}
                >
                  {c.status === "ACTIVE" ? "Activa" : "Archivada"}
                </span>
              </div>

              <div className="text-xs text-fg-muted">
                <p>
                  <strong className="text-fg">Alumnos activos:</strong>{" "}
                  <span className="tabular-nums">{c.activeStudentsCount}</span>
                </p>
                <p className="mt-0.5">
                  <strong className="text-fg">Profesores:</strong>{" "}
                  {c.teachers.length > 0 ? c.teachers.map((t) => t.fullName).join(", ") : "Sin asignar"}
                </p>
              </div>

              <div className="space-y-2.5 border-t border-border/80 pt-3">
                {activeUnits.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">
                      En curso ({activeUnits.length})
                    </p>
                    <div className="space-y-1.5">
                      {activeUnits.map((u) => (
                        <UnitSummaryRow key={u.id} unit={u} />
                      ))}
                    </div>
                  </div>
                )}

                {draftUnits.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">
                      Borradores ({draftUnits.length})
                    </p>
                    <div className="space-y-1.5">
                      {visibleDrafts.map((u) => (
                        <UnitSummaryRow key={u.id} unit={u} />
                      ))}
                    </div>
                    {draftUnits.length > 2 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDraftClassIds((prev) => ({ ...prev, [c.id]: !showAllDrafts }))
                        }
                        className="text-xs font-semibold text-primary hover:underline"
                      >
                        {showAllDrafts ? "Ver menos borradores" : `Ver todos los borradores (${draftUnits.length})`}
                      </button>
                    )}
                  </div>
                )}

                {activeUnits.length === 0 && draftUnits.length === 0 && (
                  <p className="text-xs text-fg-muted">Sin publicaciones en curso ni borradores.</p>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingClass(c);
                    setClassModalOpen(true);
                  }}
                  className="flex min-h-11 items-center gap-1.5 rounded-xl border border-border px-3 text-xs font-semibold text-fg hover:bg-bg"
                >
                  <Edit3 className="h-3.5 w-3.5" /> Editar
                </button>
                <button
                  type="button"
                  disabled={busyClassId === c.id}
                  onClick={() => setPendingClassToggle(c)}
                  className="flex min-h-11 items-center gap-1.5 rounded-xl border border-border px-3 text-xs font-semibold text-fg-muted hover:bg-bg disabled:opacity-60"
                >
                  {c.status === "ACTIVE" ? (
                    <>
                      <Archive className="h-3.5 w-3.5" /> Archivar
                    </>
                  ) : (
                    <>
                      <RotateCcw className="h-3.5 w-3.5" /> Reactivar
                    </>
                  )}
                </button>
                {finishedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryYearFilter("ALL");
                      setHistoryClassId(c.id);
                    }}
                    className="flex min-h-11 items-center gap-1.5 rounded-xl border border-tint-border bg-tint px-3 text-xs font-semibold text-tint-text hover:bg-tint-border/40"
                  >
                    <History className="h-3.5 w-3.5" /> Historial ({finishedCount})
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </section>

      <ClassFormModal
        open={classModalOpen}
        editingClass={editingClass}
        teacherOptions={teacherOptions}
        onClose={() => setClassModalOpen(false)}
        onSaved={async (msg) => {
          setError(null);
          setNotice(msg);
          await reloadWorkspace();
        }}
      />

      <UploadMaterialModal
        open={uploadModalOpen}
        activeClasses={activeClasses}
        onClose={() => setUploadModalOpen(false)}
        onProcessed={async ({ lessonCount, scannedWarning }) => {
          setError(null);
          await reloadWorkspace();
          setNotice(
            scannedWarning
              ? `Material guardado (${lessonCount} lecciones), pero parece escaneado. Presiona "Programación" para armar las clases y pegar el texto.`
              : `Material cargado (${lessonCount} lecciones y títulos extraídos). Presiona "Programación" para armar las clases.`,
          );
        }}
      />

      <BottomSheetModal
        open={Boolean(historyClassId)}
        title={historyClass ? `Historial · ${historyClass.name}` : "Historial"}
        subtitle={`${historyUnitsAll.length} unidad(es) finalizada(s) ordenadas de más reciente a más antigua.`}
        onClose={() => setHistoryClassId(null)}
        footer={
          <button
            type="button"
            onClick={() => setHistoryClassId(null)}
            className="min-h-11 w-full rounded-xl border border-border px-4 text-sm font-semibold text-fg"
          >
            Cerrar
          </button>
        }
      >
        <div className="space-y-3">
          {historyUnitsAll.length > 6 && historyYears.length > 1 && (
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="history-year-filter" className="text-xs font-semibold text-fg-muted">
                Filtrar por año
              </label>
              <CompactSelect
                id="history-year-filter"
                ariaLabel="Filtrar historial por año"
                value={historyYearFilter}
                onChange={(val) => setHistoryYearFilter(val)}
                className="min-w-44"
                triggerClassName="min-h-10 bg-bg text-xs font-medium"
                options={[
                  { value: "ALL", label: `Todos los años (${historyUnitsAll.length})` },
                  ...historyYears.map((yr) => ({ value: yr, label: yr })),
                ]}
              />
            </div>
          )}

          <div className="space-y-2">
            {visibleHistoryUnits.map((u) => (
              <UnitSummaryRow key={u.id} unit={u} />
            ))}
          </div>
        </div>
      </BottomSheetModal>

      <ConfirmDialog
        open={Boolean(pendingClassToggle)}
        title={
          pendingClassToggle?.status === "ACTIVE"
            ? `¿Archivar clase «${pendingClassToggle.name}»?`
            : `¿Reactivar clase «${pendingClassToggle?.name ?? ""}»?`
        }
        description={
          pendingClassToggle?.status === "ACTIVE"
            ? "La clase dejará de aparecer como activa para nuevas cargas o asignaciones. Su historial se conservará intacto."
            : "La clase volverá a figurar como activa para unidades, profesores y alumnos."
        }
        confirmLabel={pendingClassToggle?.status === "ACTIVE" ? "Sí, archivar" : "Sí, reactivar"}
        variant={pendingClassToggle?.status === "ACTIVE" ? "danger" : "primary"}
        busy={Boolean(pendingClassToggle && busyClassId === pendingClassToggle.id)}
        onClose={() => setPendingClassToggle(null)}
        onConfirm={async () => {
          if (!pendingClassToggle) return;
          try {
            await toggleClassStatus(pendingClassToggle);
          } finally {
            setPendingClassToggle(null);
          }
        }}
      />
    </div>
  );
}
