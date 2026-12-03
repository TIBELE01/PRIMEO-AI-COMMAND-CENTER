"use client";

import type { Profile } from "@primeo/shared";
import { Alert, Button, CardBody, CardFooter, TextField, useToast } from "@primeo/ui";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface ProfileFormProps {
  profile: Pick<Profile, "email" | "fullName" | "phone" | "jobTitle">;
  save: (input: {
    fullName: string;
    phone: string | null;
    jobTitle: string | null;
  }) => Promise<ActionResult<unknown>>;
}

/** Informations personnelles. L'adresse e-mail est affichée en lecture seule. */
export function ProfileForm({ profile, save }: ProfileFormProps) {
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    startTransition(async () => {
      const result = await save({
        fullName: text("fullName"),
        phone: text("phone") || null,
        jobTitle: text("jobTitle") || null,
      });
      if (result.ok) {
        setError(null);
        setFieldErrors({});
        toast({ title: "Profil enregistré", tone: "success" });
      } else {
        setError(result.message);
        setFieldErrors(result.fieldErrors ?? {});
      }
    });
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <CardBody>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <TextField
          label="Nom complet"
          name="fullName"
          autoComplete="name"
          required
          defaultValue={profile.fullName}
          error={fieldErrors.fullName}
        />
        <TextField
          label="Adresse e-mail"
          name="email"
          type="email"
          value={profile.email}
          readOnly
          hint="Identifiant de connexion : elle ne peut pas être modifiée ici."
        />
        <TextField
          label="Téléphone"
          name="phone"
          type="tel"
          autoComplete="tel"
          defaultValue={profile.phone ?? ""}
          error={fieldErrors.phone}
        />
        <TextField
          label="Fonction"
          name="jobTitle"
          autoComplete="organization-title"
          defaultValue={profile.jobTitle ?? ""}
          error={fieldErrors.jobTitle}
        />
      </CardBody>
      <CardFooter>
        <Button type="submit" loading={pending}>
          Enregistrer
        </Button>
      </CardFooter>
    </form>
  );
}
