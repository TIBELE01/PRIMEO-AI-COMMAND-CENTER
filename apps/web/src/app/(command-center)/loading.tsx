import { Card, Skeleton, SkeletonText } from "@primeo/ui";

// Affiché instantanément pendant la navigation entre pages de l'espace privé.
export default function Loading() {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-8">
      <span className="sr-only">Chargement de la page…</span>
      <div aria-hidden className="flex flex-col gap-3">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-8 w-72 max-w-full" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div aria-hidden className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {[0, 1].map((key) => (
          <Card key={key}>
            <div className="flex flex-col gap-5 p-5">
              <Skeleton className="h-5 w-40" />
              <SkeletonText lines={4} />
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
