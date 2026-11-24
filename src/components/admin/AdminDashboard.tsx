"use client";

import { CompactSelect } from "@/components/ui/CompactSelect";
import { useToast } from "@/components/ui/ToastProvider";

import { ClipboardList, ScrollText } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { KpiSummary } from "@/lib/kpis";

type ClassOption = { id: string; name: string; status: string };

export function AdminDashboard({
  adminName,
  initialKpis,
  classes,
}: {
  adminName: string;
  initialKpis: KpiSummary;
  classes: ClassOption[];
}) {
  const toast = useToast();
  const [selectedClass, setSelectedClass] = useState("");
  const [kpis, setKpis] = useState<KpiSummary>(initialKpis);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!selectedClass) {
      setKpis(initialKpis);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/admin/kpis?classId=${encodeURIComponent(selectedClass)}`)
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as { kpis?: KpiSummary; error?: string };
        if (!r.ok || !data.kpis) throw new Error(data.error ?? "No se pudieron cargar los KPIs");
        if (!cancelled) setKpis(data.kpis);
      })
      .catch((err) => {
        if (!cancelled) toast.error(err instanceof Error ? err.message : "Error de conexión al cargar KPIs");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedClass, initialKpis, toast]);

  const cards = [
    {
      label: "Asistencia dominical",
      pct: kpis.attendancePct,
      detail: `${kpis.attendancePresent} de ${kpis.attendanceTotal} evaluados`,
    },
    {
      label: "Apertura (Visto)",
      pct: kpis.openingPct,
      detail: `${kpis.openingViewed} de ${kpis.openingExpected} pares padre-lección`,
    },
    {
      label: "Refuerzo en casa",
      pct: kpis.completionPct,
      detail: `${kpis.completionDone} de ${kpis.completionExpected} pares alumno-lección`,
    },
  ];

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-tint-border bg-tint p-5">
        <h1 className="text-xl font-bold text-tint-text">Panel Administrador</h1>
        <p className="mt-1 text-sm text-fg">Hola, {adminName}. Revisa indicadores, auditoría o supervisa las clases.</p>
      </section>

      <section className="space-y-3 rounded-2xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-fg">Indicadores (KPIs)</h2>
          <CompactSelect
            ariaLabel="Filtrar KPIs por clase"
            value={selectedClass}
            onChange={(val) => setSelectedClass(val)}
            className="min-w-44"
            triggerClassName="min-h-11 bg-bg text-sm font-medium"
            options={[
              { value: "", label: "Todas las clases" },
              ...classes.map((c) => ({
                value: c.id,
                label: c.status === "ARCHIVED" ? `${c.name} (Archivada)` : c.name,
              })),
            ]}
          />
        </div>

        <div className={`grid gap-3 sm:grid-cols-3 ${loading ? "opacity-60" : ""}`}>
          {cards.map((card) => (
            <div key={card.label} className="rounded-xl border border-border bg-bg p-3.5">
              <p className="text-xs font-semibold text-fg-muted">{card.label}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-primary">{card.pct}%</p>
              <p className="mt-0.5 text-xs text-fg-muted">{card.detail}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2">
        <Link
          href="/admin/logs"
          className="flex min-h-16 items-start gap-3 rounded-2xl border border-border bg-surface p-4 transition-colors hover:border-primary/50"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-tint text-primary">
            <ScrollText className="h-5 w-5" />
          </span>
          <div>
            <p className="font-bold text-fg">Logs de Auditoría</p>
            <p className="text-xs text-fg-muted">Trazabilidad inmutable paginada</p>
          </div>
        </Link>

        <Link
          href="/admin/supervision/asistencia"
          className="flex min-h-16 items-start gap-3 rounded-2xl border border-border bg-surface p-4 transition-colors hover:border-primary/50"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-success-bg text-success">
            <ClipboardList className="h-5 w-5" />
          </span>
          <div>
            <p className="font-bold text-fg">Supervisión de Clases</p>
            <p className="text-xs text-fg-muted">Asistencia, fichas internas, lecciones y seguimiento</p>
          </div>
        </Link>
      </section>
    </div>
  );
}
