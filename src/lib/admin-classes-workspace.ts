import { and, asc, eq, ne, sql } from "drizzle-orm";
import type {
  AdminClassItem,
  AdminUnitItem,
  AdminUnitSummaryItem,
  AssignedTeacherOption,
  TeacherOption,
  UnitStatus,
} from "@/components/admin/types";
import { db } from "@/db";
import { classes, classTeachers, lessons, students, unitSpecialSundays, units, users } from "@/db/schema";
import { userHasRoleSql } from "@/lib/db-roles";
import { normalizeRoles, type Role } from "@/lib/security";

export async function loadAdminClassesAndSummaries(): Promise<{
  initialClasses: AdminClassItem[];
  teacherOptions: TeacherOption[];
  unitSummaries: AdminUnitSummaryItem[];
}> {
  const [classRows, teacherLinks, studentCounts, teacherOptions, summaryRows] = await Promise.all([
    db.select().from(classes).orderBy(asc(classes.createdAt)),
    db
      .select({
        classId: classTeachers.classId,
        id: users.id,
        fullName: users.fullName,
        rut: users.rut,
        status: users.status,
      })
      .from(classTeachers)
      .innerJoin(users, eq(classTeachers.teacherId, users.id)),
    db
      .select({ classId: students.classId, count: sql<number>`count(*)::int` })
      .from(students)
      .where(eq(students.status, "ACTIVE"))
      .groupBy(students.classId),
    db
      .select({ id: users.id, fullName: users.fullName, roles: users.roles, status: users.status })
      .from(users)
      .where(userHasRoleSql(users.roles, "TEACHER"))
      .orderBy(asc(users.fullName)),
    db
      .select({
        id: units.id,
        classId: units.classId,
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
      .leftJoin(lessons, eq(lessons.unitId, units.id))
      .groupBy(units.id)
      .orderBy(asc(units.classId), asc(units.orderNumber), asc(units.createdAt)),
  ]);

  const countMap = new Map(studentCounts.map((s) => [s.classId, Number(s.count)]));
  const initialClasses: AdminClassItem[] = classRows.map((c) => ({
    ...c,
    activeStudentsCount: countMap.get(c.id) ?? 0,
    teachers: teacherLinks.filter((t) => t.classId === c.id),
  }));

  const classMap = new Map(classRows.map((c) => [c.id, c.name]));
  const unitSummaries: AdminUnitSummaryItem[] = summaryRows.map((u) => ({
    id: u.id,
    classId: u.classId,
    className: classMap.get(u.classId) ?? "Clase",
    orderNumber: u.orderNumber,
    title: u.title,
    pdfStorageKey: u.pdfStorageKey,
    status: u.status as UnitStatus,
    createdAt: u.createdAt.toISOString(),
    lessonCount: Number(u.lessonCount ?? 0),
    hasSchedule: Boolean(u.hasSchedule),
    firstSundayDate: u.firstSundayDate ?? null,
    lastSundayDate: u.lastSundayDate ?? null,
  }));

  return {
    initialClasses,
    teacherOptions: teacherOptions.filter((t) => t.status !== "INACTIVE"),
    unitSummaries,
  };
}

export async function getAdminUnitDetail(unitId: string): Promise<AdminUnitItem | null> {
  const [unitRow] = await db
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
    .where(eq(units.id, unitId))
    .limit(1);

  if (!unitRow) return null;

  const [lessonRows, specialRows] = await Promise.all([
    db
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
      .where(eq(lessons.unitId, unitId))
      .orderBy(asc(lessons.lessonNumber)),
    db
      .select({
        id: unitSpecialSundays.id,
        unitId: unitSpecialSundays.unitId,
        sundayDate: unitSpecialSundays.sundayDate,
        mode: unitSpecialSundays.mode,
        assignedTeacherId: unitSpecialSundays.assignedTeacherId,
        assignedTeacherName: users.fullName,
        note: unitSpecialSundays.note,
      })
      .from(unitSpecialSundays)
      .leftJoin(users, eq(unitSpecialSundays.assignedTeacherId, users.id))
      .where(eq(unitSpecialSundays.unitId, unitId))
      .orderBy(asc(unitSpecialSundays.sundayDate)),
  ]);

  return {
    id: unitRow.id,
    classId: unitRow.classId,
    className: unitRow.className,
    orderNumber: unitRow.orderNumber,
    title: unitRow.title,
    pdfStorageKey: unitRow.pdfStorageKey,
    status: unitRow.status as UnitStatus,
    createdAt: unitRow.createdAt.toISOString(),
    lessons: lessonRows.map((l) => ({
      id: l.id,
      unitId: l.unitId,
      lessonNumber: l.lessonNumber,
      title: l.title,
      biblePassage: l.biblePassage,
      sourceText: l.sourceText ?? null,
      parentSummary: l.parentSummary,
      reinforcementQuestions: l.reinforcementQuestions,
      classSundayDate: l.classSundayDate,
      unlockAt: l.unlockAt ? l.unlockAt.toISOString() : null,
      assignedTeacherId: l.assignedTeacherId ?? null,
      assignedTeacherName: l.assignedTeacherName ?? null,
      scheduleStatus: l.scheduleStatus as AdminUnitItem["lessons"][number]["scheduleStatus"],
      pushSent: l.pushSent,
    })),
    specialSundays: specialRows.map((sp) => ({
      id: sp.id,
      unitId: sp.unitId,
      sundayDate: sp.sundayDate,
      mode: (sp.mode === "FREE" ? "FREE" : "NA") as "NA" | "FREE",
      assignedTeacherId: sp.assignedTeacherId ?? null,
      assignedTeacherName: sp.assignedTeacherName ?? null,
      note: sp.note ?? null,
    })),
  };
}

export async function getAdminSchedulePageData(unitId?: string): Promise<{
  initialClasses: AdminClassItem[];
  unitSummaries: AdminUnitSummaryItem[];
  initialTeachersByClass: Record<string, AssignedTeacherOption[]>;
  initialUnit: AdminUnitItem | null;
}> {
  const [{ initialClasses, unitSummaries }, activeClassTeacherRows, initialUnit] = await Promise.all([
    loadAdminClassesAndSummaries(),
    db
      .select({
        classId: classTeachers.classId,
        id: users.id,
        fullName: users.fullName,
        roles: users.roles,
      })
      .from(classTeachers)
      .innerJoin(users, eq(classTeachers.teacherId, users.id))
      .where(and(ne(users.status, "INACTIVE"), userHasRoleSql(users.roles, "TEACHER")))
      .orderBy(asc(users.fullName)),
    unitId ? getAdminUnitDetail(unitId) : Promise.resolve(null),
  ]);

  const initialTeachersByClass: Record<string, AssignedTeacherOption[]> = {};
  for (const t of activeClassTeacherRows) {
    if (!initialTeachersByClass[t.classId]) initialTeachersByClass[t.classId] = [];
    initialTeachersByClass[t.classId].push({
      id: t.id,
      fullName: t.fullName,
      roles: normalizeRoles(t.roles as Role[]),
    });
  }

  return {
    initialClasses,
    unitSummaries,
    initialTeachersByClass,
    initialUnit,
  };
}
