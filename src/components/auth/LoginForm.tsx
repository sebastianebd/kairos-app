"use client";

import { ArrowRight, CheckCircle2, KeyRound, Loader2, MailCheck, ShieldCheck, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatRutForInput } from "@/lib/rut";
import { requestOtpSchema, verifyOtpSchema } from "@/lib/validators";

export function LoginForm() {
  const router = useRouter();
  const [step, setStep] = useState<"rut" | "otp">("rut");
  const [rut, setRut] = useState("");
  const [code, setCode] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorNonce, setErrorNonce] = useState(0);
  const [info, setInfo] = useState<string | null>(null);

  function showError(msg: string) {
    setError(msg);
    setErrorNonce((n) => n + 1);
  }

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  function handleRutChange(raw: string) {
    setError(null);
    setRut(formatRutForInput(raw));
  }

  function handleRutPaste(e: React.ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text");
    setError(null);
    setRut(formatRutForInput(pasted));
  }

  async function submitRut(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    if (!rut.trim()) {
      showError("Por favor ingresa un RUT");
      return;
    }
    const parsed = requestOtpSchema.safeParse({ rut });
    if (!parsed.success) {
      showError("RUT inválido");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rut: parsed.data.rut }),
      });
      const body = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        showError(body.error ?? "No se pudo solicitar el código");
        return;
      }
      setInfo(body.message ?? "Si tu RUT está registrado, enviaremos un código a tu correo.");
      setCode("");
      setStep("otp");
      setCooldown(60);
    } catch {
      showError("Error de conexión. Intenta nuevamente.");
    } finally {
      setLoading(false);
    }
  }

  async function submitOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = verifyOtpSchema.safeParse({ rut, code });
    if (!parsed.success) {
      showError(parsed.error.issues[0]?.message ?? "Datos inválidos");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await res.json()) as { error?: string; user?: { status: string } };
      if (!res.ok) {
        showError(body.error ?? "Código inválido o expirado");
        return;
      }
      setVerified(true);
      const nextRoute = body.user?.status === "PENDING_ONBOARDING" ? "/onboarding" : "/";
      window.setTimeout(() => {
        router.replace(nextRoute);
        router.refresh();
      }, 420);
    } catch {
      showError("Error de conexión. Intenta nuevamente.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="animate-login-card relative overflow-hidden rounded-3xl border border-border/80 bg-surface/95 p-6 shadow-[0_22px_54px_-22px_rgba(28,25,23,0.18)] ring-1 ring-black/[0.03] backdrop-blur-md sm:p-7">
      {/* Acento superior ACyM */}
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary via-orange-400 to-primary"
      />

      {/* Encabezado */}
      <div className="mb-6 text-center">
        <div className="animate-login-badge mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-tint-border/80 bg-surface p-2 shadow-[0_12px_28px_-10px_rgba(234,88,12,0.35)] ring-4 ring-tint">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icons/logo-acym.png"
            alt="Alianza Cristiana y Misionera"
            className="h-full w-full object-contain"
          />
        </div>

        <div className="animate-login-item-1">
          <h1 className="text-xl font-extrabold tracking-tight text-fg">Escuela Dominical 5ta ACyM</h1>
          <p className="mt-1.5 text-sm text-fg-muted">
            {verified
              ? "Acceso verificado"
              : step === "rut"
                ? "Ingresa con tu RUT"
                : "Ingresa el código de 6 dígitos"}
          </p>
        </div>

        {/* Indicador de paso */}
        <div className="animate-login-item-2 mt-4 flex items-center justify-center gap-1.5" aria-hidden="true">
          <span
            className={`h-1.5 rounded-full transition-all duration-300 ${
              step === "rut" && !verified ? "w-6 bg-primary" : "w-2 bg-primary/35"
            }`}
          />
          <span
            className={`h-1.5 rounded-full transition-all duration-300 ${
              step === "otp" && !verified ? "w-6 bg-primary" : verified ? "w-6 bg-success" : "w-2 bg-border"
            }`}
          />
        </div>
      </div>

      {verified ? (
        <div className="animate-login-step flex flex-col items-center justify-center py-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-success-bg text-success ring-4 ring-success/15">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <p className="mt-3 text-base font-bold text-fg">¡Bienvenido!</p>
          <p className="mt-0.5 text-xs text-fg-muted">Cargando tu panel...</p>
        </div>
      ) : step === "rut" ? (
        <form key="step-rut" onSubmit={submitRut} className="animate-login-item-3">
          <div>
            <label htmlFor="rut-input" className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-fg-muted">
              RUT
            </label>
            <div className="relative">
              <UserRound
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-fg-muted"
              />
              <input
                id="rut-input"
                type="text"
                autoComplete="username"
                placeholder="12.345.678-5"
                maxLength={20}
                value={rut}
                onChange={(e) => handleRutChange(e.target.value)}
                onPaste={handleRutPaste}
                className="min-h-12 w-full rounded-2xl border border-border bg-bg/70 pr-3.5 pl-10 text-base font-medium tabular-nums text-fg outline-none transition-all placeholder:text-fg-muted/55 focus:border-primary focus:bg-surface focus:ring-4 focus:ring-primary/15"
              />
            </div>
          </div>

          <div className="my-3 flex min-h-10 items-center" aria-live="polite">
            {error && (
              <p
                key={errorNonce}
                role="alert"
                className="animate-login-shake w-full rounded-2xl border border-danger/20 bg-danger-bg px-3.5 py-2.5 text-xs font-semibold text-danger"
              >
                {error}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="group flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-primary to-primary-hover px-4 text-sm font-bold text-white shadow-[0_10px_22px_-8px_rgba(234,88,12,0.6)] transition-all hover:brightness-105 active:scale-[0.985] disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            <span>Enviar código</span>
            {!loading && (
              <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
            )}
          </button>
        </form>
      ) : (
        <form key="step-otp" onSubmit={submitOtp} className="animate-login-step">
          {info && (
            <div className="mb-4 flex gap-2.5 rounded-2xl border border-tint-border bg-tint/85 p-3.5 text-sm text-tint-text">
              <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <div>
                <p className="text-xs font-semibold leading-relaxed">{info}</p>
                <p className="mt-1 text-[11px] opacity-85">
                  Si no recibes el correo en un par de minutos, revisa spam o solicita ayuda al encargado.
                </p>
              </div>
            </div>
          )}

          <div>
            <label htmlFor="otp-input" className="mb-1.5 block text-xs font-bold text-fg-muted">
              Código de 6 dígitos · RUT <span className="tabular-nums text-fg">{rut}</span>
            </label>
            <div className="relative">
              <ShieldCheck
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-fg-muted"
              />
              <input
                id="otp-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="000000"
                value={code}
                onChange={(e) => {
                  setError(null);
                  setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                }}
                className="min-h-12 w-full rounded-2xl border border-border bg-bg/70 pr-3.5 pl-10 text-center text-xl font-bold tracking-[0.35em] tabular-nums text-fg outline-none transition-all placeholder:text-fg-muted/40 focus:border-primary focus:bg-surface focus:ring-4 focus:ring-primary/15"
              />
            </div>
          </div>

          <div className="my-3 flex min-h-10 items-center" aria-live="polite">
            {error && (
              <p
                key={errorNonce}
                role="alert"
                className="animate-login-shake w-full rounded-2xl border border-danger/20 bg-danger-bg px-3.5 py-2.5 text-xs font-semibold text-danger"
              >
                {error}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="group flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-primary to-primary-hover px-4 text-sm font-bold text-white shadow-[0_10px_22px_-8px_rgba(234,88,12,0.6)] transition-all hover:brightness-105 active:scale-[0.985] disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>Ingresar</span>
            {!loading && (
              <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
            )}
          </button>

          <div className="mt-3 flex items-center justify-between gap-2 pt-1 text-xs">
            <button
              type="button"
              disabled={cooldown > 0 || loading}
              onClick={() => void submitRut()}
              className="min-h-11 rounded-xl px-3 font-semibold text-primary transition-colors hover:bg-tint disabled:text-fg-muted disabled:hover:bg-transparent"
            >
              {cooldown > 0 ? `Reenviar en ${cooldown}s` : "Reenviar código"}
            </button>
            <button
              type="button"
              onClick={() => {
                setStep("rut");
                setCode("");
                setError(null);
              }}
              className="min-h-11 rounded-xl px-3 font-semibold text-fg-muted transition-colors hover:bg-bg hover:text-fg"
            >
              Cambiar RUT
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
