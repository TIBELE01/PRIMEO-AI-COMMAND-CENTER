"use client";

import {
  FILE_CATEGORIES,
  FILE_CATEGORY_LABELS,
  MAX_FILE_SIZE_BYTES,
  type FileCategory,
  type StoredFile,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  CardBody,
  EmptyState,
  Select,
  TextField,
  useToast,
} from "@primeo/ui";
import { useRef, useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate } from "@/utils/relative-time";

export interface FilesActions {
  upload: (form: FormData) => Promise<ActionResult<StoredFile>>;
  remove: (id: string) => Promise<ActionResult<unknown>>;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(".", ",")} Ko`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} Mo`;
}

export interface FilesPanelProps {
  initialFiles: StoredFile[];
  canUpload: boolean;
  canDelete: boolean;
  uploadsEnabled: boolean;
  timeZone?: string;
  actions: FilesActions;
}

/** Dépôt, liste filtrable par catégorie, téléchargement (lien signé) et suppression. */
export function FilesPanel({
  initialFiles,
  canUpload,
  canDelete,
  uploadsEnabled,
  timeZone,
  actions,
}: FilesPanelProps) {
  const { toast } = useToast();
  const [files, setFiles] = useState(initialFiles);
  const [filter, setFilter] = useState<FileCategory | "all">("all");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const visible = filter === "all" ? files : files.filter((file) => file.category === filter);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("file");
    if (file instanceof File && file.size > MAX_FILE_SIZE_BYTES) {
      setError("Ce fichier dépasse 25 Mo.");
      setFieldErrors({ file: "25 Mo maximum." });
      return;
    }
    startTransition(async () => {
      const result = await actions.upload(data);
      if (result.ok) {
        setError(null);
        setFieldErrors({});
        setFiles((current) => [result.data, ...current]);
        formRef.current?.reset();
        toast({ title: "Fichier déposé", tone: "success" });
      } else {
        setError(result.message);
        setFieldErrors(result.fieldErrors ?? {});
      }
    });
  }

  async function remove(file: StoredFile) {
    const result = await actions.remove(file.id);
    if (result.ok) {
      setFiles((current) => current.filter((item) => item.id !== file.id));
      toast({ title: "Fichier supprimé", tone: "success" });
    } else {
      setError(result.message);
    }
  }

  return (
    <CardBody>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {canUpload ? (
        uploadsEnabled ? (
          <form
            ref={formRef}
            onSubmit={onSubmit}
            noValidate
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          >
            <TextField
              label="Fichier"
              name="file"
              type="file"
              required
              hint="25 Mo maximum. PDF, images, texte, CSV, Markdown, JSON, documents Office."
              error={fieldErrors.file}
            />
            <Select
              label="Catégorie"
              name="category"
              defaultValue="other"
              error={fieldErrors.category}
            >
              {FILE_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {FILE_CATEGORY_LABELS[category]}
                </option>
              ))}
            </Select>
            <div className="sm:col-span-2">
              <TextField label="Description (facultatif)" name="description" maxLength={500} />
            </div>
            <div>
              <Button type="submit" loading={pending}>
                Déposer
              </Button>
            </div>
          </form>
        ) : (
          <Alert tone="warning">Le dépôt de fichiers est désactivé dans la configuration.</Alert>
        )
      ) : null}

      <Select
        label="Catégorie affichée"
        value={filter}
        onChange={(event) => setFilter(event.target.value as FileCategory | "all")}
      >
        <option value="all">Toutes les catégories</option>
        {FILE_CATEGORIES.map((category) => (
          <option key={category} value={category}>
            {FILE_CATEGORY_LABELS[category]}
          </option>
        ))}
      </Select>

      {visible.length === 0 ? (
        <EmptyState title="Aucun fichier" description="Les fichiers déposés apparaîtront ici." />
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {visible.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium text-ink">{file.name}</span>
                <span className="text-xs text-subtle">
                  {formatSize(file.sizeBytes)} · {formatFullDate(file.createdAt, timeZone)}
                  {file.description ? ` · ${file.description}` : ""}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Badge>{FILE_CATEGORY_LABELS[file.category]}</Badge>
                {file.links.length > 0 ? (
                  <Badge tone="brand">{file.links.length} lien(s)</Badge>
                ) : null}
                <a
                  href={`/files/${file.id}/download`}
                  className="text-sm font-medium text-brand-ink underline-offset-2 hover:underline"
                  aria-label={`Télécharger ${file.name}`}
                >
                  Télécharger
                </a>
                {canDelete ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void remove(file)}
                    aria-label={`Supprimer ${file.name}`}
                  >
                    Supprimer
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </CardBody>
  );
}
