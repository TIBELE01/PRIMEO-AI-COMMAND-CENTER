"use client";

import type { SecretList, SecretRotationResult } from "@primeo/shared";
import { Alert, Badge, Button, Card, CardBody, Select, TextField, useToast } from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface SecretActions {
  save: (integration: string, name: string, value: string) => Promise<ActionResult<{ ok: true }>>;
  remove: (integration: string, name: string) => Promise<ActionResult<{ ok: true }>>;
  rotate: () => Promise<ActionResult<SecretRotationResult>>;
  refresh: () => Promise<ActionResult<SecretList>>;
}

const date = (value: string) =>
  new Date(value).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

/** Coffre de secrets chiffrés (AES-256-GCM) : écriture seule, la valeur n'est jamais réaffichée. */
export function SecretsPanel({
  initial,
  actions,
}: {
  initial: SecretList;
  actions: SecretActions;
}) {
  const { toast } = useToast();
  const [list, setList] = useState(initial);
  const [integration, setIntegration] = useState(initial.integrations[0]?.slug ?? "");
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const reload = async () => {
    const result = await actions.refresh();
    if (result.ok) setList(result.data);
  };
  const run = (task: () => Promise<ActionResult<unknown>>, success: string, after?: () => void) => {
    setError(null);
    startTransition(async () => {
      const result = await task();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        after?.();
        await reload();
      } else setError(result.message);
    });
  };
  const outdated = list.items.filter((item) => item.outdated).length;

  return (
    <div className="flex flex-col gap-4">
      {!list.enabled ? (
        <Alert tone="warning" title="Coffre désactivé">
          La clé maîtresse (SECRETS_ENCRYPTION_KEY) n&apos;est pas configurée sur le serveur : aucun
          secret ne peut être enregistré tant qu&apos;elle est absente.
        </Alert>
      ) : null}
      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-ink">Secrets enregistrés</h3>
          <p className="mt-1 text-sm text-muted">
            Chiffrés avant d&apos;atteindre la base (AES-256-GCM, clé hors base). Une valeur
            enregistrée ne peut plus être relue : seulement remplacée ou supprimée. Version de la
            clé courante : {list.currentKeyVersion}.
          </p>
          {list.items.length === 0 ? (
            <p className="mt-3 text-sm text-muted">Aucun secret enregistré dans le coffre.</p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {list.items.map((item) => (
                <li
                  key={`${item.integration}/${item.name}`}
                  className="flex flex-wrap items-center gap-2 py-2 text-sm"
                >
                  <span className="font-medium text-ink">
                    {item.integrationName} · {item.name}
                  </span>
                  <span className="text-xs text-subtle">
                    clé v{item.keyVersion} · modifié le {date(item.updatedAt)}
                  </span>
                  {item.outdated ? <Badge tone="warning">Ancienne clé</Badge> : null}
                  <span className="ml-auto">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        run(() => actions.remove(item.integration, item.name), "Secret supprimé")
                      }
                    >
                      Supprimer
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {outdated > 0 ? (
            <div className="mt-3">
              <Button
                variant="secondary"
                size="sm"
                loading={pending}
                disabled={!list.enabled}
                onClick={() => run(() => actions.rotate(), `${outdated} secret(s) rechiffré(s)`)}
              >
                Rechiffrer avec la clé courante ({outdated})
              </Button>
            </div>
          ) : null}
        </CardBody>
      </Card>

      {list.enabled ? (
        <Card>
          <CardBody>
            <h3 className="text-base font-semibold text-ink">Enregistrer ou remplacer un secret</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Select
                label="Intégration"
                value={integration}
                onChange={(event) => setIntegration(event.target.value)}
              >
                {list.integrations.map((item) => (
                  <option key={item.slug} value={item.slug}>
                    {item.name}
                  </option>
                ))}
              </Select>
              <TextField
                label="Nom du secret"
                value={name}
                placeholder="api_key"
                hint="Minuscules, chiffres et _"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="mt-3">
              <TextField
                label="Valeur"
                type="password"
                autoComplete="off"
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
            </div>
            {error ? (
              <p role="alert" className="mt-2 text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="mt-3">
              <Button
                loading={pending}
                disabled={integration === "" || name === "" || value === ""}
                onClick={() =>
                  run(
                    () => actions.save(integration, name, value),
                    "Secret enregistré",
                    () => {
                      setValue("");
                      setName("");
                    },
                  )
                }
              >
                Chiffrer et enregistrer
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
