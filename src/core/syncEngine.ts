import type { Entity, Edge, Change, Settings, PluginState, AttributeSchema } from "../types";
import type { BackendApi } from "../api/backendClient";
import type { VaultIO } from "./vaultIO";
import { GraphIndex } from "./graphIndex";
import { renderEntityNote, MANAGED_MARKER, type RenderContext } from "../render/note";
import { renderIndexNote, INDEX_PATH } from "../render/indexNote";
import { reconcileFull, reconcileIncremental, type ReconcilePlan } from "./reconcile";

export interface SyncResult {
  mode: "full" | "incremental";
  written: number;
  deleted: number;
  entities: number;
  edges: number;
  changes?: number;
}

export interface SyncDeps {
  client: BackendApi;
  vault: VaultIO;
  index: GraphIndex;
  settings: Settings;
  state: PluginState;
  /** Persist `state` (cursor + files + serialized index) durably. */
  persist: () => Promise<void>;
  log?: (msg: string) => void;
  /** Injectable clock so output is deterministic in tests. */
  now?: () => string;
}

/**
 * Orchestrates the read-only projection: full snapshot, then incremental deltas.
 * Holds no Obsidian/network types directly — only the BackendClient + VaultIO ports —
 * so the whole engine is exercised end-to-end in tests with fakes.
 */
export class SyncEngine {
  private schema: AttributeSchema | undefined;
  private now: () => string;

  constructor(private deps: SyncDeps) {
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  /** Full rebuild if we've never written anything; else apply deltas. (Cursor can be
   *  legitimately 0 after a full sync of a quiet graph, so the manifest — not the
   *  cursor — is the "have we synced before" signal.) */
  async sync(): Promise<SyncResult> {
    const fresh = Object.keys(this.deps.state.files).length === 0;
    return fresh ? this.fullSync() : this.incrementalSync();
  }

  // ── full snapshot ───────────────────────────────────────────────────────────

  async fullSync(): Promise<SyncResult> {
    const { client, vault, index, settings, state } = this.deps;
    this.log("Full sync: loading schema + graph…");
    this.schema = (await client.getSchema()) ?? undefined;

    // Capture the head cursor BEFORE reading the snapshot, so any change that lands
    // during paging is simply re-applied on the next incremental pull (idempotent).
    const headCursor = await client.headCursor();

    index.reset();
    const entities = settings.entityTypes.length
      ? (await Promise.all(settings.entityTypes.map((t) => client.allEntities(t)))).flat()
      : await client.allEntities();
    index.seedEntities(entities);
    index.seedEdges(await client.allEdges());

    const desired = this.renderAll();
    // Only ever delete files WE manage (in the manifest, or carrying the managed
    // marker). This makes "whole vault" mode safe: a user's own notes — no marker,
    // not in the manifest — are never reconciled away.
    const existing = await vault.list();
    const managedExisting = await this.filterManaged(existing, state.files);
    const plan = reconcileFull(desired, state.files, managedExisting);
    await this.applyPlan(plan);

    state.files = plan.manifest;
    state.cursor = headCursor;
    await this.persist();

    this.log(`Full sync done: ${plan.writes.length} written, ${plan.deletes.length} removed.`);
    return {
      mode: "full",
      written: plan.writes.length,
      deleted: plan.deletes.length,
      entities: index.renderableEntities().length,
      edges: index.edgeCount(),
    };
  }

  // ── incremental deltas ──────────────────────────────────────────────────────

  async incrementalSync(): Promise<SyncResult> {
    const { client, index, state } = this.deps;
    const dirty = new Set<string>(); // entity ids to re-render
    const removed = new Set<string>(); // explicit file deletes (paths)
    let changeCount = 0;

    // Drain the feed. Apply each page to the index, then advance the in-memory cursor.
    // Nothing is persisted until the end, so a crash mid-drain just retries safely.
    while (true) {
      const res = await client.syncChanges(state.cursor);
      if (res.snapshot) {
        this.log("Server cursor reset → falling back to full re-sync.");
        return this.fullSync();
      }
      for (const ch of res.changes) {
        this.applyChange(ch, dirty, removed);
        changeCount++;
      }
      state.cursor = res.cursor;
      if (!res.has_more) break;
    }

    if (changeCount === 0) {
      return { mode: "incremental", written: 0, deleted: 0, changes: 0, entities: index.renderableEntities().length, edges: index.edgeCount() };
    }

    // Render the dirty set; only renderable (active) entities produce a file.
    const rendered = new Map<string, string>();
    for (const id of dirty) {
      const r = this.renderOne(id);
      if (r) rendered.set(r.path, r.content);
    }
    if (this.deps.settings.generateIndexNote) rendered.set(INDEX_PATH, this.renderIndex(state.cursor));
    else removed.add(INDEX_PATH); // toggled off → remove any existing index note

    const plan = reconcileIncremental(rendered, [...removed], state.files);
    await this.applyPlan(plan);
    state.files = plan.manifest;
    await this.persist();

    this.log(`Incremental sync: ${changeCount} changes → ${plan.writes.length} written, ${plan.deletes.length} removed.`);
    return {
      mode: "incremental",
      written: plan.writes.length,
      deleted: plan.deletes.length,
      changes: changeCount,
      entities: index.renderableEntities().length,
      edges: index.edgeCount(),
    };
  }

  // ── change application ──────────────────────────────────────────────────────

  private applyChange(ch: Change, dirty: Set<string>, removed: Set<string>): void {
    const { index } = this.deps;
    if (ch.kind === "entity") {
      if (ch.op === "delete") {
        const path = index.pathFor(ch.row_id);
        if (path) removed.add(path);
        for (const id of index.deleteEntity(ch.row_id)) dirty.add(id);
        return;
      }
      const e = ch.data as Entity | undefined;
      if (!e || !e.entity_id) return;
      const oldPath = index.pathFor(ch.row_id);
      for (const id of index.upsertEntity(e)) dirty.add(id);
      if (e.merged_into) {
        // merged away → drop its note; survivor + neighbors re-render to point at it
        if (oldPath) removed.add(oldPath);
        dirty.add(e.merged_into);
      } else {
        const newPath = index.pathFor(ch.row_id);
        if (oldPath && newPath && oldPath !== newPath) removed.add(oldPath);
        dirty.add(ch.row_id);
      }
    } else if (ch.kind === "edge") {
      if (ch.op === "delete") {
        for (const id of index.deleteEdge(ch.row_id)) dirty.add(id);
      } else {
        const e = ch.data as Edge | undefined;
        if (e && e.edge_id) for (const id of index.upsertEdge(e)) dirty.add(id);
      }
    }
    // kind === "unit_state" and any unknown kind: ignored in v1 (entities+edges only).
  }

  // ── rendering helpers ───────────────────────────────────────────────────────

  private renderContext(): RenderContext {
    const { index, settings } = this.deps;
    return {
      resolveName: (id) => index.resolveName(id),
      resolveAttrLink: (v) => index.resolveAttrLink(v),
      schema: this.schema,
      showIncoming: settings.showIncoming,
    };
  }

  private renderOne(id: string): { path: string; content: string } | null {
    const { index } = this.deps;
    const e = index.getEntity(id);
    if (!e || e.merged_into) return null;
    const path = index.pathFor(id);
    if (!path) return null;
    const content = renderEntityNote(e, index.outEdgesOf(id), index.inEdgesOf(id), this.renderContext());
    return { path, content };
  }

  private renderAll(): Map<string, string> {
    const { index } = this.deps;
    const desired = new Map<string, string>();
    for (const e of index.renderableEntities()) {
      const r = this.renderOne(e.entity_id);
      if (r) desired.set(r.path, r.content);
    }
    if (this.deps.settings.generateIndexNote) desired.set(INDEX_PATH, this.renderIndex(this.deps.state.cursor));
    return desired;
  }

  private renderIndex(cursor: number): string {
    const { index, settings } = this.deps;
    return renderIndexNote(index.renderableEntities(), index.edgeCount(), cursor, this.now(), settings.managedFolder);
  }

  // ── io ──────────────────────────────────────────────────────────────────────

  /** Keep only paths the plugin manages: in the manifest, or whose on-disk content
   *  carries the `llm_connector: managed` marker. Protects unmanaged user notes. */
  private async filterManaged(paths: string[], manifest: Record<string, string>): Promise<string[]> {
    const out: string[] = [];
    for (const p of paths) {
      if (manifest[p] !== undefined) {
        out.push(p);
        continue;
      }
      const content = await this.deps.vault.read(p);
      if (content && content.slice(0, 400).includes(`llm_connector: ${MANAGED_MARKER}`)) out.push(p);
    }
    return out;
  }

  private async applyPlan(plan: ReconcilePlan): Promise<void> {
    for (const w of plan.writes) await this.deps.vault.write(w.path, w.content);
    for (const d of plan.deletes) await this.deps.vault.remove(d);
  }

  /** Serialize the index into state, then persist durably. */
  private async persist(): Promise<void> {
    this.deps.state.entities = this.deps.index.allEntities();
    this.deps.state.edges = this.deps.index.allEdges();
    await this.deps.persist();
  }

  private log(msg: string): void {
    this.deps.log?.(msg);
  }
}
