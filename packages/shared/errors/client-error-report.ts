import { z } from "zod";

/** Origine d'une erreur dans le système. */
export const ERROR_SOURCES = ["api", "workers", "web-server", "web-client"] as const;
export type ErrorSource = (typeof ERROR_SOURCES)[number];

export const ERROR_SEVERITIES = ["error", "fatal"] as const;
export type ErrorSeverity = (typeof ERROR_SEVERITIES)[number];

/**
 * Rapport d'erreur envoyé par le navigateur. Tout est borné : le point d'entrée est public
 * (une erreur peut survenir avant la connexion), il ne doit pas devenir un moyen de saturer la base.
 */
export const clientErrorReportSchema = z.strictObject({
  name: z.string().max(100),
  message: z.string().max(1000),
  stack: z.string().max(6000).optional(),
  /** Où l'erreur a été attrapée : exception globale, promesse rejetée ou limite d'erreur React. */
  kind: z.enum(["window-error", "unhandled-rejection", "error-boundary"]),
  /** Chemin de la page (sans paramètre d'URL, qui peuvent contenir des jetons). */
  route: z.string().max(300).startsWith("/").optional(),
  /** Référence Next.js (`digest`) reliant l'erreur aux journaux du serveur. */
  digest: z.string().max(100).optional(),
});
export type ClientErrorReport = z.infer<typeof clientErrorReportSchema>;

export const MAX_CLIENT_ERROR_BODY_BYTES = 16 * 1024;
