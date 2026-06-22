import { Plugin, Notice, TFile, normalizePath } from "obsidian";
import { DEFAULT_SETTINGS, EMPTY_STATE, type Settings, type PluginState } from "./types";
import { ApiError } from "./api/transport";
import { BackendClient, type AuthProvider } from "./api/backendClient";
import { RequestUrlTransport } from "./obsidian/requestUrlTransport";
import { ObsidianVaultIO } from "./obsidian/obsidianVaultIO";
import { GraphIndex } from "./core/graphIndex";
import { SyncEngine, type SyncResult } from "./core/syncEngine";
import { INDEX_PATH } from "./render/indexNote";
import { LlmGraphSettingTab } from "./settingsTab";

interface PersistedData {
  settings: Settings;
  state: PluginState;
}

export default class LlmGraphPlugin extends Plugin {
  settings!: Settings;
  state!: PluginState;
  client!: BackendClient;
  private index!: GraphIndex;
  private statusEl!: HTMLElement;
  private syncing = false;
  private intervalId: number | null = null;

  async onload(): Promise<void> {
    await this.loadAll();

    this.index = new GraphIndex();
    this.index.seedEntities(this.state.entities ?? []);
    this.index.seedEdges(this.state.edges ?? []);

    const auth: AuthProvider = {
      baseUrl: () => this.settings.baseUrl,
      token: () => this.settings.token,
    };
    this.client = new BackendClient(new RequestUrlTransport(), auth);

    this.statusEl = this.addStatusBarItem();
    this.updateStatus();

    this.addSettingTab(new LlmGraphSettingTab(this.app, this));
    this.registerCommands();

    // Sync on load if we have a session, then on the configured interval.
    if (this.canSync()) {
      this.app.workspace.onLayoutReady(() => void this.runSync("auto"));
    }
    this.applyInterval();
  }

  onunload(): void {
    this.clearInterval();
  }

  // ── sync orchestration ────────────────────────────────────────────────────

  canSync(): boolean {
    return !!this.settings.baseUrl && !!this.settings.token;
  }

  private newEngine(): SyncEngine {
    const vault = new ObsidianVaultIO(this.app.vault, this.settings.managedFolder);
    return new SyncEngine({
      client: this.client,
      vault,
      index: this.index,
      settings: this.settings,
      state: this.state,
      persist: () => this.saveAll(),
      log: (m) => console.log("[llm-graph]", m),
    });
  }

  /** Run a sync. `mode`: "auto" = incremental-or-full; "full" = forced rebuild. */
  async runSync(mode: "auto" | "full"): Promise<void> {
    if (this.syncing) {
      new Notice("LLM Graph: a sync is already running.");
      return;
    }
    if (!this.canSync()) {
      new Notice("LLM Graph: sign in first (Settings → LLM Note Graph Connector).");
      return;
    }
    this.syncing = true;
    this.updateStatus("syncing…");
    try {
      const engine = this.newEngine();
      const result: SyncResult = mode === "full" ? await engine.fullSync() : await engine.sync();
      this.updateStatus();
      if (mode === "full" || result.written || result.deleted) {
        new Notice(`LLM Graph: ${result.entities} entities · ${result.edges} edges (${result.written} written, ${result.deleted} removed).`);
      }
    } catch (e) {
      this.handleSyncError(e);
    } finally {
      this.syncing = false;
    }
  }

  private handleSyncError(e: unknown): void {
    if (e instanceof ApiError && e.status === 401) {
      // Remote sign-out / password change / expiry. Clear the token; keep the vault.
      this.settings.token = "";
      void this.saveAll();
      this.clearInterval();
      this.updateStatus("signed out");
      new Notice("LLM Graph: signed out (session revoked). Sign in again in settings.");
      return;
    }
    const msg = e instanceof ApiError ? e.message : (e as Error)?.message ?? String(e);
    this.updateStatus("error");
    new Notice(`LLM Graph sync failed: ${msg}`);
    console.error("[llm-graph] sync failed", e);
  }

  // ── auth actions (called from the settings tab) ─────────────────────────────

  async login(username: string, password: string, deviceName: string, totpCode = ""): Promise<void> {
    const res = await this.client.login(username, password, deviceName, totpCode);
    this.settings.token = res.token;
    this.settings.deviceId = res.device_id;
    this.settings.deviceName = res.name || deviceName;
    await this.saveAll();
    this.updateStatus();
    this.applyInterval();
    await this.runSync("auto");
  }

  async logout(): Promise<void> {
    try {
      await this.client.logout();
    } catch {
      /* revoke best-effort; clear locally regardless */
    }
    this.settings.token = "";
    this.settings.deviceId = "";
    await this.saveAll();
    this.clearInterval();
    this.updateStatus();
    new Notice("LLM Graph: signed out.");
  }

  // ── commands, status, interval ──────────────────────────────────────────────

  private registerCommands(): void {
    this.addCommand({ id: "pull-now", name: "Pull now (incremental sync)", callback: () => void this.runSync("auto") });
    this.addCommand({ id: "full-resync", name: "Full re-sync (rebuild)", callback: () => void this.runSync("full") });
    this.addCommand({ id: "open-graph-index", name: "Open graph index", callback: () => void this.openIndex() });
    this.addCommand({ id: "sync-status", name: "Show sync status", callback: () => new Notice(this.statusText()) });
  }

  private async openIndex(): Promise<void> {
    const path = normalizePath(`${this.settings.managedFolder}/${INDEX_PATH}`);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf(false).openFile(file);
    } else {
      new Notice("LLM Graph: no index yet — run a sync first.");
    }
  }

  applyInterval(): void {
    this.clearInterval();
    const mins = this.settings.pollIntervalMinutes;
    if (this.canSync() && mins > 0) {
      this.intervalId = window.setInterval(() => void this.runSync("auto"), mins * 60_000);
      this.registerInterval(this.intervalId);
    }
  }

  private clearInterval(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  private statusText(): string {
    if (!this.settings.token) return "LLM Graph: signed out";
    const ent = this.index.renderableEntities().length;
    const edg = this.index.edgeCount();
    return `LLM Graph: ${ent} ent · ${edg} edg · cursor ${this.state.cursor}`;
  }

  updateStatus(suffix?: string): void {
    if (!this.statusEl) return;
    this.statusEl.setText(suffix ? `LLM Graph: ${suffix}` : this.statusText());
  }

  // ── persistence ─────────────────────────────────────────────────────────────

  private async loadAll(): Promise<void> {
    const data = (await this.loadData()) as Partial<PersistedData> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(data?.settings ?? {}) };
    this.state = { ...EMPTY_STATE, ...(data?.state ?? {}) };
  }

  async saveAll(): Promise<void> {
    const data: PersistedData = { settings: this.settings, state: this.state };
    await this.saveData(data);
  }
}
