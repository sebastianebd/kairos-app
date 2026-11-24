import { and, asc, eq, ne } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { classTeachers, lessons, unitSpecialSundays, units, users } from "@/db/schema";
import { recordAuditLog } from "@/lib/audit";
import { userHasRoleSql } from "@/lib/db-roles";
import { getPgErrorInfo } from "@/lib/http";
import type { Role } from "@/lib/security";
import {
  addCalendarDays,
  computeUnlockAtFromSunday,
  currentMondayStartUtc,
  currentWeekSundayInSantiago,
} from "@/lib/timezone";
import { getUnitPublishReadinessIssues } from "@/lib/validators";

export class DomainHttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Asigna los N domingos consecutivos (`startSunday + 7*i`) y su `unlock_at` lunes 00:01 Chile. */
export async function assignConsecutiveSundays(unitId: string, startSundayYmd: string, existingTx?: DbOrTx) {
  const run = async (tx: DbOrTx) => {
    const unitLessons = await tx
      .select()
      .from(lessons)
      .where(eq(lessons.unitId, unitId))
      .orderBy(asc(lessons.lessonNumber));

    if (unitLessons.length === 0) {
      throw new DomainHttpError(400, "Debes subir y procesar el PDF antes de asignar las fechas");
    }

    for (const l of unitLessons) {
      const sunday = addCalendarDays(startSundayYmd, (l.lessonNumber - 1) * 7);
      await tx
        .update(lessons)
        .set({ classSundayDate: sunday, unlockAt: computeUnlockAtFromSunday(sunday) })
        .where(eq(lessons.id, l.id));
    }

    return tx.select().from(lessons).where(eq(lessons.unitId, unitId)).orderBy(asc(lessons.lessonNumber));
  };

  return existingTx ? run(existingTx) : db.transaction(run);
}

/** Obtiene los IDs de profesores activos (con rol TEACHER y no inactivos) asignados a una clase. */
export async function getActiveClassTeacherIds(tx: DbOrTx, classId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ teacherId: classTeachers.teacherId })
    .from(classTeachers)
    .innerJoin(users, eq(classTeachers.teacherId, users.id))
    .where(and(eq(classTeachers.classId, classId), ne(users.status, "INACTIVE"), userHasRoleSql(users.roles, "TEACHER")));
  return new Set(rows.map((r) => r.teacherId));
}

/** Valida que toda la programación y contenido para padres de la unidad estén 100% completos. */
export async function assertUnitCompleteForActive(
  tx: DbOrTx,
  unit: { id: string; classId: string },
) {
  const [unitLessons, unitSpecials, activeTeacherIds] = await Promise.all([
    tx.select().from(lessons).where(eq(lessons.unitId, unit.id)).orderBy(asc(lessons.lessonNumber)),
    tx.select().from(unitSpecialSundays).where(eq(unitSpecialSundays.unitId, unit.id)).orderBy(asc(unitSpecialSundays.sundayDate)),
    getActiveClassTeacherIds(tx, unit.classId),
  ]);

  if (unitLessons.length < 1) {
    throw new DomainHttpError(400, "Debes cargar el material y las lecciones antes de publicar la unidad");
  }

  const issues = getUnitPublishReadinessIssues({
    lessons: unitLessons,
    specialSundays: unitSpecials.map((sp) => ({
      key: sp.id,
      sundayDate: sp.sundayDate,
      mode: sp.mode === "FREE" ? "FREE" : "NA",
      assignedTeacherId: sp.assignedTeacherId,
    })),
    activeTeacherIds,
  });

  if (issues.length > 0) {
    const suffix = issues.length > 1 ? ` (y ${issues.length - 1} pendiente(s) más)` : "";
    throw new DomainHttpError(400, `${issues[0].message}${suffix}`);
  }

  return unitLessons;
}

/** Publica una unidad `DRAFT` -> `ACTIVE` validando PDF, programación completa (incl. profesores y Clase libre) y material para padres. */
export async function activateUnit(unitId: string, actor: { id: string; roles?: readonly Role[] }, existingTx?: DbOrTx) {
  const run = async (tx: DbOrTx) => {
    const [unit] = await tx.select().from(units).where(eq(units.id, unitId)).limit(1).for("update");
    if (!unit) throw new DomainHttpError(404, "Unidad no encontrada");
    if (unit.status !== "DRAFT") throw new DomainHttpError(409, "Solo se pueden publicar unidades en borrador");
    if (!unit.pdfStorageKey) {
      throw new DomainHttpError(400, "Debes subir y validar el PDF de la unidad antes de activarla");
    }

    const unitLessons = await assertUnitCompleteForActive(tx, unit);

    // Evita envíos retroactivos: marca push_sent=true en lecciones cuyo lunes ya quedó atrás.
    const mondayStart = currentMondayStartUtc();
    for (const l of unitLessons) {
      if (l.unlockAt && l.unlockAt < mondayStart && !l.pushSent) {
        await tx.update(lessons).set({ pushSent: true }).where(eq(lessons.id, l.id));
      }
    }

    const [activated] = await tx.update(units).set({ status: "ACTIVE" }).where(eq(units.id, unitId)).returning();
    await recordAuditLog(
      {
        actorUserId: actor.id,
        actorRole: "SUPER_ADMIN",
        action: "UNIT_ACTIVATE",
        entityType: "unit",
        entityId: unitId,
        details: { classId: unit.classId, title: unit.title },
      },
      tx,
    );
    return activated;
  };

  try {
    return existingTx ? await run(existingTx) : await db.transaction(run);
  } catch (err) {
    if (err instanceof DomainHttpError) throw err;
    if (getPgErrorInfo(err).code === "23505") {
      throw new DomainHttpError(409, "Esta clase ya tiene una unidad activa.");
    }
    throw err;
  }
}

/**
 * Desplaza calendario en +7 días (`postpone`) o -7 días (`unpostpone`) sobre lecciones `SCHEDULED`
 * con `lesson_number >= fromLessonNumber`, recalculando `unlock_at` en `America/Santiago` (DST safe).
 */
export async function shiftUnitSchedule(params: {
  unitId: string;
  direction: 1 | -1;
  fromLessonNumber?: number;
  actor: { id: string; roles?: readonly Role[] };
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const mondayStart = currentMondayStartUtc(now);
  const currentWeekSunday = currentWeekSundayInSantiago(now);

  return db.transaction(async (tx) => {
    const [unit] = await tx.select().from(units).where(eq(units.id, params.unitId)).limit(1).for("update");
    if (!unit) throw new DomainHttpError(404, "Unidad no encontrada");
    if (unit.status === "FINISHED") throw new DomainHttpError(409, "No se puede reprogramar una unidad finalizada");

    const allLessonsRaw = await tx
      .select()
      .from(lessons)
      .where(eq(lessons.unitId, params.unitId))
      .orderBy(asc(lessons.lessonNumber))
      .for("update");

    // Orden cronológico para soportar programación flexible donde el orden de domingos no coincida con 1..14.
    const allLessons = [...allLessonsRaw].sort((a, b) => {
      const da = a.classSundayDate ?? "9999-99-99";
      const dbStr = b.classSundayDate ?? "9999-99-99";
      if (da !== dbStr) return da.localeCompare(dbStr);
      return a.lessonNumber - b.lessonNumber;
    });

    let targetFrom = params.fromLessonNumber;
    let pivotSunday: string | null = null;
    if (targetFrom === undefined) {
      const candidate = allLessons.find(
        (l) =>
          l.scheduleStatus === "SCHEDULED" &&
          l.classSundayDate !== null &&
          l.unlockAt !== null &&
          ((l.unlockAt >= mondayStart && !l.pushSent) || l.unlockAt >= now),
      );
      if (!candidate) {
        throw new DomainHttpError(409, "No hay lecciones programadas futuras pendientes para reprogramar");
      }
      targetFrom = candidate.lessonNumber;
      pivotSunday = candidate.classSundayDate;
    } else {
      const pivotRow = allLessons.find((l) => l.lessonNumber === targetFrom);
      pivotSunday = pivotRow?.classSundayDate ?? null;
    }

    const toShift = allLessons.filter((l) => {
      if (l.scheduleStatus !== "SCHEDULED" || l.classSundayDate === null) return false;
      if (pivotSunday !== null) return l.classSundayDate >= pivotSunday;
      return l.lessonNumber >= targetFrom!;
    });
    if (toShift.length === 0) {
      throw new DomainHttpError(409, "No hay lecciones programadas desde esa fecha/lección");
    }

    const deltaDays = params.direction * 7;
    const allSpecial = await tx
      .select()
      .from(unitSpecialSundays)
      .where(eq(unitSpecialSundays.unitId, params.unitId))
      .orderBy(asc(unitSpecialSundays.sundayDate))
      .for("update");

    const effectivePivot = pivotSunday ?? toShift[0].classSundayDate!;
    let vacatedSpecialToDelete: string | null = null;
    const shiftedLessonIds = new Set(toShift.map((l) => l.id));
    const fixedLessonDates = new Set(
      allLessons.filter((l) => !shiftedLessonIds.has(l.id) && l.classSundayDate).map((l) => l.classSundayDate!),
    );

    if (params.direction === -1) {
      const firstShifted = toShift[0];
      const newFirstSunday = addCalendarDays(firstShifted.classSundayDate!, -7);

      if (newFirstSunday < currentWeekSunday) {
        throw new DomainHttpError(409, "No se puede revertir una lección hacia una semana pasada cerrada");
      }

      const firstShiftedIdx = allLessons.findIndex((l) => l.id === firstShifted.id);
      if (firstShiftedIdx > 0) {
        const prevLesson = allLessons[firstShiftedIdx - 1];
        if (prevLesson?.classSundayDate && newFirstSunday <= prevLesson.classSundayDate) {
          throw new DomainHttpError(
            409,
            `No se puede revertir: la lección ${firstShifted.lessonNumber} chocaría con la lección ${prevLesson.lessonNumber}`,
          );
        }
      }

      const blockingSpecial = allSpecial.find((sp) => sp.sundayDate === newFirstSunday);
      if (blockingSpecial) {
        if (blockingSpecial.mode === "FREE" && (blockingSpecial.assignedTeacherId !== null || Boolean(blockingSpecial.note))) {
          throw new DomainHttpError(
            409,
            "No se puede revertir: el domingo anterior tiene una clase Libre asignada. Quítala o pásala a N/A antes de revertir.",
          );
        }
        vacatedSpecialToDelete = blockingSpecial.id;
      }

      for (const l of toShift) {
        const candidateDate = addCalendarDays(l.classSundayDate!, -7);
        if (fixedLessonDates.has(candidateDate)) {
          throw new DomainHttpError(409, "No se puede revertir: la fecha destino ya está ocupada por otra lección");
        }
      }
    }

    const updatedLessons = [];
    for (const l of toShift) {
      const nextSunday = addCalendarDays(l.classSundayDate!, deltaDays);
      const nextUnlockAt = computeUnlockAtFromSunday(nextSunday);
      const [u] = await tx
        .update(lessons)
        .set({ classSundayDate: nextSunday, unlockAt: nextUnlockAt })
        .where(eq(lessons.id, l.id))
        .returning();
      updatedLessons.push(u);
    }

    if (vacatedSpecialToDelete) {
      await tx.delete(unitSpecialSundays).where(eq(unitSpecialSundays.id, vacatedSpecialToDelete));
    }

    const specialToShift = allSpecial
      .filter((sp) => sp.id !== vacatedSpecialToDelete && sp.sundayDate >= effectivePivot)
      .sort((a, b) =>
        params.direction === 1 ? b.sundayDate.localeCompare(a.sundayDate) : a.sundayDate.localeCompare(b.sundayDate),
      );

    for (const sp of specialToShift) {
      const nextSunday = addCalendarDays(sp.sundayDate, deltaDays);
      await tx
        .update(unitSpecialSundays)
        .set({ sundayDate: nextSunday })
        .where(eq(unitSpecialSundays.id, sp.id));
    }

    let insertedSpecialSunday: typeof unitSpecialSundays.$inferSelect | null = null;
    if (params.direction === 1) {
      const [inserted] = await tx
        .insert(unitSpecialSundays)
        .values({
          unitId: params.unitId,
          sundayDate: effectivePivot,
          mode: "NA",
          assignedTeacherId: null,
          note: null,
        })
        .returning();
      insertedSpecialSunday = inserted ?? null;
    }

    await recordAuditLog(
      {
        actorUserId: params.actor.id,
        actorRole: "SUPER_ADMIN",
        action: params.direction === 1 ? "UNIT_POSTPONE" : "UNIT_UNPOSTPONE",
        entityType: "unit",
        entityId: params.unitId,
        details: {
          fromLessonNumber: targetFrom,
          shiftedCount: updatedLessons.length,
          ...(insertedSpecialSunday ? { specialSundayDate: insertedSpecialSunday.sundayDate } : {}),
        },
      },
      tx,
    );

    return {
      fromLessonNumber: targetFrom,
      shiftedCount: updatedLessons.length,
      updatedLessons,
      insertedSpecialSunday,
    };
  });
}
