import { asc, eq, inArray } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { lessons, unitSpecialSundays, units } from "@/db/schema";
import { recordAuditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { jsonError, parseBody, withErrorHandling } from "@/lib/http";
import { computeUnlockAtFromSunday } from "@/lib/timezone";
import { assertUnitCompleteForActive, DomainHttpError, getActiveClassTeacherIds } from "@/lib/unit-schedule";
import { adminUnitSchedulePutSchema, uuidV4Schema } from "@/lib/validators";

type RouteCtx = { params: Promise<{ id: string }> };

/** Guarda la programación flexible de los N domingos: fecha + lección + profesor asignado de la clase. */
export const PUT = withErrorHandling(async (req: NextRequest, ctx: RouteCtx) => {
  const auth = await requireAuth(req, { allowedRoles: ["SUPER_ADMIN"] });
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!uuidV4Schema.safeParse(id).success) return jsonError(400, "ID de unidad inválido");

  const parsed = await parseBody(req, adminUnitSchedulePutSchema);
  if (!parsed.ok) return parsed.response;

  const [unit] = await db.select().from(units).where(eq(units.id, id)).limit(1);
  if (!unit) return jsonError(404, "Unidad no encontrada");
  if (unit.status === "FINISHED") {
    return jsonError(409, "No se puede modificar la programación de una unidad finalizada");
  }

  const unitLessons = await db
    .select({ id: lessons.id })
    .from(lessons)
    .where(eq(lessons.unitId, id));
  if (unitLessons.length === 0) {
    return jsonError(400, "La unidad aún no tiene lecciones cargadas");
  }
  if (parsed.data.slots.length !== unitLessons.length) {
    return jsonError(400, `La programación debe incluir exactamente las ${unitLessons.length} lecciones de la unidad`);
  }

  const unitLessonIds = new Set(unitLessons.map((l) => l.id));
  if (!parsed.data.slots.every((s) => unitLessonIds.has(s.lessonId))) {
    return jsonError(400, "Una o más lecciones no pertenecen a esta unidad");
  }

  const requestedTeacherIds = Array.from(
    new Set(
      [
        ...parsed.data.slots.map((s) => s.assignedTeacherId),
        ...parsed.data.specialSundays.map((sp) => sp.assignedTeacherId),
      ].filter((t): t is string => Boolean(t)),
    ),
  );
  if (requestedTeacherIds.length > 0) {
    const allowedSet = await getActiveClassTeacherIds(db, unit.classId);
    if (!requestedTeacherIds.every((tid) => allowedSet.has(tid))) {
      return jsonError(400, "Solo puedes asignar profesores activos que pertenezcan a esta clase");
    }
  }

  try {
    const result = await db.transaction(async (tx) => {
      for (const slot of parsed.data.slots) {
        await tx
          .update(lessons)
          .set({
            classSundayDate: slot.sundayDate,
            unlockAt: slot.sundayDate ? computeUnlockAtFromSunday(slot.sundayDate) : null,
            assignedTeacherId: slot.assignedTeacherId,
          })
          .where(eq(lessons.id, slot.lessonId));
      }

      await tx.delete(unitSpecialSundays).where(eq(unitSpecialSundays.unitId, id));
      if (parsed.data.specialSundays.length > 0) {
        await tx.insert(unitSpecialSundays).values(
          parsed.data.specialSundays.map((sp) => ({
            unitId: id,
            sundayDate: sp.sundayDate,
            mode: sp.mode,
            assignedTeacherId: sp.mode === "NA" ? null : sp.assignedTeacherId,
            note: sp.note,
          })),
        );
      }

      if (unit.status === "ACTIVE") {
        await assertUnitCompleteForActive(tx, unit);
      }

      await recordAuditLog(
        {
          actorUserId: auth.user.id,
          actorRole: "SUPER_ADMIN",
          action: "UNIT_SCHEDULE_SAVE",
          entityType: "unit",
          entityId: id,
          details: {
            classId: unit.classId,
            assignedTeachersCount: requestedTeacherIds.length,
            specialSundaysCount: parsed.data.specialSundays.length,
          },
        },
        tx,
      );

      const [savedLessons, savedSpecial] = await Promise.all([
        tx.select().from(lessons).where(inArray(lessons.unitId, [id])),
        tx
          .select()
          .from(unitSpecialSundays)
          .where(eq(unitSpecialSundays.unitId, id))
          .orderBy(asc(unitSpecialSundays.sundayDate)),
      ]);

      return { savedLessons, savedSpecial };
    });

    result.savedLessons.sort((a, b) => a.lessonNumber - b.lessonNumber);
    return NextResponse.json({
      ok: true,
      lessons: result.savedLessons,
      specialSundays: result.savedSpecial,
    });
  } catch (err) {
    if (err instanceof DomainHttpError) return jsonError(err.status, err.message);
    throw err;
  }
});
