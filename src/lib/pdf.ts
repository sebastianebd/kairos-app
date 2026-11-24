import { extractText } from "unpdf";
import { sanitizeExtractedLessonTitle } from "@/lib/validators";

// Motor PDF exclusivo sobre `unpdf` (docs/02 §4.2, docs/03 §5.2, docs/05 §2.4).

export type PdfLessonDraft = {
  lessonNumber: number;
  title: string;
  rawText: string;
};

export type PdfExtractionResult = {
  scannedWarning: boolean;
  totalPages: number;
  fullText?: string;
  drafts: PdfLessonDraft[];
};

const PDF_MAGIC = Buffer.from("%PDF-");

/** Verifica magic bytes `%PDF-` al inicio del archivo. */
export function hasPdfMagicBytes(buffer: Buffer | Uint8Array): boolean {
  if (buffer.byteLength < PDF_MAGIC.length) return false;
  for (let i = 0; i < PDF_MAGIC.length; i++) {
    if (buffer[i] !== PDF_MAGIC[i]) return false;
  }
  return true;
}

type MatchHit = {
  lessonNumber: number;
  index: number;
  lineLength: number;
  titleHint: string;
};

const HEADING_RE = /^[ \t]*(?:lecci[oó]n|tema|clase)\s+(\d{1,2})\b[ \t.:–—-]*([^\n]*)$/gim;
const TOC_PAGE_TAIL_RE = /(?:\.{2,}|\s{2,})\s*\d{1,3}\s*$/;

export const DEFAULT_LESSON_COUNT = 14;
export const MAX_LESSON_COUNT = 52;

/**
 * Divide el texto plano del PDF en `lessonCount` (1..52, default 14) borradores editables,
 * saltando portada e índice inicial. Si el PDF es escaneado o vacío,
 * retorna `scannedWarning: true` y `lessonCount` borradores vacíos sin lanzar excepción.
 */
export function splitUnitPdfTextIntoDrafts(
  rawPdfText: string,
  totalPages = 0,
  lessonCount = DEFAULT_LESSON_COUNT,
): PdfExtractionResult {
  const count = Math.max(1, Math.min(MAX_LESSON_COUNT, Math.trunc(lessonCount) || DEFAULT_LESSON_COUNT));
  const text = rawPdfText.replace(/\r\n/g, "\n").replace(/\u0000/g, "").trim();

  if (text.length < 50) {
    return {
      scannedWarning: true,
      totalPages,
      drafts: Array.from({ length: count }, (_, i) => ({
        lessonNumber: i + 1,
        title: `Lección ${i + 1}`,
        rawText: "",
      })),
    };
  }

  // Recopilar todos los posibles encabezados de Lección 1..N
  const hits: MatchHit[] = [];
  for (const m of text.matchAll(HEADING_RE)) {
    const n = Number(m[1]);
    if (n < 1 || n > count || m.index === undefined) continue;
    const rawTitle = (m[2] ?? "").trim();
    hits.push({
      lessonNumber: n,
      index: m.index,
      lineLength: m[0].length,
      titleHint: rawTitle,
    });
  }

  // Filtrar ocurrencias que parecen líneas de tabla de contenido / índice:
  // 1) terminan en líderes de puntos o número de página (... 14)
  // 2) la distancia hasta el siguiente encabezado es mínima (< 180 chars)
  const candidatesByLesson = new Map<number, (MatchHit & { span: number })[]>();
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    const next = hits[i + 1];
    const span = (next ? next.index : text.length) - (h.index + h.lineLength);
    const looksLikeToc = TOC_PAGE_TAIL_RE.test(h.titleHint) || span < 180;
    if (looksLikeToc) continue;

    const list = candidatesByLesson.get(h.lessonNumber) ?? [];
    list.push({ ...h, span });
    candidatesByLesson.set(h.lessonNumber, list);
  }

  // Elegir primero el inicio real de Lección 1 (candidato con mayor bloque de contenido).
  // Cualquier ocurrencia de Lección N > 1 anterior a Lección 1 real pertenece a índice/prólogo.
  const l1Candidates = candidatesByLesson.get(1) ?? [];
  const bestL1 = l1Candidates.reduce<(MatchHit & { span: number }) | null>(
    (best, c) => (!best || c.span > best.span ? c : best),
    null,
  );
  const bodyStartFloor = bestL1 ? bestL1.index : 0;

  const realByLesson = new Map<number, MatchHit>();
  if (bestL1) realByLesson.set(1, bestL1);
  for (const [n, list] of candidatesByLesson.entries()) {
    if (n === 1) continue;
    const afterStart = list.filter((c) => c.index >= bodyStartFloor);
    const pool = afterStart.length > 0 ? afterStart : list;
    const best = pool.reduce((b, c) => (c.span > b.span ? c : b), pool[0]);
    realByLesson.set(n, best);
  }

  // Si logramos detectar suficientes encabezados reales de lección, cortamos cronológicamente desde allí.
  const ordered = Array.from(realByLesson.values()).sort((a, b) => a.index - b.index);
  if (ordered.length >= Math.min(4, count)) {
    const drafts: PdfLessonDraft[] = [];
    for (let n = 1; n <= count; n++) {
      const idx = ordered.findIndex((h) => h.lessonNumber === n);
      if (idx === -1) {
        drafts.push({ lessonNumber: n, title: `Lección ${n}`, rawText: "" });
        continue;
      }
      const start = ordered[idx].index;
      const end = idx + 1 < ordered.length ? ordered[idx + 1].index : text.length;
      const slice = text.slice(start, end).trim();
      const hint = sanitizeExtractedLessonTitle(ordered[idx].titleHint.replace(TOC_PAGE_TAIL_RE, ""));
      const title = hint.length >= 3 && hint.length <= 120 ? hint : `Lección ${n}`;
      drafts.push({ lessonNumber: n, title, rawText: slice });
    }
    return { scannedWarning: false, totalPages, fullText: text, drafts };
  }

  // Fallback seguro si el PDF no usa "Lección N": dividir el texto en N bloques equitativos por párrafos.
  const paragraphs = text.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  const chunks = paragraphs.length >= count ? paragraphs : text.split("\n").filter((p) => p.trim().length > 0);
  const perLesson = Math.max(1, Math.ceil(chunks.length / count));
  const drafts: PdfLessonDraft[] = Array.from({ length: count }, (_, i) => {
    const part = chunks.slice(i * perLesson, i === count - 1 ? undefined : (i + 1) * perLesson).join("\n\n").trim();
    return { lessonNumber: i + 1, title: `Lección ${i + 1}`, rawText: part };
  });
  return { scannedWarning: false, totalPages, fullText: text, drafts };
}

/** Alias retrocompatible para 14 lecciones. */
export function splitUnitPdfTextInto14Drafts(rawPdfText: string, totalPages = 0): PdfExtractionResult {
  return splitUnitPdfTextIntoDrafts(rawPdfText, totalPages, DEFAULT_LESSON_COUNT);
}

/** Valida `%PDF-`, extrae texto con `unpdf` y separa en `lessonCount` borradores editables. */
export async function extractAndSplitUnitPdf(
  buffer: Buffer | Uint8Array,
  lessonCount = DEFAULT_LESSON_COUNT,
): Promise<PdfExtractionResult> {
  if (!hasPdfMagicBytes(buffer)) {
    throw new Error("El archivo no corresponde a un PDF válido (firma %PDF- ausente)");
  }

  const { totalPages, text } = await extractText(new Uint8Array(buffer), { mergePages: true });
  return splitUnitPdfTextIntoDrafts(text ?? "", totalPages ?? 0, lessonCount);
}
