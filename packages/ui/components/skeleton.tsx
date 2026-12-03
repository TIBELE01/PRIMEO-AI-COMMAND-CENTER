import { cx } from "../utilities";

/** Bloc de chargement (décoratif). Regrouper dans un conteneur `role="status"` pour l'annoncer. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cx("animate-pulse rounded-md bg-line-strong/55", className)} />
  );
}

/** Lignes de texte en chargement ; la dernière est plus courte. */
export function SkeletonText({ lines = 3 }: { lines?: number }) {
  return (
    <div aria-hidden className="flex flex-col gap-2.5">
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} className={cx("h-3.5", index === lines - 1 ? "w-2/3" : "w-full")} />
      ))}
    </div>
  );
}
