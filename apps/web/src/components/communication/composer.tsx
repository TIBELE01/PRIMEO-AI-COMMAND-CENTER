"use client";

import type { StoredFile } from "@primeo/shared";
import { Alert, Button, cx } from "@primeo/ui";
import { useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatBytes } from "./message-parts";

export type UploadAction = (form: FormData) => Promise<ActionResult<StoredFile>>;

export interface Draft {
  text: string;
  attachmentIds: string[];
  /** Slugs des directeurs cités (« @slug ») qui participent à la salle. */
  mentions: string[];
}

const MAX_ATTACHMENTS = 5;

/** « @directeur-financier » dans le texte → slugs des participants, sans doublon, dans l'ordre. */
export function extractMentions(text: string, slugs: readonly string[]): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/@([a-z0-9][a-z0-9-]*)/g)) {
    const slug = match[1]!;
    if (slugs.includes(slug) && !found.includes(slug)) found.push(slug);
  }
  return found;
}

/**
 * Zone de saisie : Entrée envoie, Maj + Entrée passe à la ligne ; pièces jointes déposées dès leur
 * choix ; bouton « Arrêter » pendant une réponse ; directeurs citables par « @ » dans une salle.
 */
export function Composer({
  busy,
  disabled,
  placeholder,
  upload,
  onSend,
  onStop,
  mentionable = [],
}: {
  busy: boolean;
  disabled: boolean;
  placeholder: string;
  upload: UploadAction;
  onSend: (draft: Draft) => void;
  onStop: () => void;
  mentionable?: { slug: string; displayName: string }[];
}) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<{ id: string; name: string; size: number }[]>([]);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  async function addFiles(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.target.files ?? []);
    event.target.value = "";
    setError(null);
    const room = MAX_ATTACHMENTS - files.length;
    if (chosen.length > room) {
      setError(`${MAX_ATTACHMENTS} pièces jointes au plus par message.`);
    }
    for (const file of chosen.slice(0, Math.max(room, 0))) {
      setUploading((count) => count + 1);
      const form = new FormData();
      form.set("file", file, file.name);
      const result = await upload(form);
      setUploading((count) => count - 1);
      if (result.ok) {
        setFiles((current) => [
          ...current,
          { id: result.data.id, name: result.data.name, size: result.data.sizeBytes },
        ]);
      } else {
        setError(result.message);
      }
    }
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    const message = text.trim();
    if (!message || busy || disabled || uploading > 0) return;
    onSend({
      text: message,
      attachmentIds: files.map((file) => file.id),
      mentions: extractMentions(
        message,
        mentionable.map((target) => target.slug),
      ),
    });
    setText("");
    setFiles([]);
    setError(null);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  function mention(slug: string) {
    setText((current) => `${current}${current && !current.endsWith(" ") ? " " : ""}@${slug} `);
    area.current?.focus();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2" noValidate>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {mentionable.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <span>Citer :</span>
          {mentionable.map((target) => (
            <button
              key={target.slug}
              type="button"
              onClick={() => mention(target.slug)}
              className="rounded-full border border-line px-2 py-0.5 text-ink hover:bg-surface-muted"
            >
              @{target.slug}
            </button>
          ))}
        </div>
      ) : null}
      {files.length > 0 || uploading > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label="Pièces jointes du message">
          {files.map((file) => (
            <li
              key={file.id}
              className="inline-flex items-center gap-2 rounded-md border border-line bg-surface px-2 py-1 text-xs"
            >
              📎 {file.name} <span className="text-subtle">{formatBytes(file.size)}</span>
              <button
                type="button"
                aria-label={`Retirer ${file.name}`}
                onClick={() => setFiles((current) => current.filter((item) => item.id !== file.id))}
                className="text-muted hover:text-ink"
              >
                ×
              </button>
            </li>
          ))}
          {uploading > 0 ? (
            <li className="text-xs text-muted" role="status">
              Dépôt en cours…
            </li>
          ) : null}
        </ul>
      ) : null}
      <div
        className={cx(
          "flex items-end gap-2 rounded-lg border border-line bg-surface p-2 focus-within:border-brand",
          disabled && "opacity-60",
        )}
      >
        <input
          ref={input}
          type="file"
          multiple
          hidden
          aria-label="Joindre des fichiers"
          onChange={addFiles}
          disabled={disabled || files.length >= MAX_ATTACHMENTS}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Joindre un fichier"
          disabled={disabled || files.length >= MAX_ATTACHMENTS}
          onClick={() => input.current?.click()}
        >
          📎
        </Button>
        <textarea
          ref={area}
          aria-label="Votre message"
          rows={2}
          value={text}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          className="max-h-48 min-h-10 flex-1 resize-y bg-transparent px-1 py-1.5 text-sm text-ink outline-none placeholder:text-subtle"
        />
        {busy ? (
          <Button type="button" variant="secondary" onClick={onStop}>
            Arrêter
          </Button>
        ) : (
          <Button type="submit" disabled={disabled || text.trim() === "" || uploading > 0}>
            Envoyer
          </Button>
        )}
      </div>
      <p className="text-xs text-subtle">
        Entrée pour envoyer · Maj + Entrée pour aller à la ligne.
      </p>
    </form>
  );
}
