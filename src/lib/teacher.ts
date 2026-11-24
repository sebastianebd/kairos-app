import { and, asc, eq, inArray } from "drizzle-orm";
import type { NextRequest, NextResponse } from "next/server";
import { db, type DbOrTx } from "@/db";
import { classes, classTeachers } from "@/db/schema";
import { hasRole, type AuthUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { uuidV4Schema } from "@/lib/validators";

export type TeacherScope = "assigned" | "all";

/**
 * Resuelve el alcance efectivo para rutas `/api/teacher/*`:
 * `"all"` SOLO se habilita cuando `rawScope === "all"` y el actor tiene rol `SUPER_ADMIN`.
 * En cualquier otro caso degrada de forma segura a `"assigned"`.
 */
export function resolveTeacherScope(user: Pick<AuthUser, "roles">, rawScope?: string | null): TeacherScope {
  return rawScope === "all" && hasRole(user, "SUPER_ADMIN") ? "all" : "assigned";
}

export function resolveTeacherScopeFromReq(user: Pick<AuthUser, "roles">, req: NextRequest): TeacherScope {
  return resolveTeacherScope(user, new URL(req.url).searchParams.get("scope"));
}

export type AuthorizedClassResult =
  | { ok: true; classRow: typeof classes.$inferSelect }
  | { ok: false; response: NextResponse };

/** Verifica existencia de clase y acceso según `scope` (`"all"` para supervisión `SUPER_ADMIN`, `"assigned"` exige `class_teachers`). */
export async function assertTeacherClassAccess(
  user: AuthUser,
  classId: string,
  scope: TeacherScope = "assigned",
  executor: DbOrTx = db,
): Promise<AuthorizedClassResult> {
  if (!uuidV4Schema.safeParse(classId).success) {
    return { ok: false, response: jsonError(400, "ID de clase inválido") };
  }

  const [classRow] = await executor.select().from(classes).where(eq(classes.id, classId)).limit(1);
  if (!classRow) {
    return { ok: false, response: jsonError(404, "Clase no encontrada") };
  }

  const effectiveScope = resolveTeacherScope(user, scope);
  if (effectiveScope !== "all") {
    const [assigned] = await executor
      .select({ classId: classTeachers.classId })
      .from(classTeachers)
      .where(and(eq(classTeachers.classId, classId), eq(classTeachers.teacherId, user.id)))
      .limit(1);

    if (!assigned) {
      return { ok: false, response: jsonError(403, "No tienes acceso a una clase no asignada") };
    }
  }

  return { ok: true, classRow };
}

/** Obtiene las clases accesibles según `scope` (`"assigned"`: `class_teachers`; `"all"` + `SUPER_ADMIN`: todas). */
export async function listAccessibleClasses(user: AuthUser, scope: TeacherScope = "assigned") {
  if (resolveTeacherScope(user, scope) === "all") {
    return db
      .select({
        id: classes.id,
        name: classes.name,
        ageRange: classes.ageRange,
        status: classes.status,
      })
      .from(classes)
      .orderBy(asc(classes.status), asc(classes.createdAt));
  }

  return db
    .select({
      id: classes.id,
      name: classes.name,
      ageRange: classes.ageRange,
      status: classes.status,
    })
    .from(classTeachers)
    .innerJoin(classes, eq(classTeachers.classId, classes.id))
    .where(eq(classTeachers.teacherId, user.id))
    .orderBy(asc(classes.status), asc(classes.createdAt));
}

export async function getTeacherAssignedClassIds(teacherId: string): Promise<string[]> {
  const rows = await db
    .select({ classId: classTeachers.classId })
    .from(classTeachers)
    .where(eq(classTeachers.teacherId, teacherId));
  return rows.map((r) => r.classId);
}

/** Obtiene los IDs de clase visibles según `scope` y un `requestedClassId` opcional. */
export async function getTeacherClassFilterIds(
  user: AuthUser,
  requestedClassId?: string,
  scope: TeacherScope = "assigned",
): Promise<string[] | NextResponse> {
  const effectiveScope = resolveTeacherScope(user, scope);
  if (requestedClassId) {
    const access = await assertTeacherClassAccess(user, requestedClassId, effectiveScope);
    if (!access.ok) return access.response;
    return [requestedClassId];
  }
  if (effectiveScope !== "all") {
    return getTeacherAssignedClassIds(user.id);
  }
  const all = await db.select({ id: classes.id }).from(classes);
  return all.map((c) => c.id);
}

export { inArray };
