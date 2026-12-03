"use client";

import { THEMES, THEME_LABELS, type Preferences, type PreferencesPatch } from "@primeo/shared";
import { Alert, Button, CardBody, CardFooter, Select, useToast } from "@primeo/ui";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";

/** Fuseaux proposés : France et territoires, puis les principales zones d'activité. */
export const TIME_ZONE_CHOICES = [
  "Europe/Paris",
  "Europe/London",
  "Europe/Brussels",
  "Europe/Zurich",
  "Africa/Casablanca",
  "Africa/Abidjan",
  "America/Montreal",
  "America/New_York",
  "America/Martinique",
  "Indian/Reunion",
  "Pacific/Noumea",
  "UTC",
] as const;

export interface DisplayFormProps {
  preferences: Pick<Preferences, "theme" | "timeZone">;
  save: (patch: PreferencesPatch) => Promise<ActionResult<unknown>>;
}

/** Préférences d'affichage : thème et fuseau horaire des dates. */
export function DisplayForm({ preferences, save }: DisplayFormProps) {
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const zones = TIME_ZONE_CHOICES.includes(preferences.timeZone as never)
    ? TIME_ZONE_CHOICES
    : [preferences.timeZone, ...TIME_ZONE_CHOICES];

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(async () => {
      const result = await save({
        theme: String(data.get("theme")) as Preferences["theme"],
        timeZone: String(data.get("timeZone")),
      });
      if (result.ok) {
        setError(null);
        toast({ title: "Préférences d'affichage enregistrées", tone: "success" });
      } else {
        setError(result.message);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <CardBody>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Select label="Thème" name="theme" defaultValue={preferences.theme}>
          {THEMES.map((theme) => (
            <option key={theme} value={theme}>
              {THEME_LABELS[theme]}
            </option>
          ))}
        </Select>
        <Select
          label="Fuseau horaire"
          name="timeZone"
          defaultValue={preferences.timeZone}
          hint="Utilisé pour afficher les dates et heures."
        >
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone.replaceAll("_", " ")}
            </option>
          ))}
        </Select>
      </CardBody>
      <CardFooter>
        <Button type="submit" loading={pending}>
          Enregistrer
        </Button>
      </CardFooter>
    </form>
  );
}
