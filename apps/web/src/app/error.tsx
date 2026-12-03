"use client";

import { ErrorView } from "@/components/error-view";

// Erreur hors de l'espace privé (pages d'authentification).
export default function RootError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <ErrorView error={error} retry={retry} homeHref="/login" homeLabel="Retour à la connexion" />
  );
}
