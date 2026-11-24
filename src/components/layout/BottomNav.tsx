"use client";

import { Baby, BarChart3, BookOpen, CheckSquare, GraduationCap, ShieldCheck, User, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Role } from "@/lib/roles";

type IconName = "lessons" | "attendance" | "summary" | "admin" | "classes" | "users" | "students" | "profile";
type NavItem = { href: string; label: string; icon: IconName };

const ITEMS_BY_MODE: Record<Role, NavItem[]> = {
  PARENT: [
    { href: "/lecciones", label: "Lecciones", icon: "lessons" },
    { href: "/perfil?mode=parent", label: "Mi Perfil", icon: "profile" },
  ],
  TEACHER: [
    { href: "/profesor/asistencia", label: "Asistencia", icon: "attendance" },
    { href: "/profesor/alumnos", label: "Alumnos", icon: "students" },
    { href: "/profesor/lecciones", label: "Lecciones", icon: "lessons" },
    { href: "/profesor/resumen", label: "Resumen", icon: "summary" },
    { href: "/perfil?mode=teacher", label: "Perfil", icon: "profile" },
  ],
  SUPER_ADMIN: [
    { href: "/admin", label: "Inicio", icon: "admin" },
    { href: "/admin/clases", label: "Clases", icon: "classes" },
    { href: "/admin/usuarios", label: "Usuarios", icon: "users" },
    { href: "/admin/alumnos", label: "Alumnos", icon: "students" },
    { href: "/perfil?mode=admin", label: "Perfil", icon: "profile" },
  ],
};

function NavIcon({ name }: { name: IconName }) {
  if (name === "lessons") return <BookOpen className="h-5 w-5" />;
  if (name === "attendance") return <CheckSquare className="h-5 w-5" />;
  if (name === "summary") return <BarChart3 className="h-5 w-5" />;
  if (name === "admin") return <ShieldCheck className="h-5 w-5" />;
  if (name === "classes") return <GraduationCap className="h-5 w-5" />;
  if (name === "users") return <Users className="h-5 w-5" />;
  if (name === "students") return <Baby className="h-5 w-5" />;
  return <User className="h-5 w-5" />;
}

function isNavItemActive(pathname: string, href: string): boolean {
  const basePath = href.split("?")[0];
  if (basePath === "/admin") {
    return (
      pathname === "/admin" ||
      pathname.startsWith("/admin/logs") ||
      pathname.startsWith("/admin/supervision")
    );
  }
  return pathname === basePath || pathname.startsWith(`${basePath}/`);
}

export function BottomNav({ activeMode }: { activeMode: Role }) {
  const pathname = usePathname();
  const items = ITEMS_BY_MODE[activeMode];

  return (
    <nav
      aria-label="Navegación principal"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 backdrop-blur"
    >
      <div className="mx-auto flex max-w-2xl items-center justify-around px-1 py-1.5">
        {items.map((item) => {
          const active = isNavItemActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex min-h-11 min-w-14 flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-[11px] font-semibold transition-colors ${
                active ? "text-primary" : "text-fg-muted hover:text-fg"
              }`}
            >
              <NavIcon name={item.icon} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
