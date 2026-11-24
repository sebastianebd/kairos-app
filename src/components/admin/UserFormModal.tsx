"use client";

import { Loader2, Save, ShieldAlert, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { BottomSheetModal } from "@/components/ui/BottomSheetModal";
import type { AdminUserListItem } from "@/lib/admin-users";
import { formatRutForInput } from "@/lib/rut";
import { normalizeRoles, type Role } from "@/lib/roles";
import { adminCreateUserSchema, adminUpdateUserSchema } from "@/lib/validators";

const ROLE_OPTIONS: { value: Role; label: string; hint: string }[] = [
  { value: "SUPER_ADMIN", label: "Administrador", hint: "Gestión total y supervisión de clases" },
  { value: "TEACHER", label: "Profesor", hint: "Clases asignadas, asistencia y lecciones" },
  { value: "PARENT", label: "Padre / Apoderado", hint: "Acceso a lecciones de sus hijos vinculados" },
];

export function UserFormModal({
  open,
  editingUser,
  currentUserId,
  onClose,
  onSaved,
}: {
  open: boolean;
  editingUser: AdminUserListItem | null;
  currentUserId: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}) {
  const [rut, setRut] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [roles, setRoles] = useState<Role[]>(["PARENT"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingUser) {
      setRut(formatRutForInput(editingUser.rut));
      setFullName(editingUser.fullName);
      setEmail(editingUser.email);
      setPhone(editingUser.phone ?? "");
      setRoles(normalizeRoles(editingUser.roles));
    } else {
      setRut("");
      setFullName("");
      setEmail("");
      setPhone("");
      setRoles(["PARENT"]);
    }
  }, [open, editingUser]);

  function toggleRole(targetRole: Role) {
    setRoles((prev) => {
      if (prev.includes(targetRole)) {
        return prev.filter((r) => r !== targetRole);
      }
      return normalizeRoles([...prev, targetRole]);
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (editingUser) {
      const parsed = adminUpdateUserSchema.safeParse({
        fullName,
        email,
        phone: phone.trim() === "" ? null : phone,
        roles,
      });
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? "Revisa los datos");
        return;
      }

      setBusy(true);
      try {
        const res = await fetch(`/api/admin/users/${editingUser.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(body.error ?? "No se pudo actualizar el usuario");
          return;
        }
        const msg =
          email.trim().toLowerCase() !== editingUser.email
            ? "Usuario actualizado. Por cambio de correo se cerraron sus sesiones y OTPs."
            : "Usuario actualizado";
        await onSaved(msg);
        onClose();
      } catch {
        setError("Error de conexión al actualizar usuario");
      } finally {
        setBusy(false);
      }
      return;
    }

    const parsed = adminCreateUserSchema.safeParse({ rut, fullName, email, phone, roles });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Revisa los datos");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "No se pudo crear usuario");
        return;
      }
      await onSaved("Usuario pre-registrado en estado Pendiente");
      onClose();
    } catch {
      setError("Error de conexión al crear usuario");
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheetModal
      open={open}
      title={editingUser ? `Editar usuario (${formatRutForInput(editingUser.rut)})` : "Pre-registrar usuario"}
      subtitle={
        editingUser
          ? "Actualiza nombre, correo, teléfono o rol de este usuario."
          : "Ingresa sus datos para habilitar su ingreso con código OTP."
      }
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
            form="user-modal-form"
            disabled={busy}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : editingUser ? (
              <Save className="h-4 w-4" />
            ) : (
              <UserPlus className="h-4 w-4" />
            )}
            {busy ? "Guardando..." : editingUser ? "Guardar usuario" : "Crear usuario"}
          </button>
        </div>
      }
    >
      <form id="user-modal-form" onSubmit={handleSubmit} className="space-y-3.5">
        {!editingUser && (
          <div>
            <label htmlFor="u-modal-rut" className="mb-1 block text-sm font-semibold text-fg">
              RUT
            </label>
            <input
              id="u-modal-rut"
              type="text"
              maxLength={20}
              required
              disabled={busy}
              placeholder="12.345.678-5"
              value={rut}
              onChange={(e) => setRut(formatRutForInput(e.target.value))}
              onPaste={(e) => {
                e.preventDefault();
                setRut(formatRutForInput(e.clipboardData.getData("text")));
              }}
              className="min-h-11 w-full rounded-xl border border-border px-3.5 text-sm tabular-nums text-fg outline-none focus:border-primary disabled:bg-locked-bg"
            />
          </div>
        )}

        <div>
          <label htmlFor="u-modal-name" className="mb-1 block text-sm font-semibold text-fg">
            Nombre completo
          </label>
          <input
            id="u-modal-name"
            type="text"
            maxLength={80}
            required
            disabled={busy}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-border px-3.5 text-sm text-fg outline-none focus:border-primary disabled:bg-locked-bg"
          />
        </div>

        <div>
          <label htmlFor="u-modal-email" className="mb-1 block text-sm font-semibold text-fg">
            Correo electrónico
          </label>
          <input
            id="u-modal-email"
            type="email"
            maxLength={120}
            required
            disabled={busy}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-border px-3.5 text-sm text-fg outline-none focus:border-primary disabled:bg-locked-bg"
          />
        </div>

        <div>
          <label htmlFor="u-modal-phone" className="mb-1 block text-sm font-semibold text-fg">
            Teléfono (opcional)
          </label>
          <input
            id="u-modal-phone"
            type="tel"
            maxLength={15}
            disabled={busy}
            placeholder="+56912345678"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-border px-3.5 text-sm tabular-nums text-fg outline-none focus:border-primary disabled:bg-locked-bg"
          />
        </div>

        <div>
          <p className="mb-1.5 text-sm font-semibold text-fg">Roles (selecciona al menos uno)</p>
          <div className="space-y-2">
            {ROLE_OPTIONS.map((opt) => {
              const checked = roles.includes(opt.value);
              const lockSelfAdmin =
                editingUser?.id === currentUserId && opt.value === "SUPER_ADMIN";
              return (
                <label
                  key={opt.value}
                  className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                    checked
                      ? "border-tint-border bg-tint/60"
                      : "border-border bg-surface hover:border-primary/40"
                  } ${busy || lockSelfAdmin ? "cursor-not-allowed opacity-70" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy || lockSelfAdmin}
                    onChange={() => toggleRole(opt.value)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-fg">{opt.label}</span>
                    <span className="block text-xs text-fg-muted">{opt.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        {editingUser && email.trim().toLowerCase() !== editingUser.email && (
          <p className="flex items-center gap-1.5 rounded-xl bg-tint px-3 py-2 text-xs font-medium text-tint-text">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            {editingUser.id === currentUserId
              ? "Si cambias tu propio correo, tu sesión se cerrará al guardar y deberás ingresar de nuevo."
              : "Al guardar un correo nuevo se revocarán sus sesiones activas y OTPs pendientes."}
          </p>
        )}

        {error && <p className="rounded-xl bg-danger-bg px-3 py-2 text-xs font-medium text-danger">{error}</p>}
      </form>
    </BottomSheetModal>
  );
}
