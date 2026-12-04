import { z } from "zod";

export const FILE_CATEGORIES = ["report", "mission_attachment", "agent_document", "other"] as const;
export const fileCategorySchema = z.enum(FILE_CATEGORIES);
export type FileCategory = z.infer<typeof fileCategorySchema>;
export const FILE_CATEGORY_LABELS: Record<FileCategory, string> = {
  report: "Rapports",
  mission_attachment: "Pièces jointes de missions",
  agent_document: "Documents d'agents",
  other: "Autres",
};

export const MAX_FILE_SIZE_BYTES = 26_214_400; // 25 Mo, identique à la limite du bucket.

export const FILE_LINK_ENTITIES = ["report", "mission", "agent", "approval_request"] as const;
export const fileLinkEntitySchema = z.enum(FILE_LINK_ENTITIES);

export const fileLinkSchema = z.object({
  id: z.uuid(),
  entityType: fileLinkEntitySchema,
  entityId: z.uuid(),
});
export type FileLink = z.infer<typeof fileLinkSchema>;

export const storedFileSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number().int(),
    sha256: z.string(),
    category: fileCategorySchema,
    description: z.string().nullable(),
    uploadedBy: z.uuid().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
    links: z.array(fileLinkSchema),
  })
  .meta({ id: "StoredFile" });
export type StoredFile = z.infer<typeof storedFileSchema>;
export const storedFileListSchema = z.object({ items: z.array(storedFileSchema) });

export const fileListQuerySchema = z.object({
  category: fileCategorySchema.optional(),
  entityType: fileLinkEntitySchema.optional(),
  entityId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const fileUpdateSchema = z
  .strictObject({
    category: fileCategorySchema.optional(),
    description: z.string().trim().max(500).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { error: "Aucune modification fournie." });

export const fileLinkInputSchema = z.strictObject({
  entityType: fileLinkEntitySchema,
  entityId: z.uuid(),
});

export const fileDownloadSchema = z.object({
  url: z.url(),
  expiresInSeconds: z.number().int(),
  name: z.string(),
});

/** Nom de fichier sûr : sans chemin, sans caractères de contrôle, longueur bornée. */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .replace(/^\.+/, "")
    .trim();
  const name = cleaned.length > 0 ? cleaned : "fichier";
  if (name.length <= 120) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot, dot + 11) : "";
  return name.slice(0, 120 - ext.length) + ext;
}

/** Détecte le type réel d'après les premiers octets ; null si inconnu (texte, CSV…). */
export function sniffMimeType(bytes: Uint8Array): string | null {
  const startsWith = (...sig: number[]) => sig.every((byte, i) => bytes[i] === byte);
  if (startsWith(0x25, 0x50, 0x44, 0x46)) return "application/pdf";
  if (startsWith(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (startsWith(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (startsWith(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (startsWith(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45)
    return "image/webp";
  if (startsWith(0x50, 0x4b, 0x03, 0x04)) return "application/zip"; // zip et formats Office
  if (startsWith(0xd0, 0xcf, 0x11, 0xe0)) return "application/x-ole"; // anciens formats Office
  return null;
}

const OFFICE_TYPES = [
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];
const TEXT_TYPES = ["text/plain", "text/csv", "text/markdown", "application/json"];
const BINARY_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"];
/** Types acceptés : identique à la liste du bucket (la base reste la dernière barrière). */
export const ALLOWED_MIME_TYPES = [...BINARY_TYPES, ...TEXT_TYPES, ...OFFICE_TYPES];

/**
 * Type retenu pour un dépôt : le type déclaré doit être autorisé ET cohérent avec le contenu
 * (signature des premiers octets). Renvoie null si le fichier doit être refusé.
 */
export function resolveMimeType(declared: string, bytes: Uint8Array): string | null {
  const type = declared.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!ALLOWED_MIME_TYPES.includes(type)) return null;
  const sniffed = sniffMimeType(bytes);
  if (BINARY_TYPES.includes(type)) return sniffed === type ? type : null;
  if (OFFICE_TYPES.includes(type)) return sniffed === "application/zip" ? type : null;
  // Types texte : aucun octet nul, et pas de signature binaire connue.
  if (sniffed !== null) return null;
  return bytes.subarray(0, 8192).includes(0) ? null : type;
}
