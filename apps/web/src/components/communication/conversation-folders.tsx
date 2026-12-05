"use client";

import {
  FOLDER_COLOR_LABELS,
  FOLDER_COLORS,
  type ConversationFolder,
  type FolderColor,
  type FolderCreate,
  type FolderUpdate,
} from "@primeo/shared";
import { Button, cx, Select, TextField } from "@primeo/ui";
import { useState, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface FolderActions {
  create(input: FolderCreate): Promise<ActionResult<ConversationFolder>>;
  update(id: string, change: FolderUpdate): Promise<ActionResult<ConversationFolder>>;
  remove(id: string): Promise<ActionResult<null>>;
}

export const FOLDER_DOT: Record<FolderColor, string> = {
  blue: "bg-brand",
  green: "bg-success",
  amber: "bg-warning",
  red: "bg-danger",
  violet: "bg-accent",
  slate: "bg-subtle",
};

/**
 * Dossiers thématiques (Finance Q1, Recrutement, Lancement produit…) : filtre en un clic,
 * création, renommage, couleur et suppression (les conversations ne sont jamais supprimées).
 */
export function FolderBar({
  folders,
  selected,
  onSelect,
  actions,
  onChange,
  canWrite,
}: {
  folders: ConversationFolder[];
  /** `""` : toutes les conversations. */
  selected: string;
  onSelect: (folderId: string) => void;
  actions: FolderActions;
  onChange: (folders: ConversationFolder[]) => void;
  canWrite: boolean;
}) {
  const [mode, setMode] = useState<"idle" | "create" | "edit">("idle");
  const [name, setName] = useState("");
  const [color, setColor] = useState<FolderColor>("blue");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = folders.find((folder) => folder.id === selected) ?? null;

  function open(next: "create" | "edit") {
    setError(null);
    setMode(next);
    setName(next === "edit" && current ? current.name : "");
    setColor(next === "edit" && current ? current.color : "blue");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    if (mode === "create") {
      const result = await actions.create({ name: name.trim(), color });
      if (!result.ok) setError(result.message);
      else {
        onChange([...folders, result.data]);
        onSelect(result.data.id);
        setMode("idle");
      }
    } else if (current) {
      const result = await actions.update(current.id, { name: name.trim(), color });
      if (!result.ok) setError(result.message);
      else {
        onChange(
          folders.map((folder) =>
            folder.id === current.id
              ? { ...result.data, conversationCount: folder.conversationCount }
              : folder,
          ),
        );
        setMode("idle");
      }
    }
    setBusy(false);
  }

  async function remove() {
    if (!current) return;
    setBusy(true);
    const result = await actions.remove(current.id);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    onChange(folders.filter((folder) => folder.id !== current.id));
    onSelect("");
    setMode("idle");
  }

  const chip = (active: boolean) =>
    cx(
      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm",
      active
        ? "border-brand bg-brand-soft text-ink"
        : "border-line text-muted hover:bg-surface-muted",
    );

  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Dossiers">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={chip(selected === "")}
          aria-pressed={selected === ""}
          onClick={() => onSelect("")}
        >
          Toutes
        </button>
        {folders.map((folder) => (
          <button
            key={folder.id}
            type="button"
            className={chip(selected === folder.id)}
            aria-pressed={selected === folder.id}
            onClick={() => onSelect(folder.id)}
          >
            <span className={cx("h-2 w-2 rounded-full", FOLDER_DOT[folder.color])} aria-hidden />
            {folder.name}
            <span className="text-xs text-subtle">{folder.conversationCount}</span>
          </button>
        ))}
        {canWrite && mode === "idle" ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => open("create")}>
              Nouveau dossier
            </Button>
            {current ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => open("edit")}>
                  Modifier le dossier
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void remove()} loading={busy}>
                  Supprimer le dossier
                </Button>
              </>
            ) : null}
          </>
        ) : null}
      </div>
      {mode !== "idle" ? (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2" noValidate>
          <TextField
            label="Nom du dossier"
            value={name}
            maxLength={80}
            placeholder="Finance Q1, Recrutement…"
            onChange={(event) => setName(event.target.value)}
          />
          <Select
            label="Couleur"
            value={color}
            onChange={(event) => setColor(event.target.value as FolderColor)}
          >
            {FOLDER_COLORS.map((value) => (
              <option key={value} value={value}>
                {FOLDER_COLOR_LABELS[value]}
              </option>
            ))}
          </Select>
          <Button type="submit" loading={busy} disabled={!name.trim()}>
            {mode === "create" ? "Créer" : "Enregistrer"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setMode("idle")}>
            Annuler
          </Button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
