"use client";

import {
  AUTONOMY_LABELS,
  AUTONOMY_LEVELS,
  type AgentTool,
  type AgentToolGrant,
  type AutonomyLevel,
  type Capability,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Select,
  useToast,
} from "@primeo/ui";
import { useMemo, useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface ToolsActions {
  grant: (grant: AgentToolGrant) => Promise<ActionResult<AgentTool>>;
  revoke: (permissionId: string) => Promise<ActionResult<unknown>>;
}

export function AgentTools({
  initial,
  capabilities,
  canManage,
  actions,
}: {
  initial: AgentTool[];
  capabilities: Capability[];
  canManage: boolean;
  actions: ToolsActions;
}) {
  const { toast } = useToast();
  const [tools, setTools] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [capabilityId, setCapabilityId] = useState("");
  const [level, setLevel] = useState<"default" | `${AutonomyLevel}`>("default");

  const available = useMemo(() => {
    const granted = new Set(tools.map((tool) => tool.capability.id));
    return capabilities.filter((capability) => capability.isEnabled && !granted.has(capability.id));
  }, [capabilities, tools]);
  const grouped = useMemo(() => {
    const map = new Map<string, AgentTool[]>();
    for (const tool of tools)
      map.set(tool.capability.category, [...(map.get(tool.capability.category) ?? []), tool]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, "fr"));
  }, [tools]);

  function grant(event: FormEvent) {
    event.preventDefault();
    if (!capabilityId) return;
    startTransition(async () => {
      const result = await actions.grant({
        capabilityId,
        ...(level === "default" ? {} : { authorizationLevel: Number(level) as AutonomyLevel }),
      });
      if (result.ok) {
        setError(null);
        setTools((current) => [result.data, ...current]);
        setCapabilityId("");
        toast({ title: `Outil autorisé : ${result.data.capability.name}`, tone: "success" });
      } else setError(result.message);
    });
  }

  function revoke(tool: AgentTool) {
    startTransition(async () => {
      const result = await actions.revoke(tool.id);
      if (result.ok) {
        setError(null);
        setTools((current) => current.filter((item) => item.id !== tool.id));
        toast({ title: `Outil révoqué : ${tool.capability.name}`, tone: "success" });
      } else setError(result.message);
    });
  }

  return (
    <Card>
      <CardHeader
        title="Outils autorisés"
        description="Ce que l'agent a le droit d'utiliser. Une révocation est conservée dans l'historique."
      />
      <CardBody>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {canManage ? (
          available.length > 0 ? (
            <form
              onSubmit={grant}
              className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end"
              aria-label="Autoriser un outil"
            >
              <Select
                label="Outil à autoriser"
                value={capabilityId}
                onChange={(e) => setCapabilityId(e.target.value)}
              >
                <option value="">Choisir un outil…</option>
                {available.map((capability) => (
                  <option key={capability.id} value={capability.id}>
                    {capability.category} — {capability.name}
                  </option>
                ))}
              </Select>
              <Select
                label="Niveau"
                value={level}
                onChange={(e) => setLevel(e.target.value as typeof level)}
              >
                <option value="default">Par défaut de l&apos;outil</option>
                {AUTONOMY_LEVELS.map((value) => (
                  <option key={value} value={value}>
                    {AUTONOMY_LABELS[value].label}
                  </option>
                ))}
              </Select>
              <Button type="submit" loading={pending} disabled={!capabilityId}>
                Autoriser
              </Button>
            </form>
          ) : (
            <p className="text-sm text-muted">Tous les outils disponibles sont déjà autorisés.</p>
          )
        ) : null}

        {tools.length === 0 ? (
          <EmptyState
            title="Aucun outil autorisé"
            description="Cet agent ne peut utiliser aucun outil pour l'instant."
          />
        ) : (
          grouped.map(([category, items]) => (
            <section key={category} aria-label={category} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-ink">{category}</h3>
              <ul className="divide-y divide-line rounded-lg border border-line">
                {items.map((tool) => (
                  <li
                    key={tool.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-ink">{tool.capability.name}</p>
                      <p className="text-sm text-muted">{tool.capability.description}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={
                          tool.authorizationLevel === 1
                            ? "success"
                            : tool.authorizationLevel === 2
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {AUTONOMY_LABELS[tool.authorizationLevel].label}
                      </Badge>
                      {canManage ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => revoke(tool)}
                          aria-label={`Révoquer ${tool.capability.name}`}
                        >
                          Révoquer
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </CardBody>
    </Card>
  );
}
