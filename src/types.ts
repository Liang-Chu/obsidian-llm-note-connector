// Shared data types. These mirror the backend read API (BACKEND_CONTRACT.md),
// trimmed to the fields v1 actually renders. Keep them permissive — the backend
// may send more; we ignore extras.

export type EntityType =
  | "person" | "org" | "place" | "concept" | "book" | "project" | "event" | "idea"
  | string; // forward-compatible: unknown types still render

/** An entity as it appears in /api/entities, /api/entities/{id}.entity, and
 *  the entity sync delta `data`. Only the fields the renderer/index use. */
export interface Entity {
  entity_id: string;
  entity_type: EntityType;
  canonical_name: string;
  aliases?: string[];
  summary?: string | null;
  /** Free-form typed attributes (attributes_json). Values may be string | number | string[] | null. */
  attributes?: Record<string, unknown> | null;
  /** Authored long-form prose (projects expose this via /api/projects/{id}/document.project.body).
   *  Not present on plain entity rows; rendered verbatim when set. */
  body?: string | null;
  eff_mentions?: number;
  mention_count?: number;
  first_seen_at?: string | null;
  last_mentioned_at?: string | null;
  /** When set, this entity was merged into another → it gets no note of its own. */
  merged_into?: string | null;
}

/** An edge from /api/edges or the edge sync delta `data`. */
export interface Edge {
  edge_id: string;
  from_entity_id: string;
  to_entity_id: string;
  from_name?: string;
  to_name?: string;
  relation: string;
  strength?: number | string | null;
  transformation?: string | null;
  cardinality?: string | null;
}

/** One entry from /api/sync/changes. `data` present on upsert, absent on delete. */
export interface Change {
  kind: "entity" | "edge" | "unit_state" | string;
  op: "upsert" | "delete" | string;
  seq: number;
  row_id: string;
  changed_at?: string;
  actor?: string | null;
  data?: Entity | Edge | Record<string, unknown> | null;
}

export interface SyncChangesResponse {
  changes: Change[];
  cursor: number;
  has_more: boolean;
  snapshot: boolean;
}

export interface Paginated<T> {
  total: number;
  page: number;
  limit: number;
  pages: number;
  [key: string]: T[] | number; // entities|edges array under its own key
}

/** Per-type attribute schema from /api/entity-attribute-schema. */
export interface AttributeSchema {
  schema: Record<string, AttributeDef[]>;
  entity_types?: string[];
  value_types?: string[];
}
export interface AttributeDef {
  attr_key: string;
  value_type: "text" | "date" | "number" | "enum" | "multi" | string;
  options?: string[];
  description?: string;
}

export interface LoginResponse {
  device_id: string;
  token: string;
  name: string;
  platform?: string;
}

/** Public, unauthenticated login config (GET /api/auth/config, ADR 0029).
 *  Lets the client know whether to require a 2FA code before signing in. */
export interface AuthConfig {
  credentials_set?: boolean;
  totp_enabled?: boolean;
  auth_enabled?: boolean;
}

// ── Plugin settings & persisted state ──────────────────────────────────────

export interface Settings {
  baseUrl: string;
  /** Bearer session token (the ONLY credential stored; never the password). */
  token: string;
  deviceId: string;
  deviceName: string;
  /** Managed root folder inside the vault the plugin owns. */
  managedFolder: string;
  /** Minutes between auto-pulls; 0 = manual only (still syncs on load). */
  pollIntervalMinutes: number;
  /** Entity types to project; empty = all. */
  entityTypes: string[];
  /** Render incoming edges inline (in addition to Obsidian's backlinks pane). */
  showIncoming: boolean;
  /** Generate the `_Index.md` summary note. Off by default — it would otherwise show
   *  up as a stray (non-entity) node in Obsidian's graph view. */
  generateIndexNote: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: "",
  token: "",
  deviceId: "",
  deviceName: "",
  managedFolder: "Knowledge Base",
  pollIntervalMinutes: 15,
  entityTypes: [],
  showIncoming: false,
  generateIndexNote: false,
};

/** state.json — persisted next to the plugin. Carries the serialized index so an
 *  incremental pull works immediately after an Obsidian reload (no full refetch). */
export interface PluginState {
  cursor: number;
  /** managed-relative path → sha256 of last-written content. */
  files: Record<string, string>;
  /** serialized GraphIndex contents (so wikilink names stay consistent across reloads). */
  entities: Entity[];
  edges: Edge[];
}

export const EMPTY_STATE: PluginState = { cursor: 0, files: {}, entities: [], edges: [] };
