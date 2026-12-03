"use client";

import { useEffect } from "react";
import { reportClientError } from "@/services/monitoring/report-client-error";

/**
 * Capture les erreurs que React ne voit pas (exceptions dans les gestionnaires d'événements,
 * promesses rejetées sans `catch`, erreurs de scripts) et les remonte au serveur.
 * N'affiche rien : l'interface reste utilisable, l'équipe technique est prévenue.
 */
export function ErrorMonitor() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      // Les erreurs de chargement de ressources (images…) n'ont pas d'objet `error` : ignorées.
      if (event.error) reportClientError(event.error, { kind: "window-error" });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      reportClientError(event.reason, { kind: "unhandled-rejection" });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
