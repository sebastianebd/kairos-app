"use client";

import { CompactSelect } from "@/components/ui/CompactSelect";

import { FileUp, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BottomSheetModal } from "@/components/ui/BottomSheetModal";
import { MAX_PDF_BYTES } from "@/lib/storage-constants";
import { unitTitleSchema } from "@/lib/validators";
import type { AdminClassItem, AdminUnitItem, AdminUnitSummaryItem } from "./types";

export function UploadMaterialModal({
  open,
  activeClasses,
  replacingUnit = null,
  onClose,
  onProcessed,
}: {
  open: boolean;
  activeClasses: AdminClassItem[];
  replacingUnit?: AdminUnitItem | AdminUnitSummaryItem | null;
  onClose: () => void;
  onProcessed: (result: {
    unitId: string;
    lessonCount: number;
    scannedWarning: boolean;
  }) => Promise<void> | void;
}) {
  const [classId, setClassId] = useState("");
  const [orderNumber, setOrderNumber] = useState(1);
  const [lessonCount, setLessonCount] = useState(14);
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (replacingUnit) {
      const existingCount =
        "lessonCount" in replacingUnit ? replacingUnit.lessonCount : replacingUnit.lessons.length;
      setClassId(replacingUnit.classId);
      setOrderNumber(replacingUnit.orderNumber);
      setLessonCount(existingCount > 0 ? existingCount : 14);
      setTitle(replacingUnit.title);
    } else {
      setClassId(activeClasses[0]?.id ?? "");
      setOrderNumber(1);
      setLessonCount(14);
      setTitle("");
    }
  }, [open, replacingUnit, activeClasses]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!replacingUnit) {
      if (!classId) {
        setError("Selecciona una clase activa.");
        return;
      }
      const titleCheck = unitTitleSchema.safeParse(title);
      if (!titleCheck.success) {
        setError(titleCheck.error.issues[0]?.message ?? "Título inválido");
        return;
      }
    }

    const normalizedCount = Math.trunc(lessonCount);
    if (!Number.isFinite(normalizedCount) || normalizedCount < 1 || normalizedCount > 52) {
      setError("La cantidad de lecciones debe estar entre 1 y 52.");
      return;
    }

    if (!file) {
      setError("Selecciona un archivo PDF.");
      return;
    }
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError("El archivo debe tener extensión .pdf");
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setError("El PDF supera el tamaño máximo de 25 MB");
      return;
    }

    setBusy(true);
    try {
      const reqPayload = replacingUnit
        ? { unitId: replacingUnit.id, fileName: file.name }
        : { classId, orderNumber, title, fileName: file.name };

      const urlRes = await fetch("/api/admin/units/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reqPayload),
      });
      const urlBody = (await urlRes.json().catch(() => ({}))) as {
        unitId?: string;
        storageKey?: string;
        signedUrl?: string;
        error?: string;
      };
      if (!urlRes.ok || !urlBody.signedUrl || !urlBody.unitId || !urlBody.storageKey) {
        throw new Error(urlBody.error ?? "No se pudo preparar la subida del PDF");
      }

      const cleanupNewDraftIfNeeded = async () => {
        if (!replacingUnit) {
          await fetch(`/api/admin/units/${urlBody.unitId}`, { method: "DELETE" }).catch(() => {});
        }
      };

      try {
        const form = new FormData();
        form.append("cacheControl", "3600");
        form.append("", file);
        const putRes = await fetch(urlBody.signedUrl, {
          method: "PUT",
          headers: { "x-upsert": "false" },
          body: form,
        });
        if (!putRes.ok) {
          throw new Error("Storage rechazó la subida del PDF (verifica tamaño <= 25 MB)");
        }

        const procRes = await fetch(`/api/admin/units/${urlBody.unitId}/process-pdf`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ storageKey: urlBody.storageKey, lessonCount: normalizedCount }),
        });
        const procBody = (await procRes.json().catch(() => ({}))) as {
          scannedWarning?: boolean;
          drafts?: { lessonId: string }[];
          error?: string;
        };
        if (!procRes.ok || !procBody.drafts) {
          throw new Error(procBody.error ?? "No se pudo procesar el PDF");
        }

        await onProcessed({
          unitId: urlBody.unitId,
          lessonCount: procBody.drafts.length,
          scannedWarning: Boolean(procBody.scannedWarning),
        });
        onClose();
      } catch (innerErr) {
        await cleanupNewDraftIfNeeded();
        throw innerErr;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error subiendo o procesando el PDF");
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheetModal
      open={open}
      title={replacingUnit ? "Reemplazar material PDF" : "Cargar material"}
      subtitle="Sube el PDF, indica cuántas lecciones trae y extraeremos sus títulos con IA."
      preventClose={busy}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-11 rounded-xl border border-border px-4 text-sm font-semibold text-fg disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="upload-material-form"
            disabled={busy || (!replacingUnit && activeClasses.length === 0)}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            {busy ? "Procesando PDF..." : "Cargar material"}
          </button>
        </div>
      }
    >
      <form id="upload-material-form" onSubmit={handleSubmit} className="space-y-4">
        {replacingUnit && (
          <p className="rounded-xl border border-tint-border bg-tint px-3.5 py-2.5 text-xs font-medium text-tint-text">
            Al reemplazar el PDF se sobrescribirán las lecciones y los textos base actuales de este borrador.
          </p>
        )}
        {activeClasses.length === 0 && !replacingUnit ? (
          <p className="rounded-xl bg-tint px-3.5 py-3 text-xs font-medium text-tint-text">
            Primero crea al menos una clase activa antes de cargar material.
          </p>
        ) : (
          <>
            {!replacingUnit && (
              <div>
                <label htmlFor="mat-class" className="mb-1 block text-xs font-semibold text-fg">
                  Seleccionar Clase:
                </label>
                <CompactSelect
                  id="mat-class"
                  ariaLabel="Clase para el material"
                  value={classId}
                  onChange={(val) => setClassId(val)}
                  className="w-full"
                  triggerClassName="min-h-11 bg-bg text-sm"
                  options={activeClasses.map((c) => ({ value: c.id, label: c.name }))}
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="mat-order" className="mb-1 block text-xs font-semibold text-fg">
                  N° de Unidad
                </label>
                <input
                  id="mat-order"
                  type="number"
                  min={1}
                  max={100}
                  disabled={Boolean(replacingUnit)}
                  value={orderNumber}
                  onChange={(e) => setOrderNumber(Number(e.target.value))}
                  className="min-h-11 w-full rounded-xl border border-border px-3 text-sm tabular-nums text-fg disabled:bg-locked-bg"
                />
              </div>
              <div>
                <label htmlFor="mat-lessons-count" className="mb-1 block text-xs font-semibold text-fg">
                  N° de lecciones
                </label>
                <input
                  id="mat-lessons-count"
                  type="number"
                  min={1}
                  max={52}
                  required
                  value={lessonCount}
                  onChange={(e) => setLessonCount(Number(e.target.value))}
                  className="min-h-11 w-full rounded-xl border border-border px-3 text-sm tabular-nums text-fg"
                />
              </div>
            </div>

            {!replacingUnit && (
              <div>
                <label htmlFor="mat-title" className="mb-1 block text-xs font-semibold text-fg">
                  Título de la unidad
                </label>
                <input
                  id="mat-title"
                  type="text"
                  maxLength={100}
                  required
                  placeholder="Ej. Unidad 1: Héroes de la Fe"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-border px-3.5 text-sm text-fg"
                />
              </div>
            )}

            <div>
              <label htmlFor="mat-pdf" className="mb-1 block text-xs font-semibold text-fg">
                Archivo PDF (máx. 25 MB)
              </label>
              <input
                ref={fileInputRef}
                id="mat-pdf"
                type="file"
                accept="application/pdf,.pdf"
                disabled={busy}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-fg-muted file:mr-3 file:min-h-11 file:rounded-xl file:border-0 file:bg-tint file:px-4 file:font-semibold file:text-tint-text disabled:opacity-60"
              />
            </div>
          </>
        )}

        {error && <p className="rounded-xl bg-danger-bg px-3 py-2 text-xs font-medium text-danger">{error}</p>}
      </form>
    </BottomSheetModal>
  );
}
