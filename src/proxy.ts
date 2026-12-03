import { NextRequest, NextResponse } from "next/server";

// CSP dinámica con nonce por petición (docs/03-seguridad.md §6.1).
export function proxy(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const isDev = process.env.NODE_ENV !== "production";

  // Dominio de Storage firmado S3 / Backblaze B2 (y fallback SUPABASE_URL; solo servidor, sin NEXT_PUBLIC_)
  const rawStorageUrl = process.env.S3_ENDPOINT || process.env.SUPABASE_URL;
  let storageOrigin = "";
  try {
    if (rawStorageUrl) storageOrigin = new URL(rawStorageUrl).origin;
  } catch {
    storageOrigin = "";
  }

  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "worker-src 'self'",
    `connect-src 'self'${storageOrigin ? ` ${storageOrigin}` : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|icons/|sw\\.js|manifest\\.webmanifest|offline\\.html|robots\\.txt).*)",
  ],
};
