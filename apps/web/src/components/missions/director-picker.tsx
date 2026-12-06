"use client";

import {
  MISSION_ROLES,
  MISSION_ROLE_LABELS,
  type MissionAssignmentInput,
  type MissionRole,
} from "@primeo/shared";
import { Checkbox, Select } from "@primeo/ui";

export interface PickerAgent {
  id: string;
  displayName: string;
  title: string;
  departmentName: string | null;
}

/** Garantit un seul responsable : le premier directeur retenu l'est par défaut. */
export function normalizeAssignments(items: MissionAssignmentInput[]): MissionAssignmentInput[] {
  if (items.length === 0) return items;
  const leadIndex = items.findIndex((item) => item.role === "lead");
  const lead = leadIndex === -1 ? 0 : leadIndex;
  return items.map((item, index) => ({
    ...item,
    role: index === lead ? "lead" : item.role === "lead" ? "contributor" : item.role,
  }));
}

/**
 * Choix d'un ou plusieurs directeurs avec leur rôle (responsable, contributeur, relecteur).
 * Composant contrôlé : la liste vit chez le parent (formulaire de création, réassignation).
 */
export function DirectorPicker({
  agents,
  value,
  onChange,
  disabled = false,
}: {
  agents: PickerAgent[];
  value: MissionAssignmentInput[];
  onChange: (next: MissionAssignmentInput[]) => void;
  disabled?: boolean;
}) {
  const roleOf = (id: string) => value.find((item) => item.agentId === id)?.role;

  const toggle = (id: string, checked: boolean) => {
    onChange(
      normalizeAssignments(
        checked
          ? [...value, { agentId: id, role: "contributor" }]
          : value.filter((item) => item.agentId !== id),
      ),
    );
  };

  const setRole = (id: string, role: MissionRole) => {
    const next = value.map((item) =>
      item.agentId === id
        ? { ...item, role }
        : role === "lead" && item.role === "lead"
          ? { ...item, role: "contributor" as const }
          : item,
    );
    onChange(normalizeAssignments(next));
  };

  if (agents.length === 0) {
    return (
      <p className="text-sm text-muted">
        Aucun directeur actif pour le moment : activez ou créez un directeur dans « AI Directors ».
      </p>
    );
  }

  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="sr-only">Directeurs assignés</legend>
      <ul className="flex flex-col gap-2">
        {agents.map((agent) => {
          const role = roleOf(agent.id);
          return (
            <li
              key={agent.id}
              className="flex flex-col gap-2 rounded-md border border-line p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <Checkbox
                label={agent.displayName}
                description={[agent.title, agent.departmentName].filter(Boolean).join(" · ")}
                checked={role !== undefined}
                onChange={(event) => toggle(agent.id, event.target.checked)}
              />
              {role ? (
                <div className="sm:w-48">
                  <Select
                    label={`Rôle de ${agent.displayName}`}
                    value={role}
                    onChange={(event) => setRole(agent.id, event.target.value as MissionRole)}
                  >
                    {MISSION_ROLES.map((item) => (
                      <option key={item} value={item}>
                        {MISSION_ROLE_LABELS[item]}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
