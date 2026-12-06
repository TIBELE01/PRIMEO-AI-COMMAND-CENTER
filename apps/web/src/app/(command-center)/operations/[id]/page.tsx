import { idParamsSchema } from "@primeo/shared";
import { Card, PageHeader } from "@primeo/ui";
import { notFound } from "next/navigation";
import { JobDetail } from "@/components/operations/job-detail";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { ApiError } from "@/services/api/client";
import { cancelJobAction, refreshJobAction, retryJobAction } from "@/services/operations/actions";
import { fetchJob } from "@/services/operations/api";

export const metadata = moduleMetadata("operations");

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idParamsSchema.safeParse({ id }).success) notFound();
  const [access, detail] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchJob(id).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) notFound();
      console.error("[operations] traitement indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Orchestration" title="Détail du traitement" />
      {detail ? (
        <JobDetail
          initial={detail}
          canManage={access?.permissions.includes("jobs.manage") ?? false}
          actions={{ refresh: refreshJobAction, cancel: cancelJobAction, retry: retryJobAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href={`/operations/${id}`} what="Le traitement" />
        </Card>
      )}
    </div>
  );
}
