import { Card, Skeleton, SkeletonText } from "@primeo/ui";

// Affiché instantanément pendant la navigation entre pages de l'espace privé.
export default function Loading() {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-5">
      <span className="sr-only">Chargement de la page…</span>
      <div aria-hidden className="flex flex-col gap-1.5">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-7 w-60 max-w-full" />
      </div>
      <div aria-hidden className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {[0, 1, 2, 3].map((key) => (
          <Card key={key} className="p-4">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="mt-3 h-7 w-12" />
          </Card>
        ))}
      </div>
      <div aria-hidden className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[0, 1].map((key) => (
          <Card key={key}>
            <div className="flex flex-col gap-4 p-5">
              <Skeleton className="h-4 w-36" />
              <SkeletonText lines={3} />
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
