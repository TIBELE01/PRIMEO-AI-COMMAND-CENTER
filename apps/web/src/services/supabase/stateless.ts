import "server-only";

import { createClient } from "@supabase/supabase-js";
import { supabasePublicConfig } from "@/utils/env";

/**
 * Client Supabase SANS session : rien n'est lu dans les cookies ni mémorisé. Sert à vérifier un
 * mot de passe sans toucher à la session de la personne connectée.
 */
export function createStatelessSupabaseClient() {
  const { url, publishableKey } = supabasePublicConfig();
  return createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
