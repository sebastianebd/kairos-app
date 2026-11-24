import type { Role } from "@/lib/roles";

export const ROLE_DISPLAY_LABELS: Record<Role, string> = {
  SUPER_ADMIN: "Administrador",
  TEACHER: "Profesor",
  PARENT: "Apoderado",
};

export const MODE_MENU_LABELS: Record<Role, string> = {
  SUPER_ADMIN: "Modo Administrador",
  TEACHER: "Modo Profesor",
  PARENT: "Modo Padre / Apoderado",
};

export function getRoleDisplayLabel(role: string): string {
  if (role === "SUPER_ADMIN") return ROLE_DISPLAY_LABELS.SUPER_ADMIN;
  if (role === "TEACHER") return ROLE_DISPLAY_LABELS.TEACHER;
  if (role === "PARENT") return ROLE_DISPLAY_LABELS.PARENT;
  return role;
}

export function formatRolesSummary(roles: readonly Role[]): string {
  return roles.map((r) => getRoleDisplayLabel(r)).join(" · ");
}
