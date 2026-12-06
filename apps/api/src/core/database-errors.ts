import type { DatabaseError } from "@primeo/integrations/supabase";
import { AppError } from "@primeo/shared";

/** Message technique de Postgres/PostgREST/Storage : jamais montré à l'utilisateur. */
const TECHNICAL =
  /violates|relation "|constraint|duplicate key|row-level security|syntax|column|schema|jwt/i;

/**
 * Traduit une erreur de la base en `AppError`. Les messages levés par NOS fonctions SQL
 * (français, volontairement lisibles : « Vous ne pouvez pas modifier votre propre rôle. »)
 * sont repris ; tout message technique est remplacé par le message standard du code.
 */
export function fromDatabaseError(error: DatabaseError): AppError {
  const curated = TECHNICAL.test(error.message) ? undefined : error.message;
  const options = (userMessage: string | undefined) => ({
    cause: error,
    ...(userMessage ? { userMessage } : {}),
  });
  switch (error.code) {
    case "42501":
      return new AppError("forbidden", "Refusé par la base (droits).", options(curated));
    case "P0002":
      return new AppError("not_found", "Introuvable (base).", options(curated));
    case "P0429":
      // Quota dépassé (P68) : message français voulu par la base.
      return new AppError("rate_limited", "Quota dépassé (base).", options(curated));
    case "23505":
      return new AppError("conflict", "Doublon (base).", options(curated));
    case "55000":
      return new AppError("conflict", "État incompatible (base).", options(curated));
    case "23503":
      return new AppError("conflict", "Référence invalide (base).", options(curated));
    case "23514":
    case "22P02":
    case "22023":
      return new AppError("validation_error", "Valeur refusée par la base.", options(curated));
    default:
      return storageError(error);
  }
}

/** Les erreurs de Storage n'ont pas de code SQLSTATE : on se fie à leur message. */
function storageError(error: DatabaseError): AppError {
  const message = error.message.toLowerCase();
  if (message.includes("row-level security") || message.includes("unauthorized")) {
    return new AppError("forbidden", "Refusé par le stockage.", { cause: error });
  }
  if (message.includes("maximum allowed size") || message.includes("too large")) {
    return new AppError("payload_too_large", "Fichier trop volumineux.", { cause: error });
  }
  if (message.includes("mime type")) {
    return new AppError("validation_error", "Type de fichier refusé.", {
      cause: error,
      userMessage: "Ce type de fichier n'est pas accepté.",
    });
  }
  if (message.includes("already exists") || message.includes("duplicate")) {
    return new AppError("conflict", "Objet déjà présent.", { cause: error });
  }
  // Panne ou défaut inattendu : rapporté (5xx), message standard côté client.
  return new AppError("dependency_unavailable", "Erreur de la base de données.", { cause: error });
}
