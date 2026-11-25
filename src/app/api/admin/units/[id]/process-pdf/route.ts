import { and, asc, eq, gt } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { lessons, units } from "@/db/schema";
import { recordAuditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { jsonError, parseBody, withErrorHandling } from "@/lib/http";
import { extractUnitTitlesWithGemini } from "@/lib/gemini";
import { extractAndSplitUnitPdf, hasPdfMagicBytes } from "@/lib/pdf";
import { MAX_PDF_BYTES, storage } from "@/lib/storage";
import { processPdfSchema, uuidV4Schema } from "@/lib/validators";

type RouteCtx = { params: Promise<{ id: string }> };

// Vercel Hobby + Fluid Compute: cubre descarga <=25MB + unpdf + extracción opcional de títulos Gemini.
export const maxDuration = 60;

export const POST = withErrorHandling(async (req: NextRequest, ctx: RouteCtx) => {
  const auth = await requireAuth(req, { allowedRoles: ["SUPER_ADMIN"] });
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!uuidV4Schema.safeParse(id).success) return jsonError(400, "ID de unidad inválido");

  const parsed = await parseBody(req, processPdfSchema);
  if (!parsed.ok) return parsed.response;

  const [unit] = await db.select().from(units).where(eq(units.id, id)).limit(1);
  if (!unit) return jsonError(404, "Unidad no encontrada");
  if (unit.status !== "DRAFT") {
    return jsonError(409, "Solo se puede procesar el PDF de unidades en borrador");
  }

  const { storageKey, lessonCount } = parsed.data;
  if (!storageKey.startsWith(`units/${unit.classId}/`)) {
    return jsonError(400, "La ruta del PDF no corresponde a la clase de la unidad");
  }

  // 1. Verificar metadatos en Storage antes de descargar el archivo a memoria.
  const info = await storage.getObjectInfo(storageKey);
  if (!info) return jsonError(400, "El archivo PDF no existe en Storage");
  if (info.size > MAX_PDF_BYTES) {
    await storage.removeObject(storageKey);
    return jsonError(400, "El PDF supera el límite máximo de 25 MB");
  }

  // 2. Descargar y validar magic bytes %PDF- (si falla, elimina el objeto nuevo manteniendo el anterior intacto).
  const buffer = await storage.downloadBuffer(storageKey);
  if (buffer.byteLength > MAX_PDF_BYTES) {
    await storage.removeObject(storageKey);
    return jsonError(400, "El PDF supera el límite máximo de 25 MB");
  }
  if (!hasPdfMagicBytes(buffer)) {
    await storage.removeObject(storageKey);
    return jsonError(400, "El archivo subido no es un PDF válido (%PDF- ausente)");
  }

  // 3. Extraer texto con `unpdf` y dividir en N (1..52) borradores editables.
  let extracted: Awaited<ReturnType<typeof extractAndSplitUnitPdf>>;
  try {
    extracted = await extractAndSplitUnitPdf(buffer, lessonCount);
  } catch {
    await storage.removeObject(storageKey);
    return jsonError(400, "No se pudo leer el PDF (puede estar dañado o protegido con contraseña)");
  }

  // Apoyo opcional con Gemini para extraer los N títulos reales del PDF (no bloqueante si falla/429).
  let geminiTitlesExtracted = false;
  if (!extracted.scannedWarning && extracted.fullText && process.env.GEMINI_API_KEY) {
    try {
      const titles = await extractUnitTitlesWithGemini(extracted.fullText, { lessonCount });
      for (let i = 0; i < extracted.drafts.length && i < titles.length; i += 1) {
        extracted.drafts[i].title = titles[i];
      }
      geminiTitlesExtracted = true;
    } catch {
      // Mantiene títulos detectados por unpdf si Gemini no responde o supera cuota.
    }
  }
  const previousStorageKey = unit.pdfStorageKey;

  const savedLessons = await db.transaction(async (tx) => {
    await tx.update(units).set({ pdfStorageKey: storageKey }).where(eq(units.id, id));

    const existingLessons = await tx.select().from(lessons).where(eq(lessons.unitId, id));
    const existingByNum = new Map(existingLessons.map((l) => [l.lessonNumber, l]));

    if (existingLessons.some((l) => l.lessonNumber > lessonCount)) {
      await tx.delete(lessons).where(and(eq(lessons.unitId, id), gt(lessons.lessonNumber, lessonCount)));
    }

    for (const draft of extracted.drafts) {
      const prev = existingByNum.get(draft.lessonNumber);
      const persistedSource = draft.rawText ? draft.rawText.slice(0, 40000) : null;
      if (!prev) {
        await tx.insert(lessons).values({
          unitId: id,
          lessonNumber: draft.lessonNumber,
          title: draft.title.slice(0, 120),
          sourceText: persistedSource,
          scheduleStatus: "SCHEDULED",
        });
      } else {
        const nextTitle =
          !prev.title || geminiTitlesExtracted || /^Lección \d+$/.test(prev.title)
            ? draft.title.slice(0, 120)
            : prev.title;
        await tx
          .update(lessons)
          .set({ title: nextTitle, sourceText: persistedSource })
          .where(eq(lessons.id, prev.id));
      }
    }

    await recordAuditLog(
      {
        actorUserId: auth.user.id,
        actorRole: "SUPER_ADMIN",
        action: "UNIT_PDF_UPLOAD",
        entityType: "unit",
        entityId: id,
        details: {
          storageKey,
          lessonCount,
          totalPages: extracted.totalPages,
          scannedWarning: extracted.scannedWarning,
          replacedPrevious: Boolean(previousStorageKey),
        },
      },
      tx,
    );

    return tx.select().from(lessons).where(eq(lessons.unitId, id)).orderBy(asc(lessons.lessonNumber));
  });

  // 4. Solo tras confirmar el swap en BD, limpiar el archivo anterior en Storage si existía.
  if (previousStorageKey && previousStorageKey !== storageKey) {
    await storage.removeObject(previousStorageKey);
  }

  const draftsWithIds = extracted.drafts.map((d) => {
    const row = savedLessons.find((l) => l.lessonNumber === d.lessonNumber)!;
    return {
      lessonId: row.id,
      lessonNumber: d.lessonNumber,
      title: row.title ?? d.title,
      rawText: d.rawText,
    };
  });

  return NextResponse.json({
    ok: true,
    storageKey,
    totalPages: extracted.totalPages,
    scannedWarning: extracted.scannedWarning,
    drafts: draftsWithIds,
  });
});
