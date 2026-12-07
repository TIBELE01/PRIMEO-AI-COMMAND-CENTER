"use client";

import {
  AGENT_KIND_LABELS,
  AGENT_STATUS_LABELS,
  AUTONOMY_LABELS,
  type Agent,
  type AgentActivity,
  type AgentTemplate,
  type AgentConversation,
  type AgentMission,
  type AgentStatus,
  type AgentTool,
  isTerminalMissionStatus,
  type AgentUpdate,
  type Capability,
  type MemoryContextPreview,
  type MemoryEntry,
  type MemoryStats,
  type Objective,
  type OrgNode,
} from "@primeo/shared";
import {
  Alert,
  Avatar,
  Badge,
  Breadcrumb,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Modal,
  PageHeader,
  Tabs,
  TextField,
  useToast,
} from "@primeo/ui";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate } from "@/utils/relative-time";
import {
  AgentActivityLog,
  AgentConversations,
  AgentMissions,
  type LoadActivity,
} from "./agent-activity";
import { AgentChat, type InvokeAction } from "./agent-chat";
import type { PromptToolsActions } from "./agent-prompt-tools";
import { AgentMemoryPanel, type MemoryActions } from "./agent-memory-panel";
import { AgentObjectives, type ObjectivesActions } from "./agent-objectives";
import { AgentProfileForm } from "./agent-profile-form";
import { AgentTools, type ToolsActions } from "./agent-tools";
import { TeamPanel, type TeamActions } from "./team-panel";
import { formatUsd, STATUS_TONE } from "./labels";

export interface AgentDetailActions {
  update: (patch: AgentUpdate) => Promise<ActionResult<Agent>>;
  remove: () => Promise<ActionResult<unknown>>;
  objectives: ObjectivesActions;
  tools: ToolsActions;
  memory: MemoryActions;
  /** Conversation avec l'agent (moteur d'invocation). */
  invoke?: InvokeAction;
  /** Historique filtré et paginé. */
  loadActivity?: LoadActivity;
  /** Aperçu du prompt système et bibliothèque de modèles. */
  promptTools?: PromptToolsActions;
}

export interface AgentDetailProps {
  agent: Agent;
  objectives: Objective[];
  tools: AgentTool[];
  capabilities: Capability[];
  /** `null` = donnée non disponible (réservée au PDG par la RLS, ou échec de chargement). */
  missions: AgentMission[] | null;
  conversations: AgentConversation[] | null;
  activity: AgentActivity[] | null;
  /** Curseur de la page suivante de l'historique (null = tout est chargé). */
  activityNext?: number | null | undefined;
  /** Modèles de personnalité et d'instructions (intégrés + ceux du PDG). */
  templates?: AgentTemplate[] | undefined;
  canInvoke?: boolean | undefined;
  memory: {
    entries: MemoryEntry[];
    stats: MemoryStats;
    context: MemoryContextPreview | null;
  } | null;
  canManage: boolean;
  /** Sous-agents du directeur (`members: null` = organigramme indisponible). */
  team?: { members: OrgNode[] | null; actions: TeamActions } | undefined;
  timeZone?: string | undefined;
  actions: AgentDetailActions;
  /** Navigation après suppression (retour à la liste). */
  onDeleted: () => void;
}

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div>
    <dt className="text-xs text-muted">{label}</dt>
    <dd className="text-sm font-medium text-ink">{children}</dd>
  </div>
);

export function AgentDetail(props: AgentDetailProps) {
  const {
    objectives,
    tools,
    capabilities,
    missions,
    conversations,
    activity,
    activityNext,
    templates,
    canInvoke = false,
    memory,
    canManage,
    team,
    timeZone,
    actions,
  } = props;
  const { onDeleted } = props;
  const [agent, setAgent] = useState(props.agent);
  const retired = agent.status === "retired";
  const writable = canManage && !retired;
  const openMissions = (missions ?? []).filter((m) => !isTerminalMissionStatus(m.status));

  return (
    <div className="flex flex-col gap-6">
      <Breadcrumb
        items={[{ label: "Directeurs IA", href: "/directors" }, { label: agent.displayName }]}
      />
      <PageHeader
        eyebrow={`${AGENT_KIND_LABELS[agent.kind]} · ${agent.departmentName ?? "—"}`}
        title={agent.displayName}
        description={agent.title}
        actions={
          <>
            <Avatar name={agent.displayName} size="lg" />
            <Badge tone={STATUS_TONE[agent.status]} dot>
              {AGENT_STATUS_LABELS[agent.status]}
            </Badge>
          </>
        }
      />
      {retired ? (
        <Alert tone="warning">
          Cet agent est retiré : sa fiche est conservée pour l&apos;historique et n&apos;est plus
          modifiable.
        </Alert>
      ) : null}

      <Tabs
        label="Sections de la fiche"
        items={[
          {
            id: "overview",
            label: "Vue d'ensemble",
            content: (
              <Overview
                agent={agent}
                objectives={objectives}
                toolCount={tools.length}
                missionCount={missions === null ? null : openMissions.length}
                memoryStats={memory?.stats ?? null}
                timeZone={timeZone}
              />
            ),
          },
          {
            id: "profile",
            label: "Instructions & personnalité",
            content: (
              <AgentProfileForm
                agent={agent}
                canManage={writable}
                onSave={actions.update}
                onSaved={setAgent}
                promptTools={actions.promptTools}
                templates={templates}
                toolSlugs={tools.map((tool) => tool.capability.slug)}
              />
            ),
          },
          ...(actions.invoke
            ? [
                {
                  id: "chat",
                  label: "Converser",
                  content: (
                    <AgentChat
                      agentName={agent.displayName}
                      canInvoke={canInvoke}
                      active={agent.status === "active"}
                      invoke={actions.invoke}
                      communicationHref={`/communications/new?agent=${agent.id}`}
                    />
                  ),
                },
              ]
            : []),
          ...(team && agent.kind === "director"
            ? [
                {
                  id: "team",
                  label: "Mon Équipe",
                  ...(team.members ? { count: team.members.length } : {}),
                  content: (
                    <TeamPanel
                      director={agent}
                      members={team.members}
                      canManage={writable}
                      actions={team.actions}
                    />
                  ),
                },
              ]
            : []),
          {
            id: "objectives",
            label: "Objectifs",
            count: objectives.filter((o) => o.status === "active").length,
            content: (
              <AgentObjectives
                initial={objectives}
                canManage={writable}
                actions={actions.objectives}
              />
            ),
          },
          {
            id: "tools",
            label: "Outils",
            count: tools.length,
            content: (
              <AgentTools
                initial={tools}
                capabilities={capabilities}
                canManage={writable}
                actions={actions.tools}
              />
            ),
          },
          {
            id: "missions",
            label: "Missions",
            count: openMissions.length,
            content: <AgentMissions missions={missions} />,
          },
          {
            id: "conversations",
            label: "Conversations",
            content: <AgentConversations conversations={conversations} timeZone={timeZone} />,
          },
          {
            id: "activity",
            label: "Activité",
            content: (
              <AgentActivityLog
                activity={activity}
                nextBefore={activityNext}
                loadActivity={actions.loadActivity}
                timeZone={timeZone}
              />
            ),
          },
          {
            id: "memory",
            label: "Mémoire",
            content: memory ? (
              <AgentMemoryPanel
                entries={memory.entries}
                stats={memory.stats}
                context={memory.context}
                canManage={writable}
                actions={actions.memory}
                timeZone={timeZone}
              />
            ) : (
              <Card>
                <EmptyState
                  icon="info"
                  title="Non disponible"
                  description="La mémoire n'a pas pu être chargée."
                />
              </Card>
            ),
          },
          {
            id: "settings",
            label: "Paramètres",
            content: (
              <AgentSettings
                agent={agent}
                canManage={canManage}
                actions={actions}
                onChange={setAgent}
                onDeleted={onDeleted}
              />
            ),
          },
        ]}
      />
    </div>
  );
}

function Overview({
  agent,
  objectives,
  toolCount,
  missionCount,
  memoryStats,
  timeZone,
}: {
  agent: Agent;
  objectives: Objective[];
  toolCount: number;
  missionCount: number | null;
  memoryStats: MemoryStats | null;
  timeZone?: string | undefined;
}) {
  const active = objectives.filter((o) => o.status === "active");
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <Card>
        <CardHeader title="Identité" />
        <CardBody>
          <dl className="grid grid-cols-2 gap-4">
            <Fact label="Type">{AGENT_KIND_LABELS[agent.kind]}</Fact>
            <Fact label="Direction">{agent.departmentName ?? "—"}</Fact>
            <Fact label="Autonomie">{AUTONOMY_LABELS[agent.autonomyLevel].label}</Fact>
            <Fact label="Modèle">
              {agent.modelProvider} / {agent.modelName}
            </Fact>
            <Fact label="Budget mensuel">
              {agent.monthlyBudgetUsd === null ? "Non limité" : formatUsd(agent.monthlyBudgetUsd)}
            </Fact>
            <Fact label="Profondeur de délégation">{agent.maxDelegationDepth}</Fact>
            <Fact label="Version de configuration">n° {agent.configVersion}</Fact>
            <Fact label="Créé le">{formatFullDate(agent.createdAt, timeZone)}</Fact>
          </dl>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="En un coup d'œil" />
        <CardBody>
          <dl className="grid grid-cols-2 gap-4">
            <Fact label="Objectifs actifs">{active.length}</Fact>
            <Fact label="Outils autorisés">{toolCount}</Fact>
            <Fact label="Missions en cours">{missionCount ?? "—"}</Fact>
            <Fact label="Mémoire vivante">
              {memoryStats ? `${memoryStats.live + memoryStats.summaries} entrées` : "—"}
            </Fact>
          </dl>
          {active.length > 0 ? (
            <ul className="list-disc pl-5 text-sm text-ink">
              {active.slice(0, 4).map((o) => (
                <li key={o.id}>{o.title}</li>
              ))}
            </ul>
          ) : null}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Responsabilités" />
        <CardBody>
          {agent.responsibilities.length === 0 ? (
            <p className="text-sm text-muted">Aucune responsabilité renseignée.</p>
          ) : (
            <ul className="list-disc pl-5 text-sm text-ink">
              {agent.responsibilities.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
      {agent.personality ? (
        <Card>
          <CardHeader title="Personnalité" />
          <CardBody>
            <p className="whitespace-pre-wrap text-sm text-ink">{agent.personality}</p>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

const TRANSITIONS: Record<
  AgentStatus,
  { status: AgentStatus; label: string; variant?: "danger" }[]
> = {
  draft: [{ status: "active", label: "Activer l'agent" }],
  active: [
    { status: "paused", label: "Mettre en pause" },
    { status: "retired", label: "Retirer définitivement", variant: "danger" },
  ],
  paused: [
    { status: "active", label: "Reprendre l'activité" },
    { status: "retired", label: "Retirer définitivement", variant: "danger" },
  ],
  retired: [],
};

function AgentSettings({
  agent,
  canManage,
  actions,
  onChange,
  onDeleted,
}: {
  agent: Agent;
  canManage: boolean;
  actions: AgentDetailActions;
  onChange: (agent: Agent) => void;
  onDeleted: () => void;
}) {
  const { toast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState<"retire" | "delete" | null>(null);
  const [budget, setBudget] = useState(
    agent.monthlyBudgetUsd === null ? "" : String(agent.monthlyBudgetUsd),
  );
  const [depth, setDepth] = useState(String(agent.maxDelegationDepth));

  function save(patch: AgentUpdate, success: string) {
    startTransition(async () => {
      const result = await actions.update(patch);
      setConfirm(null);
      if (result.ok) {
        setError(null);
        onChange(result.data);
        toast({ title: success, tone: "success" });
      } else setError(result.message);
    });
  }

  function saveLimits(event: FormEvent) {
    event.preventDefault();
    const monthlyBudgetUsd = budget.trim() === "" ? null : Number(budget.replace(",", "."));
    const maxDelegationDepth = Number(depth);
    if (
      (monthlyBudgetUsd !== null && !Number.isFinite(monthlyBudgetUsd)) ||
      !Number.isInteger(maxDelegationDepth)
    ) {
      setError("Budget ou profondeur invalide.");
      return;
    }
    save({ monthlyBudgetUsd, maxDelegationDepth }, "Limites enregistrées");
  }

  function remove() {
    startTransition(async () => {
      const result = await actions.remove();
      setConfirm(null);
      if (result.ok) {
        toast({ title: "Agent supprimé", tone: "success" });
        onDeleted();
      } else setError(result.message);
    });
  }

  const transitions = TRANSITIONS[agent.status];
  const deletable = agent.status === "draft" || agent.status === "retired";

  return (
    <div className="flex flex-col gap-6">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {!canManage ? (
        <Alert tone="info">
          Seule une personne autorisée à gérer les agents peut modifier ces paramètres.
        </Alert>
      ) : null}

      <Card>
        <CardHeader
          title="Statut"
          description={`Statut actuel : ${AGENT_STATUS_LABELS[agent.status]}.`}
        />
        <CardBody>
          {transitions.length === 0 ? (
            <p className="text-sm text-muted">
              Un agent retiré ne peut pas être réactivé : créez-en un nouveau.
            </p>
          ) : (
            <div className="flex flex-wrap gap-3">
              {transitions.map((transition) => (
                <Button
                  key={transition.status}
                  variant={transition.variant ?? "secondary"}
                  disabled={!canManage}
                  loading={pending && confirm === null}
                  onClick={() =>
                    transition.status === "retired"
                      ? setConfirm("retire")
                      : save(
                          { status: transition.status },
                          transition.status === "active" ? "Agent actif" : "Agent en pause",
                        )
                  }
                >
                  {transition.label}
                </Button>
              ))}
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Limites"
          description="Plafond de dépense IA mensuel (laisser vide pour ne pas limiter) et nombre de niveaux de délégation autorisés."
        />
        <CardBody>
          <form
            onSubmit={saveLimits}
            noValidate
            className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end"
          >
            <TextField
              label="Budget mensuel (USD)"
              inputMode="decimal"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              readOnly={!canManage}
            />
            <TextField
              label="Profondeur de délégation (0 à 5)"
              inputMode="numeric"
              value={depth}
              onChange={(e) => setDepth(e.target.value)}
              readOnly={!canManage}
            />
            {canManage ? (
              <div>
                <Button type="submit" loading={pending}>
                  Enregistrer
                </Button>
              </div>
            ) : null}
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Zone sensible" />
        <CardBody>
          {deletable ? (
            <>
              <p className="text-sm text-muted">
                La suppression efface la fiche, ses objectifs et ses autorisations. Elle est
                définitive.
              </p>
              <div>
                <Button variant="danger" disabled={!canManage} onClick={() => setConfirm("delete")}>
                  Supprimer cet agent
                </Button>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">
              Un agent qui a été actif ne se supprime pas : retirez-le d&apos;abord pour conserver
              son historique.
            </p>
          )}
        </CardBody>
      </Card>

      <Modal
        open={confirm === "retire"}
        onClose={() => setConfirm(null)}
        title="Retirer cet agent ?"
        description="Il cessera toute activité et ne pourra pas être réactivé. Son historique reste consultable."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Annuler
            </Button>
            <Button
              variant="danger"
              loading={pending}
              onClick={() => save({ status: "retired" }, "Agent retiré")}
            >
              Retirer définitivement
            </Button>
          </>
        }
      />
      <Modal
        open={confirm === "delete"}
        onClose={() => setConfirm(null)}
        title="Supprimer cet agent ?"
        description="Cette action est définitive."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Annuler
            </Button>
            <Button variant="danger" loading={pending} onClick={remove}>
              Supprimer
            </Button>
          </>
        }
      />
    </div>
  );
}
