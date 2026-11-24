"use client";

import { ArrowLeft, Baby, BookOpen, CheckSquare } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/admin/supervision/asistencia", label: "Asistencia", icon: CheckSquare },
  { href: "/admin/supervision/fichas", label: "Fichas", icon: Baby },
  { href: "/admin/supervision/lecciones", label: "Lecciones", icon: BookOpen },
];

export function AdminSupervisionNav() {
  const pathname = usePathname();

  return (
    <div className="mb-4 space-y-3 rounded-2xl border border-tint-border bg-tint p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-tint-text">Supervisión de Clases</p>
          <p className="text-xs text-fg-muted">Vista administrativa sobre todas las clases</p>
        </div>
        <Link
          href="/admin"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-tint-border bg-surface px-3 text-xs font-semibold text-fg hover:bg-bg"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Volver a Inicio
        </Link>
      </div>

      <nav aria-label="Pestañas de supervisión de clases" className="grid grid-cols-3 gap-1.5">
        {TABS.map((tab) => {
          const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          const Icon = tab.icon;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition-colors ${
                active
                  ? "bg-primary text-white shadow-xs"
                  : "border border-border bg-surface text-fg hover:border-primary/40"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
