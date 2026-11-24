import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { lessons, units } from "@/db/schema";
import { recordAuditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { jsonError, parseBody, withErrorHandling } from "@/lib/http";
import { computeUnlockAtFromSunday } from "@/lib/timezone";
import { getActiveClassTeacherIds } from "@/lib/unit-schedule";
import { adminUpdateLessonSchema, getUnitPublishReadinessIssues, uuidV4Schema } from "@/lib/validators";

type RouteCtx = { params: Promise<{ id: string }> };

export const PATCH = withErrorHandling(async (req: NextRequest, ctx: RouteCtx) => {
  const auth = await requireAuth(req, { allowedRoles: ["SUPER_ADMIN"] });
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!uuidV4Schema.safeParse(id).success) return jsonError(400, "ID de lección inválido");

  const parsed = await parseBody(req, adminUpdateLessonSchema);
  if (!parsed.ok) return parsed.response;

  const [existing] = await db
    .select({ lesson: lessons, unitStatus: units.status, unitClassId: units.classId })
    .from(lessons)
    .innerJoin(units, eq(lessons.unitId, units.id))
    .where(eq(lessons.id, id))
    .limit(1);
  if (!existing) return jsonError(404, "Lección no encontrada");
  if (existing.unitStatus === "FINISHED") {
    return jsonError(409, "No se pueden modificar lecciones de una unidad finalizada");
  }

  const patchValues: Partial<typeof lessons.$inferInsert> = {};
  if (parsed.data.title !== undefined) patchValues.title = parsed.data.title;
  if (parsed.data.biblePassage !== undefined) patchValues.biblePassage = parsed.data.biblePassage;
  if (parsed.data.sourceText !== undefined) patchValues.sourceText = parsed.data.sourceText;
  if (parsed.data.parentSummary !== undefined) patchValues.parentSummary = parsed.data.parentSummary;
  if (parsed.data.reinforcementQuestions !== undefined) {
    patchValues.reinforcementQuestions = parsed.data.reinforcementQuestions;
  }
  if (parsed.data.classSundayDate !== undefined) {
    patchValues.classSundayDate = parsed.data.classSundayDate;
    patchValues.unlockAt = parsed.data.classSundayDate
      ? computeUnlockAtFromSunday(parsed.data.classSundayDate)
      : null;
  }
  const activeTeacherIds =
    parsed.data.assignedTeacherId !== undefined || existing.unitStatus === "ACTIVE"
      ? await getActiveClassTeacherIds(db, existing.unitClassId)
      : undefined;
  if (parsed.data.assignedTeacherId !== undefined) {
    if (parsed.data.assignedTeacherId !== null && !activeTeacherIds?.has(parsed.data.assignedTeacherId)) {
      return jsonError(400, "El profesor seleccionado no está activo o no pertenece a esta clase");
    }
    patchValues.assignedTeacherId = parsed.data.assignedTeacherId;
  }
  if (parsed.data.scheduleStatus !== undefined) patchValues.scheduleStatus = parsed.data.scheduleStatus;

  if (Object.keys(patchValues).length === 0) {
    return jsonError(400, "Debes enviar al menos un campo para actualizar");
  }

  if (existing.unitStatus === "ACTIVE") {
    const mergedLesson = { ...existing.lesson, ...patchValues };
    const issues = getUnitPublishReadinessIssues({
      lessons: [mergedLesson],
      activeTeacherIds,
    });
    if (issues.length > 0) {
      return jsonError(400, issues[0].message);
    }
  }

  const statusChanged =
    parsed.data.scheduleStatus !== undefined && parsed.data.scheduleStatus !== existing.lesson.scheduleStatus;
  const contentEdited =
    parsed.data.title !== undefined ||
    parsed.data.biblePassage !== undefined ||
    parsed.data.sourceText !== undefined ||
    parsed.data.parentSummary !== undefined ||
    parsed.data.reinforcementQuestions !== undefined ||
    parsed.data.classSundayDate !== undefined ||
    parsed.data.assignedTeacherId !== undefined;

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx.update(lessons).set(patchValues).where(eq(lessons.id, id)).returning();

    if (statusChanged) {
      await recordAuditLog(
        {
          actorUserId: auth.user.id,
          actorRole: "SUPER_ADMIN",
          action: "LESSON_STATUS_CHANGE",
          entityType: "lesson",
          entityId: id,
          details: { before: existing.lesson.scheduleStatus, after: row.scheduleStatus },
        },
        tx,
      );
    }

    if (contentEdited || !statusChanged) {
      await recordAuditLog(
        {
          actorUserId: auth.user.id,
          actorRole: "SUPER_ADMIN",
          action: "LESSON_EDIT",
          entityType: "lesson",
          entityId: id,
          details: { lessonNumber: row.lessonNumber, title: row.title },
        },
        tx,
      );
    }
    return row;
  });

  return NextResponse.json({ item: updated });
});
