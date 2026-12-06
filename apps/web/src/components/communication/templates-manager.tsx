"use client";

import {
  BUILTIN_MESSAGE_TEMPLATES,
  TEMPLATE_CATEGORIES,
  TEMPLATE_CATEGORY_LABELS,
  templateVariables,
  type MessageTemplate,
  type MessageTemplateCreate,
  type MessageTemplateUpdate,
  type TemplateCategory,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Select,
  TextField,
  Textarea,
} from "@primeo/ui";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface TemplateActions {
  create(input: MessageTemplateCreate): Promise<ActionResult<MessageTemplate>>;
  update(id: string, change: MessageTemplateUpdate): Promise<ActionResult<MessageTemplate>>;
  remove(id: string): Promise<ActionResult<null>>;
}

interface Form {
  id: string | null;
  title: string;
  body: string;
  category: TemplateCategory;
  shortcut: string;
}
const BLANK: Form = { id: null, title: "", body: "", category: "general", shortcut: "" };

function VariableChips({ body }: { body: string }) {
  const names = templateVariables(body);
  if (names.length === 0) return null;
  return (
    <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
      Variables :
      {names.map((name) => (
        <Badge key={name} tone="neutral">{`{{${name}}}`}</Badge>
      ))}
    </p>
  );
}

/**
 * Modèles de messages : les modèles intégrés (rapport hebdomadaire, point sur une mission…) sont
 * dupliquables ; les modèles personnels se créent, se modifient et se suppriment ici. Ils sont
 * proposés dans la zone de saisie (bouton « Modèles » ou raccourci « /hebdo »).
 */
export function TemplatesManager({
  initial,
  actions,
  canWrite,
}: {
  initial: MessageTemplate[];
  actions: TemplateActions;
  canWrite: boolean;
}) {
  const [items, setItems] = useState<MessageTemplate[]>(initial);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const edit = (template: MessageTemplate) =>
    setForm({
      id: template.id,
      title: template.title,
      body: template.body,
      category: template.category,
      shortcut: template.shortcut ?? "",
    });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    setError(null);
    const shortcut = form.shortcut.trim().replace(/^\//, "").toLowerCase();
    startTransition(async () => {
      if (form.id === null) {
        const result = await actions.create({
          title: form.title,
          body: form.body,
          category: form.category,
          ...(shortcut ? { shortcut } : {}),
        });
        if (!result.ok) return setError(result.fieldErrors?.shortcut ?? result.message);
        setItems((current) =>
          [...current, result.data].sort((a, b) => a.title.localeCompare(b.title, "fr")),
        );
      } else {
        const result = await actions.update(form.id, {
          title: form.title,
          body: form.body,
          category: form.category,
          shortcut: shortcut || null,
        });
        if (!result.ok) return setError(result.fieldErrors?.shortcut ?? result.message);
        setItems((current) =>
          current.map((item) => (item.id === result.data.id ? result.data : item)),
        );
      }
      setForm(null);
    });
  }

  function remove(id: string) {
    setError(null);
    startTransition(async () => {
      const result = await actions.remove(id);
      if (!result.ok) return setError(result.message);
      setItems((current) => current.filter((item) => item.id !== id));
      setForm((current) => (current?.id === id ? null : current));
    });
  }

  return (
    <div className="flex flex-col gap-6">
      {error ? <Alert tone="danger">{error}</Alert> : null}

      <Card>
        <CardHeader
          title="Mes modèles"
          description="Vos demandes récurrentes. Écrivez une variable entre doubles accolades, par exemple {{mission}}."
          actions={
            canWrite && !form ? (
              <Button size="sm" onClick={() => setForm(BLANK)}>
                Nouveau modèle
              </Button>
            ) : null
          }
        />
        <CardBody className="flex flex-col gap-4">
          {form ? (
            <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <TextField
                  label="Titre"
                  value={form.title}
                  maxLength={120}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                />
                <Select
                  label="Catégorie"
                  value={form.category}
                  onChange={(e) =>
                    setForm({ ...form, category: e.target.value as TemplateCategory })
                  }
                >
                  {TEMPLATE_CATEGORIES.map((value) => (
                    <option key={value} value={value}>
                      {TEMPLATE_CATEGORY_LABELS[value]}
                    </option>
                  ))}
                </Select>
                <TextField
                  label="Raccourci"
                  value={form.shortcut}
                  maxLength={31}
                  hint="Facultatif. Tapez /raccourci dans un message pour l'utiliser."
                  onChange={(e) => setForm({ ...form, shortcut: e.target.value })}
                />
              </div>
              <Textarea
                label="Message"
                rows={5}
                value={form.body}
                maxLength={4000}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
              />
              <VariableChips body={form.body} />
              <div className="flex gap-2">
                <Button
                  type="submit"
                  loading={pending}
                  disabled={!form.title.trim() || !form.body.trim()}
                >
                  {form.id ? "Enregistrer" : "Créer le modèle"}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setForm(null)}>
                  Annuler
                </Button>
              </div>
            </form>
          ) : null}

          {items.length === 0 && !form ? (
            <EmptyState
              icon="communications"
              title="Aucun modèle personnel"
              description="Créez vos propres demandes types, ou dupliquez un modèle intégré pour l'adapter."
            />
          ) : (
            <ul className="flex flex-col gap-2" aria-label="Mes modèles">
              {items.map((template) => (
                <li
                  key={template.id}
                  className="flex flex-col gap-1 rounded-md border border-line p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">{template.title}</span>
                    <Badge tone="neutral">{TEMPLATE_CATEGORY_LABELS[template.category]}</Badge>
                    {template.shortcut ? (
                      <span className="font-mono text-xs text-subtle">/{template.shortcut}</span>
                    ) : null}
                    {canWrite ? (
                      <span className="ml-auto flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => edit(template)}>
                          Modifier
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => remove(template.id)}
                          aria-label={`Supprimer ${template.title}`}
                        >
                          Supprimer
                        </Button>
                      </span>
                    ) : null}
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-muted">{template.body}</p>
                  <VariableChips body={template.body} />
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Modèles intégrés"
          description="Fournis avec l'application. Dupliquez-en un pour le personnaliser."
        />
        <CardBody>
          <ul className="flex flex-col gap-2" aria-label="Modèles intégrés">
            {BUILTIN_MESSAGE_TEMPLATES.map((template) => (
              <li
                key={template.id}
                className="flex flex-col gap-1 rounded-md border border-line p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-ink">{template.title}</span>
                  <Badge tone="neutral">{TEMPLATE_CATEGORY_LABELS[template.category]}</Badge>
                  <span className="font-mono text-xs text-subtle">/{template.shortcut}</span>
                  {canWrite ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto"
                      onClick={() =>
                        setForm({
                          id: null,
                          title: `${template.title} (copie)`,
                          body: template.body,
                          category: template.category,
                          shortcut: "",
                        })
                      }
                    >
                      Dupliquer
                    </Button>
                  ) : null}
                </div>
                <p className="text-sm text-muted">{template.body}</p>
                <VariableChips body={template.body} />
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}
