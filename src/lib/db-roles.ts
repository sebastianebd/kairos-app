import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Role } from "@/lib/security";

/** Predicado SQL parametrizado para consultar pertenencia de rol sobre `users.roles` (`text[]`). */
export function userHasRoleSql(column: AnyPgColumn, role: Role) {
  return sql`${role} = ANY(${column})`;
}
