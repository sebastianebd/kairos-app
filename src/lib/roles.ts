// Helpers puros de roles (100% client-safe: sin node:crypto ni next/server).

export type Role = "SUPER_ADMIN" | "TEACHER" | "PARENT";

export const ROLE_PRIORITY: readonly Role[] = ["SUPER_ADMIN", "TEACHER", "PARENT"];

/** Deduplica y ordena un conjunto de roles según prioridad canónica (SUPER_ADMIN > TEACHER > PARENT). */
export function normalizeRoles(roles: readonly Role[]): Role[] {
  const set = new Set<Role>(roles);
  return ROLE_PRIORITY.filter((r) => set.has(r));
}

export function hasRole(user: { roles: readonly Role[] }, role: Role): boolean {
  return user.roles.includes(role);
}

export function hasAnyRole(user: { roles: readonly Role[] }, allowed: readonly Role[]): boolean {
  return allowed.some((r) => user.roles.includes(r));
}

export function sameRoleSet(a: readonly Role[], b: readonly Role[]): boolean {
  const na = normalizeRoles(a);
  const nb = normalizeRoles(b);
  return na.length === nb.length && na.every((r, idx) => r === nb[idx]);
}

export function getPrimaryRole(roles: readonly Role[]): Role {
  for (const candidate of ROLE_PRIORITY) {
    if (roles.includes(candidate)) return candidate;
  }
  return "PARENT";
}

export function modeHomePath(mode: Role): string {
  if (mode === "SUPER_ADMIN") return "/admin";
  if (mode === "TEACHER") return "/profesor/asistencia";
  return "/lecciones";
}

export function homePathForRoles(roles: readonly Role[]): string {
  return modeHomePath(getPrimaryRole(roles));
}
