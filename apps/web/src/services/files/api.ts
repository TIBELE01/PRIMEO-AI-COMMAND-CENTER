import "server-only";

import {
  fileDownloadSchema,
  storedFileListSchema,
  storedFileSchema,
  type FileCategory,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

export const fetchFiles = (category?: FileCategory) =>
  callApi("/files", { schema: storedFileListSchema, query: { category } });

export const uploadFile = (form: FormData) =>
  callApi("/files", { schema: storedFileSchema, method: "POST", form, timeoutMs: 60_000 });

export const deleteFile = (id: string) =>
  callApi(`/files/${id}`, { schema: z.object({ deleted: z.literal(true) }), method: "DELETE" });

export const fetchDownload = (id: string) =>
  callApi(`/files/${id}/download`, { schema: fileDownloadSchema });
