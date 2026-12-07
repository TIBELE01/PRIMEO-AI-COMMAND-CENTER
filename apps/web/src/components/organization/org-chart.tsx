"use client";

import type { OrgChart, OrgNode } from "@primeo/shared";
import {
  Avatar,
  Badge,
  buttonClasses,
  Card,
  CardBody,
  CardHeader,
  CARD_LIFT,
  cx,
  EmptyState,
} from "@primeo/ui";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AgentTasksPanel, AvailabilityBadge, type LoadAgentTasks } from "./agent-tasks-panel";

interface Tree {
  node: OrgNode;
  role: "dg" | "director" | "specialist";
  children: Tree[];
}

/** Assemble l'arbre : Directeur Général → directeurs de département → sous-agents. */
export function buildOrgTree(chart: OrgChart): Tree[] {
  const byParent = new Map<string, OrgNode[]>();
  for (const node of chart.items) {
    if (node.supervisorId) {
      byParent.set(node.supervisorId, [...(byParent.get(node.supervisorId) ?? []), node]);
    }
  }
  const team = (id: string): Tree[] =>
    (byParent.get(id) ?? []).map((node) => ({
      node,
      role: "specialist" as const,
      children: [],
    }));
  const directors = chart.items.filter(
    (n) => n.kind === "director" && n.id !== chart.generalDirectorId,
  );
  const directorTrees: Tree[] = directors.map((node) => ({
    node,
    role: "director",
    children: team(node.id),
  }));
  const dg = chart.items.find((n) => n.id === chart.generalDirectorId);
  if (!dg) return directorTrees;
  return [{ node: dg, role: "dg", children: directorTrees }];
}

const ROLE_BADGE = {
  dg: { tone: "violet", label: "Directeur Général" },
  director: { tone: "violet", label: "Directeur" },
  specialist: { tone: "brand", label: "Sous-agent" },
} as const;

/** Organigramme complet : le PDG voit toute la chaîne et ouvre n'importe quel agent pour ses tâches. */
export function OrgChartView({ chart, loadTasks }: { chart: OrgChart; loadTasks: LoadAgentTasks }) {
  const tree = useMemo(() => buildOrgTree(chart), [chart]);
  const [selected, setSelected] = useState<OrgNode | null>(null);
  const subAgents = chart.items.filter((n) => n.kind === "specialist").length;
  const directors = chart.items.filter((n) => n.kind === "director").length;

  if (chart.items.length === 0)
    return (
      <Card>
        <EmptyState
          icon="directors"
          title="Aucun agent"
          description="Créez vos directeurs pour voir l'organigramme."
        />
      </Card>
    );

  return (
    <div className="flex flex-col gap-8">
      <Card>
        <CardHeader
          eyebrow="Vous · PDG"
          title="Chaîne de commandement"
          description={`${directors} directeur(s) et ${subAgents} sous-agent(s). Vos missions stratégiques vont au Directeur Général, qui les découpe pour les directeurs ; chaque directeur confie des tâches à son équipe.`}
        />
        <CardBody>
          <ul className="flex flex-col gap-4">
            {tree.map((branch) => (
              <Branch
                key={branch.node.id}
                branch={branch}
                selectedId={selected?.id ?? null}
                onSelect={setSelected}
              />
            ))}
          </ul>
        </CardBody>
      </Card>

      {selected ? (
        <Card>
          <CardHeader
            title={selected.name}
            description={`${selected.title} · ${selected.departmentName}`}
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
              load={loadTasks}
            />
          </CardBody>
        </Card>
      ) : (
        <p className="text-center text-sm text-muted">
          Sélectionnez un agent pour voir ses tâches en cours, son historique et ses résultats.
        </p>
      )}
    </div>
  );
}

function Branch({
  branch,
  selectedId,
  onSelect,
}: {
  branch: Tree;
  selectedId: string | null;
  onSelect: (node: OrgNode) => void;
}) {
  const [open, setOpen] = useState(branch.role !== "specialist");
  const { node, role, children } = branch;
  const badge = ROLE_BADGE[role];
  return (
    <li className="flex flex-col gap-3">
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          aria-pressed={node.id === selectedId}
          onClick={() => onSelect(node)}
          className={cx(
            "flex min-w-0 flex-1 items-center gap-4 rounded-xl border bg-surface p-4 text-left shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
            CARD_LIFT,
            node.id === selectedId ? "border-brand" : "border-line/80",
          )}
        >
          <Avatar name={node.name} size="lg" />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="truncate text-base font-semibold tracking-tight text-ink">
              {node.name}
            </span>
            <span className="truncate text-sm text-muted">
              {node.title} · {node.departmentName}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone={badge.tone}>{badge.label}</Badge>
              <AvailabilityBadge value={node.availability} />
              <span className="text-xs text-subtle">
                {node.openTasks} en cours · {node.completedTasks} terminée(s)
              </span>
            </span>
          </span>
        </button>
        {children.length > 0 ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? "Replier" : "Déplier"} l'équipe de ${node.name}`}
            onClick={() => setOpen((v) => !v)}
            className="rounded-xl border border-line/80 bg-surface px-3 text-sm font-medium text-muted shadow-card hover:text-ink"
          >
            {open ? "−" : "+"} {children.length}
          </button>
        ) : null}
      </div>
      {open && children.length > 0 ? (
        <ul className="ml-4 flex flex-col gap-3 border-l-2 border-line pl-4 sm:ml-8 sm:pl-6">
          {children.map((child) => (
            <Branch
              key={child.node.id}
              branch={child}
              selectedId={selectedId}
              onSelect={onSelect}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
