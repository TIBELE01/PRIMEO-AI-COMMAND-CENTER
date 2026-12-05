/**
 * Amorçage des 7 directions : `pnpm seed:directors`.
 *
 * Se connecte comme le PDG (SEED_EMAIL / SEED_PASSWORD) avec la clé publique, puis crée le directeur
 * IA de chaque direction qui n'en a pas. Idempotent. Aucune clé de service n'est utilisée : la base
 * applique les mêmes droits (RLS) que pour l'interface.
 */
import { fileURLToPath } from "node:url";
import { bootstrapDirectors } from "@primeo/agent-system";
import { createAgentStore, createUserClient } from "@primeo/integrations/supabase";
import { loadEnvFile } from "@primeo/shared/node";
import { parseApiEnv } from "../config/env";
import { bootstrapPortsOf } from "../modules/agents/bootstrap-ports";

loadEnvFile(fileURLToPath(new URL("../../../../.env", import.meta.url)));

const email = process.env.SEED_EMAIL;
const password = process.env.SEED_PASSWORD;
if (!email || !password) {
  console.error("SEED_EMAIL et SEED_PASSWORD (compte du PDG) sont requis.");
  process.exit(1);
}

const env = parseApiEnv();
const response = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: "POST",
  headers: { "content-type": "application/json", apikey: env.SUPABASE_PUBLISHABLE_KEY },
  body: JSON.stringify({ email, password }),
});
if (!response.ok) {
  console.error(`Connexion refusée (${response.status}). Vérifiez SEED_EMAIL et SEED_PASSWORD.`);
  process.exit(1);
}
const session = (await response.json()) as { access_token?: string; user?: { id?: string } };
if (!session.access_token || !session.user?.id) {
  console.error("Réponse d'authentification inattendue.");
  process.exit(1);
}

const client = createUserClient({
  url: env.SUPABASE_URL,
  publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
  accessToken: session.access_token,
});
const report = await bootstrapDirectors(
  bootstrapPortsOf(createAgentStore(client, session.user.id)),
);

for (const item of report.created)
  process.stdout.write(`+ ${item.displayName} (${item.department})\n`);
for (const item of report.skipped) process.stdout.write(`= ${item.slug} : ${item.reason}\n`);
for (const item of report.failed) console.error(`! ${item.slug} : ${item.reason}`);
process.stdout.write(
  `${report.created.length} créé(s), ${report.skipped.length} déjà présent(s), ${report.failed.length} échec(s).\n`,
);
process.exit(report.failed.length > 0 ? 1 : 0);
