"use client";

import {
  NOTIFICATION_TYPES,
  NOTIFICATION_TYPE_LABELS,
  type Preferences,
  type PreferencesPatch,
} from "@primeo/shared";
import { Alert, Switch, useToast } from "@primeo/ui";
import { useState } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface NotificationPreferencesFormProps {
  toasts: Preferences["notifications"]["toasts"];
  save: (patch: PreferencesPatch) => Promise<ActionResult<unknown>>;
}

/**
 * Bulles de notification par type. Chaque interrupteur s'enregistre aussitôt ; en cas d'échec,
 * il revient à son état précédent. Le centre de notifications, lui, enregistre toujours tout.
 */
export function NotificationPreferencesForm({ toasts, save }: NotificationPreferencesFormProps) {
  const { toast } = useToast();
  const [values, setValues] = useState(toasts);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function change(type: (typeof NOTIFICATION_TYPES)[number], next: boolean) {
    const previous = values;
    setValues({ ...values, [type]: next });
    setBusy(type);
    const result = await save({ notifications: { toasts: { [type]: next } } });
    setBusy(null);
    if (result.ok) {
      setError(null);
      toast({ title: "Préférence enregistrée", tone: "success" });
    } else {
      setValues(previous);
      setError(result.message);
    }
  }

  return (
    <div className="flex flex-col gap-4 px-5 py-5">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <ul className="flex flex-col divide-y divide-line">
        {NOTIFICATION_TYPES.map((type) => (
          <li key={type} className="py-3 first:pt-0 last:pb-0">
            <Switch
              label={NOTIFICATION_TYPE_LABELS[type]}
              description="Afficher une bulle à l'écran à l'arrivée d'une notification de ce type."
              checked={values[type]}
              disabled={busy !== null}
              onCheckedChange={(next) => void change(type, next)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
