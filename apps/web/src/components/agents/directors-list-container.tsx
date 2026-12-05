"use client";

import { useRouter } from "next/navigation";
import { DirectorsList } from "./directors-list";

/** Branche la navigation de Next.js : après l'amorçage, les données serveur sont rechargées. */
export function DirectorsListContainer(props: Parameters<typeof DirectorsList>[0]) {
  const router = useRouter();
  return <DirectorsList {...props} onBootstrapped={() => router.refresh()} />;
}
