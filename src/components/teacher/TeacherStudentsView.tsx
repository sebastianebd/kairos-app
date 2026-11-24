"use client";

import { BottomSheetModal } from "@/components/ui/BottomSheetModal";
import { CompactSelect } from "@/components/ui/CompactSelect";
import { useToast } from "@/components/ui/ToastProvider";

import { Baby, ChevronRight, HeartHandshake, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { formatSantiagoDate } from "@/lib/timezone";
import type { TeacherClassItem, TeacherStudentDetail } from "./types";

export function TeacherStudentsView({ scope = "assigned" }: { scope?: "assigned" | "all" }) {
  const [classes, setClasses] = useState<TeacherClassItem[]>([]);
  const [selectedClassId, setSelectedClassId] = useState("");
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const setError = useCallback(
    (msg: string | null) => {
      if (msg) toast.error(msg);
    },
    [toast],
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [detail, setDetail] = useState<TeacherStudentDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const loadClasses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/classes?scope=${scope}`);
      const body = (await res.json().catch(() => ({}))) as { classes?: TeacherClassItem[]; error?: string };
      if (!res.ok || !body.classes) {
        setError(body.error ?? "No se pudieron cargar tus alumnos");
        return;
      }
      setClasses(body.classes);
      const preferred = body.classes.find((c) => c.status === "ACTIVE") ?? body.classes[0];
      if (preferred) setSelectedClassId((prev) => prev || preferred.id);
    } catch {
      setError("Error de conexión al cargar alumnos");
    } finally {
      setLoading(false);
    }
  }, [scope, setError]);

  useEffect(() => {
    void loadClasses();
  }, [loadClasses]);

  async function openStudent(studentId: string) {
    setDetail(null);
    setModalOpen(true);
    setLoadingDetail(true);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/students/${studentId}?scope=${scope}`);
      const body = (await res.json().catch(() => ({}))) as { student?: TeacherStudentDetail; error?: string };
      if (!res.ok || !body.student) {
        setError(body.error ?? "No se pudo cargar la ficha del alumno");
        setModalOpen(false);
        return;
      }
      setDetail(body.student);
    } catch {
      setError("Error de conexión al cargar ficha");
      setModalOpen(false);
    } finally {
      setLoadingDetail(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="h-20 animate-pulse rounded-2xl bg-border/60" />
        <div className="h-44 animate-pulse rounded-2xl bg-border/60" />
      </div>
    );
  }

  const currentClass = classes.find((c) => c.id === selectedClassId) ?? null;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <h1 className="text-lg font-bold text-fg">Alumnos y Ficha Interna</h1>
        <p className="mt-1 text-xs text-fg-muted">
          Toca un niño para consultar cuidados especiales, alergias y preferencias de aprendizaje.
        </p>

        {classes.length > 0 && (
          <CompactSelect
            ariaLabel="Seleccionar clase"
            value={selectedClassId}
            onChange={(val) => {
              setSelectedClassId(val);
              setModalOpen(false);
            }}
            className="mt-3 w-full"
            triggerClassName="min-h-11 bg-bg text-sm font-medium"
            options={classes.map((c) => ({
              value: c.id,
              label: `${c.name} (${c.students.length} activos)`,
            }))}
          />
        )}
      </section>

      {classes.length === 0 ? (
        <section className="rounded-2xl border border-border bg-surface p-5 text-sm text-fg-muted">
          {scope === "all"
            ? "Aún no existen clases registradas."
            : "No tienes clases asignadas por el momento."}
        </section>
      ) : (
        currentClass && (
        <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
          {currentClass.students.length === 0 ? (
            <p className="text-sm text-fg-muted">No hay alumnos activos en esta clase.</p>
          ) : (
            <ul className="space-y-2">
              {currentClass.students.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => void openStudent(s.id)}
                    className="flex min-h-12 w-full items-center justify-between rounded-xl border border-border bg-bg px-3.5 py-2.5 text-left transition-colors hover:border-primary/40"
                  >
                    <span className="flex items-center gap-2.5 font-semibold text-fg">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-tint text-primary">
                        <Baby className="h-4 w-4" />
                      </span>
                      {s.fullName}
                    </span>
                    <ChevronRight className="h-4 w-4 text-fg-muted" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}

      <BottomSheetModal
        open={modalOpen}
        title={loadingDetail ? "Cargando ficha..." : (detail?.fullName ?? "Ficha interna")}
        subtitle={detail ? `Ficha interna · ${detail.className}` : "Ficha interna"}
        onClose={() => setModalOpen(false)}
        footer={
          <button
            type="button"
            onClick={() => setModalOpen(false)}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-border bg-bg px-4 text-sm font-semibold text-fg transition-colors hover:bg-tint"
          >
            Cerrar
          </button>
        }
      >
        {loadingDetail || !detail ? (
          <div className="space-y-3">
            <div className="h-16 animate-pulse rounded-xl bg-border/50" />
            <div className="h-20 animate-pulse rounded-xl bg-border/50" />
            <div className="h-20 animate-pulse rounded-xl bg-border/50" />
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="rounded-xl border border-border bg-bg p-3">
              <p className="text-xs font-semibold text-fg-muted">Edad / Nacimiento</p>
              <p className="mt-0.5 font-medium tabular-nums text-fg">
                {detail.birthDate
                  ? `${detail.ageYears ?? "—"} años (${formatSantiagoDate(detail.birthDate)})`
                  : "Sin fecha registrada"}
              </p>
            </div>

            <div className="rounded-xl border border-tint-border bg-tint p-3">
              <p className="flex items-center gap-1.5 text-xs font-bold text-tint-text">
                <HeartHandshake className="h-4 w-4" />
                Cuidados especiales / Alergias
              </p>
              <p className="mt-1 whitespace-pre-line text-sm text-fg">
                {detail.specialCare || "Sin cuidados especiales registrados."}
              </p>
            </div>

            <div className="rounded-xl border border-border bg-bg p-3">
              <p className="flex items-center gap-1.5 text-xs font-bold text-fg-muted">
                <Sparkles className="h-4 w-4 text-primary" />
                Preferencias de aprendizaje
              </p>
              {detail.preferences.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {detail.preferences.map((pref) => (
                    <span
                      key={pref}
                      className="rounded-full border border-tint-border bg-tint px-2.5 py-0.5 text-xs font-semibold text-tint-text"
                    >
                      {pref}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-1 text-xs text-fg-muted">Sin etiquetas registradas.</p>
              )}
              {detail.preferencesNotes && (
                <p className="mt-2 whitespace-pre-line text-xs text-fg">{detail.preferencesNotes}</p>
              )}
            </div>
          </div>
        )}
      </BottomSheetModal>
    </div>
  );
}
