"use client";

import {
  SETTING_CATEGORIES,
  SETTING_CATEGORY_LABELS,
  timeWindowSchema,
  type AppSetting,
  type TimeWindow,
} from "@primeo/shared";
import { Alert, Button, Card, CardBody, CardHeader, Switch, TextField, useToast } from "@primeo/ui";
import { useState } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface ConfigurationActions {
  save: (key: string, value: unknown) => Promise<ActionResult<AppSetting>>;
  reset: (key: string) => Promise<ActionResult<AppSetting>>;
}

const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];

function SettingEditor({
  setting,
  canManage,
  actions,
  onChange,
}: {
  setting: AppSetting;
  canManage: boolean;
  actions: ConfigurationActions;
  onChange: (next: AppSetting) => void;
}) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<unknown>(setting.value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(setting.value);
  const isDefault = JSON.stringify(setting.value) === JSON.stringify(setting.defaultValue);

  async function run(call: () => Promise<ActionResult<AppSetting>>, done: string) {
    setBusy(true);
    const result = await call();
    setBusy(false);
    if (result.ok) {
      setError(null);
      setDraft(result.data.value);
      onChange(result.data);
      toast({ title: done, tone: "success" });
    } else {
      setError(result.message);
    }
  }

  const window = setting.valueType === "time_window" ? timeWindowSchema.safeParse(draft) : null;
  const patchWindow = (patch: Partial<TimeWindow>) =>
    window?.success && setDraft({ ...window.data, ...patch });

  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-ink">{setting.label}</span>
        <span className="text-xs text-subtle">{setting.description}</span>
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}

      {setting.valueType === "boolean" ? (
        <Switch
          label={draft === true ? "Activé" : "Désactivé"}
          checked={draft === true}
          disabled={!canManage || busy}
          onCheckedChange={(checked) =>
            void run(() => actions.save(setting.key, checked), "Réglage enregistré")
          }
        />
      ) : setting.valueType === "number" ? (
        <TextField
          label={setting.label}
          type="number"
          value={String(draft ?? "")}
          disabled={!canManage || busy}
          {...(typeof setting.constraints.min === "number" ? { min: setting.constraints.min } : {})}
          {...(typeof setting.constraints.max === "number" ? { max: setting.constraints.max } : {})}
          onChange={(event) =>
            setDraft(event.target.value === "" ? "" : Number(event.target.value))
          }
        />
      ) : setting.valueType === "text" ? (
        <TextField
          label={setting.label}
          value={String(draft ?? "")}
          disabled={!canManage || busy}
          onChange={(event) => setDraft(event.target.value)}
        />
      ) : window?.success ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <TextField
            label="Début"
            type="time"
            value={window.data.start}
            disabled={!canManage || busy}
            onChange={(event) => patchWindow({ start: event.target.value })}
          />
          <TextField
            label="Fin"
            type="time"
            value={window.data.end}
            disabled={!canManage || busy}
            onChange={(event) => patchWindow({ end: event.target.value })}
          />
          <TextField
            label="Fuseau horaire"
            value={window.data.timeZone}
            disabled={!canManage || busy}
            onChange={(event) => patchWindow({ timeZone: event.target.value })}
          />
          <fieldset className="flex flex-wrap gap-3 sm:col-span-3">
            <legend className="mb-1 text-sm font-medium text-ink">Jours d&apos;exécution</legend>
            {DAYS.map((label, index) => {
              const day = index + 1;
              return (
                <label key={label} className="flex items-center gap-1.5 text-sm text-ink">
                  <input
                    type="checkbox"
                    checked={window.data.days.includes(day)}
                    disabled={!canManage || busy}
                    onChange={(event) =>
                      patchWindow({
                        days: event.target.checked
                          ? [...window.data.days, day].sort()
                          : window.data.days.filter((item) => item !== day),
                      })
                    }
                    className="h-4 w-4 accent-[var(--color-brand)]"
                  />
                  {label}
                </label>
              );
            })}
          </fieldset>
        </div>
      ) : null}

      {canManage && setting.valueType !== "boolean" ? (
        <div className="flex gap-2">
          <Button
            size="sm"
            loading={busy}
            disabled={!dirty}
            onClick={() => void run(() => actions.save(setting.key, draft), "Réglage enregistré")}
          >
            Enregistrer
          </Button>
          {!isDefault ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run(() => actions.reset(setting.key), "Valeur par défaut rétablie")
              }
            >
              Valeur par défaut
            </Button>
          ) : null}
        </div>
      ) : canManage && !isDefault ? (
        <div>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => void run(() => actions.reset(setting.key), "Valeur par défaut rétablie")}
          >
            Valeur par défaut
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export interface ConfigurationPanelProps {
  initialSettings: AppSetting[];
  canManage: boolean;
  actions: ConfigurationActions;
}

/** Réglages de l'application, groupés par catégorie ; un réglage invalide est refusé par la base. */
export function ConfigurationPanel({
  initialSettings,
  canManage,
  actions,
}: ConfigurationPanelProps) {
  const [settings, setSettings] = useState(initialSettings);
  return (
    <>
      {SETTING_CATEGORIES.map((category) => {
        const items = settings.filter((setting) => setting.category === category);
        if (items.length === 0) return null;
        return (
          <Card key={category}>
            <CardHeader title={SETTING_CATEGORY_LABELS[category]} />
            <CardBody>
              <ul className="flex flex-col divide-y divide-line">
                {items.map((setting) => (
                  <SettingEditor
                    key={setting.key}
                    setting={setting}
                    canManage={canManage}
                    actions={actions}
                    onChange={(next) =>
                      setSettings((current) =>
                        current.map((item) => (item.key === next.key ? next : item)),
                      )
                    }
                  />
                ))}
              </ul>
            </CardBody>
          </Card>
        );
      })}
    </>
  );
}
