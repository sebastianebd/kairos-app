"use client";

import { Check, HeartHandshake, Loader2, Plus, Save, Search, User, UserPlus, Users, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BottomSheetModal } from "@/components/ui/BottomSheetModal";
import { CompactSelect } from "@/components/ui/CompactSelect";
import { DatePicker } from "@/components/ui/DatePicker";
import { useToast } from "@/components/ui/ToastProvider";
import { formatRutForInput } from "@/lib/rut";
import { todayInSantiago } from "@/lib/timezone";
import {
  adminCreateStudentSchema,
  adminUpdateStudentSchema,
  cleanString,
  RELATIONSHIP_OPTIONS,
  type RelationshipOption,
} from "@/lib/validators";
import type { AdminStudentItem } from "./StudentsManager";

const SUGGESTED_PREFS = ["dibujar", "pintar", "cantar", "escribir"];
const MAX_PARENT_SUGGESTIONS = 3;
const stripRutChars = (v: string) => v.replace(/[^0-9kK]/g, "").toUpperCase();
const prefTagSchema = cleanString(1, 30, "Preferencia");

function isRelationshipOption(val: string): val is RelationshipOption {
  return (RELATIONSHIP_OPTIONS as readonly string[]).includes(val);
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function findScrollableAncestor(el: HTMLElement | null): HTMLElement | null {
  let current = el?.parentElement ?? null;
  while (current) {
    const overflowY = window.getComputedStyle(current).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

type SearchSnapshot = {
  query: string;
  totalMatches: number;
  items: ParentOption[];
};

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

type ClassOption = { id: string; name: string; status: string };
type ParentOption = { id: string; fullName: string; rut: string; status: string };
type LinkedParentDraft = {
  parentId: string;
  fullName: string;
  rut: string;
  status: string;
  relationship: string;
};

export function StudentFormModal({
  open,
  editingStudent,
  classOptions,
  parentOptions,
  onClose,
  onSaved,
}: {
  open: boolean;
  editingStudent: AdminStudentItem | null;
  classOptions: ClassOption[];
  parentOptions: ParentOption[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}) {
  const activeClasses = classOptions.filter((c) => c.status === "ACTIVE");
  const selectableClasses =
    editingStudent && !activeClasses.some((c) => c.id === editingStudent.classId)
      ? [...activeClasses, ...classOptions.filter((c) => c.id === editingStudent.classId)]
      : activeClasses;

  const [fullName, setFullName] = useState("");
  const [classId, setClassId] = useState(activeClasses[0]?.id ?? "");
  const [birthDate, setBirthDate] = useState("");
  const [specialCare, setSpecialCare] = useState("");
  const [preferences, setPreferences] = useState<string[]>([]);
  const [customPref, setCustomPref] = useState("");
  const [linkedParents, setLinkedParents] = useState<LinkedParentDraft[]>([]);
  const [draftRelationships, setDraftRelationships] = useState<Record<string, string>>({});
  const [parentQuery, setParentQuery] = useState("");
  const [closingSnapshot, setClosingSnapshot] = useState<SearchSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const setError = useCallback(
    (msg: string | null) => {
      if (msg) toast.error(msg);
    },
    [toast],
  );

  const parentInputWrapRef = useRef<HTMLDivElement | null>(null);
  const suggestionsWrapRef = useRef<HTMLDivElement | null>(null);
  const suggestionsInnerRef = useRef<HTMLDivElement | null>(null);
  const linkedListRef = useRef<HTMLDivElement | null>(null);
  const autoScrolledSuggestionsRef = useRef(false);
  const preSearchScrollTopRef = useRef<number | null>(null);
  const drawerAnimRef = useRef<{ targetHeight: number; stop: () => void } | null>(null);
  const prevLinkedCountRef = useRef(0);

  useEffect(() => {
    return () => {
      drawerAnimRef.current?.stop();
      drawerAnimRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCustomPref("");
    setParentQuery("");
    setClosingSnapshot(null);
    setDraftRelationships({});
    drawerAnimRef.current?.stop();
    drawerAnimRef.current = null;
    if (suggestionsWrapRef.current) {
      suggestionsWrapRef.current.style.height = "0px";
      suggestionsWrapRef.current.style.opacity = "0";
    }
    if (editingStudent) {
      setFullName(editingStudent.fullName);
      setClassId(editingStudent.classId);
      setBirthDate(editingStudent.birthDate ?? "");
      setSpecialCare(editingStudent.specialCare ?? "");
      setPreferences(editingStudent.preferences ?? []);
      setLinkedParents(
        editingStudent.parents.map((p) => {
          const opt = parentOptions.find((o) => o.id === p.parentId);
          return {
            parentId: p.parentId,
            fullName: opt?.fullName ?? p.fullName,
            rut: opt?.rut ?? p.rut,
            status: opt?.status ?? p.status,
            relationship: p.relationship && isRelationshipOption(p.relationship) ? p.relationship : "",
          };
        }),
      );
      prevLinkedCountRef.current = editingStudent.parents.length;
    } else {
      setFullName("");
      setClassId(classOptions.find((c) => c.status === "ACTIVE")?.id ?? "");
      setBirthDate("");
      setSpecialCare("");
      setPreferences([]);
      setLinkedParents([]);
      prevLinkedCountRef.current = 0;
    }
    autoScrolledSuggestionsRef.current = false;
    preSearchScrollTopRef.current = null;
  }, [open, editingStudent, classOptions, parentOptions]);

  function togglePref(tag: string) {
    setPreferences((prev) => {
      if (prev.includes(tag)) return prev.filter((x) => x !== tag);
      if (prev.length >= 10) return prev;
      return [...prev, tag];
    });
  }

  function addCustomPref() {
    setError(null);
    const parsed = prefTagSchema.safeParse(customPref);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Preferencia inválida");
      return;
    }
    if (preferences.length >= 10) {
      setError("Máximo 10 preferencias");
      return;
    }
    if (!preferences.includes(parsed.data)) {
      setPreferences((prev) => [...prev, parsed.data]);
    }
    setCustomPref("");
  }

  function addLinkedParent(p: ParentOption) {
    setError(null);
    if (hasSearchQuery) {
      setClosingSnapshot({
        query: parentQuery.trim(),
        totalMatches: matchingParents.length,
        items: visibleParentSuggestions,
      });
    }
    const chosenRel = draftRelationships[p.id] ?? "";
    setLinkedParents((prev) => {
      if (prev.some((x) => x.parentId === p.id)) return prev;
      return [
        ...prev,
        {
          parentId: p.id,
          fullName: p.fullName,
          rut: p.rut,
          status: p.status,
          relationship: chosenRel,
        },
      ];
    });
    setDraftRelationships((prev) => {
      const next = { ...prev };
      delete next[p.id];
      return next;
    });
    setParentQuery("");
  }

  function handleParentQueryChange(nextVal: string) {
    if (hasSearchQuery && nextVal.trim().length === 0) {
      setClosingSnapshot({
        query: parentQuery.trim(),
        totalMatches: matchingParents.length,
        items: visibleParentSuggestions,
      });
    } else if (nextVal.trim().length > 0) {
      setClosingSnapshot(null);
    }
    setParentQuery(nextVal);
  }

  function removeLinkedParent(parentId: string) {
    setError(null);
    setLinkedParents((prev) => prev.filter((x) => x.parentId !== parentId));
  }

  function setRelationship(parentId: string, rel: string) {
    setError(null);
    setLinkedParents((prev) =>
      prev.map((x) => (x.parentId === parentId ? { ...x, relationship: rel } : x)),
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    let nextPreferences = preferences;
    if (customPref.trim().length > 0) {
      const parsedPref = prefTagSchema.safeParse(customPref);
      if (!parsedPref.success) {
        setError(parsedPref.error.issues[0]?.message ?? "Preferencia personalizada inválida");
        return;
      }
      if (!nextPreferences.includes(parsedPref.data)) {
        if (nextPreferences.length >= 10) {
          setError("Máximo 10 preferencias");
          return;
        }
        nextPreferences = [...nextPreferences, parsedPref.data];
      }
    }

    const inactiveLinked = linkedParents.find((p) => p.status === "INACTIVE");
    if (inactiveLinked) {
      setError(`Quita a ${inactiveLinked.fullName} porque su cuenta está desactivada.`);
      return;
    }

    const missingRelationship = linkedParents.find((p) => !isRelationshipOption(p.relationship));
    if (missingRelationship) {
      setError(`Selecciona el parentesco de ${missingRelationship.fullName}.`);
      return;
    }

    const parentsArray = linkedParents.map((p) => ({
      parentId: p.parentId,
      relationship: p.relationship,
    }));

    if (editingStudent) {
      const parsed = adminUpdateStudentSchema.safeParse({
        fullName,
        classId,
        birthDate: birthDate.trim() === "" ? null : birthDate,
        specialCare: specialCare.trim() === "" ? null : specialCare,
        preferences: nextPreferences,
        parents: parentsArray,
      });
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? "Revisa los campos");
        return;
      }

      setBusy(true);
      try {
        const res = await fetch(`/api/admin/students/${editingStudent.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(body.error ?? "No se pudo actualizar");
          return;
        }
        await onSaved(
          classId !== editingStudent.classId ? "Alumno trasladado conservando historial" : "Alumno actualizado",
        );
        onClose();
      } catch {
        setError("Error de conexión al guardar alumno");
      } finally {
        setBusy(false);
      }
      return;
    }

    const parsed = adminCreateStudentSchema.safeParse({
      fullName,
      classId,
      birthDate,
      specialCare,
      preferences: nextPreferences,
      parents: parentsArray,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Revisa los campos");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/admin/students", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "No se pudo crear alumno");
        return;
      }
      await onSaved("Alumno registrado con historial inicial");
      onClose();
    } catch {
      setError("Error de conexión al registrar alumno");
    } finally {
      setBusy(false);
    }
  }

  const normalizedParentQuery = parentQuery.trim().toLowerCase();
  const cleanRutQuery = stripRutChars(parentQuery);
  const hasSearchQuery = normalizedParentQuery.length > 0;
  const linkedParentIdSet = new Set(linkedParents.map((p) => p.parentId));

  const matchingParents = hasSearchQuery
    ? parentOptions
        .filter((p) => {
          if (linkedParentIdSet.has(p.id)) return false;
          if (p.fullName.toLowerCase().includes(normalizedParentQuery)) return true;
          return Boolean(cleanRutQuery && stripRutChars(p.rut).includes(cleanRutQuery));
        })
        .sort((a, b) => a.fullName.localeCompare(b.fullName, "es"))
    : [];
  const visibleParentSuggestions = matchingParents.slice(0, MAX_PARENT_SUGGESTIONS);
  const visibleSuggestionCount = visibleParentSuggestions.length;
  const activeSnapshot: SearchSnapshot | null = hasSearchQuery
    ? {
        query: parentQuery.trim(),
        totalMatches: matchingParents.length,
        items: visibleParentSuggestions,
      }
    : null;
  const renderedSnapshot = activeSnapshot ?? closingSnapshot;

  // Anima suavemente la altura del drawer de resultados (0 -> 3 -> 2 -> 1 -> 0) y sincroniza
  // el scroll del modal en cada frame para evitar cortes bruscos al ampliar o acortar la lista.
  useLayoutEffect(() => {
    const wrapEl = suggestionsWrapRef.current;
    const innerEl = suggestionsInnerRef.current;
    if (!open || !wrapEl) return;

    const currentHeight = wrapEl.getBoundingClientRect().height;
    const targetHeight = hasSearchQuery && innerEl ? innerEl.offsetHeight : 0;

    if (
      drawerAnimRef.current &&
      Math.abs(drawerAnimRef.current.targetHeight - targetHeight) <= 1
    ) {
      return;
    }

    if (Math.abs(currentHeight - targetHeight) <= 1 && !drawerAnimRef.current) {
      wrapEl.style.height = hasSearchQuery ? "auto" : "0px";
      wrapEl.style.opacity = hasSearchQuery ? "1" : "0";
      if (!hasSearchQuery && closingSnapshot) setClosingSnapshot(null);
      return;
    }

    drawerAnimRef.current?.stop();

    const startHeight = currentHeight;
    const heightDelta = targetHeight - startHeight;
    wrapEl.style.height = `${startHeight}px`;

    const startOpacity = Number.parseFloat(window.getComputedStyle(wrapEl).opacity || "0") || 0;
    const targetOpacity = hasSearchQuery ? 1 : 0;

    const container = findScrollableAncestor(wrapEl);
    const startScrollTop = container?.scrollTop ?? 0;
    let targetScrollTop = startScrollTop;
    let userTookControl = false;

    if (container) {
      if (hasSearchQuery && preSearchScrollTopRef.current === null) {
        preSearchScrollTopRef.current = startScrollTop;
      }

      const containerRect = container.getBoundingClientRect();
      const inputRect = (parentInputWrapRef.current ?? wrapEl).getBoundingClientRect();
      const wrapRect = wrapEl.getBoundingClientRect();
      const viewportHeight = container.clientHeight;
      const finalMaxScrollTop = Math.max(0, container.scrollHeight + heightDelta - viewportHeight);
      const finalInputTop = startScrollTop + (inputRect.top - containerRect.top) - 10;
      const finalWrapBottom = startScrollTop + (wrapRect.top - containerRect.top) + targetHeight + 16;

      if (hasSearchQuery) {
        const fitsTogether = finalWrapBottom - finalInputTop <= viewportHeight;
        const desiredBottomScroll = fitsTogether
          ? Math.max(0, finalWrapBottom - viewportHeight)
          : Math.max(0, finalInputTop);

        const overflowsBottom = finalWrapBottom > startScrollTop + viewportHeight + 2;
        const overflowsTop = finalInputTop < startScrollTop - 2;
        const shrinking = heightDelta < -2;

        if (overflowsBottom || overflowsTop) {
          if (overflowsBottom) autoScrolledSuggestionsRef.current = true;
          targetScrollTop = Math.min(finalMaxScrollTop, desiredBottomScroll);
        } else if (shrinking && autoScrolledSuggestionsRef.current && startScrollTop > desiredBottomScroll + 4) {
          targetScrollTop = Math.min(finalMaxScrollTop, desiredBottomScroll);
        } else {
          targetScrollTop = Math.min(finalMaxScrollTop, startScrollTop);
        }
      } else {
        const restoreTop = preSearchScrollTopRef.current ?? startScrollTop;
        targetScrollTop = Math.min(finalMaxScrollTop, Math.max(0, restoreTop));
      }
    }

    const durationMs = 360;
    const startTime = performance.now();
    let rafId = 0;
    let stopped = false;

    const onUserScroll = () => {
      userTookControl = true;
    };

    if (container) {
      container.addEventListener("wheel", onUserScroll, { passive: true });
      container.addEventListener("touchstart", onUserScroll, { passive: true });
    }

    const stop = () => {
      if (stopped) return;
      stopped = true;
      window.cancelAnimationFrame(rafId);
      if (container) {
        container.removeEventListener("wheel", onUserScroll);
        container.removeEventListener("touchstart", onUserScroll);
      }
    };

    const step = (now: number) => {
      if (stopped) return;
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = easeInOutCubic(progress);

      wrapEl.style.height = `${startHeight + heightDelta * eased}px`;
      wrapEl.style.opacity = `${startOpacity + (targetOpacity - startOpacity) * eased}`;

      if (container && !userTookControl) {
        container.scrollTop = startScrollTop + (targetScrollTop - startScrollTop) * eased;
      }

      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        stop();
        drawerAnimRef.current = null;
        wrapEl.style.height = hasSearchQuery ? "auto" : "0px";
        wrapEl.style.opacity = hasSearchQuery ? "1" : "0";
        if (!hasSearchQuery) {
          autoScrolledSuggestionsRef.current = false;
          preSearchScrollTopRef.current = null;
          setClosingSnapshot(null);
        }
      }
    };

    drawerAnimRef.current = { targetHeight, stop };
    rafId = window.requestAnimationFrame(step);
  }, [open, hasSearchQuery, parentQuery, visibleSuggestionCount, matchingParents.length, closingSnapshot]);

  useEffect(() => {
    if (!open) return;
    const prev = prevLinkedCountRef.current;
    prevLinkedCountRef.current = linkedParents.length;
    if (linkedParents.length <= prev) return;

    const raf = window.requestAnimationFrame(() => {
      linkedListRef.current?.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, linkedParents.length]);

  return (
    <BottomSheetModal
      open={open}
      title={editingStudent ? `Editar ficha: ${editingStudent.fullName}` : "Nuevo niño / alumno"}
      subtitle={
        editingStudent
          ? "Actualiza los datos, traslado de clase, ficha interna o padres vinculados."
          : "Completa los datos del niño y vincula a sus padres o tutores."
      }
      preventClose={busy}
      onClose={onClose}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-border px-4 text-sm font-semibold text-fg disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="student-modal-form"
            disabled={busy || !classId}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : editingStudent ? (
              <Save className="h-4 w-4" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            {busy ? "Guardando..." : editingStudent ? "Guardar ficha" : "Registrar alumno"}
          </button>
        </div>
      }
    >
      <form id="student-modal-form" onSubmit={handleSubmit} className="space-y-4">
        <section className="space-y-3 rounded-2xl border border-border bg-bg/60 p-3.5">
          <div className="flex items-center gap-2 text-xs font-bold text-primary">
            <User className="h-4 w-4 shrink-0" />
            <span>Datos del alumno</span>
          </div>

          <div>
            <label htmlFor="s-modal-name" className="mb-1 block text-xs font-semibold text-fg">
              Nombre completo
            </label>
            <input
              id="s-modal-name"
              type="text"
              maxLength={80}
              required
              disabled={busy}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-border bg-surface px-3.5 text-sm text-fg outline-none focus:border-primary disabled:bg-locked-bg"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="min-w-0">
              <label htmlFor="s-modal-class" className="mb-1 block text-xs font-semibold text-fg">
                Clase actual
              </label>
              <CompactSelect
                id="s-modal-class"
                ariaLabel="Clase actual"
                disabled={busy}
                value={classId}
                onChange={(val) => setClassId(val)}
                className="w-full"
                triggerClassName="min-h-11 bg-surface text-xs sm:text-sm"
                options={selectableClasses.map((c) => ({
                  value: c.id,
                  label: c.status === "ARCHIVED" ? `${c.name} (Archivada)` : c.name,
                  disabled: c.status === "ARCHIVED",
                }))}
              />
            </div>

            <div className="min-w-0">
              <label htmlFor="s-modal-birth" className="mb-1 block text-xs font-semibold text-fg">
                Nacimiento (opc.)
              </label>
              <DatePicker
                id="s-modal-birth"
                ariaLabel="Fecha de nacimiento"
                clearable
                disabled={busy}
                max={todayInSantiago()}
                placeholder="dd-mm-aaaa"
                value={birthDate}
                onChange={(val) => setBirthDate(val)}
                className="w-full"
                triggerClassName="min-h-11 bg-surface px-2.5 text-xs sm:px-3 sm:text-sm"
              />
            </div>
          </div>

          {editingStudent && classId !== editingStudent.classId && (
            <p className="rounded-xl border border-tint-border bg-tint px-3 py-2 text-xs font-medium text-tint-text">
              Se registrará el traslado en el historial conservando asistencias previas.
            </p>
          )}
        </section>

        <section className="space-y-3 rounded-2xl border border-tint-border bg-tint/55 p-3.5">
          <div className="flex items-center gap-2 text-xs font-bold text-tint-text">
            <HeartHandshake className="h-4 w-4 shrink-0 text-primary" />
            <span>Ficha interna y preferencias</span>
          </div>

          <div>
            <label htmlFor="s-modal-care" className="mb-1 block text-xs font-semibold text-fg">
              Cuidados especiales / alergias (opcional)
            </label>
            <textarea
              id="s-modal-care"
              rows={2}
              maxLength={300}
              disabled={busy}
              placeholder="Ej. Alergia al maní, avisar si necesita ir al baño..."
              value={specialCare}
              onChange={(e) => setSpecialCare(e.target.value)}
              className="w-full rounded-xl border border-border bg-surface p-3 text-sm text-fg outline-none focus:border-primary disabled:bg-locked-bg"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-fg">Preferencias de aprendizaje</p>
              <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-bold text-tint-text ring-1 ring-tint-border">
                {preferences.length}/10
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Array.from(new Set([...SUGGESTED_PREFS, ...preferences])).map((tag) => {
                const selected = preferences.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    disabled={busy}
                    onClick={() => togglePref(tag)}
                    className={`inline-flex min-h-10 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-colors disabled:opacity-60 ${
                      selected
                        ? "border-primary bg-primary text-white"
                        : "border-border bg-surface text-fg-muted hover:border-primary/40 hover:text-fg"
                    }`}
                  >
                    {selected && <Check className="h-3 w-3 shrink-0" />}
                    {tag}
                  </button>
                );
              })}
            </div>
            <div className="mt-2.5 flex gap-2">
              <input
                type="text"
                maxLength={30}
                disabled={busy}
                placeholder="Otra preferencia..."
                value={customPref}
                onChange={(e) => setCustomPref(e.target.value)}
                className="min-h-10 flex-1 rounded-xl border border-border bg-surface px-3 text-xs text-fg outline-none focus:border-primary disabled:bg-locked-bg sm:text-sm"
              />
              <button
                type="button"
                disabled={busy}
                onClick={addCustomPref}
                className="min-h-10 rounded-xl border border-tint-border bg-surface px-3.5 text-xs font-semibold text-tint-text hover:bg-tint disabled:opacity-60"
              >
                Agregar
              </button>
            </div>
          </div>
        </section>

        <section className="space-y-3 rounded-2xl border border-border bg-bg/60 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-primary">
              <Users className="h-4 w-4 shrink-0" />
              <span>Padres / Tutores vinculados</span>
            </div>
            <span className="rounded-full bg-tint px-2.5 py-0.5 text-[11px] font-bold text-tint-text">
              {linkedParents.length} vinculado(s)
            </span>
          </div>

          {parentOptions.length === 0 ? (
            <p className="text-xs text-fg-muted">No hay padres registrados aún en Usuarios.</p>
          ) : (
            <div>
              <div ref={parentInputWrapRef} className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-muted" />
                <input
                  type="search"
                  aria-label="Buscar apoderado por nombre o RUT"
                  placeholder="Escribe nombre o RUT para vincular..."
                  disabled={busy}
                  value={parentQuery}
                  onChange={(e) => handleParentQueryChange(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-border bg-surface pr-3 pl-9 text-sm text-fg outline-none focus:border-primary disabled:bg-locked-bg"
                />
              </div>

              <div
                ref={suggestionsWrapRef}
                style={{ height: 0, opacity: 0 }}
                className="overflow-hidden"
              >
                {renderedSnapshot && (
                  <div ref={suggestionsInnerRef} className="pt-2">
                    <div className="space-y-1.5 rounded-xl border border-tint-border bg-tint/40 p-2">
                      {renderedSnapshot.items.length === 0 ? (
                        <p className="px-2 py-2 text-center text-xs text-fg-muted">
                          Sin usuarios disponibles para &ldquo;{renderedSnapshot.query}&rdquo;.
                        </p>
                      ) : (
                        <>
                          {renderedSnapshot.items.map((p) => (
                            <div key={p.id} className="space-y-2 rounded-lg bg-surface p-2.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <p className="min-w-0 flex-1 truncate font-semibold text-fg">
                                  {p.fullName}{" "}
                                  <span className="font-normal tabular-nums text-fg-muted">
                                    ({formatRutForInput(p.rut)})
                                  </span>
                                </p>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => addLinkedParent(p)}
                                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg bg-tint px-2.5 font-semibold text-tint-text hover:bg-tint-border/50 disabled:opacity-60"
                                >
                                  <UserPlus className="h-3.5 w-3.5" /> Vincular
                                </button>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="shrink-0 font-medium text-fg-muted">Parentesco</span>
                                <CompactSelect
                                  ariaLabel={`Parentesco de ${p.fullName}`}
                                  disabled={busy}
                                  value={draftRelationships[p.id] ?? ""}
                                  onChange={(val) =>
                                    setDraftRelationships((prev) => ({ ...prev, [p.id]: val }))
                                  }
                                  className="w-44 min-w-0 sm:w-52"
                                  triggerClassName="min-h-9 bg-bg text-xs"
                                  options={[
                                    { value: "", label: "Selecciona...", disabled: true },
                                    ...RELATIONSHIP_OPTIONS.map((rel) => ({ value: rel, label: rel })),
                                  ]}
                                />
                              </div>
                            </div>
                          ))}
                          {renderedSnapshot.totalMatches > MAX_PARENT_SUGGESTIONS && (
                            <p className="px-1 pt-0.5 text-center text-[11px] text-fg-muted">
                              Mostrando {MAX_PARENT_SUGGESTIONS} de {renderedSnapshot.totalMatches}. Afina la búsqueda para ver más.
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {linkedParents.length > 0 ? (
            <div ref={linkedListRef} className="space-y-2.5">
              {linkedParents.map((p) => {
                const missingRel = !isRelationshipOption(p.relationship);
                return (
                  <div
                    key={p.parentId}
                    className={`space-y-2.5 rounded-xl border p-3 shadow-xs ${
                      p.status === "INACTIVE"
                        ? "border-danger/40 bg-danger-bg/40"
                        : missingRel
                          ? "border-primary/40 bg-tint/45"
                          : "border-tint-border/80 bg-surface"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold ${
                            p.status === "INACTIVE"
                              ? "bg-danger-bg text-danger"
                              : "bg-tint text-primary ring-1 ring-tint-border"
                          }`}
                        >
                          {getInitials(p.fullName)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-fg">{p.fullName}</p>
                          <p className="text-[11px] tabular-nums text-fg-muted">
                            {formatRutForInput(p.rut)}
                            {p.status === "INACTIVE" && (
                              <span className="ml-1.5 font-semibold text-danger">
                                · Cuenta desactivada (quítalo)
                              </span>
                            )}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Quitar a ${p.fullName}`}
                        onClick={() => removeLinkedParent(p.parentId)}
                        className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-border bg-bg px-2.5 text-xs font-semibold text-fg-muted transition-colors hover:border-danger/40 hover:bg-danger-bg hover:text-danger disabled:opacity-60"
                      >
                        <X className="h-3.5 w-3.5" /> Quitar
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-3 border-t border-tint-border/40 pt-2">
                      <span className="shrink-0 text-xs font-semibold text-fg-muted">Parentesco</span>
                      <CompactSelect
                        ariaLabel={`Parentesco de ${p.fullName}`}
                        disabled={busy}
                        value={p.relationship}
                        onChange={(val) => setRelationship(p.parentId, val)}
                        className="w-44 min-w-0 sm:w-52"
                        triggerClassName={`min-h-10 text-xs ${
                          missingRel
                            ? "border-primary/50 bg-surface font-medium text-fg-muted"
                            : "border-tint-border bg-tint/45 font-semibold text-tint-text"
                        }`}
                        options={[
                          { value: "", label: "Selecciona...", disabled: true },
                          ...RELATIONSHIP_OPTIONS.map((rel) => ({ value: rel, label: rel })),
                        ]}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            !hasSearchQuery && (
              <p className="rounded-xl border border-dashed border-border bg-surface/70 px-3 py-2.5 text-center text-xs text-fg-muted">
                Sin apoderados vinculados aún. Escribe arriba para asociar uno.
              </p>
            )
          )}
        </section>
      </form>
    </BottomSheetModal>
  );
}
