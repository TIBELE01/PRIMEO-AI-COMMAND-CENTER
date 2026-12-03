"use client";

import { useEffect } from "react";
import { reportClientError } from "@/services/monitoring/report-client-error";

/**
 * Dernier filet de sécurité : remplace tout le document quand le layout racine lui-même échoue.
 * Il ne peut compter ni sur le design system ni sur la feuille de style globale : styles en ligne,
 * aux couleurs de la charte Primeo (bleu nuit #0B1B3A, bleu #1056E0).
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
    reportClientError(error, { kind: "error-boundary", digest: error.digest });
  }, [error]);

  return (
    <html lang="fr">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          background: "#0b1b3a",
          color: "#eef3fb",
          fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
        }}
      >
        <title>Erreur · Primeo AI Command Center</title>
        <main style={{ maxWidth: 440, textAlign: "center" }}>
          <h1 style={{ fontSize: 24, margin: "0 0 12px" }}>Une erreur est survenue</h1>
          <p style={{ margin: "0 0 20px", lineHeight: 1.6, color: "#a9b8d0" }}>
            L&apos;application n&apos;a pas pu s&apos;afficher. Réessayez, et si le problème
            persiste, communiquez la référence ci-dessous à l&apos;équipe technique.
          </p>
          {error.digest ? (
            <p
              style={{
                margin: "0 0 20px",
                fontFamily: "ui-monospace, monospace",
                fontSize: 12,
                color: "#8395b3",
              }}
            >
              Référence : {error.digest}
            </p>
          ) : null}
          <button
            type="button"
            onClick={retry}
            style={{
              height: 44,
              padding: "0 20px",
              border: 0,
              borderRadius: 12,
              background: "#1056e0",
              color: "#fff",
              fontSize: 14,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Réessayer
          </button>
        </main>
      </body>
    </html>
  );
}
