"use client";

import type { SecretList } from "@primeo/shared";
import { Alert, Badge, Button, Card, CardBody, useToast } from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import {
  deleteSecretAction,
  refreshSecretsAction,
  saveSecretAction,
} from "@/services/safeguards/actions";

const INTEGRATION = "elevenlabs";
const SECRET_NAME = "api_key";

/**
 * Espace sécurisé de configuration de la voix ElevenLabs (écriture seule, coffre AES-256-GCM).
 * La clé n'est jamais affichée, ni journalisée, ni stockée dans `app_settings`.
 */
export function VoiceSettingsPanel({
  initial,
  actions = {
    save: saveSecretAction,
    remove: deleteSecretAction,
    refresh: refreshSecretsAction,
  },
}: {
  initial: SecretList;
  actions?: {
    save: (integration: string, name: string, value: string) => Promise<ActionResult<{ ok: true }>>;
    remove: (integration: string, name: string) => Promise<ActionResult<{ ok: true }>>;
    refresh: () => Promise<ActionResult<SecretList>>;
  };
}) {
  const { toast } = useToast();
  const [list, setList] = useState(initial);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const configured = list.items.some(
    (item) => item.integration === INTEGRATION && item.name === SECRET_NAME,
  );

  const reload = async () => {
    const result = await actions.refresh();
    if (result.ok) setList(result.data);
  };

  const run = (task: () => Promise<ActionResult<{ ok: true }>>, success: string) => {
    setError(null);
    startTransition(async () => {
      const result = await task();
      if (result.ok) {
        setValue("");
        toast({ title: success, tone: "success" });
        await reload();
      } else {
        setError(result.message);
      }
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardBody className="gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-ink">Voix ElevenLabs (studio)</h2>
            <Badge tone={configured ? "success" : "neutral"}>
              {configured ? "Clé configurée" : "Repli local actif"}
            </Badge>
          </div>
          <p className="text-sm leading-relaxed text-muted">
            Une clé ElevenLabs active les voix naturelles pour les vidéos du studio (choix de voix,
            ton, rythme, intonation, synchronisation par scène et multilingue). Sans clé, la voix
            off reste opérationnelle grâce à la synthèse locale{" "}
            <code className="font-mono">mespeak</code> (français intelligible, 0 FCFA, hors ligne) :
            aucun service payant n&apos;est simulé.
          </p>
          {!list.enabled ? (
            <Alert tone="warning" title="Coffre désactivé">
              La clé maîtresse (<code className="font-mono">SECRETS_ENCRYPTION_KEY</code>) est
              absente du serveur : la clé ElevenLabs ne peut pas être enregistrée.
            </Alert>
          ) : null}
          {error ? <Alert tone="danger" title="Enregistrement impossible">{error}</Alert> : null}
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium text-ink">
              Clé API ElevenLabs (écriture seule, jamais réaffichée)
            </span>
            <input
              type="password"
              autoComplete="off"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder="Collez une nouvelle clé pour configurer ou remplacer"
              className="h-11 rounded-xl border border-line/80 bg-surface px-3.5 text-sm text-ink shadow-xs outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              loading={pending}
              disabled={!list.enabled || value.trim().length < 10}
              onClick={() =>
                run(
                  () => actions.save(INTEGRATION, SECRET_NAME, value.trim()),
                  configured ? "Clé ElevenLabs remplacée dans le coffre" : "Clé ElevenLabs enregistrée",
                )
              }
            >
              {configured ? "Remplacer la clé" : "Enregistrer la clé"}
            </Button>
            {configured ? (
              <Button
                size="sm"
                variant="secondary"
                loading={pending}
                onClick={() =>
                  run(
                    () => actions.remove(INTEGRATION, SECRET_NAME),
                    "Clé ElevenLabs retirée — repli local mespeak actif",
                  )
                }
              >
                Retirer la clé (repli local)
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-subtle">
            Stockage : coffre chiffré <code className="font-mono">integration_secrets</code> (
            <code className="font-mono">elevenlabs / api_key</code>, AES-256-GCM), permission{" "}
            <code className="font-mono">secrets.manage</code>. Aucune clé en clair dans la base, les
            journaux ou l&apos;interface.
          </p>
        </CardBody>
      </Card>

      <Card>
        <CardBody className="gap-2 text-sm text-muted">
          <h3 className="text-base font-semibold text-ink">Production audiovisuelle</h3>
          <p>
            Le Graphiste &amp; Motion Designer produit jusqu&apos;à 300 s en séquences assemblées
            (mouvements de caméra, transitions, effets, musique, SFX et voix off synchronisée), puis
            dépose les binaires vérifiés dans Google Drive avec journal de traçabilité.
          </p>
          <p className="text-xs text-subtle">
            Le choix de la voix, du ton et du rythme se règle par plan dans{" "}
            <code className="font-mono">scenario.json</code> du slug, ou via les arguments de{" "}
            <code className="font-mono">primeo-voix-off.mjs</code>. La clé est résolue dynamiquement
            à chaque appel, sans redémarrage du serveur.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
