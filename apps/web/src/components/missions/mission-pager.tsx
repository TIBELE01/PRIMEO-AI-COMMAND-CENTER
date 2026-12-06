"use client";

import { Pagination } from "@primeo/ui";
import { useRouter } from "next/navigation";
import { missionsHref, type DashboardParams } from "./format";

/** Pagination du tableau de bord : change la page dans l'adresse. */
export function MissionPager({
  current,
  page,
  pageCount,
}: {
  current: DashboardParams;
  page: number;
  pageCount: number;
}) {
  const router = useRouter();
  if (pageCount <= 1) return null;
  return (
    <Pagination
      page={page}
      pageCount={pageCount}
      label="Pages de missions"
      onPageChange={(next) => router.push(missionsHref({ ...current, page: next }))}
    />
  );
}
