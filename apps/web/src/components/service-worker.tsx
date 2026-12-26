"use client";

import { useEffect } from "react";

/**
 * Enregistre le service worker PWA en production (coque statique + installation Android).
 * Aucune page privée n'est mise en cache ; en développement, rien n'est enregistré.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    const onLoad = () => {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error: unknown) => {
        console.warn("[pwa] service worker non enregistré", {
          message: error instanceof Error ? error.message : String(error),
        });
      });
    };
    if (document.readyState === "complete") onLoad();
    else window.addEventListener("load", onLoad, { once: true });
    return () => window.removeEventListener("load", onLoad);
  }, []);
  return null;
}
