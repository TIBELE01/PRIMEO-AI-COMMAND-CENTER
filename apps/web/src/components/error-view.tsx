"use client";

import { buttonClasses, Button, EmptyState } from "@primeo/ui";
import Link from "next/link";
import { useEffect } from "react";
import { reportClientError } from "@/services/monitoring/report-client-error";

/**
 * Affichage d'une erreur inattendue. Aucun détail technique n'est montré à l'utilisateur :
 * seule la référence (`digest`) permet de retrouver l'erreur dans les journaux du serveur.
 */
export function ErrorView({
  error,
  retry,
  homeHref,
  homeLabel,
}: {
  error: Error & { digest?: string };
  retry: () => void;
  homeHref: string;
  homeLabel: string;
}) {
  useEffect(() => {
    console.error(error);
    reportClientError(error, { kind: "error-boundary", digest: error.digest });
  }, [error]);

  return (
    <div className="flex min-h-[60dvh] items-center justify-center">
      <EmptyState
        headingLevel={1}
        icon="alert"
        tone="danger"
        title="Une erreur est survenue"
        description="Cette page n'a pas pu s'afficher. Réessayez, et si le problème persiste, communiquez la référence ci-dessous à l'équipe technique."
        actions={
          <>
            <Button onClick={retry}>Réessayer</Button>
            <Link href={homeHref} className={buttonClasses({ variant: "secondary" })}>
              {homeLabel}
            </Link>
          </>
        }
      >
        {error.digest ? (
          <p className="rounded-md bg-surface-muted px-3 py-1.5 font-mono text-xs text-muted">
            Référence : {error.digest}
          </p>
        ) : null}
      </EmptyState>
    </div>
  );
}
