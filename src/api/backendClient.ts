import type {
  Entity, Edge, AttributeSchema, LoginResponse, SyncChangesResponse, AuthConfig,
} from "../types";
import { ApiError, type Transport, type TransportRequest } from "./transport";

/** Reads the live auth context (base URL + token) at call time, so a fresh login or
 *  a token clear is picked up without rebuilding the client. */
export interface AuthProvider {
  baseUrl(): string;
  token(): string;
}

/** The read surface the SyncEngine depends on (so tests can inject a fake without
 *  the network). BackendClient implements it. */
export interface BackendApi {
  getSchema(): Promise<AttributeSchema | null>;
  headCursor(): Promise<number>;
  allEntities(type?: string): Promise<Entity[]>;
  allEdges(): Promise<Edge[]>;
  syncChanges(since: number): Promise<SyncChangesResponse>;
}

const ENTITIES_PAGE = 200; // backend caps limit at 200
const EDGES_PAGE = 200;
const CHANGES_PAGE = 1000; // backend caps at 1000

export class BackendClient implements BackendApi {
  constructor(private transport: Transport, private auth: AuthProvider) {}

  // ── auth ──────────────────────────────────────────────────────────────────

  /** Public login config (unauthenticated). Tells us whether 2FA is required. */
  async getAuthConfig(): Promise<AuthConfig | null> {
    try {
      return (await this.call("/api/auth/config", { noAuth: true })) as AuthConfig;
    } catch {
      return null; // older backend without this endpoint → treat 2FA as off
    }
  }

  async login(username: string, password: string, deviceName: string, totpCode = ""): Promise<LoginResponse> {
    const res = await this.call("/api/auth/login", {
      method: "POST",
      // `totp_code` is "" when 2FA is off, the 6-digit code (or a backup code) when on (ADR 0029).
      body: { username, password, totp_code: totpCode, device_name: deviceName, platform: "obsidian" },
      noAuth: true,
    });
    return res as LoginResponse;
  }

  /** Revoke this session. Never throws on 401 (already gone is success enough). */
  async logout(): Promise<void> {
    try {
      await this.call("/api/auth/logout", { method: "POST" });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return;
      throw e;
    }
  }

  async healthz(): Promise<unknown> {
    return this.call("/api/healthz", { noAuth: true });
  }

  // ── reads ─────────────────────────────────────────────────────────────────

  async getSchema(): Promise<AttributeSchema | null> {
    try {
      return (await this.call("/api/entity-attribute-schema")) as AttributeSchema;
    } catch {
      return null; // schema is an enhancement; sync proceeds without it
    }
  }

  /** All active entities, paged. `type` filters server-side (one type per call). */
  async allEntities(type = ""): Promise<Entity[]> {
    const out: Entity[] = [];
    let page = 1;
    while (true) {
      const res = (await this.call(
        `/api/entities?page=${page}&limit=${ENTITIES_PAGE}` + (type ? `&type=${encodeURIComponent(type)}` : ""),
      )) as { entities: Entity[]; pages: number };
      out.push(...(res.entities ?? []));
      if (!res.pages || page >= res.pages) break;
      page++;
    }
    return out;
  }

  async allEdges(): Promise<Edge[]> {
    const out: Edge[] = [];
    let page = 1;
    while (true) {
      const res = (await this.call(`/api/edges?page=${page}&limit=${EDGES_PAGE}`)) as { edges: Edge[]; pages: number };
      out.push(...(res.edges ?? []));
      if (!res.pages || page >= res.pages) break;
      page++;
    }
    return out;
  }

  async syncChanges(since: number): Promise<SyncChangesResponse> {
    return (await this.call(`/api/sync/changes?since=${since}&limit=${CHANGES_PAGE}`)) as SyncChangesResponse;
  }

  /** Read the current head cursor without applying anything (since=very-high → snapshot
   *  path returns the server's max seq). Used to stamp the cursor after a full sync. */
  async headCursor(): Promise<number> {
    const res = await this.syncChanges(Number.MAX_SAFE_INTEGER);
    return res.cursor ?? 0;
  }

  // ── transport plumbing ──────────────────────────────────────────────────────

  private async call(
    path: string,
    opts: { method?: string; body?: unknown; noAuth?: boolean } = {},
  ): Promise<unknown> {
    const req: TransportRequest = {
      url: this.auth.baseUrl().replace(/\/+$/, "") + path,
      method: opts.method ?? "GET",
      headers: {},
    };
    if (!opts.noAuth) {
      const tok = this.auth.token();
      if (tok) req.headers!["Authorization"] = `Bearer ${tok}`;
    }
    if (opts.body !== undefined) {
      req.headers!["Content-Type"] = "application/json";
      req.body = JSON.stringify(opts.body);
    }

    let res;
    try {
      res = await this.transport.request(req);
    } catch (e) {
      throw new ApiError(0, `Cannot reach backend at ${this.auth.baseUrl()} — ${(e as Error)?.message ?? e}`);
    }

    if (res.status < 200 || res.status >= 300) {
      const detail = extractDetail(res.json);
      throw new ApiError(res.status, detail || `HTTP ${res.status}`, detail);
    }
    return res.json;
  }
}

function extractDetail(json: unknown): string {
  if (json && typeof json === "object" && "detail" in json) {
    const d = (json as { detail: unknown }).detail;
    if (typeof d === "string") return d;
  }
  return "";
}
