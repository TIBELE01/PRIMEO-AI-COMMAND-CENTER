import "server-only";

import { createSupabaseServerClient } from "@/services/supabase/server";

/**
 * Jeton d'accès de la session courante, à transmettre à l'API (qui le revérifie : signature,
 * émetteur, expiration). Null si aucune session.
 */
export async function getAccessToken(): Promise<string | null> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
