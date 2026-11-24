import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { classes, classTeachers, lessons, units, users } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { userHasRoleSql } from "@/lib/db-roles";
import { normalizeRoles, type Role } from "@/lib/security";
import { jsonError, withErrorHandling } from "@/lib/http";
import { uuidV4Schema } from "@/lib/validators";

const ALLOWED_STATUSES = new Set(["DRAFT", "ACTIVE", "FINISHED"]);

export const GET = withErrorHandling(async (req: NextRequest) => {
  const auth = await requireAuth(req, { allowedRoles: ["SUPER_ADMIN"] });
  if (!auth.ok) return auth.response;

  const sp = new URL(req.url).searchParams;
  const classId = sp.get("classId") || undefined;
  if (classId && !uuidV4Schema.safeParse(classId).success) {
    return jsonError(400, "classId inválido");
  }

  const view = sp.get("view") === "summary" ? "summary" : "full";
  const rawStatuses = (sp.get("status") ?? "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => ALLOWED_STATUSES.has(s));

  const conditions = [];
  if (classId) conditions.push(eq(units.classId, classId));
  if (rawStatuses.length > 0) conditions.push(inArray(units.status, rawStatuses));
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  if (view === "summary") {
    const summaryRows = await db
      .select({
        id: units.id,
        classId: units.classId,
        className: classes.name,
        orderNumber: units.orderNumber,
        title: units.title,
        pdfStorageKey: units.pdfStorageKey,
        status: units.status,
        createdAt: units.createdAt,
        lessonCount: sql<number>`count(${lessons.id})::int`,
        hasSchedule: sql<boolean>`coalesce(bool_or(${lessons.classSundayDate} is not null), false)`,
        firstSundayDate: sql<string | null>`min(${lessons.classSundayDate})::text`,
        lastSundayDate: sql<string | null>`max(${lessons.classSundayDate})::text`,
      })
      .from(units)
      .innerJoin(classes, eq(units.classId, classes.id))
      .leftJoin(lessons, eq(lessons.unitId, units.id))
      .where(whereClause)
      .groupBy(units.id, classes.name)
      .orderBy(asc(units.classId), asc(units.orderNumber), asc(units.createdAt));

    return NextResponse.json({ items: summaryRows });
  }

  const unitRows = await db
    .select({
      id: units.id,
      classId: units.classId,
      className: classes.name,
      orderNumber: units.orderNumber,
      title: units.title,
      pdfStorageKey: units.pdfStorageKey,
      status: units.status,
      createdAt: units.createdAt,
    })
    .from(units)
    .innerJoin(classes, eq(units.classId, classes.id))
    .where(whereClause)
    .orderBy(asc(units.classId), asc(units.orderNumber), asc(units.createdAt));

  const unitIds = unitRows.map((u) => u.id);
  const classIds = Array.from(new Set(unitRows.map((u) => u.classId)));

  const [lessonRows, classTeacherRows] = await Promise.all([
    unitIds.length > 0
      ? db
          .select({
            id: lessons.id,
            unitId: lessons.unitId,
            lessonNumber: lessons.lessonNumber,
            title: lessons.title,
            biblePassage: lessons.biblePassage,
            sourceText: lessons.sourceText,
            parentSummary: lessons.parentSummary,
            reinforcementQuestions: lessons.reinforcementQuestions,
            classSundayDate: lessons.classSundayDate,
            unlockAt: lessons.unlockAt,
            assignedTeacherId: lessons.assignedTeacherId,
            assignedTeacherName: users.fullName,
            scheduleStatus: lessons.scheduleStatus,
            pushSent: lessons.pushSent,
          })
          .from(lessons)
          .leftJoin(users, eq(lessons.assignedTeacherId, users.id))
          .where(inArray(lessons.unitId, unitIds))
          .orderBy(asc(lessons.lessonNumber))
      : [],
    classIds.length > 0
      ? db
          .select({
            classId: classTeachers.classId,
            id: users.id,
            fullName: users.fullName,
            roles: users.roles,
          })
          .from(classTeachers)
          .innerJoin(users, eq(classTeachers.teacherId, users.id))
          .where(and(inArray(classTeachers.classId, classIds), ne(users.status, "INACTIVE"), userHasRoleSql(users.roles, "TEACHER")))
          .orderBy(asc(users.fullName))
      : [],
  ]);

  const teachersByClass: Record<string, { id: string; fullName: string; roles: Role[] }[]> = {};
  for (const row of classTeacherRows) {
    if (!teachersByClass[row.classId]) teachersByClass[row.classId] = [];
    teachersByClass[row.classId].push({
      id: row.id,
      fullName: row.fullName,
      roles: normalizeRoles(row.roles as Role[]),
    });
  }

  const items = unitRows.map((u) => ({
    ...u,
    lessons: lessonRows.filter((l) => l.unitId === u.id),
  }));

  return NextResponse.json({ items, teachersByClass });
});
