"use client";

import { fillTemplate, TEMPLATE_CATEGORY_LABELS, templateVariables } from "@primeo/shared";
import { Badge, Button, Modal, TextField } from "@primeo/ui";
import { useState } from "react";
import type { TemplateItem } from "./templates";

/**
 * Choix d'un modèle de message, puis saisie de ses variables (`{{nom}}`) avant insertion.
 * `preselected` ouvre directement le formulaire de variables (raccourci « /hebdo »).
 */
export function TemplatePicker({
  open,
  onClose,
  templates,
  preselected,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  templates: TemplateItem[];
  preselected?: TemplateItem | null;
  onInsert: (text: string) => void;
}) {
  const [chosen, setChosen] = useState<TemplateItem | null>(preselected ?? null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState("");

  const variables = chosen ? templateVariables(chosen.body) : [];
  const shown = templates.filter((template) =>
    `${template.title} ${template.shortcut ?? ""}`
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );

  function pick(template: TemplateItem) {
    if (templateVariables(template.body).length === 0) {
      onInsert(template.body);
      return;
    }
    setValues({});
    setChosen(template);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={chosen ? chosen.title : "Modèles de messages"}
      description={
        chosen
          ? "Renseignez les variables ; celles laissées vides restent à compléter dans le message."
          : "Choisissez une demande type : elle s'insère dans votre message, que vous pouvez ajuster."
      }
      footer={
        chosen ? (
          <>
            <Button variant="secondary" onClick={() => setChosen(null)}>
              Retour
            </Button>
            <Button onClick={() => onInsert(fillTemplate(chosen.body, values))}>Insérer</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Fermer
          </Button>
        )
      }
    >
      {chosen ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            onInsert(fillTemplate(chosen.body, values));
          }}
        >
          {variables.map((name) => (
            <TextField
              key={name}
              label={name.charAt(0).toUpperCase() + name.slice(1)}
              value={values[name] ?? ""}
              onChange={(event) =>
                setValues((current) => ({ ...current, [name]: event.target.value }))
              }
            />
          ))}
          <p className="rounded-md bg-surface-muted p-2 text-xs text-muted" aria-label="Aperçu">
            {fillTemplate(chosen.body, values)}
          </p>
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          <TextField
            label="Filtrer"
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Rapport, mission, analyse…"
          />
          <ul className="flex flex-col gap-2" aria-label="Modèles">
            {shown.map((template) => (
              <li key={template.id}>
                <button
                  type="button"
                  onClick={() => pick(template)}
                  className="flex w-full flex-col gap-1 rounded-md border border-line p-3 text-left hover:bg-surface-muted focus-visible:bg-surface-muted"
                >
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                    {template.title}
                    <Badge tone="neutral">{TEMPLATE_CATEGORY_LABELS[template.category]}</Badge>
                    {template.shortcut ? (
                      <span className="font-mono text-xs text-subtle">/{template.shortcut}</span>
                    ) : null}
                  </span>
                  <span className="line-clamp-2 text-xs text-muted">{template.body}</span>
                </button>
              </li>
            ))}
            {shown.length === 0 ? (
              <li className="text-sm text-muted">Aucun modèle ne correspond.</li>
            ) : null}
          </ul>
        </div>
      )}
    </Modal>
  );
}
