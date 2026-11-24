"use client";

import { BottomSheetModal } from "@/components/ui/BottomSheetModal";
import { CompactSelect } from "@/components/ui/CompactSelect";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";

import { Baby, Edit3, History, Plus, UserX } from "lucide-react";
import { useCallback, useState } from "react";
import { formatSantiagoDate } from "@/lib/timezone";
import { StudentFormModal } from "./StudentFormModal";

type ClassOption = { id: string; name: string; status: string };
type ParentOption = { id: string; fullName: string; rut: string; status: string };

export type AdminStudentItem = {
  id: string;
  classId: string;
  className: string;
  fullName: string;
  birthDate: string | null;
  specialCare: string | null;
  preferences: string[] | null;
  preferencesNotes: string | null;
  status: string;
  parents: { parentId: string; fullName: string; rut: string; status: string; relationship: string | null }[];
  classHistory: { id: string; classId: string; className: string; assignedAt: string; unassignedAt: string | null }[];
};

export function StudentsManager({
  initialStudents,
  classOptions,
  parentOptions,
}: {
  initialStudents: AdminStudentItem[];
  classOptions: ClassOption[];
  parentOptions: ParentOption[];
}) {
  const [items, setItems] = useState<AdminStudentItem[]>(initialStudents);
  const [search, setSearch] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminStudentItem | null>(null);
  const [historyStudentId, setHistoryStudentId] = useState<string | null>(null);
  const historyStudent = items.find((s) => s.id === historyStudentId) ?? null;

  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [pendingStudentToggle, setPendingStudentToggle] = useState<AdminStudentItem | null>(null);
  const setError = useCallback((msg: string | null) => {
    if (msg) toast.error(msg);
  }, [toast]);
  const setNotice = useCallback((msg: string | null) => {
    if (msg) toast.success(msg);
  }, [toast]);

  async function reload() {
    const res = await fetch("/api/admin/students");
    if (res.ok) {
      const data = (await res.json()) as { items: AdminStudentItem[] };
      setItems(data.items);
    }
  }

  function openCreateModal() {
    setEditing(null);
    setStudentModalOpen(true);
  }

  function startEdit(s: AdminStudentItem) {
    setEditing(s);
    setStudentModalOpen(true);
  }

  async function toggleStatus(s: AdminStudentItem) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const nextStatus = s.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
      const res = await fetch(`/api/admin/students/${s.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "No se pudo actualizar el estado del alumno");
        return;
      }
      await reload();
      setNotice(nextStatus === "INACTIVE" ? `${s.fullName} dado de baja (historial conservado)` : `${s.fullName} reactivado`);
    } catch {
      setError("Error de conexión al actualizar estado");
    } finally {
      setBusy(false);
    }
  }

  const filtered = items.filter((s) => {
    if (classFilter && s.classId !== classFilter) return false;
    const q = search.trim().toLowerCase();
    return !q || s.fullName.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-fg">Alumnos</h1>
            <p className="mt-0.5 text-xs text-fg-muted">
              Registra niños, actualiza fichas internas, traslada de clase y vincula apoderados.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={openCreateModal}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60 sm:w-auto"
          >
            <Plus className="h-4 w-4" /> Registrar alumno
          </button>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="search"
            aria-label="Buscar alumno"
            placeholder="Buscar alumno..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-h-11 flex-1 rounded-xl border border-border bg-surface px-3.5 text-sm text-fg outline-none focus:border-primary"
          />
          <CompactSelect
            ariaLabel="Filtrar alumnos por clase"
            value={classFilter}
            onChange={(val) => setClassFilter(val)}
            className="w-full sm:w-48"
            triggerClassName="min-h-11 bg-surface text-sm"
            options={[
              { value: "", label: "Todas las clases" },
              ...classOptions.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
        </div>

        <p className="text-xs text-fg-muted">
          Mostrando {filtered.length} {filtered.length === 1 ? "alumno" : "alumnos"}
        </p>

        {filtered.map((s) => (
          <article key={s.id} className="space-y-3 rounded-2xl border border-border bg-surface p-4">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-tint text-primary">
                  <Baby className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate font-bold text-fg">{s.fullName}</h3>
                  <p className="truncate text-xs text-fg-muted">{s.className}</p>
                </div>
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  s.status === "ACTIVE" ? "bg-success-bg text-success" : "bg-locked-bg text-locked"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${s.status === "ACTIVE" ? "bg-success" : "bg-locked"}`}
                />
                {s.status === "ACTIVE" ? "Activo" : "Inactivo"}
              </span>
            </div>

            <div className="space-y-1.5 text-xs text-fg-muted">
              <div>
                <p className="font-semibold text-fg">Familiares:</p>
                {s.parents.length > 0 ? (
                  <ul className="mt-0.5 space-y-0.5">
                    {s.parents.map((p) => (
                      <li key={p.parentId}>
                        {p.fullName}
                        {p.relationship ? ` (${p.relationship})` : ""}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-0.5">Sin vínculo</p>
                )}
              </div>
              {s.specialCare && (
                <p className="rounded-lg bg-tint px-2.5 py-1.5 text-tint-text">
                  <strong>Cuidados:</strong> {s.specialCare}
                </p>
              )}
              {s.preferences && s.preferences.length > 0 && (
                <p>
                  <strong className="font-semibold text-fg">Preferencias:</strong> {s.preferences.join(", ")}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-border/60 pt-3 sm:grid-cols-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => startEdit(s)}
                className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-fg hover:bg-tint disabled:opacity-60"
              >
                <Edit3 className="h-3.5 w-3.5 shrink-0" /> Editar
              </button>
              <button
                type="button"
                onClick={() => setHistoryStudentId(s.id)}
                className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-fg-muted hover:bg-tint"
              >
                <History className="h-3.5 w-3.5 shrink-0" /> Historial ({s.classHistory.length})
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingStudentToggle(s)}
                className={`col-span-2 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold disabled:opacity-60 sm:col-span-1 ${
                  s.status === "ACTIVE"
                    ? "border-danger/30 bg-danger-bg text-danger"
                    : "border-success/40 bg-success-bg text-success"
                }`}
              >
                <UserX className="h-3.5 w-3.5 shrink-0" /> {s.status === "ACTIVE" ? "Dar de baja" : "Reactivar"}
              </button>
            </div>
          </article>
        ))}
      </section>

      <StudentFormModal
        open={studentModalOpen}
        editingStudent={editing}
        classOptions={classOptions}
        parentOptions={parentOptions}
        onClose={() => {
          setStudentModalOpen(false);
          setEditing(null);
        }}
        onSaved={async (msg) => {
          await reload();
          setNotice(msg);
        }}
      />

      <BottomSheetModal
        open={Boolean(historyStudent)}
        title={historyStudent ? `Historial · ${historyStudent.fullName}` : "Historial"}
        subtitle={
          historyStudent
            ? `${historyStudent.classHistory.length} ${historyStudent.classHistory.length === 1 ? "registro de clase" : "registros de clases"} ordenados del más reciente al más antiguo.`
            : undefined
        }
        onClose={() => setHistoryStudentId(null)}
        footer={
          <button
            type="button"
            onClick={() => setHistoryStudentId(null)}
            className="min-h-11 w-full rounded-xl border border-border px-4 text-sm font-semibold text-fg"
          >
            Cerrar
          </button>
        }
      >
        <div className="space-y-2.5">
          {historyStudent && historyStudent.classHistory.length > 0 ? (
            historyStudent.classHistory.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-bg px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-bold text-fg">{h.className}</p>
                  <p className="mt-0.5 tabular-nums text-fg-muted">
                    Desde {formatSantiagoDate(h.assignedAt)}
                    {h.unassignedAt ? ` hasta ${formatSantiagoDate(h.unassignedAt)}` : ""}
                  </p>
                </div>
                {!h.unassignedAt && (
                  <span className="shrink-0 rounded-full bg-success-bg px-2.5 py-0.5 text-[11px] font-semibold text-success">
                    Actual
                  </span>
                )}
              </div>
            ))
          ) : (
            <p className="py-4 text-center text-xs text-fg-muted">Sin registros de clase aún.</p>
          )}
        </div>
      </BottomSheetModal>

      <ConfirmDialog
        open={Boolean(pendingStudentToggle)}
        title={
          pendingStudentToggle?.status === "ACTIVE"
            ? `¿Dar de baja a ${pendingStudentToggle.fullName}?`
            : `¿Reactivar a ${pendingStudentToggle?.fullName ?? ""}?`
        }
        description={
          pendingStudentToggle?.status === "ACTIVE"
            ? "Dejará de aparecer en la lista activa de asistencia dominical. Su historial de clases y asistencias se conservará."
            : "El alumno volverá a figurar como activo en su clase actual."
        }
        confirmLabel={pendingStudentToggle?.status === "ACTIVE" ? "Sí, dar de baja" : "Sí, reactivar"}
        variant={pendingStudentToggle?.status === "ACTIVE" ? "danger" : "primary"}
        busy={busy}
        onClose={() => setPendingStudentToggle(null)}
        onConfirm={async () => {
          if (!pendingStudentToggle) return;
          try {
            await toggleStatus(pendingStudentToggle);
          } finally {
            setPendingStudentToggle(null);
          }
        }}
      />
    </div>
  );
}
