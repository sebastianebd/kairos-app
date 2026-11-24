"use client";

import { useEffect } from "react";

export function SwRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    const swUrl = process.env.NODE_ENV === "production" ? "/sw.js" : "/sw.js?dev=1";
    navigator.serviceWorker.register(swUrl).catch(() => {
      // Silencioso en navegadores con SW restringido o modo privado.
    });
  }, []);

  return null;
}
