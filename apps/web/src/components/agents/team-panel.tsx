"use client";

import type { Agent, AgentCreateInput, OrgNode } from "@primeo/shared";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  buttonClasses,
  Card,
  CardBody,
  CardHeader,
  CARD_LIFT,
  cx,
  EmptyState,
  TextField,
  Textarea,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import {
  AgentTasksPanel,
  AvailabilityBadge,
  type LoadAgentTasks,
} from "../organization/agent-tasks-panel";

export interface TeamActions {
  loadTasks: LoadAgentTasks;
  /** Crée un sous-agent rattaché à ce directeur (droit `agents.manage`). */
  create?: (input: AgentCreateInput) => Promise<ActionResult<Agent>>;
}

const toNode = (agent: Agent): OrgNode => ({
  id: agent.id,
  name: agent.displayName,
  title: agent.title,
  kind: agent.kind,
  status: agent.status,
  departmentName: agent.departmentName ?? "—",
  supervisorId: agent.supervisorAgentId,
  availability: "available",
  openTasks: 0,
  completedTasks: 0,
});

/** « Mon Équipe » : les sous-agents du directeur, leur disponibilité, leurs tâches et résultats. */
export function TeamPanel({
  director,
  members: initial,
  canManage,
  actions,
}: {
  director: Agent;
  /** `null` : l'organigramme n'a pas pu être chargé. */
  members: OrgNode[] | null;
  canManage: boolean;
  actions: TeamActions;
}) {
  const { toast } = useToast();
  const [members, setMembers] = useState(initial ?? []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({ displayName: "", title: "", systemInstructions: "" });
  const selected = members.find((m) => m.id === selectedId) ?? null;

  if (initial === null)
    return (
      <Card>
        <EmptyState
          icon="info"
          title="Équipe non disponible"
          description="L'organigramme n'a pas pu être chargé."
        />
      </Card>
    );

  function add(event: FormEvent) {
    event.preventDefault();
    if (!actions.create) return;
    startTransition(async () => {
      const result = await actions.create!({
        kind: "specialist",
        departmentId: director.departmentId,
        supervisorAgentId: director.id,
        displayName: form.displayName,
        title: form.title,
        systemInstructions: form.systemInstructions,
        status: "active",
      });
      if (result.ok) {
        setError(null);
        setMembers((current) => [...current, toNode(result.data)]);
        setForm({ displayName: "", title: "", systemInstructions: "" });
        setAdding(false);
        toast({ title: `${result.data.displayName} rejoint votre équipe`, tone: "success" });
      } else setError(result.message);
    });
  }

  return (
    <div className="flex flex-col gap-8">
      <Card>
        <CardHeader
          title="Mon Équipe"
          description={`Les sous-agents de ${director.displayName}. Seul ce directeur peut leur confier des tâches ; leurs résultats remontent vers lui pour validation.`}
          actions={
            canManage && actions.create ? (
              <Button variant="primary" onClick={() => setAdding((value) => !value)}>
                {adding ? "Annuler" : "Ajouter un sous-agent"}
              </Button>
            ) : undefined
          }
        />
        <CardBody>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {adding ? (
            <form onSubmit={add} className="flex flex-col gap-4 rounded-xl bg-surface-muted p-5">
              <TextField
                label="Nom"
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                required
              />
              <TextField
                label="Fonction précise"
                hint="Ex. : Chargé de recrutement, Analyste budgétaire…"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                required
              />
              <Textarea
                label="Instructions"
                hint="Ce que ce sous-agent doit faire, en quelques phrases (20 caractères minimum)."
                value={form.systemInstructions}
                onChange={(e) => setForm({ ...form, systemInstructions: e.target.value })}
                rows={4}
                required
              />
              <div>
                <Button type="submit" variant="primary" loading={pending}>
                  Créer le sous-agent
                </Button>
              </div>
            </form>
          ) : null}

          {members.length === 0 ? (
            <EmptyState
              icon="directors"
              title="Aucun sous-agent"
              description="Ce directeur n'a pas encore d'équipe. Ajoutez un sous-agent pour lui déléguer des tâches précises."
            />
          ) : (
            <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {members.map((member) => (
                <li key={member.id}>
                  <button
                    type="button"
                    aria-pressed={member.id === selectedId}
                    onClick={() => setSelectedId(member.id === selectedId ? null : member.id)}
                    className={cx(
                      "flex w-full flex-col gap-4 rounded-xl border bg-surface p-5 text-left shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
                      CARD_LIFT,
                      member.id === selectedId ? "border-brand" : "border-line/80",
                    )}
                  >
                    <span className="flex items-start gap-3">
                      <Avatar name={member.name} size="lg" />
                      <span className="min-w-0">
                        <span className="block truncate text-base font-semibold text-ink">
                          {member.name}
                        </span>
                        <span className="block truncate text-sm text-muted">{member.title}</span>
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge tone="brand">Sous-agent</Badge>
                      <AvailabilityBadge value={member.availability} />
                      <span className="text-xs text-subtle">
                        {member.openTasks} en cours · {member.completedTasks} terminée(s)
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      {selected ? (
        <Card>
          <CardHeader
            title={selected.name}
            description={`${selected.title} — tâches en cours, historique et résultats.`}
            actions={
              <Link
                href={`/directors/${selected.id}`}
                className={buttonClasses({ variant: "secondary", size: "sm" })}
              >
                Ouvrir la fiche
              </Link>
            }
          />
          <CardBody>
            <AgentTasksPanel
              key={selected.id}
              agentId={selected.id}
              agentName={selected.name}
              load={actions.loadTasks}
            />
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
