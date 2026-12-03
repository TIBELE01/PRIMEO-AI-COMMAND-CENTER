import { buttonClasses, EmptyState } from "@primeo/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";

export const metadata: Metadata = { title: "Page introuvable" };

// 404 hors de l'espace privé (repli).
export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4">
      <BrandMark />
      <EmptyState
        headingLevel={1}
        icon="search"
        title="Page introuvable"
        description="L'adresse demandée n'existe pas ou n'est plus disponible."
        actions={
          <Link href="/" className={buttonClasses()}>
            Retour à l&apos;accueil
          </Link>
        }
      />
    </main>
  );
}
