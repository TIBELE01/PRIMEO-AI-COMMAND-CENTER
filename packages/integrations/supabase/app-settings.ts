import type { AppSetting } from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import type { Json } from "./database.types";
import { unwrap } from "./query";

/** Configuration dynamique : lecture sous RLS, écriture via fonctions qui vérifient la permission. */
export interface AppSettingsStore {
  list(): Promise<AppSetting[]>;
  get(key: string): Promise<AppSetting | null>;
  set(key: string, value: unknown): Promise<AppSetting | null>;
  reset(key: string): Promise<AppSetting | null>;
}

const COLUMNS =
  "key, category, label, description, value_type, value, default_value, constraints, updated_at";

type Row = {
  key: string;
  category: AppSetting["category"];
  label: string;
  description: string;
  value_type: AppSetting["valueType"];
  value: AppSetting["value"];
  default_value: AppSetting["defaultValue"];
  constraints: Record<string, unknown>;
  updated_at: string;
};

function toSetting(row: Row): AppSetting {
  return {
    key: row.key,
    category: row.category,
    label: row.label,
    description: row.description,
    valueType: row.value_type,
    value: row.value,
    defaultValue: row.default_value,
    constraints: row.constraints,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export function createAppSettingsStore(client: TypedSupabaseClient): AppSettingsStore {
  const get = async (key: string) => {
    const row = unwrap(
      await client.from("app_settings").select(COLUMNS).eq("key", key).maybeSingle(),
    );
    return row ? toSetting(row as unknown as Row) : null;
  };
  return {
    async list() {
      const rows = unwrap(await client.from("app_settings").select(COLUMNS).order("key")) ?? [];
      return rows.map((row) => toSetting(row as unknown as Row));
    },
    get,
    async set(key, value) {
      unwrap(await client.rpc("set_app_setting", { p_key: key, p_value: value as Json }));
      return get(key);
    },
    async reset(key) {
      unwrap(await client.rpc("reset_app_setting", { p_key: key }));
      return get(key);
    },
  };
}
