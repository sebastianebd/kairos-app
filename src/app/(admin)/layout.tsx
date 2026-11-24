import { AppShell } from "@/components/layout/AppShell";
import { requireServerProfile } from "@/lib/session-server";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireServerProfile({ allowedRoles: ["SUPER_ADMIN"] });
  return (
    <AppShell activeMode="SUPER_ADMIN" roles={profile.roles}>
      {children}
    </AppShell>
  );
}
