"use server";

import {
  changePasswordSchema,
  preferencesPatchSchema,
  profileUpdateSchema,
  type ActiveSession,
  type Preferences,
  type Profile,
} from "@primeo/shared";
import { runAction, type ActionResult } from "@/services/api/action-result";
import { authErrorMessage } from "@/services/auth/messages";
import { toFieldErrors } from "@/services/auth/form-state";
import { createSupabaseServerClient } from "@/services/supabase/server";
import {
  fetchSessions,
  revokeOtherSessions,
  revokeSession,
  updatePreferences,
  updateProfile,
} from "./api";
import { refreshApp, writeThemeCookie } from "./effects";
import { createStatelessSupabaseClient } from "@/services/supabase/stateless";

const SAVE_ERROR = "Impossible d'enregistrer vos modifications. Réessayez dans un instant.";

/** Enregistre nom, téléphone et fonction. La validation reste faite par l'API (source de vérité). */
export async function saveProfileAction(input: unknown): Promise<ActionResult<Profile>> {
  const parsed = profileUpdateSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      message: "Certaines informations sont invalides.",
      fieldErrors: toFieldErrors(parsed.error.issues),
    };
  }
  const result = await runAction("profile", SAVE_ERROR, () => updateProfile(parsed.data));
  if (result.ok) refreshApp();
  return result;
}

/** Enregistre des préférences et recopie le thème dans un cookie lu dès le premier rendu. */
export async function savePreferencesAction(input: unknown): Promise<ActionResult<Preferences>> {
  const parsed = preferencesPatchSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      message: "Ces préférences sont invalides.",
      fieldErrors: toFieldErrors(parsed.error.issues),
    };
  }
  const result = await runAction("preferences", SAVE_ERROR, () => updatePreferences(parsed.data));
  if (result.ok) {
    await writeThemeCookie(result.data.theme);
    refreshApp();
  }
  return result;
}

export async function listSessionsAction(): Promise<ActionResult<ActiveSession[]>> {
  return runAction("sessions", "Impossible de charger vos sessions.", async () => {
    const list = await fetchSessions();
    return list.items;
  });
}

export async function revokeSessionAction(id: string): Promise<ActionResult<{ revoked: number }>> {
  return runAction("sessions", "Impossible de fermer cette session.", () => revokeSession(id));
}

export async function revokeOtherSessionsAction(): Promise<ActionResult<{ revoked: number }>> {
  return runAction("sessions", "Impossible de fermer les autres sessions.", () =>
    revokeOtherSessions(),
  );
}

/**
 * Changement de mot de passe :
 *  1. l'ancien mot de passe est vérifié avec un client SANS cookies (aucune session n'est créée ni
 *     remplacée) ;
 *  2. le nouveau est enregistré sur la session courante ;
 *  3. les autres sessions sont fermées (un appareil volé ne reste pas connecté).
 */
export async function changePasswordAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      message: "Vérifiez les champs signalés.",
      fieldErrors: toFieldErrors(parsed.error.issues),
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: userData } = await supabase.auth.getUser();
  const email = userData.user?.email;
  if (!email) {
    return { ok: false, message: "Votre session a expiré. Reconnectez-vous." };
  }

  const verifier = createStatelessSupabaseClient();
  const check = await verifier.auth.signInWithPassword({
    email,
    password: parsed.data.currentPassword,
  });
  if (check.error) {
    const wrong = check.error.code === "invalid_credentials";
    return {
      ok: false,
      message: wrong ? "Le mot de passe actuel est incorrect." : authErrorMessage(check.error),
      ...(wrong ? { fieldErrors: { currentPassword: "Mot de passe incorrect." } } : {}),
    };
  }
  // La session de vérification est jetable : on la ferme pour ne pas laisser de session fantôme.
  await verifier.auth.signOut();

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    return { ok: false, message: authErrorMessage(error) };
  }
  const { error: signOutError } = await supabase.auth.signOut({ scope: "others" });
  if (signOutError) {
    console.error(
      "[security] fermeture des autres sessions impossible après changement de mot de passe",
      {
        message: signOutError.message,
      },
    );
  }
  return { ok: true, data: null };
}
