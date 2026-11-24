import { redirect } from "next/navigation";
import { getServerSessionUser, homePathForRoles } from "@/lib/session-server";

// Despachador puro por jerarquía de roles: SUPER_ADMIN -> /admin, TEACHER -> /profesor/asistencia, PARENT -> /lecciones.
export default async function HomePage() {
  const user = await getServerSessionUser();
  if (!user) redirect("/login");
  if (user.status === "PENDING_ONBOARDING") redirect("/onboarding");
  redirect(homePathForRoles(user.roles));
}
