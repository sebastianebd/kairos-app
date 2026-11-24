"use client";

import { Plus, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { BottomSheetModal } from "@/components/ui/BottomSheetModal";
import { adminClassSchema, adminUpdateClassSchema } from "@/lib/validators";
import type { AdminClassItem, TeacherOption } from "./types";

export function ClassFormModal({
  open,
  editingClass,
  teacherOptions,
  onClose,
  onSaved,
}: {
  open: boolean;
  editingClass: AdminClassItem | null;
  teacherOptions: TeacherOption[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}) {
  const [name, setName] = useState("");
  const [ageRange, setAgeRange] = useState("");
  const [selectedTeachers, setSelectedTeachers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingClass) {
      setName(editingClass.name);
      setAgeRange(editingClass.ageRange ?? "");
      setSelectedTeachers(editingClass.teachers.map((t) => t.teacherId ?? t.id));
    } else {
      setName("");
      setAgeRange("");
      setSelectedTeachers([]);
    }
  }, [open, editingClass]);

  function toggleTeacher(id: string) {
    setSelectedTeachers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const payload = editingClass
      ? { name, ageRange: ageRange.trim() === "" ? null : ageRange, teacherIds: selectedTeachers }
      : { name, ageRange, teacherIds: selectedTeachers };

    const parsed = editingClass
      ? adminUpdateClassSchema.safeParse(payload)
      : adminClassSchema.safeParse(payload);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Revisa los campos");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(editingClass ? `/api/admin/classes/${editingClass.id}` : "/api/admin/classes", {
        method: editingClass ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "No se pudo guardar la clase");
        return;
      }
      await onSaved(editingClass ? "Clase actualizada correctamente." : "Clase creada correctamente.");
      onClose();
    } catch {
      setError("Error de conexión al guardar la clase");
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheetModal
      open={open}
      title={editingClass ? "Editar clase" : "Crear clase"}
      subtitle="Define el nombre, rango de edad y profesores asignados."
      preventClose={busy}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-11 rounded-xl border border-border px-4 text-sm font-semibold text-fg disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="class-modal-form"
            disabled={busy}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
          >
            {editingClass ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {busy ? "Guardando..." : editingClass ? "Guardar cambios" : "Crear clase"}
          </button>
        </div>
      }
    >
      <form id="class-modal-form" onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="cls-modal-name" className="mb-1 block text-sm font-semibold text-fg">
            Nombre de clase
          </label>
          <input
            id="cls-modal-name"
            type="text"
            maxLength={60}
            required
            placeholder="Ej. Párvulos 3-5 años"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-border px-3.5 text-sm text-fg outline-none focus:border-primary"
          />
        </div>

        <div>
          <label htmlFor="cls-modal-age" className="mb-1 block text-sm font-semibold text-fg">
            Rango de edad / descripción (opcional)
          </label>
          <input
            id="cls-modal-age"
            type="text"
            maxLength={80}
            placeholder="Ej. Niños de 3 a 5 años"
            value={ageRange}
            onChange={(e) => setAgeRange(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-border px-3.5 text-sm text-fg outline-none focus:border-primary"
          />
        </div>

        <div>
          <p className="mb-1.5 text-sm font-semibold text-fg">Profesores asignados</p>
          {teacherOptions.length === 0 ? (
            <p className="text-xs text-fg-muted">No hay profesores creados aún.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {teacherOptions.map((t) => (
                <label
                  key={t.id}
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-bg px-3 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={selectedTeachers.includes(t.id)}
                    onChange={() => toggleTeacher(t.id)}
                    className="h-4 w-4 accent-primary"
                  />
                  <span className="truncate font-medium text-fg">
                    {t.fullName}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        {error && <p className="rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger">{error}</p>}
      </form>
    </BottomSheetModal>
  );
}
