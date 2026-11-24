import type { Role } from "@/lib/roles";
import { AppHeader } from "./AppHeader";
import { BottomNav } from "./BottomNav";
import { PresenceTracker } from "./PresenceTracker";

// AppShell envuelve únicamente vistas autenticadas con estado ACTIVE.
export function AppShell({
  activeMode,
  roles,
  children,
}: {
  activeMode: Role;
  roles: Role[];
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip bg-bg">
      <PresenceTracker enabled />
      <AppHeader activeMode={activeMode} roles={roles} />
      <main className="mx-auto w-full max-w-2xl flex-1 overflow-x-clip px-4 pt-5 pb-24">{children}</main>
      <BottomNav activeMode={activeMode} />
    </div>
  );
}
