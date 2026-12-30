import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { OpenCodeAutomationInfo, OpenCodeMcpServer } from "./opencode-client";

/**
 * Lecture seule de l'espace de travail primeo-ai-team et écriture gouvernée des décisions
 * du fondateur. Seul dossier d'écriture autorisé : workspace/90-partage/decisions/*.md
 * (jamais workspace/99-validations/decisions/, jamais de JSON).
 */

export const DECISIONS_RELATIVE_DIR = join("workspace", "90-partage", "decisions");
const DECISIONS_DIR_SEGMENTS = ["workspace", "90-partage", "decisions"] as const;
const DECISION_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,160}\.md$/;
const MAX_DECISION_BYTES = 200_000;

export type TeamAgentRole = "dg" | "direction" | "operationnel";

export interface ConnectorAgentInput {
  opencodeId: string;
  name: string;
  displayName: string;
  description: string | null;
  role: TeamAgentRole;
  direction: string | null;
  mode: string | null;
  modelProvider: string | null;
  modelName: string | null;
  color: string | null;
  sortOrder: number;
  isPrimary: boolean;
  metadata: Record<string, unknown>;
}

export interface ConnectorRequestInput {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  priority: string | null;
  sourceFile: string | null;
  metadata: Record<string, unknown>;
}

export interface WorkspaceSnapshot {
  generatedAt: string | null;
  missions: Array<{ id: string; title: string; status: string | null; updatedAt: string | null }>;
  reports: {
    count: number;
    recent: Array<{ title: string; path: string | null; updatedAt: string | null }>;
  };
  syntheses: { count: number; items: string[] };
  journal: { lines: number; lastEntryAt: string | null };
  automations: Array<{ id: string; name: string | null; status: string | null }>;
  mcp: Array<{ name: string; status: string | null }>;
  decisions: { count: number; latest: string | null };
}

export interface WorkspaceScan {
  snapshot: WorkspaceSnapshot;
  requests: ConnectorRequestInput[];
}

// ----------------------------------------------------------------------------- Agents
const TEAM_AGENT_PATTERN = /^(dg-ia|direction\/[a-z0-9-]+|operationnel\/[a-z0-9-]+)$/;

/** Les 26 agents PRIMEO : DG IA, 7 directions et 18 agents opérationnels (hors outils internes). */
export function isTeamAgentId(id: string): boolean {
  return TEAM_AGENT_PATTERN.test(id) && id !== "fondateur";
}

/** Rattachement hiérarchique réel des agents opérationnels (issu de leurs profils OpenCode). */
export const DIRECTION_OF_OPERATIONAL: Record<string, string> = {
  "admin-systeme": "cto",
  developpeur: "cto",
  testeur: "cto",
  "agent-reclamations": "service-client",
  "agent-support": "service-client",
  "analyste-concurrence": "strategie",
  "analyste-marche": "strategie",
  "analyste-financier": "daf",
  comptable: "daf",
  "juriste-fiscaliste": "daf",
  "analyste-marketing": "marketing",
  "community-manager": "marketing",
  "graphiste-motion-designer": "marketing",
  "specialiste-publicite": "marketing",
  "analyste-rh": "rh",
  "assistant-recrutement": "rh",
  "charge-clientele": "commercial",
  prospecteur: "commercial",
};

export function roleOfAgentId(id: string): TeamAgentRole {
  if (id === "dg-ia") return "dg";
  if (id.startsWith("direction/")) return "direction";
  return "operationnel";
}

function displayNameForAgent(input: {
  id: string;
  name: string;
  description?: string | undefined;
}): string {
  if (input.id === "dg-ia") return "DG IA";
  const description = input.description?.trim() ?? "";
  if (description) {
    const firstChunk = description.split(/\s+[—–-]\s+/)[0]?.trim();
    if (firstChunk && firstChunk.length >= 3 && firstChunk.length <= 90) return firstChunk;
  }
  return input.name;
}

export function mapOpenCodeAgents(
  agents: Array<{
    id: string;
    name: string;
    description?: string | undefined;
    mode?: string | undefined;
    hidden?: boolean | undefined;
    color?: string | undefined;
    model?: { id?: string | undefined; providerID?: string | undefined } | undefined;
  }>,
): ConnectorAgentInput[] {
  const team = agents
    .filter((agent) => !agent.hidden && isTeamAgentId(agent.id))
    .sort((a, b) => {
      const ra = roleOfAgentId(a.id);
      const rb = roleOfAgentId(b.id);
      const weight = (role: TeamAgentRole) => (role === "dg" ? 0 : role === "direction" ? 1 : 2);
      const diff = weight(ra) - weight(rb);
      if (diff !== 0) return diff;
      return a.id.localeCompare(b.id);
    });
  return team.map((agent, index) => {
    const role = roleOfAgentId(agent.id);
    const direction =
      role === "direction"
        ? agent.id.slice("direction/".length)
        : role === "operationnel"
          ? (DIRECTION_OF_OPERATIONAL[agent.id.slice("operationnel/".length)] ?? null)
          : null;
    return {
      opencodeId: agent.id,
      name: agent.name,
      displayName: displayNameForAgent(agent),
      description: agent.description ?? null,
      role,
      direction,
      mode: agent.mode ?? null,
      modelProvider: agent.model?.providerID ?? null,
      modelName: agent.model?.id ?? null,
      color: agent.color ?? null,
      sortOrder: index,
      isPrimary: role === "dg",
      metadata: {
        ...(direction ? { department: direction, supervisor: `direction/${direction}` } : {}),
        availability: "subagent",
      },
    };
  });
}

// ----------------------------------------------------------------------------- Utilitaires
async function fileStat(path: string): Promise<{ mtime: Date; size: number } | null> {
  try {
    const info = await stat(path);
    return { mtime: info.mtime, size: info.size };
  } catch {
    return null;
  }
}

async function readTextOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

async function listDir(
  path: string,
): Promise<Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>> {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function walkFiles(
  root: string,
  accept: (relativePath: string, absolutePath: string) => boolean,
  options: { maxDepth?: number; skipDirs?: Set<string> } = {},
): Promise<string[]> {
  const maxDepth = options.maxDepth ?? 6;
  const skipDirs = options.skipDirs ?? new Set([".git", "node_modules"]);
  const results: string[] = [];
  async function visit(dir: string, depth: number): Promise<void> {
    if (depth > maxDepth) return;
    const entries = await listDir(dir);
    for (const entry of entries) {
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        await visit(absolute, depth + 1);
      } else if (entry.isFile()) {
        const rel = relative(root, absolute).split(sep).join("/");
        if (accept(rel, absolute)) results.push(absolute);
      }
    }
  }
  await visit(root, 0);
  return results;
}

function firstHeading(content: string, fallback: string): string {
  const match = /^#\s+(.+)$/m.exec(content);
  return match?.[1]?.trim() || fallback;
}

// ----------------------------------------------------------------------------- Demandes de validation
export function parseDemandeFile(fileName: string, content: string): ConnectorRequestInput {
  const id = fileName.replace(/\.md$/i, "");
  const heading = firstHeading(content, id);
  const niveau = /\*{0,2}Niveau\*{0,2}\s*:\s*(N[012])/i.exec(content)?.[1]?.toUpperCase() ?? null;
  const demandeur = /\*{0,2}Demandeur\*{0,2}\s*:\s*(.+)/i.exec(content)?.[1]?.trim() ?? null;
  const mission = /\*{0,2}Mission\*{0,2}\s*:\s*(.+)/i.exec(content)?.[1]?.trim() ?? null;
  const date = /\*{0,2}Date\*{0,2}\s*:\s*(.+)/i.exec(content)?.[1]?.trim() ?? null;
  return {
    id,
    title: heading,
    description: content.slice(0, 50_000),
    category: "validation",
    priority: niveau,
    sourceFile: `workspace/99-validations/demandes/${fileName}`,
    metadata: { source: "validation", demandeur, niveau, mission, date },
  };
}

function requestFromFounderTask(
  task: Record<string, unknown>,
  sourceFile: string,
  origin: "tache-fondateur" | "plan",
): ConnectorRequestInput {
  const idRaw =
    typeof task.id === "string" && task.id.trim().length > 0
      ? task.id.trim()
      : `fond_${createHash("sha1").update(JSON.stringify(task)).digest("hex").slice(0, 16)}`;
  const title =
    typeof task.titre === "string" && task.titre.trim()
      ? task.titre.trim()
      : typeof task.title === "string" && task.title.trim()
        ? task.title.trim()
        : `Tâche du fondateur ${idRaw}`;
  const actions = Array.isArray(task.actions)
    ? task.actions.filter((action): action is string => typeof action === "string")
    : [];
  const details =
    task.details && typeof task.details === "object"
      ? (task.details as Record<string, unknown>)
      : null;
  const lines: string[] = [];
  if (typeof task.type === "string") lines.push(`- **Type** : ${task.type}`);
  if (typeof task.entite === "string") {
    lines.push(
      `- **Entité** : ${task.entite}${typeof task.entiteId === "string" ? ` (${task.entiteId})` : ""}`,
    );
  }
  if (typeof task.priorite === "string") lines.push(`- **Priorité** : ${task.priorite}`);
  if (typeof task.creeLe === "string") lines.push(`- **Créée le** : ${task.creeLe}`);
  if (typeof task.survenuLe === "string") lines.push(`- **Survenu le** : ${task.survenuLe}`);
  if (actions.length > 0) {
    lines.push("", "## Actions attendues", "", ...actions.map((action) => `- ${action}`));
  }
  if (details) {
    lines.push("", "## Détails", "", "```json", JSON.stringify(details, null, 2), "```");
  }
  return {
    id: idRaw.slice(0, 200),
    title: title.slice(0, 500),
    description: lines.join("\n").slice(0, 50_000),
    category: typeof task.categorie === "string" ? task.categorie : "fondateur",
    priority: typeof task.priorite === "string" ? task.priorite : null,
    sourceFile,
    metadata: {
      source: origin,
      type: task.type ?? null,
      statut: task.statut ?? null,
      entite: task.entite ?? null,
      entiteId: task.entiteId ?? null,
      survenuLe: task.survenuLe ?? null,
    },
  };
}

async function scanRequests(teamDir: string): Promise<ConnectorRequestInput[]> {
  const byId = new Map<string, ConnectorRequestInput>();

  // 1. Demandes de validation N1/N2 (lecture seule).
  const demandesDir = join(teamDir, "workspace", "99-validations", "demandes");
  for (const entry of await listDir(demandesDir)) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const content = await readTextOrNull(join(demandesDir, entry.name));
    if (content === null) continue;
    const request = parseDemandeFile(entry.name, content);
    byId.set(request.id, request);
  }

  // 2. Tâches du fondateur (paiements / retraits N2), flux taches-fondateur.json.
  const founderTasksPath = join(
    teamDir,
    "workspace",
    "00-direction",
    "evenements",
    "taches-fondateur.json",
  );
  const founderTasksRaw = await readTextOrNull(founderTasksPath);
  if (founderTasksRaw) {
    try {
      const parsed = JSON.parse(founderTasksRaw) as { taches?: unknown };
      if (Array.isArray(parsed.taches)) {
        for (const task of parsed.taches) {
          if (!task || typeof task !== "object") continue;
          const request = requestFromFounderTask(
            task as Record<string, unknown>,
            "workspace/00-direction/evenements/taches-fondateur.json",
            "tache-fondateur",
          );
          if (!byId.has(request.id)) byId.set(request.id, request);
        }
      }
    } catch {
      // Fichier en cours d'écriture ou invalide : on ignore cette source sans interrompre la synchro.
    }
  }

  // 3. Miroir plan.json (tachesFondateur) : filet de sécurité si le fichier dédié manque.
  const planPath = join(teamDir, "workspace", "00-direction", "evenements", "plan.json");
  const planRaw = await readTextOrNull(planPath);
  if (planRaw) {
    try {
      const parsed = JSON.parse(planRaw) as { tachesFondateur?: unknown };
      if (Array.isArray(parsed.tachesFondateur)) {
        for (const task of parsed.tachesFondateur) {
          if (!task || typeof task !== "object") continue;
          const request = requestFromFounderTask(
            task as Record<string, unknown>,
            "workspace/00-direction/evenements/plan.json",
            "plan",
          );
          if (!byId.has(request.id)) byId.set(request.id, request);
        }
      }
    } catch {
      // Ignoré : source secondaire.
    }
  }

  return [...byId.values()];
}

// ----------------------------------------------------------------------------- Instantané
function extractStatus(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["status", "type", "state"]) {
      if (typeof record[key] === "string") return record[key] as string;
    }
  }
  return null;
}

async function scanMissions(teamDir: string) {
  const missionsDir = join(teamDir, "workspace", "00-direction", "missions");
  const items: Array<{
    id: string;
    title: string;
    status: string | null;
    updatedAt: string | null;
  }> = [];
  for (const entry of await listDir(missionsDir)) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const filePath = join(missionsDir, entry.name);
    const content = (await readTextOrNull(filePath)) ?? "";
    const id = entry.name.replace(/\.md$/i, "");
    const objet = /\*{0,2}Objet\*{0,2}\s*:\s*(.+)/i.exec(content)?.[1]?.trim();
    const statut = /\*{0,2}Statut\*{0,2}\s*:\s*(.+)/i.exec(content)?.[1]?.trim() ?? null;
    const info = await fileStat(filePath);
    items.push({
      id,
      title: (objet ?? firstHeading(content, id)).slice(0, 300),
      status: statut ? statut.slice(0, 120) : null,
      updatedAt: info ? info.mtime.toISOString() : null,
    });
  }
  return items.sort((a, b) => b.id.localeCompare(a.id));
}

async function scanReports(teamDir: string) {
  const workspaceRoot = join(teamDir, "workspace");
  if (!existsSync(workspaceRoot)) {
    return {
      count: 0,
      recent: [] as Array<{ title: string; path: string | null; updatedAt: string | null }>,
    };
  }
  const files = await walkFiles(
    workspaceRoot,
    (relativePath) => {
      const segments = relativePath.split("/");
      return (
        relativePath.toLowerCase().endsWith(".md") &&
        segments.includes("rapports") &&
        !segments.includes("99-validations")
      );
    },
    { maxDepth: 7 },
  );
  const entries = await Promise.all(
    files.map(async (absolute) => {
      const info = await fileStat(absolute);
      const relFromTeam = relative(teamDir, absolute).split(sep).join("/");
      const fallbackTitle = relFromTeam.split("/").pop()?.replace(/\.md$/i, "") ?? relFromTeam;
      return {
        title: fallbackTitle,
        path: relFromTeam,
        updatedAt: info ? info.mtime.toISOString() : null,
        mtimeMs: info ? info.mtime.getTime() : 0,
        absolute,
      };
    }),
  );
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs || (b.path ?? "").localeCompare(a.path ?? ""));
  const recent = await Promise.all(
    entries.slice(0, 8).map(async (entry) => {
      const content = (await readTextOrNull(entry.absolute)) ?? "";
      return {
        title: firstHeading(content, entry.title).slice(0, 200),
        path: entry.path,
        updatedAt: entry.updatedAt,
      };
    }),
  );
  return { count: entries.length, recent };
}

async function scanSyntheses(teamDir: string) {
  const dir = join(teamDir, "workspace", "00-direction", "syntheses");
  const items: string[] = [];
  for (const entry of await listDir(dir)) {
    if (entry.isFile() && entry.name.endsWith(".md")) items.push(entry.name);
  }
  items.sort((a, b) => b.localeCompare(a));
  return { count: items.length, items };
}

async function scanJournal(teamDir: string) {
  const dir = join(teamDir, "workspace", "90-partage", "journal");
  let lines = 0;
  let lastEntryAt: string | null = null;
  const files = (await listDir(dir))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => entry.name)
    .sort();
  for (const file of files) {
    const content = await readTextOrNull(join(dir, file));
    if (content === null) continue;
    const fileLines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
    lines += fileLines.length;
    const last = fileLines.at(-1);
    if (last) {
      try {
        const parsed = JSON.parse(last) as { ts?: unknown; timestamp?: unknown };
        const candidate =
          typeof parsed.ts === "string"
            ? parsed.ts
            : typeof parsed.timestamp === "string"
              ? parsed.timestamp
              : null;
        if (candidate && (!lastEntryAt || candidate > lastEntryAt)) lastEntryAt = candidate;
      } catch {
        // Ligne non JSON ignorée.
      }
    }
  }
  return { lines, lastEntryAt };
}

async function scanDecisions(teamDir: string) {
  const dir = join(teamDir, "workspace", "90-partage", "decisions");
  const files = (await listDir(dir))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort();
  return {
    count: files.length,
    latest: files.length > 0 ? (files[files.length - 1] ?? null) : null,
  };
}

export async function scanWorkspace(
  teamDir: string,
  extras: {
    automations?: OpenCodeAutomationInfo[] | undefined;
    mcp?: OpenCodeMcpServer[] | undefined;
    now?: Date | undefined;
  } = {},
): Promise<WorkspaceScan> {
  const [missions, reports, syntheses, journal, decisions, requests] = await Promise.all([
    scanMissions(teamDir),
    scanReports(teamDir),
    scanSyntheses(teamDir),
    scanJournal(teamDir),
    scanDecisions(teamDir),
    scanRequests(teamDir),
  ]);
  const automations = (extras.automations ?? []).map((automation) => ({
    id: automation.id,
    name: automation.name ?? null,
    status: extractStatus(automation.status),
  }));
  const mcp = (extras.mcp ?? []).map((server) => ({
    name: server.name,
    status: extractStatus(server.status),
  }));
  const snapshot: WorkspaceSnapshot = {
    generatedAt: (extras.now ?? new Date()).toISOString(),
    missions,
    reports,
    syntheses,
    journal,
    automations,
    mcp,
    decisions,
  };
  return { snapshot, requests };
}

// ----------------------------------------------------------------------------- Écriture gouvernée
/**
 * Écrit une décision du fondateur dans workspace/90-partage/decisions/<fileName>.
 * Refuse tout chemin hors de ce dossier (path traversal, 99-validations, slash, etc.),
 * tout autre format que Markdown, et n'écrase jamais une décision existante.
 */
export async function writeDecisionFile(
  teamDir: string,
  fileName: string,
  content: string,
): Promise<string> {
  if (!DECISION_FILE_NAME.test(fileName) || fileName.includes("/") || fileName.includes("\\")) {
    throw new Error(`Nom de fichier de décision refusé : ${fileName}`);
  }
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new Error("Contenu de décision vide.");
  }
  if (Buffer.byteLength(content, "utf8") > MAX_DECISION_BYTES) {
    throw new Error("Décision trop volumineuse.");
  }
  const root = resolve(teamDir);
  const decisionsDir = resolve(root, ...DECISIONS_DIR_SEGMENTS);
  if (decisionsDir !== join(root, ...DECISIONS_DIR_SEGMENTS)) {
    throw new Error("Dossier de décisions invalide.");
  }
  if (!existsSync(join(root, "workspace")) || !existsSync(join(root, ".opencode"))) {
    throw new Error(`Dossier primeo-ai-team introuvable ou invalide : ${root}`);
  }
  const target = resolve(decisionsDir, fileName);
  const expectedPrefix = `${decisionsDir}${sep}`;
  if (!target.startsWith(expectedPrefix)) {
    throw new Error(
      "Écriture refusée : la décision doit rester dans workspace/90-partage/decisions/.",
    );
  }
  const targetDir = dirname(target);
  if (targetDir !== decisionsDir) {
    throw new Error("Écriture refusée : sous-dossier interdit.");
  }
  await mkdir(decisionsDir, { recursive: true });
  if (existsSync(target)) {
    throw new Error(`Une décision du même nom existe déjà : ${fileName}`);
  }
  const tempPath = join(decisionsDir, `.${fileName}.${process.pid}.${Date.now()}.tmp`);
  await writeFile(tempPath, content, { encoding: "utf8", flag: "wx" });
  await rename(tempPath, target);
  return relative(root, target).split(sep).join("/");
}
