import { and, eq, inArray } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { classTeachers, lessons, parentStudents, unitSpecialSundays, units, users } from "@/db/schema";
import { actorRoleFor, recordAuditLog } from "@/lib/audit";
import {
  invalidatePendingOtps,
  normalizeRoles,
  requireAuth,
  revokeAllSessions,
  revokeOtherSessions,
  sameRoleSet,
  type Role,
} from "@/lib/auth";
import { userHasRoleSql } from "@/lib/db-roles";
import { getPgErrorInfo, jsonError, parseBody, withErrorHandling } from "@/lib/http";
import { adminUpdateUserSchema, uuidV4Schema } from "@/lib/validators";

type RouteCtx = { params: Promise<{ id: string }> };

class GuardrailError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const PATCH = withErrorHandling(async (req: NextRequest, ctx: RouteCtx) => {
  const auth = await requireAuth(req, { allowedRoles: ["SUPER_ADMIN"] });
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!uuidV4Schema.safeParse(id).success) return jsonError(400, "ID de usuario inválido");

  const parsed = await parseBody(req, adminUpdateUserSchema);
  if (!parsed.ok) return parsed.response;

  const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!existing) return jsonError(404, "Usuario no encontrado");

  const existingRoles = normalizeRoles(existing.roles as Role[]);
  const nextRoles = parsed.data.roles ? normalizeRoles(parsed.data.roles) : existingRoles;

  // Auto-protección del Administrador (docs/03 §4): no puede auto-desactivarse ni quitarse SUPER_ADMIN.
  if (id === auth.user.id) {
    if (parsed.data.roles !== undefined && !nextRoles.includes("SUPER_ADMIN")) {
      return jsonError(403, "No puedes quitarte tu propio rol de Administrador");
    }
    if (parsed.data.status !== undefined && parsed.data.status !== "ACTIVE") {
      return jsonError(403, "No puedes desactivar tu propia cuenta");
    }
  }

  const emailChanged = parsed.data.email !== undefined && parsed.data.email !== existing.email;
  const rolesChanged = parsed.data.roles !== undefined && !sameRoleSet(existingRoles, nextRoles);
  const deactivated = parsed.data.status === "INACTIVE" && existing.status !== "INACTIVE";
  const reactivated = parsed.data.status === "ACTIVE" && existing.status === "INACTIVE";
  const nextStatus =
    parsed.data.status === "ACTIVE" && existing.status === "INACTIVE" && !existing.onboardedAt
      ? "PENDING_ONBOARDING"
      : parsed.data.status;

  const patchValues: Partial<typeof users.$inferInsert> = {};
  if (parsed.data.fullName !== undefined) patchValues.fullName = parsed.data.fullName;
  if (parsed.data.email !== undefined) patchValues.email = parsed.data.email;
  if (parsed.data.phone !== undefined) patchValues.phone = parsed.data.phone ?? null;
  if (parsed.data.roles !== undefined) patchValues.roles = nextRoles;
  if (nextStatus !== undefined) patchValues.status = nextStatus;

  if (Object.keys(patchValues).length === 0) {
    return jsonError(400, "Debes enviar al menos un campo para actualizar");
  }

  const existingHasAdmin = existingRoles.includes("SUPER_ADMIN");
  const existingHasTeacher = existingRoles.includes("TEACHER");
  const existingHasParent = existingRoles.includes("PARENT");
  const adminRemoved = existingHasAdmin && !nextRoles.includes("SUPER_ADMIN");
  const teacherRemoved = existingHasTeacher && !nextRoles.includes("TEACHER");
  const parentRemoved = existingHasParent && !nextRoles.includes("PARENT");
  const actorRole = actorRoleFor(auth.user, { area: "admin" });

  try {
    const updated = await db.transaction(async (tx) => {
      // 1. Garantía transaccional de al menos 1 SUPER_ADMIN ACTIVE (al quitar rol o desactivar).
      if (existingHasAdmin && existing.status === "ACTIVE" && (adminRemoved || deactivated)) {
        const activeAdmins = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.status, "ACTIVE"), userHasRoleSql(users.roles, "SUPER_ADMIN")))
          .for("update");
        const remaining = activeAdmins.filter((a) => a.id !== id);
        if (remaining.length === 0) {
          throw new GuardrailError(409, "Debe quedar al menos un Administrador activo en el sistema");
        }
      }

      // 2. Protección TEACHER: bloquea 409 al quitar rol o desactivar si tiene asignaciones en unidad ACTIVE.
      if (existingHasTeacher && (teacherRemoved || deactivated)) {
        const [activeLesson] = await tx
          .select({ id: lessons.id })
          .from(lessons)
          .innerJoin(units, eq(lessons.unitId, units.id))
          .where(and(eq(lessons.assignedTeacherId, id), eq(units.status, "ACTIVE")))
          .limit(1);

        const [activeSpecial] = !activeLesson
          ? await tx
              .select({ id: unitSpecialSundays.id })
              .from(unitSpecialSundays)
              .innerJoin(units, eq(unitSpecialSundays.unitId, units.id))
              .where(
                and(
                  eq(unitSpecialSundays.assignedTeacherId, id),
                  eq(unitSpecialSundays.mode, "FREE"),
                  eq(units.status, "ACTIVE"),
                ),
              )
              .limit(1)
          : [undefined];

        if (activeLesson || activeSpecial) {
          throw new GuardrailError(
            409,
            "No puedes quitar el rol Profesor ni desactivar al usuario mientras tenga domingos o lecciones asignadas en una unidad activa. Reasígnalas primero en Programación.",
          );
        }

        // Solo al quitar el rol TEACHER (MR-13): limpia class_teachers y borradores DRAFT (conserva FINISHED e historial).
        // Si solo se desactiva manteniendo TEACHER, se conservan para permitir reactivación limpia.
        if (teacherRemoved) {
          await tx.delete(classTeachers).where(eq(classTeachers.teacherId, id));

          const draftUnits = await tx.select({ id: units.id }).from(units).where(eq(units.status, "DRAFT"));
          if (draftUnits.length > 0) {
            const draftUnitIds = draftUnits.map((u) => u.id);
            await tx
              .update(lessons)
              .set({ assignedTeacherId: null })
              .where(and(eq(lessons.assignedTeacherId, id), inArray(lessons.unitId, draftUnitIds)));
            await tx
              .update(unitSpecialSundays)
              .set({ assignedTeacherId: null })
              .where(and(eq(unitSpecialSundays.assignedTeacherId, id), inArray(unitSpecialSundays.unitId, draftUnitIds)));
          }
        }
      }

      // 3. Protección PARENT: bloquea 409 al quitar rol si mantiene alumnos vinculados en parent_students.
      if (parentRemoved) {
        const [linked] = await tx
          .select({ studentId: parentStudents.studentId })
          .from(parentStudents)
          .where(eq(parentStudents.parentId, id))
          .limit(1);
        if (linked) {
          throw new GuardrailError(
            409,
            "No puedes quitar el rol Padre / Apoderado mientras tenga alumnos vinculados. Desvincúlalos primero desde Alumnos.",
          );
        }
      }

      const [row] = await tx.update(users).set(patchValues).where(eq(users.id, id)).returning();

      if (emailChanged || deactivated || (rolesChanged && id !== auth.user.id)) {
        await revokeAllSessions(id, tx);
        await invalidatePendingOtps(id, tx);
      } else if (rolesChanged && id === auth.user.id) {
        await revokeOtherSessions(id, auth.sessionId, tx);
        await invalidatePendingOtps(id, tx);
      }

      if (emailChanged) {
        await recordAuditLog(
          {
            actorUserId: auth.user.id,
            actorRole,
            action: "USER_EMAIL_CHANGED",
            entityType: "user",
            entityId: id,
            details: { beforeEmail: existing.email, afterEmail: row.email },
          },
          tx,
        );
      }

      if (deactivated) {
        await recordAuditLog(
          {
            actorUserId: auth.user.id,
            actorRole,
            action: "USER_DEACTIVATE",
            entityType: "user",
            entityId: id,
            details: { rut: row.rut },
          },
          tx,
        );
      }

      const profileFieldsChanged =
        rolesChanged ||
        (parsed.data.fullName !== undefined && parsed.data.fullName !== existing.fullName) ||
        (parsed.data.phone !== undefined && (parsed.data.phone ?? null) !== existing.phone) ||
        reactivated;

      if (profileFieldsChanged || (!emailChanged && !deactivated)) {
        await recordAuditLog(
          {
            actorUserId: auth.user.id,
            actorRole,
            action: "USER_UPDATE",
            entityType: "user",
            entityId: id,
            details: {
              beforeRoles: existingRoles,
              afterRoles: normalizeRoles(row.roles as Role[]),
              beforeStatus: existing.status,
              afterStatus: row.status,
            },
          },
          tx,
        );
      }

      return { ...row, roles: normalizeRoles(row.roles as Role[]) };
    });

    return NextResponse.json({ item: updated });
  } catch (err) {
    if (err instanceof GuardrailError) {
      return jsonError(err.status, err.message);
    }
    const pg = getPgErrorInfo(err);
    if (pg.code === "23505") {
      return jsonError(409, "Ya existe otro usuario registrado con ese correo");
    }
    throw err;
  }
});
