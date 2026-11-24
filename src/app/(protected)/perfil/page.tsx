import { ProfileView } from "@/components/auth/ProfileView";
import { AppShell } from "@/components/layout/AppShell";
import { getPrimaryRole, hasRole, type Role } from "@/lib/security";
import { requireServerProfile } from "@/lib/session-server";

const MODE_PARAM_TO_ROLE: Record<string, Role> = {
  admin: "SUPER_ADMIN",
  teacher: "TEACHER",
  parent: "PARENT",
};

// Compartido para todos los roles; valida ?mode= en servidor contra profile.roles (MR-09).
export default async function PerfilPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  const [profile, sp] = await Promise.all([requireServerProfile(), searchParams]);
  const requestedRole = sp.mode ? MODE_PARAM_TO_ROLE[sp.mode] : undefined;
  const activeMode: Role =
    requestedRole && hasRole(profile, requestedRole)
      ? requestedRole
      : getPrimaryRole(profile.roles);

  return (
    <AppShell activeMode={activeMode} roles={profile.roles}>
      <ProfileView profile={profile} />
    </AppShell>
  );
}
