import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/LoginForm";
import { getServerSessionUser, homePathForRoles } from "@/lib/session-server";

export default async function LoginPage() {
  const user = await getServerSessionUser();
  if (user) {
    redirect(user.status === "PENDING_ONBOARDING" ? "/onboarding" : homePathForRoles(user.roles));
  }

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-bg px-4 py-10">
      {/* Textura geométrica sutil */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(#d6d3d1_1px,transparent_1px)] [background-size:24px_24px] opacity-35 [mask-image:radial-gradient(ellipse_70%_60%_at_50%_50%,#000_45%,transparent_100%)]"
      />

      {/* Luces ambientales cálidas ACyM */}
      <div
        aria-hidden="true"
        className="animate-login-float pointer-events-none absolute -top-28 -right-24 h-80 w-80 rounded-full bg-primary/14 blur-3xl sm:h-96 sm:w-96"
      />
      <div
        aria-hidden="true"
        className="animate-login-float-delayed pointer-events-none absolute -bottom-28 -left-24 h-80 w-80 rounded-full bg-tint-border/55 blur-3xl sm:h-96 sm:w-96"
      />

      <div className="relative z-10 w-full max-w-[400px]">
        <LoginForm />
      </div>
    </main>
  );
}
