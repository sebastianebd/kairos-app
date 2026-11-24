import { describe, expect, it, vi } from "vitest";
import {
  extractUnitTitlesWithGemini,
  GeminiConfigError,
  GeminiTimeoutError,
  generateLessonWithGemini,
  isRateLimitError,
  isTransientGeminiError,
  parseAndValidateGeminiResponse,
} from "@/lib/gemini";
import {
  extractAndSplitUnitPdf,
  hasPdfMagicBytes,
  splitUnitPdfTextInto14Drafts,
  splitUnitPdfTextIntoDrafts,
} from "@/lib/pdf";
import {
  adminGenerateLessonSchema,
  adminUnitSchedulePutSchema,
  getUnitPublishReadinessIssues,
  processPdfSchema,
} from "@/lib/validators";
import { computeUnlockAtFromSunday, currentMondayStartUtc, currentWeekSundayInSantiago } from "@/lib/timezone";

function buildMinimalPdfBuffer(text: string): Buffer {
  const safe = text.replace(/[()\\]/g, "");
  const stream = `BT /F1 12 Tf 72 720 Td (${safe}) Tj ET`;
  const objs = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
    `4 0 obj << /Length ${Buffer.byteLength(stream)} >> stream\n${stream}\nendstream endobj`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += o + "\n";
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

// Pruebas de docs/05-pruebas-y-qa.md §2.3 y §2.4 (parte PDF, Gemini y DST).
describe("Hito 3 — Motor PDF (magic bytes, índice vs cuerpo, PDF escaneado)", () => {
  it("valida firma binaria %PDF- y rechaza .exe o HTML renombrado", () => {
    expect(hasPdfMagicBytes(Buffer.from("%PDF-1.7\n1 0 obj\n"))).toBe(true);
    expect(hasPdfMagicBytes(Buffer.from("MZ\x90\x00exe-fake"))).toBe(false);
    expect(hasPdfMagicBytes(Buffer.from("<html><body>fake</body></html>"))).toBe(false);
    expect(hasPdfMagicBytes(Buffer.from("%PD"))).toBe(false);
  });

  it("salta portada e índice inicial con 'Lección 1..14' y divide en los 14 títulos reales", () => {
    const coverAndToc = [
      "ESCUELA DOMINICAL 5TA ACYM - MANUAL DE UNIDAD",
      "ÍNDICE",
      ...Array.from({ length: 14 }, (_, i) => `Lección ${i + 1}: Tema breve ${i + 1} ........ ${5 + i * 6}`),
    ].join("\n");

    const body = Array.from({ length: 14 }, (_, i) => {
      const n = i + 1;
      return `Lección ${n}: Héroe de la Fe Número ${n}\n` +
        `Texto bíblico base y desarrollo pedagógico completo para la clase número ${n}. `.repeat(6);
    }).join("\n\n");

    const result = splitUnitPdfTextInto14Drafts(`${coverAndToc}\n\n${body}`, 90);
    expect(result.scannedWarning).toBe(false);
    expect(result.drafts).toHaveLength(14);
    expect(result.drafts[0].title).toBe("Héroe de la Fe Número 1");
    expect(result.drafts[0].rawText).toContain("desarrollo pedagógico completo para la clase número 1");
    expect(result.drafts[0].rawText).not.toContain("........");
    expect(result.drafts[13].title).toBe("Héroe de la Fe Número 14");
  });

  it("salta índice sin puntos seguido de prólogo (>= 180 chars) y elige las 14 lecciones reales", () => {
    const tocWithoutDots = [
      "CONTENIDO GENERAL DE LA UNIDAD",
      ...Array.from({ length: 14 }, (_, i) => `Lección ${i + 1}: Resumen corto ${i + 1} pág ${i + 4}`),
    ].join("\n");
    const longPrologue = "Introducción pastoral para los maestros y padres sobre el propósito de este trimestre de enseñanza bíblica infantil en nuestra congregación local. ".repeat(3);

    const body = Array.from({ length: 14 }, (_, i) => {
      const n = i + 1;
      return `Lección ${n}: Caminando con Dios ${n}\n` +
        `Desarrollo pedagógico real del encuentro número ${n} con aplicación práctica para niños y familias. `.repeat(5);
    }).join("\n\n");

    const result = splitUnitPdfTextInto14Drafts(`${tocWithoutDots}\n\n${longPrologue}\n\n${body}`, 84);
    expect(result.scannedWarning).toBe(false);
    expect(result.drafts[0].title).toBe("Caminando con Dios 1");
    expect(result.drafts[0].rawText).toContain("Desarrollo pedagógico real del encuentro número 1");
    expect(result.drafts[13].title).toBe("Caminando con Dios 14");
  });

  it("retorna { scannedWarning: true, drafts: 14 } sin excepción en PDF escaneado o vacío", () => {
    for (const emptyText of ["", "   \n\n  \t  \n"]) {
      const res = splitUnitPdfTextInto14Drafts(emptyText, 12);
      expect(res.scannedWarning).toBe(true);
      expect(res.drafts).toHaveLength(14);
      expect(res.drafts.every((d) => d.rawText === "")).toBe(true);
    }
  });

  it("extractAndSplitUnitPdf extrae texto real con unpdf desde un buffer PDF válido", async () => {
    const buf = buildMinimalPdfBuffer(
      "Leccion 1 David y Goliat: historia biblica completa de la quinta iglesia alianza cristiana y misionera.",
    );
    const res = await extractAndSplitUnitPdf(buf);
    expect(res.scannedWarning).toBe(false);
    expect(res.totalPages).toBe(1);
    expect(res.drafts).toHaveLength(14);
    expect(res.drafts[0].rawText).toContain("David y Goliat");
  });

  it("splitUnitPdfTextIntoDrafts respeta N dinámico (ej. 6 lecciones o 18 lecciones)", () => {
    const body = Array.from({ length: 6 }, (_, i) => {
      const n = i + 1;
      return `Lección ${n}: Serie Breve ${n}\n` + `Contenido real de enseñanza bíblica para niños número ${n}. `.repeat(6);
    }).join("\n\n");

    const parsed6 = splitUnitPdfTextIntoDrafts(body, 24, 6);
    expect(parsed6.scannedWarning).toBe(false);
    expect(parsed6.drafts).toHaveLength(6);
    expect(parsed6.drafts[5].title).toBe("Serie Breve 6");

    const scanned6 = splitUnitPdfTextIntoDrafts("", 6, 6);
    expect(scanned6.scannedWarning).toBe(true);
    expect(scanned6.drafts).toHaveLength(6);
  });
});

describe("Hito 3 — Gemini parser, saneo anti-XSS y backoff HTTP 429", () => {
  const validPayload = {
    title: "David y Goliat",
    biblePassage: "1 Samuel 17:1-50",
    parentSummary: [
      "Esta semana aprendimos que Dios da valentía cuando confiamos en Él.",
      "David recordó la fidelidad de Dios frente a desafíos difíciles.",
    ],
    reinforcementQuestions: [
      "¿En qué situación difícil podemos confiar en Dios esta semana?",
      "¿Cómo demostró David su confianza en el Señor?",
    ],
  };

  it("rechaza salida con <script> o HTML y rechaza JSON malformado", () => {
    const withScript = JSON.stringify({
      ...validPayload,
      parentSummary: [`<script>alert(1)</script>${"a".repeat(55)}`],
    });
    expect(() => parseAndValidateGeminiResponse(withScript)).toThrow(/HTML/i);
    expect(() => parseAndValidateGeminiResponse("{ json roto")).toThrow(/JSON/i);
  });

  it("sanea Markdown crudo accidental (**, *italic*, ##, viñetas - /* /•) y valida Zod antes de persistir", () => {
    const withMd = JSON.stringify({
      ...validPayload,
      parentSummary: [
        "**Dios** nos da *valentía* en cada momento y nunca nos abandona en las pruebas.",
        "- ## Recordemos que confiar en el Señor fortalece nuestro corazón cada día.",
      ],
      reinforcementQuestions: [
        "• ¿Qué *enseñanza* de **David** recordaremos en casa esta semana?",
        "- ¿Cómo podemos orar juntos cada noche antes de dormir?",
      ],
    });
    const parsed = parseAndValidateGeminiResponse(withMd);
    expect(parsed.parentSummary.join(" ")).not.toContain("**");
    expect(parsed.parentSummary.join(" ")).not.toContain("*");
    expect(parsed.parentSummary.join(" ")).not.toContain("##");
    expect(parsed.parentSummary[1]).not.toMatch(/^- /);
    expect(parsed.reinforcementQuestions[0]).not.toMatch(/^[•*]|\*/);
    expect(parsed.reinforcementQuestions[1]).not.toMatch(/^- /);
  });

  it("lanza GeminiConfigError sin GEMINI_API_KEY e identifica errores 429 con isRateLimitError", async () => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      await expect(
        generateLessonWithGemini({ lessonNumber: 1, rawText: "Texto largo de ejemplo de la lección bíblica." }),
      ).rejects.toBeInstanceOf(GeminiConfigError);
    } finally {
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    }

    expect(isRateLimitError({ status: 429, message: "Too Many Requests" })).toBe(true);
    expect(isRateLimitError(new Error("RESOURCE_EXHAUSTED quota exceeded"))).toBe(true);
    expect(isRateLimitError(new Error("Invalid JSON output"))).toBe(false);
  });

  it("ejecuta backoff exponencial ante HTTP 429 y se recupera sin perder la lección", async () => {
    const sleepCalls: number[] = [];
    let calls = 0;
    const mockCaller = vi.fn(async () => {
      calls++;
      if (calls < 3) {
        const err = Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 });
        throw err;
      }
      return JSON.stringify(validPayload);
    });

    const out = await generateLessonWithGemini(
      { lessonNumber: 1, rawText: "Texto largo de ejemplo de la lección bíblica para padres." },
      {
        callGemini: mockCaller,
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
        baseDelayMs: 100,
      },
    );

    expect(calls).toBe(3);
    expect(sleepCalls).toEqual([100, 200]);
    expect(out.title).toBe("David y Goliat");
  });

  it("detecta 503/504/timeout como transitorios y cambia a modelo fallback en el reintento final", async () => {
    expect(isTransientGeminiError(new GeminiTimeoutError("timeout"))).toBe(true);
    expect(isTransientGeminiError({ status: 503, message: "UNAVAILABLE" })).toBe(true);
    expect(isTransientGeminiError({ status: 504, message: "DEADLINE_EXCEEDED" })).toBe(true);
    expect(isTransientGeminiError(new Error("Invalid JSON output"))).toBe(false);

    const seenModels: string[] = [];
    const out = await generateLessonWithGemini(
      { lessonNumber: 2, rawText: "Texto largo de ejemplo de la lección bíblica para padres." },
      {
        callGemini: async ({ model }) => {
          seenModels.push(model);
          if (seenModels.length < 3) {
            throw Object.assign(new Error("503 UNAVAILABLE"), { status: 503 });
          }
          return JSON.stringify(validPayload);
        },
        sleep: async () => {},
        baseDelayMs: 10,
      },
    );

    expect(seenModels).toEqual(["gemini-3.5-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite"]);
    expect(out.title).toBe("David y Goliat");
  });

  it("extractUnitTitlesWithGemini extrae los 14 títulos limpios para poblar el dropdown", async () => {
    const titles = await extractUnitTitlesWithGemini("Índice con 14 temas", {
      callGemini: async () =>
        JSON.stringify({
          titles: Array.from({ length: 14 }, (_, i) => `**Tema ${i + 1}: Historia bíblica ${i + 1}**`),
        }),
    });
    expect(titles).toHaveLength(14);
    expect(titles[0]).toBe("Tema 1: Historia bíblica 1");
    expect(titles[13]).toBe("Tema 14: Historia bíblica 14");
  });

  it("remueve metadata logística ('Tiempo de clase: 60 minutos', duración) y comillas envolventes de títulos extraídos", async () => {
    const titles = await extractUnitTitlesWithGemini("Lecciones con tiempo", {
      lessonCount: 3,
      callGemini: async () =>
        JSON.stringify({
          titles: [
            '"Dios me perdona" Tiempo de clase: 60 minutos',
            "“El amor de Dios sustentando al hombre” Tiempo de clase: 60",
            "Jehová es mi Pastor - Duración: 45 min",
          ],
        }),
    });
    expect(titles).toEqual([
      "Dios me perdona",
      "El amor de Dios sustentando al hombre",
      "Jehová es mi Pastor",
    ]);

    const pdfBody = [
      'Lección 1: "Dios me perdona" Tiempo de clase: 60 minutos\n' +
        "Texto pedagógico real de la lección uno para familias y docentes. ".repeat(5),
      "Lección 2: “Corazones agradecidos” Tiempo de clase: 60\n" +
        "Texto pedagógico real de la lección dos para familias y docentes. ".repeat(5),
    ].join("\n\n");
    const pdfRes = splitUnitPdfTextIntoDrafts(pdfBody, 10, 2);
    expect(pdfRes.drafts[0].title).toBe("Dios me perdona");
    expect(pdfRes.drafts[1].title).toBe("Corazones agradecidos");

    const parsedLesson = parseAndValidateGeminiResponse(
      JSON.stringify({
        ...validPayload,
        title: '"Dios me perdona" Tiempo de clase: 60 minutos',
      }),
    );
    expect(parsedLesson.title).toBe("Dios me perdona");
  });

  it("extractUnitTitlesWithGemini y validadores soportan N lecciones dinámicas y rawText opcional", async () => {
    const titles6 = await extractUnitTitlesWithGemini("Índice con 6 temas", {
      lessonCount: 6,
      callGemini: async () =>
        JSON.stringify({
          titles: Array.from({ length: 6 }, (_, i) => `Tema corto ${i + 1}`),
        }),
    });
    expect(titles6).toHaveLength(6);

    expect(
      processPdfSchema.safeParse({
        storageKey: "units/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.pdf",
        lessonCount: 6,
      }).success,
    ).toBe(true);
    expect(adminGenerateLessonSchema.safeParse({}).success).toBe(true);
    expect(
      adminUnitSchedulePutSchema.safeParse({
        slots: [
          {
            sundayDate: "2026-06-07",
            lessonId: "11111111-1111-4111-8111-111111111111",
            assignedTeacherId: null,
          },
          {
            sundayDate: "2026-06-14",
            lessonId: "22222222-2222-4222-8222-222222222222",
            assignedTeacherId: null,
          },
        ],
      }).success,
    ).toBe(true);

    const parsedSpecial = adminUnitSchedulePutSchema.parse({
      slots: [
        {
          sundayDate: "2026-06-07",
          lessonId: "11111111-1111-4111-8111-111111111111",
          assignedTeacherId: null,
        },
        {
          sundayDate: "2026-06-28",
          lessonId: "22222222-2222-4222-8222-222222222222",
          assignedTeacherId: null,
        },
      ],
      specialSundays: [
        {
          sundayDate: "2026-06-14",
          mode: "NA",
          assignedTeacherId: "33333333-3333-4333-8333-333333333333",
          note: "Aniversario",
        },
        {
          sundayDate: "2026-06-21",
          mode: "FREE",
          assignedTeacherId: "33333333-3333-4333-8333-333333333333",
          note: "Culto misionero",
        },
      ],
    });
    expect(parsedSpecial.specialSundays[0].assignedTeacherId).toBeNull();
    expect(parsedSpecial.specialSundays[1].assignedTeacherId).toBe("33333333-3333-4333-8333-333333333333");

    expect(
      adminUnitSchedulePutSchema.safeParse({
        slots: [
          {
            sundayDate: "2026-06-07",
            lessonId: "11111111-1111-4111-8111-111111111111",
            assignedTeacherId: null,
          },
        ],
        specialSundays: [
          {
            sundayDate: "2026-06-07",
            mode: "NA",
            assignedTeacherId: null,
          },
        ],
      }).success,
    ).toBe(false);

    // En DRAFT se permiten fechas vacías/null y profesores opcionales
    const draftParsed = adminUnitSchedulePutSchema.safeParse({
      slots: [
        {
          sundayDate: "",
          lessonId: "11111111-1111-4111-8111-111111111111",
          assignedTeacherId: null,
        },
        {
          sundayDate: null,
          lessonId: "22222222-2222-4222-8222-222222222222",
          assignedTeacherId: null,
        },
      ],
    });
    expect(draftParsed.success).toBe(true);
    if (draftParsed.success) {
      expect(draftParsed.data.slots[0].sundayDate).toBeNull();
      expect(draftParsed.data.slots[1].sundayDate).toBeNull();
    }

    // Validación estricta de publicación/edición activa exige todo completo salvo note opcional
    const activeTeacherId = "33333333-3333-4333-8333-333333333333";
    const fullLesson = {
      id: "11111111-1111-4111-8111-111111111111",
      lessonNumber: 1,
      title: "Dios me perdona",
      biblePassage: "1 Juan 1:9",
      parentSummary: ["Dios perdona con amor cuando confesamos nuestras faltas de corazón ante Él."],
      reinforcementQuestions: [
        "¿Por qué podemos pedir perdón a Dios con confianza?",
        "¿Cómo demostramos perdón en casa esta semana?",
      ],
      classSundayDate: "2026-06-07",
      assignedTeacherId: activeTeacherId,
    };

    expect(
      getUnitPublishReadinessIssues({
        lessons: [fullLesson],
        specialSundays: [{ sundayDate: "2026-06-14", mode: "NA", assignedTeacherId: null }],
        activeTeacherIds: new Set([activeTeacherId]),
      }),
    ).toEqual([]);

    const missingFreeTeacherIssues = getUnitPublishReadinessIssues({
      lessons: [fullLesson],
      specialSundays: [{ key: "sp-1", sundayDate: "2026-06-14", mode: "FREE", assignedTeacherId: null }],
      activeTeacherIds: new Set([activeTeacherId]),
    });
    expect(missingFreeTeacherIssues).toHaveLength(1);
    expect(missingFreeTeacherIssues[0].tab).toBe("teachers");

    const missingParentAndTeacherIssues = getUnitPublishReadinessIssues({
      lessons: [{ ...fullLesson, assignedTeacherId: null, parentSummary: [] }],
      activeTeacherIds: new Set([activeTeacherId]),
    });
    expect(missingParentAndTeacherIssues.map((i) => i.tab).sort()).toEqual(["parents", "teachers"]);
  });
});

describe("Hito 3 — DST America/Santiago en unlock_at y semanas", () => {
  it("calcula lunes 00:01 local exacto en invierno (UTC-4) y verano (UTC-3)", () => {
    // Invierno junio 2026 (CLT UTC-4)
    expect(computeUnlockAtFromSunday("2026-06-07").toISOString()).toBe("2026-06-08T04:01:00.000Z");
    // Verano enero 2026 (CLST UTC-3)
    expect(computeUnlockAtFromSunday("2026-01-11").toISOString()).toBe("2026-01-12T03:01:00.000Z");
  });

  it("mantiene exactamente 00:01 hora Chile cruzando cambios de hora CLT <-> CLST", () => {
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/Santiago",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    // Primer sábado de abril (CLST->CLT) y septiembre (CLT->CLST)
    for (const sunday of ["2026-04-05", "2026-09-06"]) {
      const unlock = computeUnlockAtFromSunday(sunday);
      expect(fmt.format(unlock)).toBe("00:01");
    }
  });

  it("resuelve inicio_lunes_00_00_chile y domingo_semana_en_curso correctamente", () => {
    // Domingo 2026-05-10 23:59 Chile = 2026-05-11 03:59 UTC
    const sundayNight = new Date("2026-05-11T03:59:00Z");
    expect(currentMondayStartUtc(sundayNight).toISOString()).toBe("2026-05-04T04:00:00.000Z");
    expect(currentWeekSundayInSantiago(sundayNight)).toBe("2026-05-10");

    // Lunes 2026-05-11 00:01 Chile = 2026-05-11 04:01 UTC
    const mondayMorning = new Date("2026-05-11T13:00:00Z"); // 09:00 AM Chile
    expect(currentMondayStartUtc(mondayMorning).toISOString()).toBe("2026-05-11T04:00:00.000Z");
    expect(currentWeekSundayInSantiago(mondayMorning)).toBe("2026-05-10");
  });
});
