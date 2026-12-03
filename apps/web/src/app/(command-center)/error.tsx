"use client";

import { ErrorView } from "@/components/error-view";

// Erreur dans une page de l'espace privé : la navigation reste disponible (le layout n'est pas touché).
export default function CommandCenterError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <ErrorView error={error} retry={retry} homeHref="/" homeLabel="Retour au tableau de bord" />
  );
}
