"use client";

import { CompactSelect } from "@/components/ui/CompactSelect";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";

import { Edit3, KeyRound, UserPlus, UserX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { AdminUserListItem } from "@/lib/admin-users";
import { ROLE_DISPLAY_LABELS } from "@/lib/role-labels";
import { formatRutForInput } from "@/lib/rut";
import { UserFormModal } from "./UserFormModal";

export type AdminUserItem = AdminUserListItem;

const ROLE_TEXT = {
  SUPER_ADMIN: ROLE_DISPLAY_LABELS.SUPER_ADMIN,
  TEACHER: ROLE_DISPLAY_LABELS.TEACHER,
  PARENT: "Padre / Tutor",
};

const ACCOUNT_STATUS = {
  PENDING_ONBOARDING: { label: "Cuenta Pendiente", textCls: "text-warning font-semibold", dotCls: "bg-warning" },
  ACTIVE: { label: "Cuenta Activa", textCls: "text-success font-semibold", dotCls: "bg-success" },
  INACTIVE: { label: "Cuenta Desactivada", textCls: "text-danger font-semibold", dotCls: "bg-danger" },
} as const;

function formatPresenceBadge(lastSeen: string | null, isOnline: boolean, nowMs: number): string {
  if (isOnline) return "En línea";
  if (!lastSeen) return "Offline";
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(lastSeen).getTime()) / 1000));
  if (diffSec < 3600) return `Offline · hace ${Math.max(2, Math.floor(diffSec / 60))} min`;
  if (diffSec < 86400) return `Offline · hace ${Math.floor(diffSec / 3600)} h`;
  return `Offline · hace ${Math.floor(diffSec / 86400)} d`;
}

export function UsersManager({
  initialUsers,
  initialNowMs,
  currentUserId,
}: {
  initialUsers: AdminUserItem[];
  initialNowMs: number;
  currentUserId: string;
}) {
  const router = useRouter();
  const [items, setItems] = useState<AdminUserItem[]>(initialUsers);
  const [nowMs, setNowMs] = useState(initialNowMs);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [presenceFilter, setPresenceFilter] = useState<"" | "ONLINE" | "OFFLINE">("");
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminUserItem | null>(null);

  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    type: "revoke" | "toggle";
    user: AdminUserItem;
  } | null>(null);
  const setError = useCallback((msg: string | null) => {
    if (msg) toast.error(msg);
  }, [toast]);
  const setNotice = useCallback((msg: string | null) => {
    if (msg) toast.success(msg);
  }, [toast]);

  async function reload() {
    const res = await fetch("/api/admin/users", { cache: "no-store" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? "No se pudo actualizar la lista de usuarios");
    }
    const data = (await res.json()) as { items: AdminUserItem[]; serverNowMs?: number };
    setItems(data.items);
    setNowMs(data.serverNowMs ?? Date.now());
  }

  // Sincroniza reloj tras hidratar y refresca cada ~15s (solo si pestaña visible).
  useEffect(() => {
    setNowMs(Date.now());
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void reload().catch(() => {});
    }, 15_000);
    return () => clearInterval(t);
  }, []);

  function openCreateModal() {
    setEditing(null);
    setUserModalOpen(true);
  }

  function startEdit(u: AdminUserItem) {
    setEditing(u);
    setUserModalOpen(true);
  }

  async function revokeUserSessions(u: AdminUserItem) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/users/${u.id}/revoke-sessions`, { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "No se pudieron revocar las sesiones");
        return;
      }
      await reload();
      setNotice(`Sesiones de ${u.fullName} revocadas`);
    } catch {
      setError("Error de conexión al revocar sesiones");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(u: AdminUserItem) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const nextStatus = u.status === "INACTIVE" ? "ACTIVE" : "INACTIVE";
      const res = await fetch(`/api/admin/users/${u.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "No se pudo cambiar estado");
        return;
      }
      await reload();
      setNotice(nextStatus === "INACTIVE" ? `${u.fullName} desactivado y sesiones cerradas` : `${u.fullName} reactivado`);
    } catch {
      setError("Error de conexión al actualizar estado");
    } finally {
      setBusy(false);
    }
  }

  const filtered = items.filter((u) => {
    if (roleFilter && !u.roles.includes(roleFilter as "SUPER_ADMIN" | "TEACHER" | "PARENT")) return false;
    if (presenceFilter === "ONLINE" && !u.isOnline) return false;
    if (presenceFilter === "OFFLINE" && u.isOnline) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return u.fullName.toLowerCase().includes(q) || u.rut.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-fg">Usuarios</h1>
            <p className="mt-0.5 text-xs text-fg-muted">
              Pre-registra usuarios, administra roles y supervisa sesiones activas.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={openCreateModal}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60 sm:w-auto"
          >
            <UserPlus className="h-4 w-4" /> Crear usuario
          </button>
        </div>
      </section>

      <section className="space-y-3">
        <div className="space-y-2">
          <input
            type="search"
            placeholder="Buscar nombre, RUT o correo..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-border bg-surface px-3.5 text-sm text-fg outline-none focus:border-primary"
          />
          <div className="grid grid-cols-2 gap-2">
            <CompactSelect
              ariaLabel="Filtrar por rol"
              value={roleFilter}
              onChange={(val) => setRoleFilter(val)}
              className="w-full min-w-0"
              triggerClassName="min-h-11 bg-surface text-sm"
              options={[
                { value: "", label: "Todos los roles" },
                { value: "PARENT", label: "Padres" },
                { value: "TEACHER", label: "Profesores" },
                { value: "SUPER_ADMIN", label: "Administrador" },
              ]}
            />
            <CompactSelect
              ariaLabel="Filtrar por presencia"
              value={presenceFilter}
              onChange={(val) => setPresenceFilter(val as "" | "ONLINE" | "OFFLINE")}
              className="w-full min-w-0"
              triggerClassName="min-h-11 bg-surface text-sm"
              options={[
                { value: "", label: "Online / Offline" },
                { value: "ONLINE", label: "Online" },
                { value: "OFFLINE", label: "Offline" },
              ]}
            />
          </div>
        </div>

        <p className="text-xs text-fg-muted">
          Mostrando {filtered.length} {filtered.length === 1 ? "usuario" : "usuarios"}
        </p>

        {filtered.map((u) => {
          const accountStatus = ACCOUNT_STATUS[u.status];
          const isSelf = u.id === currentUserId;
          const isParent = u.roles.includes("PARENT");
          const hasRelation = isParent || u.classes.length > 0;
          return (
            <article key={u.id} className="space-y-3 rounded-2xl border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate font-bold text-fg">
                    {u.fullName} {isSelf && <span className="text-xs font-medium text-primary">(Tú)</span>}
                  </h3>
                  <p className="mt-0.5 truncate text-xs tabular-nums text-fg-muted">
                    {formatRutForInput(u.rut)} · {u.email}
                  </p>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    u.isOnline ? "bg-success-bg text-success" : "bg-locked-bg text-locked"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${u.isOnline ? "bg-success" : "bg-locked"}`}
                  />
                  {formatPresenceBadge(u.lastSeenAt, u.isOnline, nowMs)}
                </span>
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {u.roles.map((r) => (
                      <span
                        key={r}
                        className="rounded-md border border-border bg-bg px-2 py-0.5 font-semibold text-fg"
                      >
                        {ROLE_TEXT[r]}
                      </span>
                    ))}
                  </div>
                  <span className={`inline-flex items-center gap-1.5 ${accountStatus.textCls}`}>
                    <span aria-hidden="true" className={`h-2 w-2 rounded-full ${accountStatus.dotCls}`} />
                    {accountStatus.label}
                  </span>
                </div>

                {hasRelation && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-fg-muted">
                    {isParent && (
                      <span>
                        Hijos vinculados: <strong className="font-semibold text-fg">{u.childrenCount}</strong>
                      </span>
                    )}
                    {u.classes.length > 0 && (
                      <span>
                        Clases: <strong className="font-semibold text-fg">{u.classes.map((c) => c.name).join(", ")}</strong>
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className={`grid gap-2 border-t border-border/60 pt-3 ${isSelf ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"}`}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => startEdit(u)}
                  className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-fg hover:bg-tint disabled:opacity-60"
                >
                  <Edit3 className="h-3.5 w-3.5 shrink-0" /> Editar
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPendingAction({ type: "revoke", user: u })}
                  className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-bg px-3 text-xs font-semibold text-fg-muted hover:bg-tint disabled:opacity-60"
                >
                  <KeyRound className="h-3.5 w-3.5 shrink-0" /> Revocar sesiones
                </button>
                {!isSelf && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPendingAction({ type: "toggle", user: u })}
                    className={`col-span-2 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold disabled:opacity-60 sm:col-span-1 ${
                      u.status === "INACTIVE"
                        ? "border-success/40 bg-success-bg text-success"
                        : "border-danger/30 bg-danger-bg text-danger"
                    }`}
                  >
                    <UserX className="h-3.5 w-3.5 shrink-0" />
                    {u.status === "INACTIVE" ? "Reactivar" : "Desactivar"}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </section>

      <UserFormModal
        open={userModalOpen}
        editingUser={editing}
        currentUserId={currentUserId}
        onClose={() => {
          setUserModalOpen(false);
          setEditing(null);
        }}
        onSaved={async (msg) => {
          await reload();
          router.refresh();
          setNotice(msg);
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction?.type === "revoke"
            ? `¿Revocar sesiones de ${pendingAction.user.fullName}?`
            : pendingAction?.user.status === "INACTIVE"
              ? `¿Reactivar a ${pendingAction.user.fullName}?`
              : `¿Desactivar a ${pendingAction?.user.fullName ?? ""}?`
        }
        description={
          pendingAction?.type === "revoke"
            ? "Se cerrarán todas las sesiones activas de este usuario y deberá volver a ingresar con un código OTP."
            : pendingAction?.user.status === "INACTIVE"
              ? "El usuario recuperará su acceso activo según el rol asignado."
              : "Se bloqueará inmediatamente el acceso al sistema y se cerrarán todas sus sesiones activas."
        }
        confirmLabel={
          pendingAction?.type === "revoke"
            ? "Sí, revocar sesiones"
            : pendingAction?.user.status === "INACTIVE"
              ? "Sí, reactivar"
              : "Sí, desactivar"
        }
        variant={
          pendingAction?.type === "toggle" && pendingAction.user.status === "INACTIVE" ? "primary" : "danger"
        }
        busy={busy}
        onClose={() => setPendingAction(null)}
        onConfirm={async () => {
          if (!pendingAction) return;
          try {
            if (pendingAction.type === "revoke") {
              await revokeUserSessions(pendingAction.user);
            } else {
              await toggleActive(pendingAction.user);
            }
          } finally {
            setPendingAction(null);
          }
        }}
      />
    </div>
  );
}
