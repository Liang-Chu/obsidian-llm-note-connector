import type { Entity, Edge } from "../types";
import { disambiguateNames, sanitizeFilename, folderForType } from "../render/sanitize";

/**
 * The in-memory normalized graph the plugin renders from. Holds entities + edges,
 * maintains adjacency, and resolves entity_id → note basename (collision-safe) and
 * names → entity (for attribute linkification). All rendering reads from here, so a
 * note's relationships come from the index — never from a single entity payload (the
 * sync delta for an entity carries no edges; verified against the backend).
 */
export class GraphIndex {
  private entities = new Map<string, Entity>();
  private edges = new Map<string, Edge>();
  private outAdj = new Map<string, Set<string>>(); // entity_id → edge_ids where it's `from`
  private inAdj = new Map<string, Set<string>>(); //  entity_id → edge_ids where it's `to`

  // Lazily-rebuilt derived maps (invalidated on any entity change).
  private _basenames: Map<string, string> | null = null;
  private _nameToId: Map<string, string> | null = null;

  // ── seeding (full snapshot) ───────────────────────────────────────────────

  reset(): void {
    this.entities.clear();
    this.edges.clear();
    this.outAdj.clear();
    this.inAdj.clear();
    this.invalidate();
  }

  seedEntities(list: Entity[]): void {
    for (const e of list) this.entities.set(e.entity_id, e);
    this.invalidate();
  }

  seedEdges(list: Edge[]): void {
    for (const e of list) this.indexEdge(e);
  }

  // ── incremental application; each returns the affected entity_ids to re-render ──

  /** Upsert an entity. Affected = the entity itself, its edge-neighbors (their
   *  wikilinks use its name) on a rename, and any entity sharing its sanitized base
   *  name before/after (collision-induced basename changes). */
  upsertEntity(e: Entity): Set<string> {
    const prev = this.entities.get(e.entity_id);
    const affected = new Set<string>([e.entity_id]);

    if (prev) {
      const renamed = prev.canonical_name !== e.canonical_name;
      if (renamed) {
        for (const nid of this.neighborIds(e.entity_id)) affected.add(nid);
        for (const cid of this.baseNameCohort(prev.canonical_name)) affected.add(cid);
      }
    }
    this.entities.set(e.entity_id, e);
    this.invalidate();
    for (const cid of this.baseNameCohort(e.canonical_name)) affected.add(cid);

    // A merged entity gets no note; its neighbors re-render to point at the survivor.
    if (e.merged_into) {
      for (const nid of this.neighborIds(e.entity_id)) affected.add(nid);
    }
    return affected;
  }

  deleteEntity(id: string): Set<string> {
    const affected = new Set<string>();
    for (const nid of this.neighborIds(id)) affected.add(nid);
    const prev = this.entities.get(id);
    if (prev) for (const cid of this.baseNameCohort(prev.canonical_name)) affected.add(cid);
    this.entities.delete(id);
    this.invalidate();
    affected.delete(id);
    return affected;
  }

  upsertEdge(e: Edge): Set<string> {
    this.indexEdge(e);
    return new Set([e.from_entity_id, e.to_entity_id]);
  }

  deleteEdge(id: string): Set<string> {
    const e = this.edges.get(id);
    if (!e) return new Set();
    this.outAdj.get(e.from_entity_id)?.delete(id);
    this.inAdj.get(e.to_entity_id)?.delete(id);
    this.edges.delete(id);
    return new Set([e.from_entity_id, e.to_entity_id]);
  }

  private indexEdge(e: Edge): void {
    const prev = this.edges.get(e.edge_id);
    if (prev) {
      // endpoints may have changed — detach from old adjacency first
      this.outAdj.get(prev.from_entity_id)?.delete(e.edge_id);
      this.inAdj.get(prev.to_entity_id)?.delete(e.edge_id);
    }
    this.edges.set(e.edge_id, e);
    (this.outAdj.get(e.from_entity_id) ?? this.setOut(e.from_entity_id)).add(e.edge_id);
    (this.inAdj.get(e.to_entity_id) ?? this.setIn(e.to_entity_id)).add(e.edge_id);
  }
  private setOut(id: string): Set<string> { const s = new Set<string>(); this.outAdj.set(id, s); return s; }
  private setIn(id: string): Set<string> { const s = new Set<string>(); this.inAdj.set(id, s); return s; }

  // ── queries used by the renderer / sync engine ────────────────────────────

  getEntity(id: string): Entity | undefined { return this.entities.get(id); }

  /** All entities incl. merged (for serialization to state.json). */
  allEntities(): Entity[] { return [...this.entities.values()]; }
  allEdges(): Edge[] { return [...this.edges.values()]; }
  edgeCount(): number { return this.edges.size; }

  /** Entities that should have a note (active = not merged into another). */
  renderableEntities(): Entity[] {
    return [...this.entities.values()].filter((e) => !e.merged_into);
  }

  isRenderable(id: string): boolean {
    const e = this.entities.get(id);
    return !!e && !e.merged_into;
  }

  /** Outgoing edges of an entity (sorted later by the renderer). */
  outEdgesOf(id: string): Edge[] {
    return [...(this.outAdj.get(id) ?? [])].map((eid) => this.edges.get(eid)!).filter(Boolean);
  }
  inEdgesOf(id: string): Edge[] {
    return [...(this.inAdj.get(id) ?? [])].map((eid) => this.edges.get(eid)!).filter(Boolean);
  }

  /** entity_id → note basename, following merges to the surviving entity so links
   *  never point at a note that doesn't exist. null = unknown/unrenderable id. */
  resolveName(id: string): string | null {
    const root = this.rootId(id);
    return root ? this.basenames().get(root) ?? null : null;
  }

  /** Free-text value → basename if it names a known entity (case-insensitive). */
  resolveAttrLink(value: string): string | null {
    const id = this.nameToId().get(value.trim().toLowerCase());
    return id ? this.basenames().get(id) ?? null : null;
  }

  /** Managed-root-relative path for an entity's note: `Folder/Basename.md`. */
  pathFor(id: string): string | null {
    const base = this.basenames().get(id);
    const e = this.entities.get(id);
    if (!base || !e) return null;
    return `${folderForType(e.entity_type)}/${base}.md`;
  }

  // ── internals ─────────────────────────────────────────────────────────────

  /** Follow merged_into to the active survivor (cycle-guarded). */
  private rootId(id: string): string | null {
    let cur = id;
    const seen = new Set<string>();
    while (true) {
      const e = this.entities.get(cur);
      if (!e) return null;
      if (!e.merged_into) return cur;
      if (seen.has(cur)) return cur; // defensive: broken merge cycle
      seen.add(cur);
      cur = e.merged_into;
    }
  }

  private neighborIds(id: string): Set<string> {
    const out = new Set<string>();
    for (const eid of this.outAdj.get(id) ?? []) {
      const e = this.edges.get(eid);
      if (e) out.add(e.to_entity_id);
    }
    for (const eid of this.inAdj.get(id) ?? []) {
      const e = this.edges.get(eid);
      if (e) out.add(e.from_entity_id);
    }
    out.delete(id);
    return out;
  }

  /** Renderable entities whose sanitized base name equals this name's base. */
  private baseNameCohort(name: string): string[] {
    const base = sanitizeFilename(name);
    return this.renderableEntities()
      .filter((e) => sanitizeFilename(e.canonical_name) === base)
      .map((e) => e.entity_id);
  }

  private invalidate(): void {
    this._basenames = null;
    this._nameToId = null;
  }

  private basenames(): Map<string, string> {
    if (!this._basenames) this._basenames = disambiguateNames(this.renderableEntities());
    return this._basenames;
  }

  private nameToId(): Map<string, string> {
    if (this._nameToId) return this._nameToId;
    const m = new Map<string, string>();
    // id-sorted for deterministic winner on duplicate names/aliases
    const ents = this.renderableEntities().sort((a, b) => a.entity_id.localeCompare(b.entity_id));
    for (const e of ents) {
      const keys = [e.canonical_name, ...(e.aliases ?? [])];
      for (const k of keys) {
        const norm = (k ?? "").trim().toLowerCase();
        if (norm && !m.has(norm)) m.set(norm, e.entity_id);
      }
    }
    this._nameToId = m;
    return m;
  }
}
