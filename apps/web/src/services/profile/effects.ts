import "server-only";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { THEME_COOKIE } from "./theme";

/** Mémorise le thème dans un cookie lisible dès le premier rendu (valable un an). */
export async function writeThemeCookie(theme: string): Promise<void> {
  (await cookies()).set(THEME_COOKIE, theme, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    httpOnly: false,
  });
}

/** Rafraîchit l'espace authentifié (menu, thème, préférences) après une modification. */
export function refreshApp(): void {
  revalidatePath("/", "layout");
}
