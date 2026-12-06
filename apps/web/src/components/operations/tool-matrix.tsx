"use client";

import type { ToolConstraints, ToolMatrix } from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  Modal,
  Select,
  TextField,
  useToast,
} from "@primeo/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface ToolMatrixActions {
  setAccess: (agentId: string, capability: string, granted: boolean) => Promise<ActionResult<null>>;
  setConstraints: (
    agentId: string,
    capability: string,
    input: ToolConstraints,
  ) => Promise<ActionResult<null>>;
}

const LEVEL_LABELS = { 1: "Autonome", 2: "Validation", 3: "Humain" } as const;
const splitList = (text: string): string[] =>
  text
    .split(/[,\n]/)
    .map((entry) => entry.trim())
    .filter(Boolean);

interface Editing {
  agentId: string;
  agentName: string;
  capability: string;
  toolTitle: string;
  datasets: string;
  allowedHosts: string;
  maxPriority: string;
  maxCallsPerRun: string;
}

/** Registre des outils autorisés par agent : accorder / retirer un outil et définir son périmètre. */
export function ToolMatrixBoard({
  matrix,
  canManage,
  actions,
}: {
  matrix: ToolMatrix;
  canManage: boolean;
  actions: ToolMatrixActions;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);

  const run = <T,>(fn: () => Promise<ActionResult<T>>, success: string, after?: () => void) => {
    setError(null);
    startTransition(async () => {
      const result = await fn();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        after?.();
        router.refresh();
      } else setError(result.message);
    });
  };

  const openEditor = (agent: ToolMatrix["agents"][number], tool: ToolMatrix["tools"][number]) => {
    const c = agent.cells[tool.capability]?.constraints ?? {};
    setEditing({
      agentId: agent.agentId,
      agentName: agent.name,
      capability: tool.capability,
      toolTitle: tool.title,
      datasets: Array.isArray(c.datasets) ? (c.datasets as string[]).join(", ") : "",
      allowedHosts: Array.isArray(c.allowedHosts) ? (c.allowedHosts as string[]).join(", ") : "",
      maxPriority: typeof c.maxPriority === "string" ? c.maxPriority : "",
      maxCallsPerRun: typeof c.maxCallsPerRun === "number" ? String(c.maxCallsPerRun) : "",
    });
  };

  const saveConstraints = () => {
    if (!editing) return;
    const input: ToolConstraints = {
      ...(editing.datasets.trim() ? { datasets: splitList(editing.datasets) } : {}),
      ...(editing.allowedHosts.trim() ? { allowedHosts: splitList(editing.allowedHosts) } : {}),
      ...(editing.maxPriority
        ? { maxPriority: editing.maxPriority as NonNullable<ToolConstraints["maxPriority"]> }
        : {}),
      ...(editing.maxCallsPerRun.trim()
        ? { maxCallsPerRun: Number.parseInt(editing.maxCallsPerRun, 10) }
        : {}),
    };
    run(
      () => actions.setConstraints(editing.agentId, editing.capability, input),
      "Périmètre enregistré",
      () => setEditing(null),
    );
  };

  const summary = (constraints: Record<string, unknown>): string[] => {
    const parts: string[] = [];
    if (Array.isArray(constraints.datasets))
      parts.push(`données : ${(constraints.datasets as string[]).join(", ") || "aucune"}`);
    if (Array.isArray(constraints.allowedHosts))
      parts.push(`domaines : ${(constraints.allowedHosts as string[]).join(", ") || "aucun"}`);
    if (typeof constraints.maxPriority === "string")
      parts.push(`priorité ≤ ${constraints.maxPriority}`);
    if (typeof constraints.maxCallsPerRun === "number")
      parts.push(`${constraints.maxCallsPerRun} appel(s) max`);
    return parts;
  };

  return (
    <div className="flex flex-col gap-4">
      <Alert tone="info" title="Le moteur vérifie ce périmètre avant chaque outil">
        Un outil non accordé n&apos;est même pas proposé à l&apos;agent ; un outil accordé reste
        borné par son périmètre (jeux de données, domaines autorisés, priorité maximale, appels par
        exécution). L&apos;appel d&apos;API externe est refusé tant qu&apos;aucun domaine n&apos;est
        autorisé.
      </Alert>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {matrix.agents.map((agent) => (
        <Card key={agent.agentId}>
          <CardHeader
            title={agent.name}
            description={`${agent.title}${agent.departmentName ? ` · ${agent.departmentName}` : ""}`}
            actions={<Badge tone="neutral">Autonomie : {LEVEL_LABELS[agent.autonomyLevel]}</Badge>}
          />
          <CardBody>
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {matrix.tools.map((tool) => {
                const cell = agent.cells[tool.capability];
                const granted = cell?.granted ?? false;
                const parts = cell ? summary(cell.constraints) : [];
                return (
                  <li
                    key={tool.capability}
                    className="flex flex-col gap-1 rounded-md border border-line p-3"
                  >
                    <Checkbox
                      label={
                        <span className="flex items-center gap-2">
                          {tool.title}
                          <Badge tone={tool.effect === "write" ? "warning" : "neutral"}>
                            {tool.effect === "write" ? "écriture" : "lecture"}
                          </Badge>
                        </span>
                      }
                      description={tool.description}
                      checked={granted}
                      disabled={!canManage || pending}
                      onChange={(event) =>
                        run(
                          () =>
                            actions.setAccess(agent.agentId, tool.capability, event.target.checked),
                          event.target.checked ? "Outil accordé" : "Outil retiré",
                        )
                      }
                    />
                    {granted ? (
                      <div className="flex flex-wrap items-center gap-2 pl-7 text-xs text-muted">
                        <span>Niveau : {cell?.level ? LEVEL_LABELS[cell.level] : "—"}</span>
                        {parts.length > 0 ? (
                          <span>· {parts.join(" · ")}</span>
                        ) : (
                          <span>· périmètre non restreint</span>
                        )}
                        {canManage ? (
                          <Button size="sm" variant="ghost" onClick={() => openEditor(agent, tool)}>
                            Périmètre
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </CardBody>
        </Card>
      ))}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing ? `${editing.toolTitle} — ${editing.agentName}` : "Périmètre"}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Annuler
            </Button>
            <Button loading={pending} onClick={saveConstraints}>
              Enregistrer
            </Button>
          </>
        }
      >
        {editing ? (
          <div className="flex flex-col gap-4">
            <p className="text-xs text-muted">
              Laissez un champ vide pour ne pas restreindre ce critère.
            </p>
            <TextField
              label="Jeux de données consultables (séparés par des virgules)"
              value={editing.datasets}
              onChange={(event) => setEditing({ ...editing, datasets: event.target.value })}
            />
            <TextField
              label="Domaines autorisés pour les appels externes"
              value={editing.allowedHosts}
              placeholder="api.exemple.fr, data.gouv.fr"
              onChange={(event) => setEditing({ ...editing, allowedHosts: event.target.value })}
            />
            <Select
              label="Priorité maximale des missions créées"
              value={editing.maxPriority}
              onChange={(event) => setEditing({ ...editing, maxPriority: event.target.value })}
            >
              <option value="">Sans limite</option>
              <option value="low">Basse</option>
              <option value="normal">Normale</option>
              <option value="high">Haute</option>
              <option value="critical">Critique</option>
            </Select>
            <TextField
              label="Appels maximum par exécution"
              type="number"
              value={editing.maxCallsPerRun}
              onChange={(event) => setEditing({ ...editing, maxCallsPerRun: event.target.value })}
            />
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
