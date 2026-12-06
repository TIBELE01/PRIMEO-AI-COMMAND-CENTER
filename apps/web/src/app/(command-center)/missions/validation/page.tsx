import { deliveryFilterSchema } from "@primeo/shared";
import { Card, EmptyState, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { DeliveriesBoard } from "@/components/missions/deliveries-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { fetchAccess } from "@/services/access/api";
import { ApiError } from "@/services/api/client";
import { reviewDeliverableAction } from "@/services/missions/operations-actions";
import { fetchDeliveries } from "@/services/missions/operations-api";
import { fetchProfile } from "@/services/profile/api";

export const metadata: Metadata = { title: "Validation des livrables" };

export default async function ValidationPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const raw = (await searchParams).filter;
  const filter = deliveryFilterSchema.catch("pending").parse(raw);

  const [list, access, profile] = await Promise.all([
    fetchDeliveries({ filter, limit: 50 }).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 403) return "forbidden" as const;
      console.error("[missions] livrables indisponibles", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchAccess().catch(() => null),
    fetchProfile().catch(() => null),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Mission Control"
        title="Validation des livrables"
        description="Les résultats remis par vos directeurs IA : rapports, documents, analyses et plans d'action. Validez-les ou demandez une reprise."
      />
      {list && list !== "forbidden" ? (
        <DeliveriesBoard
          list={list}
          filter={filter}
          canManage={access?.permissions.includes("missions.manage") ?? false}
          timeZone={profile?.preferences.timeZone}
          review={reviewDeliverableAction}
        />
      ) : list === "forbidden" ? (
        <Card>
          <EmptyState
            icon="alert"
            title="Accès refusé"
            description="Vous n'avez pas le droit de consulter les livrables."
          />
        </Card>
      ) : (
        <Card>
          <SettingsLoadError href="/missions/validation" what="Les livrables" />
        </Card>
      )}
    </div>
  );
}
