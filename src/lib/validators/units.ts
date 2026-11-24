import { z } from "zod";
import { isSundayYmd } from "@/lib/timezone";
import { uuidV4Schema } from "./common";
import {
  biblePassageSchema,
  isoDateSchema,
  lessonTitleSchema,
  parentSummarySchema,
  reinforcementQuestionsSchema,
  unitTitleSchema,
} from "./domain";

export const sundayIsoDateSchema = isoDateSchema.refine(
  isSundayYmd,
  "La fecha de clase debe corresponder estrictamente a un domingo",
);

export const nullableSundayIsoDateSchema = z.preprocess(
  (v) => (v === null || v === undefined || (typeof v === "string" && v.trim() === "") ? null : v),
  sundayIsoDateSchema.nullable(),
);

export const pdfFileNameSchema = z
  .string({ error: "Nombre de archivo requerido" })
  .trim()
  .min(5, "Nombre de archivo inválido")
  .max(120, "El nombre del archivo no puede superar 120 caracteres")
  .refine((s) => s.toLowerCase().endsWith(".pdf"), "El archivo debe tener extensión .pdf");

export const uploadUrlRequestSchema = z.union([
  z.object({
    unitId: uuidV4Schema,
    fileName: pdfFileNameSchema,
  }),
  z.object({
    classId: uuidV4Schema,
    orderNumber: z.coerce.number().int().min(1, "Número de unidad debe ser >= 1").max(100),
    title: unitTitleSchema,
    fileName: pdfFileNameSchema,
  }),
]);

export const processPdfSchema = z.object({
  storageKey: z
    .string({ error: "storageKey requerido" })
    .trim()
    .min(10, "storageKey inválido")
    .max(300, "storageKey demasiado largo")
    .refine(
      (k) => !k.includes("..") && /^units\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/i.test(k),
      "Ruta de almacenamiento inválida",
    ),
  lessonCount: z.coerce
    .number({ error: "Cantidad de lecciones inválida" })
    .int()
    .min(1, "La unidad debe tener al menos 1 lección")
    .max(52, "Máximo 52 lecciones por unidad")
    .default(14),
});

export const adminGenerateLessonSchema = z.object({
  rawText: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z
      .string({ error: "Texto de la lección requerido" })
      .trim()
      .min(30, "Ingresa al menos 30 caracteres de contenido para generar con IA")
      .max(40000, "El texto por lección no puede superar 40.000 caracteres")
      .optional(),
  ),
  hintTitle: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : typeof v === "string" ? v.trim() : v),
    z.string().max(120).optional(),
  ),
});

export const lessonScheduleStatusSchema = z.enum(["SCHEDULED", "PAUSED", "FORCE_UNLOCKED", "FORCE_LOCKED"]);

export const adminUpdateLessonSchema = z.object({
  title: lessonTitleSchema.optional(),
  biblePassage: biblePassageSchema.nullable().optional(),
  sourceText: z
    .preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : typeof v === "string" ? v.trim() : v),
      z.string().max(40000, "El texto fuente no puede superar 40.000 caracteres").nullable(),
    )
    .optional(),
  parentSummary: parentSummarySchema.nullable().optional(),
  reinforcementQuestions: reinforcementQuestionsSchema.nullable().optional(),
  classSundayDate: nullableSundayIsoDateSchema.optional(),
  assignedTeacherId: uuidV4Schema.nullable().optional(),
  scheduleStatus: lessonScheduleStatusSchema.optional(),
});

export const unitScheduleSlotSchema = z.object({
  sundayDate: nullableSundayIsoDateSchema,
  lessonId: uuidV4Schema,
  assignedTeacherId: uuidV4Schema.nullable(),
});

export const specialSundayModeSchema = z.enum(["NA", "FREE"]);

export const unitSpecialSundayInputSchema = z
  .object({
    id: uuidV4Schema.optional(),
    sundayDate: sundayIsoDateSchema,
    mode: specialSundayModeSchema,
    assignedTeacherId: uuidV4Schema.nullable().default(null),
    note: z.preprocess(
      (v) =>
        v === null || (typeof v === "string" && v.trim() === "")
          ? undefined
          : typeof v === "string"
            ? v.trim().replace(/\s+/g, " ")
            : v,
      z
        .string()
        .max(100, "Motivo no puede superar 100 caracteres")
        .refine((s) => !/<[^>]*>/.test(s), "Motivo no puede contener HTML")
        .optional(),
    ),
  })
  .transform((row) => ({
    ...row,
    assignedTeacherId: row.mode === "NA" ? null : row.assignedTeacherId,
    note: row.note ?? null,
  }));

export const adminUnitSchedulePutSchema = z
  .object({
    slots: z
      .array(unitScheduleSlotSchema)
      .min(1, "La programación debe incluir al menos 1 lección")
      .max(52, "La programación no puede superar 52 lecciones")
      .refine(
        (rows) => new Set(rows.map((r) => r.lessonId)).size === rows.length,
        "No puedes asignar la misma lección a dos domingos distintos",
      )
      .refine(
        (rows) => {
          const dates = rows.map((r) => r.sundayDate).filter((d): d is string => Boolean(d));
          return new Set(dates).size === dates.length;
        },
        "Cada turno debe tener una fecha de domingo distinta",
      ),
    specialSundays: z
      .array(unitSpecialSundayInputSchema)
      .max(52, "Máximo 52 domingos especiales por unidad")
      .optional()
      .default([]),
  })
  .refine(
    (data) => {
      const allDates = [
        ...data.slots.map((s) => s.sundayDate).filter((d): d is string => Boolean(d)),
        ...data.specialSundays.map((sp) => sp.sundayDate),
      ];
      return new Set(allDates).size === allDates.length;
    },
    "No puedes repetir una misma fecha de domingo entre clases y domingos N/A o Libre",
  );

export type UnitPublishIssue = {
  tab: "teachers" | "parents";
  lessonId?: string;
  specialKey?: string;
  message: string;
};

/** Valida de forma uniforme si el material para padres de una lección cumple todas las reglas Zod. */
export function isLessonParentContentReady(lesson: {
  title?: string | null;
  biblePassage?: string | null;
  parentSummary?: string[] | null;
  reinforcementQuestions?: string[] | null;
}): boolean {
  return (
    lessonTitleSchema.safeParse(lesson.title ?? "").success &&
    biblePassageSchema.safeParse(lesson.biblePassage ?? "").success &&
    parentSummarySchema.safeParse(lesson.parentSummary ?? []).success &&
    reinforcementQuestionsSchema.safeParse(lesson.reinforcementQuestions ?? []).success
  );
}

/**
 * Compuerta estricta compartida (Front + Back) para Publicar (DRAFT -> ACTIVE)
 * o Guardar cambios sobre una programación publicada (ACTIVE).
 * En Borrador (DRAFT) todo es opcional; aquí todo salvo la nota/observación es obligatorio.
 */
export function getUnitPublishReadinessIssues(input: {
  lessons: Array<{
    id: string;
    lessonNumber: number;
    title?: string | null;
    biblePassage?: string | null;
    parentSummary?: string[] | null;
    reinforcementQuestions?: string[] | null;
    classSundayDate?: string | null;
    assignedTeacherId?: string | null;
  }>;
  specialSundays?: Array<{
    key?: string;
    sundayDate?: string | null;
    mode: "NA" | "FREE";
    assignedTeacherId?: string | null;
  }>;
  activeTeacherIds?: Set<string>;
}): UnitPublishIssue[] {
  const issues: UnitPublishIssue[] = [];
  const usedDates = new Map<string, string>();

  for (const l of input.lessons) {
    const label = `L${l.lessonNumber}`;
    if (!l.classSundayDate || !sundayIsoDateSchema.safeParse(l.classSundayDate).success) {
      issues.push({
        tab: "teachers",
        lessonId: l.id,
        message: `${label}: falta elegir una fecha de domingo válida.`,
      });
    } else if (usedDates.has(l.classSundayDate)) {
      issues.push({
        tab: "teachers",
        lessonId: l.id,
        message: `${label}: la fecha ${l.classSundayDate} está repetida con ${usedDates.get(l.classSundayDate)}.`,
      });
    } else {
      usedDates.set(l.classSundayDate, label);
    }

    if (!l.assignedTeacherId) {
      issues.push({
        tab: "teachers",
        lessonId: l.id,
        message: `${label}: debes asignar un profesor a cargo.`,
      });
    } else if (input.activeTeacherIds && !input.activeTeacherIds.has(l.assignedTeacherId)) {
      issues.push({
        tab: "teachers",
        lessonId: l.id,
        message: `${label}: el profesor asignado ya no está activo en esta clase; reasigna otro.`,
      });
    }

    const titleRes = lessonTitleSchema.safeParse(l.title ?? "");
    const passageRes = biblePassageSchema.safeParse(l.biblePassage ?? "");
    const summaryRes = parentSummarySchema.safeParse(l.parentSummary ?? []);
    const questionsRes = reinforcementQuestionsSchema.safeParse(l.reinforcementQuestions ?? []);
    if (!titleRes.success || !passageRes.success || !summaryRes.success || !questionsRes.success) {
      const firstParentErr =
        (!titleRes.success && titleRes.error.issues[0]?.message) ||
        (!passageRes.success && "falta cita bíblica válida") ||
        (!summaryRes.success && "falta resumen para padres completo (50–2.500 chars)") ||
        (!questionsRes.success && "faltan preguntas de refuerzo (2 a 5 preguntas)");
      issues.push({
        tab: "parents",
        lessonId: l.id,
        message: `${label} (Padres): ${firstParentErr}.`,
      });
    }
  }

  for (const sp of input.specialSundays ?? []) {
    const spLabel = sp.mode === "FREE" ? "Clase libre" : "Domingo sin clase (N/A)";
    if (!sp.sundayDate || !sundayIsoDateSchema.safeParse(sp.sundayDate).success) {
      issues.push({
        tab: "teachers",
        specialKey: sp.key,
        message: `${spLabel}: debes elegir una fecha de domingo válida.`,
      });
    } else if (usedDates.has(sp.sundayDate)) {
      issues.push({
        tab: "teachers",
        specialKey: sp.key,
        message: `${spLabel}: la fecha ${sp.sundayDate} está repetida con ${usedDates.get(sp.sundayDate)}.`,
      });
    } else {
      usedDates.set(sp.sundayDate, spLabel);
    }

    if (sp.mode === "FREE") {
      if (!sp.assignedTeacherId) {
        issues.push({
          tab: "teachers",
          specialKey: sp.key,
          message: `Clase libre (${sp.sundayDate || "sin fecha"}): debes asignar un profesor a cargo.`,
        });
      } else if (input.activeTeacherIds && !input.activeTeacherIds.has(sp.assignedTeacherId)) {
        issues.push({
          tab: "teachers",
          specialKey: sp.key,
          message: `Clase libre (${sp.sundayDate}): el profesor asignado ya no está activo en esta clase.`,
        });
      }
    }
  }

  return issues;
}

export const adminUpdateUnitSchema = z.object({
  title: unitTitleSchema.optional(),
  orderNumber: z.coerce.number().int().min(1).max(100).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "FINISHED"]).optional(),
  startSundayDate: sundayIsoDateSchema.optional(),
});

export const unitScheduleShiftSchema = z.object({
  fromLessonNumber: z.coerce.number().int().min(1).max(52).optional(),
});

export const parentCompleteLessonSchema = z.object({
  studentIds: z
    .array(uuidV4Schema)
    .min(1, "Debes seleccionar al menos un alumno")
    .max(20, "Máximo 20 alumnos por solicitud"),
});
