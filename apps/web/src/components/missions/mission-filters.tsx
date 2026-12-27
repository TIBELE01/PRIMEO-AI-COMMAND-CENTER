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
import { Button, cx, Icon, Select } from "@primeo/ui";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { missionsHref, type DashboardParams } from "./format";

export interface DirectorOption {
  id: string;
  name: string;
}

/**
 * Recherche compacte + filtres secondaires dans un accordéon « Filtres » :
 * priorité, directeur, échéance et tri. Chaque changement met à jour l'adresse
 * (page partageable, retour arrière fonctionnel).
 */
export function MissionFilters({
  current,
  directors,
}: {
  current: DashboardParams;
  directors: DirectorOption[];
}) {
  const router = useRouter();
  const searchId = useId();
  const panelId = useId();
  const [query, setQuery] = useState(current.q ?? "");
  const secondaryCount = [
    current.priority,
    current.agentId,
    current.due,
    current.sort && current.sort !== "updated" ? current.sort : "",
  ].filter(Boolean).length;
  const [open, setOpen] = useState(secondaryCount > 0);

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
    current.scope ||
    (current.sort && current.sort !== "updated"),
  );

  return (
    <div className="flex flex-col gap-3 rounded-3xl border border-line/60 bg-surface p-3 shadow-card sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <form
          onSubmit={onSearch}
          role="search"
          className="flex min-w-[13rem] flex-1 items-center gap-2"
        >
          <div className="relative min-w-0 flex-1">
            <label htmlFor={searchId} className="sr-only">
              Rechercher une mission
            </label>
            <Icon
              name="search"
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-brand/70"
            />
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Rechercher une mission…"
              className="h-11 w-full rounded-xl border border-line/70 bg-surface-muted/60 pr-3 pl-10 text-base text-ink shadow-xs transition placeholder:text-subtle hover:border-brand/30 focus:border-brand focus:bg-surface focus:ring-4 focus:ring-brand/15 focus:outline-none sm:text-sm"
            />
          </div>
          <Button type="submit" variant="secondary" className="shrink-0 px-3.5 sm:px-4">
            Rechercher
          </Button>
        </form>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className={cx(
            "inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-3.5 text-sm font-semibold transition duration-200",
            secondaryCount > 0
              ? "bg-gradient-to-r from-[#0055ff] to-[#2f7bff] text-white shadow-brand"
              : "border border-line/80 bg-surface text-ink shadow-xs hover:border-brand/30 hover:bg-brand-soft/60",
          )}
        >
          <Icon name="settings" className="h-4 w-4" />
          Filtres
          {secondaryCount > 0 ? (
            <span className="tabular inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white/25 px-1.5 text-[11px] font-bold text-white">
              {secondaryCount}
            </span>
          ) : null}
          <Icon name={open ? "chevron-up" : "chevron-down"} className="h-4 w-4 opacity-70" />
        </button>
      </div>

      <div
        id={panelId}
        className={cx(
          open
            ? "grid grid-cols-1 gap-3 border-t border-line/60 pt-3 sm:grid-cols-2 lg:grid-cols-4"
            : "hidden",
        )}
      >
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
        <div className="-mt-1 flex justify-end">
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
