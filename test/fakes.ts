import type { Entity, Edge, Change, AttributeSchema, SyncChangesResponse } from "../src/types";
import type { VaultIO } from "../src/core/vaultIO";
import type { BackendApi } from "../src/api/backendClient";
import type { Transport, TransportRequest, TransportResponse } from "../src/api/transport";

/** In-memory VaultIO. */
export class FakeVault implements VaultIO {
  files = new Map<string, string>();
  writes = 0;
  removes = 0;
  async list(): Promise<string[]> { return [...this.files.keys()]; }
  async read(p: string): Promise<string | null> { return this.files.get(p) ?? null; }
  async write(p: string, c: string): Promise<void> { this.files.set(p, c); this.writes++; }
  async remove(p: string): Promise<void> { this.files.delete(p); this.removes++; }
}

/** In-memory backend implementing the SyncEngine's read surface, with a delta log. */
export class FakeBackend implements BackendApi {
  entities: Entity[] = [];
  edges: Edge[] = [];
  schema: AttributeSchema | null = null;
  private log: Change[] = [];
  private seq = 0;

  async getSchema(): Promise<AttributeSchema | null> { return this.schema; }
  async allEntities(type = ""): Promise<Entity[]> {
    return type ? this.entities.filter((e) => e.entity_type === type) : [...this.entities];
  }
  async allEdges(): Promise<Edge[]> { return [...this.edges]; }
  async headCursor(): Promise<number> { return this.seq; }

  async syncChanges(since: number): Promise<SyncChangesResponse> {
    if (since > this.seq) return { changes: [], cursor: this.seq, has_more: false, snapshot: true };
    // collapse to the latest change per (kind,row_id) with seq > since
    const latest = new Map<string, Change>();
    for (const c of this.log) {
      if (c.seq > since) latest.set(`${c.kind}:${c.row_id}`, c);
    }
    const changes = [...latest.values()].sort((a, b) => a.seq - b.seq);
    const cursor = changes.length ? changes[changes.length - 1].seq : since;
    return { changes, cursor, has_more: false, snapshot: false };
  }

  // ── test helpers: drive the delta feed ──────────────────────────────────────
  pushEntity(e: Entity): void {
    this.log.push({ kind: "entity", op: "upsert", seq: ++this.seq, row_id: e.entity_id, data: e });
  }
  deleteEntity(id: string): void {
    this.log.push({ kind: "entity", op: "delete", seq: ++this.seq, row_id: id });
  }
  pushEdge(e: Edge): void {
    this.log.push({ kind: "edge", op: "upsert", seq: ++this.seq, row_id: e.edge_id, data: e });
  }
  deleteEdge(id: string): void {
    this.log.push({ kind: "edge", op: "delete", seq: ++this.seq, row_id: id });
  }
  pushUnitState(rowId: string): void {
    this.log.push({ kind: "unit_state", op: "upsert", seq: ++this.seq, row_id: rowId, data: {} });
  }
}

export class FakeTransport implements Transport {
  calls: TransportRequest[] = [];
  constructor(private handler: (req: TransportRequest) => TransportResponse | Promise<TransportResponse>) {}
  async request(req: TransportRequest): Promise<TransportResponse> {
    this.calls.push(req);
    return this.handler(req);
  }
}

export function ok(json: unknown): TransportResponse {
  return { status: 200, text: JSON.stringify(json), json };
}
export function err(status: number, detail?: string): TransportResponse {
  const json = detail ? { detail } : {};
  return { status, text: JSON.stringify(json), json };
}

// ── builders ──────────────────────────────────────────────────────────────────
export function entity(id: string, name: string, type = "person", extra: Partial<Entity> = {}): Entity {
  return { entity_id: id, canonical_name: name, entity_type: type, ...extra };
}
export function edge(id: string, from: string, to: string, relation: string, extra: Partial<Edge> = {}): Edge {
  return { edge_id: id, from_entity_id: from, to_entity_id: to, relation, ...extra };
}
