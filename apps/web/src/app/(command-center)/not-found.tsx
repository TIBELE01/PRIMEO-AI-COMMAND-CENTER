import { buttonClasses, Card, EmptyState } from "@primeo/ui";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page introuvable" };

// 404 affichée dans la coquille de l'espace privé (navigation et menu utilisateur conservés).
export default function CommandCenterNotFound() {
  return (
    <Card className="mx-auto mt-6 max-w-xl">
      <EmptyState
        headingLevel={1}
        icon="search"
        title="Page introuvable"
        description="L'adresse demandée n'existe pas ou n'est plus disponible. Utilisez la navigation pour retrouver votre chemin."
        actions={
          <Link href="/" className={buttonClasses()}>
            Retour au tableau de bord
          </Link>
        }
      />
    </Card>
  );
}
