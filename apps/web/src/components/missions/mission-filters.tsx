"use client";

import {
  MISSION_DUE_FILTERS,
  MISSION_DUE_LABELS,
  MISSION_PRIORITIES,
  MISSION_PRIORITY_META,
  MISSION_SORTS,
  MISSION_SORT_LABELS,
  type MissionDueFilter,
  type MissionPriority,
  type MissionSort,
} from "@primeo/shared";
import { Button, Select, TextField } from "@primeo/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { missionsHref, type DashboardParams } from "./format";

export interface DirectorOption {
  id: string;
  name: string;
}

/**
 * Filtres du tableau de bord : priorité, directeur, échéance, tri et recherche.
 * Chaque changement met à jour l'adresse (page partageable, retour arrière fonctionnel).
 */
export function MissionFilters({
  current,
  directors,
}: {
  current: DashboardParams;
  directors: DirectorOption[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState(current.q ?? "");

  const apply = (patch: Partial<DashboardParams>) =>
    router.push(missionsHref({ ...current, ...patch, page: 1 }));

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    apply({ q: query.trim() });
  };

  const active = Boolean(
    current.priority ||
    current.agentId ||
    current.due ||
    current.q ||
    current.status ||
    current.scope,
  );

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <form onSubmit={onSearch} role="search" className="flex items-end gap-2">
        <div className="flex-1">
          <TextField
            label="Rechercher une mission"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Titre ou référence"
          />
        </div>
        <Button type="submit" variant="secondary">
          Rechercher
        </Button>
      </form>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Select
          label="Priorité"
          value={current.priority ?? ""}
          onChange={(event) => apply({ priority: event.target.value as MissionPriority | "" })}
        >
          <option value="">Toutes</option>
          {MISSION_PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {MISSION_PRIORITY_META[priority].label}
            </option>
          ))}
        </Select>
        <Select
          label="Directeur"
          value={current.agentId ?? ""}
          onChange={(event) => apply({ agentId: event.target.value })}
        >
          <option value="">Tous</option>
          {directors.map((director) => (
            <option key={director.id} value={director.id}>
              {director.name}
            </option>
          ))}
        </Select>
        <Select
          label="Échéance"
          value={current.due ?? ""}
          onChange={(event) => apply({ due: event.target.value as MissionDueFilter | "" })}
        >
          <option value="">Toutes</option>
          {MISSION_DUE_FILTERS.map((due) => (
            <option key={due} value={due}>
              {MISSION_DUE_LABELS[due]}
            </option>
          ))}
        </Select>
        <Select
          label="Trier par"
          value={current.sort ?? "updated"}
          onChange={(event) => apply({ sort: event.target.value as MissionSort })}
        >
          {MISSION_SORTS.map((sort) => (
            <option key={sort} value={sort}>
              {MISSION_SORT_LABELS[sort]}
            </option>
          ))}
        </Select>
      </div>
      {active ? (
        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuery("");
              router.push("/missions");
            }}
          >
            Réinitialiser les filtres
          </Button>
        </div>
      ) : null}
    </div>
  );
}
