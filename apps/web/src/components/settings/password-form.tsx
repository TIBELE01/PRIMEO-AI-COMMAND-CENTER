"use client";

import { PASSWORD_MIN_LENGTH } from "@primeo/shared";
import { Alert, Button, CardBody, CardFooter, TextField, useToast } from "@primeo/ui";
import { useRef, useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface PasswordFormProps {
  change: (input: {
    currentPassword: string;
    password: string;
    passwordConfirmation: string;
  }) => Promise<ActionResult<unknown>>;
}

/** Changement de mot de passe : l'actuel est exigé, les autres sessions sont fermées ensuite. */
export function PasswordForm({ change }: PasswordFormProps) {
  const { toast } = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? "");
    startTransition(async () => {
      const result = await change({
        currentPassword: value("currentPassword"),
        password: value("password"),
        passwordConfirmation: value("passwordConfirmation"),
      });
      if (result.ok) {
        setError(null);
        setFieldErrors({});
        formRef.current?.reset();
        toast({
          title: "Mot de passe modifié",
          description: "Vos autres sessions ont été fermées.",
          tone: "success",
        });
      } else {
        setError(result.message);
        setFieldErrors(result.fieldErrors ?? {});
      }
    });
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate>
      <CardBody>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <TextField
          label="Mot de passe actuel"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
          error={fieldErrors.currentPassword}
        />
        <TextField
          label="Nouveau mot de passe"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          hint={`Au moins ${PASSWORD_MIN_LENGTH} caractères, avec une majuscule, une minuscule et un chiffre.`}
          error={fieldErrors.password}
        />
        <TextField
          label="Confirmation"
          name="passwordConfirmation"
          type="password"
          autoComplete="new-password"
          required
          error={fieldErrors.passwordConfirmation}
        />
      </CardBody>
      <CardFooter>
        <Button type="submit" loading={pending}>
          Changer le mot de passe
        </Button>
      </CardFooter>
    </form>
  );
}
