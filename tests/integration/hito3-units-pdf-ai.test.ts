import { asc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as generateLessonHandler } from "@/app/api/admin/lessons/[id]/generate/route";
import { PATCH as patchLessonHandler } from "@/app/api/admin/lessons/[id]/route";
import { POST as postponeHandler } from "@/app/api/admin/units/[id]/postpone/route";
import { POST as processPdfHandler } from "@/app/api/admin/units/[id]/process-pdf/route";
import { DELETE as deleteUnitHandler, GET as getUnitHandler, PATCH as patchUnitHandler } from "@/app/api/admin/units/[id]/route";
import { PUT as putScheduleHandler } from "@/app/api/admin/units/[id]/schedule/route";
import { POST as unpostponeHandler } from "@/app/api/admin/units/[id]/unpostpone/route";
import { GET as listUnitsHandler } from "@/app/api/admin/units/route";
import { POST as uploadUrlHandler } from "@/app/api/admin/units/upload-url/route";
import { GET as getParentLessonHandler } from "@/app/api/parent/lessons/[id]/route";
import { GET as teacherPdfHandler } from "@/app/api/teacher/units/[id]/pdf/route";
import { GET as teacherUnitsHandler } from "@/app/api/teacher/units/route";
import { db } from "@/db";
import {
  auditLogs,
  classes,
  classTeachers,
  lessons,
  parentStudents,
  sessions,
  students,
  unitSpecialSundays,
  units,
  users,
} from "@/db/schema";
import { generateSessionToken, hashToken, sessionCookieName } from "@/lib/auth";
import * as geminiModule from "@/lib/gemini";
import * as pdfModule from "@/lib/pdf";
import { MAX_PDF_BYTES, storage } from "@/lib/storage";

const APP_URL = process.env.APP_URL || "http://localhost:3000";
const dbUrl = process.env.DATABASE_URL ?? "";
let sql: ReturnType<typeof postgres>;

const fakeBucket = new Map<string, Buffer>();

function req(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const headers = new Headers();
  headers.set("origin", APP_URL);
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  if (init.cookie) headers.set("cookie", init.cookie);
  return new NextRequest(`${APP_URL}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

async function createUserSession(opts: {
  rut: string;
  email: string;
  role?: "SUPER_ADMIN" | "TEACHER" | "PARENT";
  roles?: ("SUPER_ADMIN" | "TEACHER" | "PARENT")[];
}) {
  const effectiveRoles = opts.roles ?? [opts.role ?? "PARENT"];
  const [user] = await db
    .insert(users)
    .values({
      rut: opts.rut,
      fullName: `User ${effectiveRoles.join("_")}`,
      email: opts.email,
      roles: effectiveRoles,
      status: "ACTIVE",
      onboardedAt: new Date(),
    })
    .returning();
  const rawToken = generateSessionToken();
  await db.insert(sessions).values({
    userId: user.id,
    tokenHash: hashToken(rawToken),
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  return { user, cookie: `${sessionCookieName()}=${rawToken}` };
}

beforeAll(() => {
  if (!/\/ed_test(\?|$)/.test(dbUrl)) throw new Error("DATABASE_URL debe apuntar a ed_test");
  sql = postgres(dbUrl, { prepare: false, max: 1 });

  vi.spyOn(storage, "createSignedUploadUrl").mockImplementation(async (key) => ({
    signedUrl: `https://example.supabase.co/storage/v1/object/upload/sign/unit-pdfs/${key}?token=mock`,
    token: "mock-token",
    path: key,
  }));
  vi.spyOn(storage, "createSignedDownloadUrl").mockImplementation(
    async (key) => `https://example.supabase.co/storage/v1/object/sign/unit-pdfs/${key}?download=`,
  );
  vi.spyOn(storage, "getObjectInfo").mockImplementation(async (key) => {
    const buf = fakeBucket.get(key);
    return buf ? { size: buf.byteLength, contentType: "application/pdf" } : null;
  });
  vi.spyOn(storage, "downloadBuffer").mockImplementation(async (key) => {
    const buf = fakeBucket.get(key);
    if (!buf) throw new Error("Objeto no encontrado en mock");
    return buf;
  });
  vi.spyOn(storage, "removeObject").mockImplementation(async (key) => {
    fakeBucket.delete(key);
  });

  vi.spyOn(pdfModule, "extractAndSplitUnitPdf").mockImplementation(async (buf, lessonCount = 14) => {
    if (!pdfModule.hasPdfMagicBytes(buf)) throw new Error("No PDF");
    return {
      scannedWarning: false,
      totalPages: 42,
      drafts: Array.from({ length: lessonCount }, (_, i) => ({
        lessonNumber: i + 1,
        title: `Lección ${i + 1}: Título base`,
        rawText: `Contenido pedagógico extraído de la lección número ${i + 1}.`,
      })),
    };
  });

  vi.spyOn(geminiModule, "generateLessonWithGemini").mockImplementation(async ({ lessonNumber }) => ({
    title: `Lección ${lessonNumber}: Dios es fiel`,
    biblePassage: `Salmo ${lessonNumber}:1-8`,
    parentSummary: [
      `Resumen familiar de la lección ${lessonNumber} redactado en lenguaje claro para padres.`,
      "Conversen sobre cómo aplicar esta verdad bíblica en casa durante la semana.",
    ],
    reinforcementQuestions: [
      `¿Qué aprendiste hoy en la lección ${lessonNumber} sobre confiar en Dios?`,
      "¿Cómo podemos practicar esta enseñanza en familia?",
    ],
  }));
});

beforeEach(async () => {
  fakeBucket.clear();
  await sql`TRUNCATE users, classes, rate_limits, audit_logs CASCADE`;
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  vi.restoreAllMocks();
  await sql?.end();
});

describe("Hito 3 — Unidades PDF, Storage, IA y Compuerta ACTIVE", () => {
  it("subida segura, rechazo >25MB y sin %PDF- conservando key previo, reemplazo limpio y borrado de DRAFT", async () => {
    const { cookie: adminCookie } = await createUserSession({ rut: "18963546-K", email: "a@a.cl", role: "SUPER_ADMIN" });
    const [cls] = await db.insert(classes).values({ name: "Párvulos" }).returning();

    // 1. upload-url crea DRAFT con pdf_storage_key = NULL
    const up1 = await uploadUrlHandler(
      req("/api/admin/units/upload-url", {
        method: "POST",
        cookie: adminCookie,
        body: { classId: cls.id, orderNumber: 1, title: "Unidad 1", fileName: "u1.pdf" },
      }),
    );
    expect(up1.status).toBe(201);
    const { unitId, storageKey: key1 } = (await up1.json()) as { unitId: string; storageKey: string };
    const [draftRow] = await db.select().from(units).where(eq(units.id, unitId));
    expect(draftRow.status).toBe("DRAFT");
    expect(draftRow.pdfStorageKey).toBeNull();

    // 2. process-pdf con PDF válido -> asigna key1 y crea 14 borradores
    fakeBucket.set(key1, Buffer.from("%PDF-1.7\ncontenido"));
    const proc1 = await processPdfHandler(
      req(`/api/admin/units/${unitId}/process-pdf`, { method: "POST", cookie: adminCookie, body: { storageKey: key1 } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(proc1.status).toBe(200);
    const proc1Body = (await proc1.json()) as { drafts: { lessonId: string; lessonNumber: number }[] };
    expect(proc1Body.drafts).toHaveLength(14);

    // 3. Reemplazo con archivo falso (HTML sin %PDF-) o > 25MB mantiene intacto key1 y elimina el inválido
    const upBad = await uploadUrlHandler(
      req("/api/admin/units/upload-url", { method: "POST", cookie: adminCookie, body: { unitId, fileName: "bad.pdf" } }),
    );
    const { storageKey: badKey } = (await upBad.json()) as { storageKey: string };
    fakeBucket.set(badKey, Buffer.from("<html>malicioso</html>"));
    const procBad = await processPdfHandler(
      req(`/api/admin/units/${unitId}/process-pdf`, { method: "POST", cookie: adminCookie, body: { storageKey: badKey } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(procBad.status).toBe(400);
    expect(fakeBucket.has(badKey)).toBe(false);
    expect(fakeBucket.has(key1)).toBe(true);
    expect((await db.select().from(units).where(eq(units.id, unitId)))[0].pdfStorageKey).toBe(key1);

    // Archivo > 25 MB en metadatos
    const upHuge = await uploadUrlHandler(
      req("/api/admin/units/upload-url", { method: "POST", cookie: adminCookie, body: { unitId, fileName: "huge.pdf" } }),
    );
    const { storageKey: hugeKey } = (await upHuge.json()) as { storageKey: string };
    fakeBucket.set(hugeKey, Buffer.alloc(MAX_PDF_BYTES + 1));
    const procHuge = await processPdfHandler(
      req(`/api/admin/units/${unitId}/process-pdf`, { method: "POST", cookie: adminCookie, body: { storageKey: hugeKey } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(procHuge.status).toBe(400);
    expect(fakeBucket.has(hugeKey)).toBe(false);

    // 4. Reemplazo válido (key2) asigna key2 y recién ahí borra key1 de Storage
    const up2 = await uploadUrlHandler(
      req("/api/admin/units/upload-url", { method: "POST", cookie: adminCookie, body: { unitId, fileName: "u1-v2.pdf" } }),
    );
    const { storageKey: key2 } = (await up2.json()) as { storageKey: string };
    fakeBucket.set(key2, Buffer.from("%PDF-1.7\nv2"));
    const proc2 = await processPdfHandler(
      req(`/api/admin/units/${unitId}/process-pdf`, { method: "POST", cookie: adminCookie, body: { storageKey: key2 } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(proc2.status).toBe(200);
    expect(fakeBucket.has(key1)).toBe(false);
    expect(fakeBucket.has(key2)).toBe(true);
    expect((await db.select().from(units).where(eq(units.id, unitId)))[0].pdfStorageKey).toBe(key2);

    // 5. DELETE borrador elimina fila y limpia key2 de Storage
    const delRes = await deleteUnitHandler(
      req(`/api/admin/units/${unitId}`, { method: "DELETE", cookie: adminCookie }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(delRes.status).toBe(200);
    expect(fakeBucket.has(key2)).toBe(false);
    expect(await db.select().from(units).where(eq(units.id, unitId))).toHaveLength(0);
  });

  it("generación IA audita LESSON_AI_GENERATE, valida compuerta ACTIVE, permite publicación anticipada y resumen ligero", async () => {
    const { cookie: adminCookie } = await createUserSession({ rut: "18963546-K", email: "a@a.cl", role: "SUPER_ADMIN" });
    const { user: teacher } = await createUserSession({ rut: "21111222-3", email: "t1@a.cl", role: "TEACHER" });
    const [cls] = await db.insert(classes).values({ name: "Primarios" }).returning();
    await db.insert(classTeachers).values({ classId: cls.id, teacherId: teacher.id });

    // Crear 3 unidades: U1 (será FINISHED), U2 (será ACTIVE), U3 (quedará DRAFT)
    const createReadyUnit = async (order: number, title: string, startSunday: string) => {
      const up = await uploadUrlHandler(
        req("/api/admin/units/upload-url", {
          method: "POST",
          cookie: adminCookie,
          body: { classId: cls.id, orderNumber: order, title, fileName: `u${order}.pdf` },
        }),
      );
      const { unitId, storageKey } = (await up.json()) as { unitId: string; storageKey: string };
      fakeBucket.set(storageKey, Buffer.from("%PDF-1.7\nok"));
      const proc = await processPdfHandler(
        req(`/api/admin/units/${unitId}/process-pdf`, { method: "POST", cookie: adminCookie, body: { storageKey } }),
        { params: Promise.resolve({ id: unitId }) },
      );
      const { drafts } = (await proc.json()) as { drafts: { lessonId: string }[] };

      // Intentar activar incompleta antes de IA/fechas -> 400
      if (order === 1) {
        const failAct = await patchUnitHandler(
          req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { status: "ACTIVE" } }),
          { params: Promise.resolve({ id: unitId }) },
        );
        expect(failAct.status).toBe(400);
      }

      for (const d of drafts) {
        const gen = await generateLessonHandler(
          req(`/api/admin/lessons/${d.lessonId}/generate`, {
            method: "POST",
            cookie: adminCookie,
            body: { rawText: "Texto completo de la lección bíblica para padres en casa." },
          }),
          { params: Promise.resolve({ id: d.lessonId }) },
        );
        expect(gen.status).toBe(200);
      }

      await patchUnitHandler(
        req(`/api/admin/units/${unitId}`, {
          method: "PATCH",
          cookie: adminCookie,
          body: { startSundayDate: startSunday },
        }),
        { params: Promise.resolve({ id: unitId }) },
      );
      await db.update(lessons).set({ assignedTeacherId: teacher.id }).where(eq(lessons.unitId, unitId));

      return { unitId, drafts };
    };

    const u1 = await createReadyUnit(1, "Unidad 1 Pasada", "2025-01-05");
    const u2 = await createReadyUnit(2, "Unidad 2 Activa", "2026-05-03");
    const u3 = await createReadyUnit(3, "Unidad 3 Borrador", "2026-09-06");

    // Activar U1 -> todas sus fechas pasadas quedan con push_sent = true
    const act1 = await patchUnitHandler(
      req(`/api/admin/units/${u1.unitId}`, { method: "PATCH", cookie: adminCookie, body: { status: "ACTIVE" } }),
      { params: Promise.resolve({ id: u1.unitId }) },
    );
    expect(act1.status).toBe(200);
    const u1Lessons = await db.select().from(lessons).where(eq(lessons.unitId, u1.unitId));
    expect(u1Lessons.every((l) => l.pushSent)).toBe(true);

    // Activar U2 anticipadamente mientras U1 sigue ACTIVE -> 200 OK (profesores ven ambas con anticipación)
    const earlyPublishRes = await patchUnitHandler(
      req(`/api/admin/units/${u2.unitId}`, { method: "PATCH", cookie: adminCookie, body: { status: "ACTIVE" } }),
      { params: Promise.resolve({ id: u2.unitId }) },
    );
    expect(earlyPublishRes.status).toBe(200);

    // Finalizar U1 -> conviven U1(FINISHED) + U2(ACTIVE) + U3(DRAFT) en GET /api/admin/units y GET ?view=summary
    expect(
      (
        await patchUnitHandler(
          req(`/api/admin/units/${u1.unitId}`, { method: "PATCH", cookie: adminCookie, body: { status: "FINISHED" } }),
          { params: Promise.resolve({ id: u1.unitId }) },
        )
      ).status,
    ).toBe(200);

    const listRes = await listUnitsHandler(req(`/api/admin/units?classId=${cls.id}`, { cookie: adminCookie }));
    const listBody = (await listRes.json()) as { items: { id: string; status: string }[] };
    expect(listBody.items.map((x) => x.status).sort()).toEqual(["ACTIVE", "DRAFT", "FINISHED"]);

    const summaryRes = await listUnitsHandler(
      req(`/api/admin/units?classId=${cls.id}&view=summary`, { cookie: adminCookie }),
    );
    expect(summaryRes.status).toBe(200);
    const summaryBody = (await summaryRes.json()) as {
      items: { id: string; lessonCount: number; hasSchedule: boolean; lessons?: unknown }[];
    };
    expect(summaryBody.items).toHaveLength(3);
    expect(summaryBody.items[0].lessonCount).toBe(14);
    expect(summaryBody.items[0].hasSchedule).toBe(true);
    expect(summaryBody.items[0].lessons).toBeUndefined();

    // Verificar LESSON_AI_GENERATE en audit_logs
    const aiLogs = await db.select().from(auditLogs).where(eq(auditLogs.action, "LESSON_AI_GENERATE"));
    expect(aiLogs.length).toBe(42);
    void u3;
  });
});

describe("Hito 3 — Reprogramación +7/-7 días (Lunes AM + 409) y Descarga Profesor", () => {
  it("postpone el lunes 09:00 AM mueve +7d y unpostpone doble devuelve 409 Conflict", async () => {
    const { cookie: adminCookie } = await createUserSession({ rut: "18963546-K", email: "a@a.cl", role: "SUPER_ADMIN" });
    const { user: teacher } = await createUserSession({ rut: "21111222-3", email: "tcal@a.cl", role: "TEACHER" });
    const [cls] = await db.insert(classes).values({ name: "Intermedios" }).returning();
    await db.insert(classTeachers).values({ classId: cls.id, teacherId: teacher.id });

    const up = await uploadUrlHandler(
      req("/api/admin/units/upload-url", {
        method: "POST",
        cookie: adminCookie,
        body: { classId: cls.id, orderNumber: 1, title: "Unidad Cal", fileName: "cal.pdf" },
      }),
    );
    const { unitId, storageKey } = (await up.json()) as { unitId: string; storageKey: string };
    fakeBucket.set(storageKey, Buffer.from("%PDF-1.7\nok"));
    const proc = await processPdfHandler(
      req(`/api/admin/units/${unitId}/process-pdf`, { method: "POST", cookie: adminCookie, body: { storageKey } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    const { drafts } = (await proc.json()) as { drafts: { lessonId: string }[] };

    for (const d of drafts) {
      await generateLessonHandler(
        req(`/api/admin/lessons/${d.lessonId}/generate`, {
          method: "POST",
          cookie: adminCookie,
          body: { rawText: "Texto largo de ejemplo de la lección bíblica." },
        }),
        { params: Promise.resolve({ id: d.lessonId }) },
      );
    }

    // Fijamos tiempo del sistema al lunes 2026-05-11 09:00 AM Chile (13:00Z).
    // Lección 1 corresponde a ayer domingo 2026-05-10 (unlock_at = 2026-05-11 00:01 Chile = 04:01Z, push_sent=false).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-11T13:00:00Z"));

    await db.update(lessons).set({ assignedTeacherId: teacher.id }).where(eq(lessons.unitId, unitId));
    await patchUnitHandler(
      req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { startSundayDate: "2026-05-10" } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    await patchUnitHandler(
      req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { status: "ACTIVE" } }),
      { params: Promise.resolve({ id: unitId }) },
    );

    // Postpone automático el lunes 09:00 AM antes del Push -> detecta L1 y la corre +7d al 2026-05-17
    const post1 = await postponeHandler(
      req(`/api/admin/units/${unitId}/postpone`, { method: "POST", cookie: adminCookie, body: {} }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(post1.status).toBe(200);
    const postBody = (await post1.json()) as { fromLessonNumber: number; shiftedCount: number };
    expect(postBody.fromLessonNumber).toBe(1);
    expect(postBody.shiftedCount).toBe(14);

    let lRows = await db.select().from(lessons).where(eq(lessons.unitId, unitId)).orderBy(asc(lessons.lessonNumber));
    expect(lRows[0].classSundayDate).toBe("2026-05-17");
    expect(lRows[0].unlockAt?.toISOString()).toBe("2026-05-18T04:01:00.000Z");

    // Unpostpone desde L1 devuelve exactamente al domingo 2026-05-10 (>= domingo_semana_en_curso)
    const unpost1 = await unpostponeHandler(
      req(`/api/admin/units/${unitId}/unpostpone`, { method: "POST", cookie: adminCookie, body: { fromLessonNumber: 1 } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(unpost1.status).toBe(200);
    lRows = await db.select().from(lessons).where(eq(lessons.unitId, unitId)).orderBy(asc(lessons.lessonNumber));
    expect(lRows[0].classSundayDate).toBe("2026-05-10");

    // Segundo unpostpone consecutivo desde L1 (bajaría al 2026-05-03 < domingo_semana_en_curso) -> 409
    const unpost2 = await unpostponeHandler(
      req(`/api/admin/units/${unitId}/unpostpone`, { method: "POST", cookie: adminCookie, body: { fromLessonNumber: 1 } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(unpost2.status).toBe(409);

    // Unpostpone desde L2 sin haber corrido (colisionaría con L1) -> 409
    const unpostL2 = await unpostponeHandler(
      req(`/api/admin/units/${unitId}/unpostpone`, { method: "POST", cookie: adminCookie, body: { fromLessonNumber: 2 } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(unpostL2.status).toBe(409);

    // Cambio manual FORCE_UNLOCKED / FORCE_LOCKED en L3 audita LESSON_STATUS_CHANGE
    const patchL3 = await patchLessonHandler(
      req(`/api/admin/lessons/${lRows[2].id}`, {
        method: "PATCH",
        cookie: adminCookie,
        body: { scheduleStatus: "FORCE_UNLOCKED" },
      }),
      { params: Promise.resolve({ id: lRows[2].id }) },
    );
    expect(patchL3.status).toBe(200);
    const statusLogs = await db.select().from(auditLogs).where(eq(auditLogs.action, "LESSON_STATUS_CHANGE"));
    expect(statusLogs).toHaveLength(1);
  });

  it("descarga PDF profesor: bloquea PARENT (403), TEACHER de otra clase (403) y DRAFT (403); permite asignado + audita PDF_DOWNLOAD", async () => {
    const { cookie: parentCookie } = await createUserSession({ rut: "12345670-K", email: "p@p.cl", role: "PARENT" });
    const { user: teacher1, cookie: t1Cookie } = await createUserSession({ rut: "987654-5", email: "t1@t.cl", role: "TEACHER" });
    const { cookie: t2Cookie } = await createUserSession({ rut: "11222333-9", email: "t2@t.cl", role: "TEACHER" });

    const [cls] = await db.insert(classes).values({ name: "Clase 1" }).returning();
    await db.insert(classTeachers).values({ classId: cls.id, teacherId: teacher1.id });

    const [draftUnit] = await db
      .insert(units)
      .values({ classId: cls.id, orderNumber: 1, title: "Draft U", pdfStorageKey: "units/a/b.pdf", status: "DRAFT" })
      .returning();
    const [activeUnit] = await db
      .insert(units)
      .values({ classId: cls.id, orderNumber: 2, title: "Active U", pdfStorageKey: "units/a/c.pdf", status: "ACTIVE" })
      .returning();

    expect((await teacherPdfHandler(req(`/api/teacher/units/${activeUnit.id}/pdf`, { cookie: parentCookie }), { params: Promise.resolve({ id: activeUnit.id }) })).status).toBe(403);
    expect((await teacherPdfHandler(req(`/api/teacher/units/${activeUnit.id}/pdf`, { cookie: t2Cookie }), { params: Promise.resolve({ id: activeUnit.id }) })).status).toBe(403);
    expect((await teacherPdfHandler(req(`/api/teacher/units/${draftUnit.id}/pdf`, { cookie: t1Cookie }), { params: Promise.resolve({ id: draftUnit.id }) })).status).toBe(403);

    const okRes = await teacherPdfHandler(req(`/api/teacher/units/${activeUnit.id}/pdf`, { cookie: t1Cookie }), {
      params: Promise.resolve({ id: activeUnit.id }),
    });
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as { url: string };
    expect(body.url).toContain("download=");

    const dlLogs = await db.select().from(auditLogs).where(eq(auditLogs.action, "PDF_DOWNLOAD"));
    expect(dlLogs).toHaveLength(1);

    // FINISHED sigue disponible para TEACHER asignado y para SUPER_ADMIN vía ?scope=all (403 sin scope=all si no está asignado)
    const { cookie: adminCookie } = await createUserSession({ rut: "21333444-6", email: "adm@a.cl", role: "SUPER_ADMIN" });
    await db.update(units).set({ status: "FINISHED" }).where(eq(units.id, activeUnit.id));

    expect((await teacherPdfHandler(req(`/api/teacher/units/${activeUnit.id}/pdf`, { cookie: t1Cookie }), { params: Promise.resolve({ id: activeUnit.id }) })).status).toBe(200);
    expect((await teacherPdfHandler(req(`/api/teacher/units/${activeUnit.id}/pdf`, { cookie: adminCookie }), { params: Promise.resolve({ id: activeUnit.id }) })).status).toBe(403);
    expect((await teacherPdfHandler(req(`/api/teacher/units/${activeUnit.id}/pdf?scope=all`, { cookie: adminCookie }), { params: Promise.resolve({ id: activeUnit.id }) })).status).toBe(200);
  });

  it("RBAC 403 para TEACHER y PARENT en endpoints admin de unidades/lecciones", async () => {
    const { cookie: parentCookie } = await createUserSession({ rut: "15222333-4", email: "rbac-p@p.cl", role: "PARENT" });
    const { cookie: teacherCookie } = await createUserSession({ rut: "16222333-1", email: "rbac-t@t.cl", role: "TEACHER" });
    const fakeId = "00000000-0000-4000-8000-000000000001";

    for (const cookie of [teacherCookie, parentCookie]) {
      expect((await listUnitsHandler(req("/api/admin/units", { cookie }))).status).toBe(403);
      expect(
        (await uploadUrlHandler(req("/api/admin/units/upload-url", { method: "POST", cookie, body: {} }))).status,
      ).toBe(403);
      expect((await getUnitHandler(req(`/api/admin/units/${fakeId}`, { cookie }), { params: Promise.resolve({ id: fakeId }) })).status).toBe(403);
      expect(
        (await patchUnitHandler(req(`/api/admin/units/${fakeId}`, { method: "PATCH", cookie, body: { title: "X" } }), {
          params: Promise.resolve({ id: fakeId }),
        })).status,
      ).toBe(403);
      expect(
        (await deleteUnitHandler(req(`/api/admin/units/${fakeId}`, { method: "DELETE", cookie }), { params: Promise.resolve({ id: fakeId }) })).status,
      ).toBe(403);
      expect(
        (await processPdfHandler(req(`/api/admin/units/${fakeId}/process-pdf`, { method: "POST", cookie, body: { storageKey: "a/b.pdf" } }), {
          params: Promise.resolve({ id: fakeId }),
        })).status,
      ).toBe(403);
      expect(
        (await postponeHandler(req(`/api/admin/units/${fakeId}/postpone`, { method: "POST", cookie, body: {} }), {
          params: Promise.resolve({ id: fakeId }),
        })).status,
      ).toBe(403);
      expect(
        (await unpostponeHandler(req(`/api/admin/units/${fakeId}/unpostpone`, { method: "POST", cookie, body: {} }), {
          params: Promise.resolve({ id: fakeId }),
        })).status,
      ).toBe(403);
      expect(
        (await patchLessonHandler(req(`/api/admin/lessons/${fakeId}`, { method: "PATCH", cookie, body: { title: "X" } }), {
          params: Promise.resolve({ id: fakeId }),
        })).status,
      ).toBe(403);
      expect(
        (await generateLessonHandler(
          req(`/api/admin/lessons/${fakeId}/generate`, { method: "POST", cookie, body: { rawText: "x".repeat(40) } }),
          { params: Promise.resolve({ id: fakeId }) },
        )).status,
      ).toBe(403);
    }
  });

  it("H3-01/H3-02/H3-05: PDF corrupto limpia key, atomicidad PATCH unit, 0 lecciones (400), bloqueo FINISHED y DST/unpostpone", async () => {
    const { cookie: adminCookie } = await createUserSession({ rut: "17333444-5", email: "adm2@a.cl", role: "SUPER_ADMIN" });
    const { user: teacher } = await createUserSession({ rut: "21111222-3", email: "tdst@a.cl", role: "TEACHER" });
    const [cls] = await db.insert(classes).values({ name: "Primarios" }).returning();
    await db.insert(classTeachers).values({ classId: cls.id, teacherId: teacher.id });

    // 1. Upload URL sin procesar PDF todavía (0 lecciones)
    const up = await uploadUrlHandler(
      req("/api/admin/units/upload-url", {
        method: "POST",
        cookie: adminCookie,
        body: { classId: cls.id, orderNumber: 1, title: "Original", fileName: "u.pdf" },
      }),
    );
    const { unitId, storageKey: keyValid } = (await up.json()) as { unitId: string; storageKey: string };

    // 2. startSundayDate con 0 lecciones -> 400
    const emptyDatesRes = await patchUnitHandler(
      req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { startSundayDate: "2026-04-05" } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(emptyDatesRes.status).toBe(400);

    // 3. Atomicidad PATCH { title: "No debe quedar", status: "ACTIVE" } cuando falla activación -> rollback de title
    const atomicFail = await patchUnitHandler(
      req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { title: "No debe quedar", status: "ACTIVE" } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(atomicFail.status).toBe(400);
    expect((await db.select().from(units).where(eq(units.id, unitId)))[0].title).toBe("Original");

    // 4. Procesar PDF válido
    fakeBucket.set(keyValid, Buffer.from("%PDF-1.7\nok"));
    expect(
      (
        await processPdfHandler(
          req(`/api/admin/units/${unitId}/process-pdf`, { method: "POST", cookie: adminCookie, body: { storageKey: keyValid } }),
          { params: Promise.resolve({ id: unitId }) },
        )
      ).status,
    ).toBe(200);

    // 5. H3-01: %PDF- corrupto donde unpdf lanza excepción -> 400 + borra keyCorrupt conservando keyValid
    const upCorrupt = await uploadUrlHandler(
      req("/api/admin/units/upload-url", { method: "POST", cookie: adminCookie, body: { unitId, fileName: "corrupt.pdf" } }),
    );
    const { storageKey: keyCorrupt } = (await upCorrupt.json()) as { storageKey: string };
    fakeBucket.set(keyCorrupt, Buffer.from("%PDF-1.7\ncorrupto"));
    vi.spyOn(pdfModule, "extractAndSplitUnitPdf").mockRejectedValueOnce(new Error("Invalid PDF structure"));

    const corruptRes = await processPdfHandler(
      req(`/api/admin/units/${unitId}/process-pdf`, { method: "POST", cookie: adminCookie, body: { storageKey: keyCorrupt } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(corruptRes.status).toBe(400);
    expect(fakeBucket.has(keyCorrupt)).toBe(false);
    expect(fakeBucket.has(keyValid)).toBe(true);

    // 6. Poblar IA, asignar domingo 2026-03-29 (cruza cambio de hora abril 2026-04-05) y probar postpone/unpostpone desde L2 + DST septiembre
    const lessonRows = await db.select().from(lessons).where(eq(lessons.unitId, unitId)).orderBy(asc(lessons.lessonNumber));
    for (const l of lessonRows) {
      await generateLessonHandler(
        req(`/api/admin/lessons/${l.id}/generate`, {
          method: "POST",
          cookie: adminCookie,
          body: { rawText: `Contenido largo de lección ${l.lessonNumber} para probar DST y calendario.` },
        }),
        { params: Promise.resolve({ id: l.id }) },
      );
    }

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-04-06T13:00:00Z")); // Lunes 2026-04-06 Chile (domingo en curso = 2026-04-05)

    // Asignar profesor y fijar inicio el 2026-03-29 (L1=2026-03-29, L2=2026-04-05 DST abril)
    await db.update(lessons).set({ assignedTeacherId: teacher.id }).where(eq(lessons.unitId, unitId));
    await patchUnitHandler(
      req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { startSundayDate: "2026-03-29", status: "ACTIVE" } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    const afterApr = await db.select().from(lessons).where(eq(lessons.unitId, unitId)).orderBy(asc(lessons.lessonNumber));
    expect(afterApr[0].unlockAt?.toISOString()).toBe("2026-03-30T03:01:00.000Z"); // Verano UTC-3
    expect(afterApr[1].unlockAt?.toISOString()).toBe("2026-04-06T04:01:00.000Z"); // Invierno UTC-4 tras cambio abril

    // Mover L2..14 al domingo 2026-09-06 -> unpostpone desde L2 cuando ya es 2026-09-14 -> 409 si baja del domingo_semana_en_curso
    await db
      .update(lessons)
      .set({ classSundayDate: "2026-09-06", unlockAt: new Date("2026-09-07T03:01:00.000Z") })
      .where(eq(lessons.id, afterApr[1].id));
    vi.setSystemTime(new Date("2026-09-07T13:00:00Z")); // Lunes 2026-09-07 (domingo en curso = 2026-09-06)
    const blockedL2 = await unpostponeHandler(
      req(`/api/admin/units/${unitId}/unpostpone`, { method: "POST", cookie: adminCookie, body: { fromLessonNumber: 2 } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(blockedL2.status).toBe(409);

    // 7. H3-05: Finalizar unidad bloquea edición y generación IA de sus lecciones (409)
    expect(
      (
        await patchUnitHandler(
          req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { status: "FINISHED" } }),
          { params: Promise.resolve({ id: unitId }) },
        )
      ).status,
    ).toBe(200);

    expect(
      (
        await patchLessonHandler(
          req(`/api/admin/lessons/${afterApr[0].id}`, { method: "PATCH", cookie: adminCookie, body: { title: "Intento editar" } }),
          { params: Promise.resolve({ id: afterApr[0].id }) },
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await generateLessonHandler(
          req(`/api/admin/lessons/${afterApr[0].id}/generate`, {
            method: "POST",
            cookie: adminCookie,
            body: { rawText: "Texto largo para intentar regenerar en unidad finalizada." },
          }),
          { params: Promise.resolve({ id: afterApr[0].id }) },
        )
      ).status,
    ).toBe(409);
  });

  it("permite borrador parcial pero exige programación y padres 100% completos al publicar y al editar ACTIVE", async () => {
    const { user: adminUser, cookie: adminCookie } = await createUserSession({
      rut: "18963546-K",
      email: "adm-sched@a.cl",
      role: "SUPER_ADMIN",
    });
    const { user: teacherInClass, cookie: teacherCookie } = await createUserSession({ rut: "22334455-8", email: "tc@a.cl", role: "TEACHER" });
    const { user: teacherOtherClass } = await createUserSession({ rut: "33445566-9", email: "to@a.cl", role: "TEACHER" });
    const { user: parent, cookie: parentCookie } = await createUserSession({ rut: "44556677-0", email: "ps@a.cl", role: "PARENT" });

    const [clsA, clsB] = await db.insert(classes).values([{ name: "Párvulos Sched" }, { name: "Otra" }]).returning();
    await db.insert(classTeachers).values([
      { classId: clsA.id, teacherId: teacherInClass.id },
      { classId: clsB.id, teacherId: teacherOtherClass.id },
    ]);
    const [child] = await db.insert(students).values({ classId: clsA.id, fullName: "Hijo Sched", status: "ACTIVE" }).returning();
    await db.insert(parentStudents).values({ parentId: parent.id, studentId: child.id });

    const up = await uploadUrlHandler(
      req("/api/admin/units/upload-url", {
        method: "POST",
        cookie: adminCookie,
        body: { classId: clsA.id, orderNumber: 1, title: "Unidad Programación", fileName: "sched.pdf" },
      }),
    );
    const { unitId, storageKey } = (await up.json()) as { unitId: string; storageKey: string };
    fakeBucket.set(storageKey, Buffer.from("%PDF-1.7\nsched"));
    const proc = await processPdfHandler(
      req(`/api/admin/units/${unitId}/process-pdf`, { method: "POST", cookie: adminCookie, body: { storageKey } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(proc.status).toBe(200);
    const { drafts } = (await proc.json()) as { drafts: { lessonId: string; lessonNumber: number }[] };

    // Armar 14 domingos válidos reales con calendario UTC
    const sundays14 = Array.from({ length: 14 }, (_, idx) => {
      const dt = new Date(Date.UTC(2025, 0, 5 + idx * 7));
      return dt.toISOString().slice(0, 10);
    });
    const invalidTeacherRes = await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: drafts.map((d, idx) => ({
            sundayDate: sundays14[idx],
            lessonId: d.lessonId,
            assignedTeacherId: idx === 0 ? teacherOtherClass.id : null,
          })),
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(invalidTeacherRes.status).toBe(400);

    // En DRAFT permite guardar con datos parciales (fechas null, profesores null y sin IA)
    const partialDraftRes = await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: drafts.map((d, idx) => ({
            sundayDate: idx < 5 ? sundays14[idx] : null,
            lessonId: d.lessonId,
            assignedTeacherId: idx === 0 ? teacherInClass.id : null,
          })),
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(partialDraftRes.status).toBe(200);

    // Programación flexible en DRAFT (L3 en Domingo 1) pero sin todos los profesores ni IA -> publicar falla con 400
    const reorderedLessons = [...drafts];
    const tmp = reorderedLessons[0];
    reorderedLessons[0] = reorderedLessons[2];
    reorderedLessons[2] = tmp;

    const draftSchedRes = await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: reorderedLessons.map((d, idx) => ({
            sundayDate: sundays14[idx],
            lessonId: d.lessonId,
            assignedTeacherId: idx === 0 ? teacherInClass.id : null,
          })),
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(draftSchedRes.status).toBe(200);

    const failActWithoutTeachers = await patchUnitHandler(
      req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { status: "ACTIVE" } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(failActWithoutTeachers.status).toBe(400);

    // Completar los 14 profesores en DRAFT pero aún sin IA en Padres -> sigue rechazando publicar (400)
    await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: reorderedLessons.map((d, idx) => ({
            sundayDate: sundays14[idx],
            lessonId: d.lessonId,
            assignedTeacherId: teacherInClass.id,
          })),
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );

    const failActWithoutParents = await patchUnitHandler(
      req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { status: "ACTIVE" } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(failActWithoutParents.status).toBe(400);

    // Generar las 14 lecciones de Padres y ahora Publicar -> 200 OK
    for (const d of drafts) {
      const gen = await generateLessonHandler(
        req(`/api/admin/lessons/${d.lessonId}/generate`, {
          method: "POST",
          cookie: adminCookie,
          body: { rawText: `Contenido bíblico completo de la lección ${d.lessonNumber} para familias.` },
        }),
        { params: Promise.resolve({ id: d.lessonId }) },
      );
      expect(gen.status).toBe(200);
    }

    const actRes = await patchUnitHandler(
      req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { status: "ACTIVE" } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(actRes.status).toBe(200);

    // En ACTIVE no permite guardar cambios con un profesor null ni con una Clase libre sin profesor (400)
    const activeMissingTeacher = await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: reorderedLessons.map((d, idx) => ({
            sundayDate: sundays14[idx],
            lessonId: d.lessonId,
            assignedTeacherId: idx === 1 ? null : teacherInClass.id,
          })),
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(activeMissingTeacher.status).toBe(400);

    // En ACTIVE también rechaza Clase libre (FREE) sin profesor asignado (400)
    const activeFreeMissingTeacher = await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: reorderedLessons.map((d, idx) => ({
            sundayDate: sundays14[idx],
            lessonId: d.lessonId,
            assignedTeacherId: teacherInClass.id,
          })),
          specialSundays: [{ sundayDate: "2025-04-20", mode: "FREE", assignedTeacherId: null, note: "Actividad especial" }],
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(activeFreeMissingTeacher.status).toBe(400);

    // En ACTIVE rechaza asignar un SUPER_ADMIN puro (sin rol TEACHER) tanto en lección como en Clase libre (400)
    const activeAdminAsLessonTeacher = await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: reorderedLessons.map((d, idx) => ({
            sundayDate: sundays14[idx],
            lessonId: d.lessonId,
            assignedTeacherId: idx === 0 ? adminUser.id : teacherInClass.id,
          })),
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(activeAdminAsLessonTeacher.status).toBe(400);

    const activeAdminAsFreeTeacher = await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: reorderedLessons.map((d, idx) => ({
            sundayDate: sundays14[idx],
            lessonId: d.lessonId,
            assignedTeacherId: teacherInClass.id,
          })),
          specialSundays: [{ sundayDate: "2025-04-20", mode: "FREE", assignedTeacherId: adminUser.id, note: "Especial" }],
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(activeAdminAsFreeTeacher.status).toBe(400);

    // Profesor ve las 14 lecciones ordenadas cronológicamente con L3 primera y su turno asignado
    const tUnits = await teacherUnitsHandler(req("/api/teacher/units", { cookie: teacherCookie }));
    expect(tUnits.status).toBe(200);
    const tBody = (await tUnits.json()) as {
      units: { lessons: { lessonNumber: number; assignedTeacherId: string | null; assignedTeacherName: string | null }[] }[];
    };
    expect(tBody.units[0].lessons[0].lessonNumber).toBe(3);
    expect(tBody.units[0].lessons[0].assignedTeacherId).toBe(teacherInClass.id);
    expect(tBody.units[0].lessons[0].assignedTeacherName).toBe("User TEACHER");

    // Padre sí puede acceder a L3 ya desbloqueada y con material completo (200)
    const pAllowed = await getParentLessonHandler(
      req(`/api/parent/lessons/${reorderedLessons[0].lessonId}`, { cookie: parentCookie }),
      { params: Promise.resolve({ id: reorderedLessons[0].lessonId }) },
    );
    expect(pAllowed.status).toBe(200);

    // Audita UNIT_SCHEDULE_SAVE
    const schedAudit = await db.select().from(auditLogs).where(eq(auditLogs.action, "UNIT_SCHEDULE_SAVE"));
    expect(schedAudit.length).toBeGreaterThanOrEqual(3);
  });

  it("soporta N dinámico (3 lecciones), persiste source_text para generar IA sin reenviarlo y nunca lo expone a profesores/padres", async () => {
    const { cookie: adminCookie } = await createUserSession({ rut: "18963546-K", email: "adm-dyn@a.cl", role: "SUPER_ADMIN" });
    const { user: teacher, cookie: teacherCookie } = await createUserSession({ rut: "22334455-8", email: "tdyn@a.cl", role: "TEACHER" });
    const [cls] = await db.insert(classes).values({ name: "Serie Corta" }).returning();
    await db.insert(classTeachers).values({ classId: cls.id, teacherId: teacher.id });

    const up = await uploadUrlHandler(
      req("/api/admin/units/upload-url", {
        method: "POST",
        cookie: adminCookie,
        body: { classId: cls.id, orderNumber: 1, title: "Mini Serie 3", fileName: "mini.pdf" },
      }),
    );
    const { unitId, storageKey } = (await up.json()) as { unitId: string; storageKey: string };
    fakeBucket.set(storageKey, Buffer.from("%PDF-1.7\nmini"));

    const proc = await processPdfHandler(
      req(`/api/admin/units/${unitId}/process-pdf`, {
        method: "POST",
        cookie: adminCookie,
        body: { storageKey, lessonCount: 3 },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(proc.status).toBe(200);
    const { drafts } = (await proc.json()) as { drafts: { lessonId: string; lessonNumber: number }[] };
    expect(drafts).toHaveLength(3);

    // Verifica que sourceText quedó persistido en Admin y genera IA sin reenviar rawText en el body
    const adminUnitRes = await listUnitsHandler(req(`/api/admin/units?classId=${cls.id}`, { cookie: adminCookie }));
    const adminBody = (await adminUnitRes.json()) as { items: { lessons: { sourceText: string | null }[] }[] };
    expect(adminBody.items[0].lessons[0].sourceText).toContain("Contenido pedagógico extraído de la lección número 1");

    const genNoBody = await generateLessonHandler(
      req(`/api/admin/lessons/${drafts[0].lessonId}/generate`, { method: "POST", cookie: adminCookie, body: {} }),
      { params: Promise.resolve({ id: drafts[0].lessonId }) },
    );
    expect(genNoBody.status).toBe(200);

    for (const d of drafts.slice(1)) {
      const g = await generateLessonHandler(
        req(`/api/admin/lessons/${d.lessonId}/generate`, { method: "POST", cookie: adminCookie, body: {} }),
        { params: Promise.resolve({ id: d.lessonId }) },
      );
      expect(g.status).toBe(200);
    }

    const sundays3 = ["2025-01-05", "2025-01-12", "2025-01-19"];
    const put3 = await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: drafts.map((d, idx) => ({
            sundayDate: sundays3[idx],
            lessonId: d.lessonId,
            assignedTeacherId: teacher.id,
          })),
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(put3.status).toBe(200);

    const act3 = await patchUnitHandler(
      req(`/api/admin/units/${unitId}`, { method: "PATCH", cookie: adminCookie, body: { status: "ACTIVE" } }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(act3.status).toBe(200);

    // El endpoint de profesor nunca filtra sourceText
    const tUnits = await teacherUnitsHandler(req("/api/teacher/units", { cookie: teacherCookie }));
    expect(tUnits.status).toBe(200);
    const tJson = (await tUnits.json()) as {
      units: {
        lessons: Record<string, unknown>[];
        specialSundays: { sundayDate: string; mode: string; assignedTeacherId: string | null; note: string | null }[];
      }[];
    };
    expect(tJson.units[0].lessons).toHaveLength(3);
    expect("sourceText" in tJson.units[0].lessons[0]).toBe(false);
    expect(tJson.units[0].specialSundays).toHaveLength(0);

    // Correr +7d desde Lección 2 (2025-01-12) crea un domingo especial N/A en 2025-01-12
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2025-01-06T13:00:00Z"));
    const shiftPlus = await postponeHandler(
      req(`/api/admin/units/${unitId}/postpone`, {
        method: "POST",
        cookie: adminCookie,
        body: { fromLessonNumber: 2 },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(shiftPlus.status).toBe(200);

    const detailAfterPostpone = await getUnitHandler(
      req(`/api/admin/units/${unitId}`, { cookie: adminCookie }),
      { params: Promise.resolve({ id: unitId }) },
    );
    const detailJson = (await detailAfterPostpone.json()) as {
      item: {
        lessons: { id: string; lessonNumber: number; classSundayDate: string }[];
        specialSundays: { sundayDate: string; mode: "NA" | "FREE"; assignedTeacherId: string | null }[];
      };
    };
    expect(detailJson.item.lessons.map((l) => l.classSundayDate)).toEqual(["2025-01-05", "2025-01-19", "2025-01-26"]);
    expect(detailJson.item.specialSundays).toHaveLength(1);
    expect(detailJson.item.specialSundays[0]).toMatchObject({
      sundayDate: "2025-01-12",
      mode: "NA",
      assignedTeacherId: null,
    });

    // Cambiar 2025-01-12 a Libre con profesor y nota; el profesor lo ve en /api/teacher/units y unpostpone se protege (409)
    const putFree = await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: detailJson.item.lessons.map((l) => ({
            sundayDate: l.classSundayDate,
            lessonId: l.id,
            assignedTeacherId: teacher.id,
          })),
          specialSundays: [
            {
              sundayDate: "2025-01-12",
              mode: "FREE",
              assignedTeacherId: teacher.id,
              note: "Culto misionero",
            },
          ],
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(putFree.status).toBe(200);

    const tUnitsFree = await teacherUnitsHandler(req("/api/teacher/units", { cookie: teacherCookie }));
    const tUnitsFreeJson = (await tUnitsFree.json()) as {
      units: { specialSundays: { sundayDate: string; mode: string; assignedTeacherId: string; note: string }[] }[];
    };
    expect(tUnitsFreeJson.units[0].specialSundays).toHaveLength(1);
    expect(tUnitsFreeJson.units[0].specialSundays[0]).toMatchObject({
      sundayDate: "2025-01-12",
      mode: "FREE",
      assignedTeacherId: teacher.id,
      note: "Culto misionero",
    });

    const unpostBlocked = await unpostponeHandler(
      req(`/api/admin/units/${unitId}/unpostpone`, {
        method: "POST",
        cookie: adminCookie,
        body: { fromLessonNumber: 2 },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(unpostBlocked.status).toBe(409);

    // Pasar 2025-01-12 a N/A (teacher enviado se fuerza a null) y revertir -7d limpia N/A automáticamente
    const putNa = await putScheduleHandler(
      req(`/api/admin/units/${unitId}/schedule`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          slots: detailJson.item.lessons.map((l) => ({
            sundayDate: l.classSundayDate,
            lessonId: l.id,
            assignedTeacherId: teacher.id,
          })),
          specialSundays: [
            {
              sundayDate: "2025-01-12",
              mode: "NA",
              assignedTeacherId: teacher.id,
              note: null,
            },
          ],
        },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(putNa.status).toBe(200);

    const spCheck = await db.select().from(unitSpecialSundays).where(eq(unitSpecialSundays.unitId, unitId));
    expect(spCheck[0].assignedTeacherId).toBeNull();

    const unpostOk = await unpostponeHandler(
      req(`/api/admin/units/${unitId}/unpostpone`, {
        method: "POST",
        cookie: adminCookie,
        body: { fromLessonNumber: 2 },
      }),
      { params: Promise.resolve({ id: unitId }) },
    );
    expect(unpostOk.status).toBe(200);
    const spAfterUndo = await db.select().from(unitSpecialSundays).where(eq(unitSpecialSundays.unitId, unitId));
    expect(spAfterUndo).toHaveLength(0);
    const lessonsRestored = await db
      .select()
      .from(lessons)
      .where(eq(lessons.unitId, unitId))
      .orderBy(asc(lessons.lessonNumber));
    expect(lessonsRestored.map((l) => l.classSundayDate)).toEqual(["2025-01-05", "2025-01-12", "2025-01-19"]);
  });
});
