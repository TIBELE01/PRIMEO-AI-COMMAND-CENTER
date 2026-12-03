import { buttonClasses, EmptyState } from "@primeo/ui";
import Link from "next/link";

/** État d'erreur commun : la page n'a pas pu charger ses données (l'incident est journalisé). */
export function SettingsLoadError({ href, what }: { href: string; what: string }) {
  return (
    <EmptyState
      icon="alert"
      tone="danger"
      title="Chargement impossible"
      description={`${what} n'ont pas pu être chargés. Réessayez dans un instant.`}
      actions={
        <Link href={href} className={buttonClasses({ variant: "secondary" })}>
          Réessayer
        </Link>
      }
    />
  );
}
