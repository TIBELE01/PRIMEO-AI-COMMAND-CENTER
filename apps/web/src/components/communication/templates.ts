import {
  BUILTIN_MESSAGE_TEMPLATES,
  type MessageTemplate,
  type TemplateCategory,
} from "@primeo/shared";

/** Modèle proposé à la saisie : intégré à l'application ou personnel. */
export interface TemplateItem {
  id: string;
  title: string;
  category: TemplateCategory;
  shortcut: string | null;
  body: string;
  builtin: boolean;
}

/** Modèles intégrés puis modèles personnels. Un raccourci personnel l'emporte sur un intégré. */
export function allTemplates(personal: readonly MessageTemplate[]): TemplateItem[] {
  const own = new Set(personal.map((template) => template.shortcut).filter(Boolean));
  return [
    ...personal.map((template) => ({
      id: template.id,
      title: template.title,
      category: template.category,
      shortcut: template.shortcut,
      body: template.body,
      builtin: false,
    })),
    ...BUILTIN_MESSAGE_TEMPLATES.filter((template) => !own.has(template.shortcut)).map(
      (template) => ({ ...template, builtin: true }),
    ),
  ];
}

/** Saisie « /hebdo » : modèles dont le raccourci commence par ce qui est tapé (la saisie seule). */
export function matchShortcut(text: string, templates: readonly TemplateItem[]): TemplateItem[] {
  const match = /^\/([a-z0-9-]*)$/.exec(text.trim());
  if (!match) return [];
  const typed = match[1] ?? "";
  return templates.filter((template) => template.shortcut?.startsWith(typed));
}
