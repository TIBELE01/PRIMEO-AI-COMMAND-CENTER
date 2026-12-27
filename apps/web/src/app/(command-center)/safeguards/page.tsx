import { Card, PageHeader } from "@primeo/ui";
import { KillSwitchPanel } from "@/components/safeguards/kill-switch-panel";
import { OutputControlPanel } from "@/components/safeguards/output-control-panel";
import { QuotasPanel } from "@/components/safeguards/quotas-panel";
import { SecretsPanel } from "@/components/safeguards/secrets-panel";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchDepartments } from "@/services/agents/api";
import {
  activateKillSwitchAction,
  checkOutputAction,
  deleteSecretAction,
  refreshKillSwitchAction,
  refreshOutputRulesAction,
  refreshOutputValidationsAction,
  refreshQuotasAction,
  refreshSecretsAction,
  releaseKillSwitchAction,
  rotateSecretsAction,
  saveOutputRuleAction,
  saveQuotaAction,
  saveSecretAction,
} from "@/services/safeguards/actions";
import {
  fetchKillSwitch,
  fetchOutputRules,
  fetchOutputValidations,
  fetchQuotas,
  fetchSecrets,
} from "@/services/safeguards/api";

export const metadata = moduleMetadata("safeguards");

const quiet = <T,>(label: string, task: Promise<T>): Promise<T | null> =>
  task.catch((error: unknown) => {
    console.error(`[safeguards] ${label} indisponible`, {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

export default async function SafeguardsPage() {
  const access = await fetchAccess().catch(() => null);
  const can = (code: string) => access?.permissions.includes(code as never) ?? false;

  const [kill, departments, quotas, rules, events, secrets] = await Promise.all([
    can("killswitch.read") ? quiet("arrêt d'urgence", fetchKillSwitch()) : null,
    can("killswitch.read") ? quiet("directions", fetchDepartments()) : null,
    can("quotas.read") ? quiet("quotas", fetchQuotas()) : null,
    can("outputs.read") ? quiet("règles", fetchOutputRules()) : null,
    can("outputs.read") ? quiet("sorties", fetchOutputValidations()) : null,
    can("secrets.manage") ? quiet("secrets", fetchSecrets()) : null,
  ]);
  // Les agents ne sont listés que par la vue des quotas : on la réutilise pour le sélecteur d'arrêt.
  const agents = (quotas?.agents ?? []).map((agent) => ({ id: agent.agentId, name: agent.name }));
  const nothing = !can("killswitch.read") && !can("quotas.read") && !can("outputs.read");

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Safeguards"
        title="Garde-fous"
        description="Arrêt d'urgence, limites par agent et contrôle des sorties : ce qui empêche un agent de déraper, et ce que vous pouvez couper à tout moment."
      />
      {nothing ? (
        <Card>
          <p className="p-5 text-sm text-muted">
            Votre rôle ne donne accès à aucune section de cette page.
          </p>
        </Card>
      ) : null}

      {can("killswitch.read") ? (
        <section aria-label="Arrêt d'urgence" className="flex flex-col gap-3">
          <h2 className="text-base font-semibold tracking-tight text-ink">Arrêt d&apos;urgence</h2>
          {kill ? (
            <KillSwitchPanel
              initial={kill}
              agents={agents}
              departments={departments?.items ?? []}
              canTrigger={can("killswitch.trigger")}
              actions={{
                activate: activateKillSwitchAction,
                release: releaseKillSwitchAction,
                refresh: refreshKillSwitchAction,
              }}
            />
          ) : (
            <Card>
              <SettingsLoadError href="/safeguards" what="L'état de l'arrêt d'urgence" />
            </Card>
          )}
        </section>
      ) : null}

      {can("quotas.read") ? (
        <section aria-label="Quotas par agent" className="flex flex-col gap-3">
          <h2 className="text-base font-semibold tracking-tight text-ink">Quotas et limites</h2>
          {quotas ? (
            <QuotasPanel
              initial={quotas}
              canManage={can("quotas.manage")}
              actions={{ save: saveQuotaAction, refresh: refreshQuotasAction }}
            />
          ) : (
            <Card>
              <SettingsLoadError href="/safeguards" what="Les quotas" />
            </Card>
          )}
        </section>
      ) : null}

      {can("outputs.read") ? (
        <section aria-label="Contrôle des sorties" className="flex flex-col gap-3">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            Contrôle des sorties des agents
          </h2>
          {rules && events ? (
            <OutputControlPanel
              initialRules={rules}
              initialEvents={events}
              canConfigure={can("outputs.configure")}
              actions={{
                saveRule: saveOutputRuleAction,
                refreshRules: refreshOutputRulesAction,
                check: checkOutputAction,
                refreshEvents: refreshOutputValidationsAction,
              }}
            />
          ) : (
            <Card>
              <SettingsLoadError href="/safeguards" what="Le contrôle des sorties" />
            </Card>
          )}
        </section>
      ) : null}

      {can("secrets.manage") ? (
        <section aria-label="Secrets chiffrés" className="flex flex-col gap-3">
          <h2 className="text-base font-semibold tracking-tight text-ink">Secrets chiffrés</h2>
          {secrets ? (
            <SecretsPanel
              initial={secrets}
              actions={{
                save: saveSecretAction,
                remove: deleteSecretAction,
                rotate: rotateSecretsAction,
                refresh: refreshSecretsAction,
              }}
            />
          ) : (
            <Card>
              <SettingsLoadError href="/safeguards" what="Le coffre de secrets" />
            </Card>
          )}
        </section>
      ) : null}
    </div>
  );
}
