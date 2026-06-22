import { App, PluginSettingTab, Setting, Notice } from "obsidian";
import type LlmGraphPlugin from "./main";

/** Default device name shown in the portal's session list. */
function defaultDeviceName(): string {
  const host = (typeof navigator !== "undefined" && navigator.platform) || "device";
  return `Obsidian – ${host}`;
}

export class LlmGraphSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: LlmGraphPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;
    const signedIn = !!s.token;

    containerEl.createEl("h2", { text: "LLM Note Graph Connector" });
    containerEl.createEl("p", {
      text: "Read-only: projects your knowledge graph (entities + relationships) into this vault as linked notes. Edits here are overwritten on the next sync — write-back comes later.",
      cls: "setting-item-description",
    });

    // ── Connection ────────────────────────────────────────────────────────────
    new Setting(containerEl)
      .setName("Backend URL")
      .setDesc("Base URL of your llm-note server, e.g. http://localhost:8000")
      .addText((t) =>
        t.setPlaceholder("http://localhost:8000").setValue(s.baseUrl).onChange(async (v) => {
          s.baseUrl = v.trim();
          await this.plugin.saveAll();
        }),
      );

    if (signedIn) {
      new Setting(containerEl)
        .setName("Signed in")
        .setDesc(`Session "${s.deviceName || "this device"}" — revocable from your server portal. A revoked session signs this device out automatically.`)
        .addButton((b) =>
          b.setButtonText("Sign out").setWarning().onClick(async () => {
            await this.plugin.logout();
            this.display();
          }),
        );
    } else {
      this.renderLogin(containerEl);
    }

    // ── Projection options ────────────────────────────────────────────────────
    new Setting(containerEl).setName("Projection").setHeading();

    new Setting(containerEl)
      .setName("Managed folder")
      .setDesc("Folder the plugin owns; its notes are generated and overwritten. Leave EMPTY to use the WHOLE vault as the database (best for a dedicated vault). Only files the plugin generated are ever deleted — your own notes are left alone.")
      .addText((t) =>
        t.setPlaceholder("(empty = whole vault)").setValue(s.managedFolder).onChange(async (v) => {
          s.managedFolder = v.trim(); // empty → whole-vault mode
          await this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName("Auto-pull interval (minutes)")
      .setDesc("How often to pull changes automatically (it also syncs when Obsidian loads). 0 = manual only. Default 15.")
      .addText((t) =>
        t.setValue(String(s.pollIntervalMinutes)).onChange(async (v) => {
          const n = Math.max(0, Math.floor(Number(v) || 0));
          s.pollIntervalMinutes = n;
          await this.plugin.saveAll();
          this.plugin.applyInterval();
        }),
      );

    new Setting(containerEl)
      .setName("Generate index note")
      .setDesc('Create a summary note (entity/edge counts + last synced). Off by default — Obsidian would otherwise show it as a stray node in the graph view. The same info is in the status bar and the "Show sync status" command.')
      .addToggle((tg) =>
        tg.setValue(s.generateIndexNote).onChange(async (v) => {
          s.generateIndexNote = v;
          await this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName("Show incoming relationships")
      .setDesc('Also render a "Referenced by" section. Off by default — Obsidian\'s Backlinks pane already shows these.')
      .addToggle((tg) =>
        tg.setValue(s.showIncoming).onChange(async (v) => {
          s.showIncoming = v;
          await this.plugin.saveAll();
        }),
      );

    new Setting(containerEl)
      .setName("Entity types to sync")
      .setDesc("Comma-separated (e.g. person, org, project). Empty = all types.")
      .addText((t) =>
        t.setValue(s.entityTypes.join(", ")).onChange(async (v) => {
          s.entityTypes = v.split(",").map((x) => x.trim()).filter(Boolean);
          await this.plugin.saveAll();
        }),
      );

    // ── Actions ───────────────────────────────────────────────────────────────
    new Setting(containerEl).setName("Sync").setHeading();
    new Setting(containerEl)
      .setName("Run sync")
      .setDesc("Pull now (incremental) or rebuild the whole projection.")
      .addButton((b) => b.setButtonText("Pull now").setCta().onClick(() => void this.plugin.runSync("auto")))
      .addButton((b) => b.setButtonText("Full re-sync").onClick(() => void this.plugin.runSync("full")));
  }

  private renderLogin(containerEl: HTMLElement): void {
    let username = "";
    let password = "";
    let deviceName = defaultDeviceName();
    let totpCode = "";

    new Setting(containerEl).setName("Sign in").setDesc("Use the same username/password as the management portal.").setHeading();

    new Setting(containerEl).setName("Username").addText((t) =>
      t.setPlaceholder("username").onChange((v) => (username = v.trim())),
    );
    new Setting(containerEl).setName("Password").addText((t) => {
      t.setPlaceholder("password").onChange((v) => (password = v));
      t.inputEl.type = "password";
    });

    // 2FA code (ADR 0029). Required only when two-factor is enabled on the server;
    // we surface it as required if GET /api/auth/config says so, but always accept it.
    const totpSetting = new Setting(containerEl)
      .setName("2FA code")
      .setDesc("Only if two-factor auth is enabled on your server (a 6-digit code, or a backup code). Leave blank otherwise.")
      .addText((t) => t.setPlaceholder("123456").onChange((v) => (totpCode = v.trim())));
    if (this.plugin.settings.baseUrl) {
      this.plugin.client.getAuthConfig().then((cfg) => {
        if (cfg?.totp_enabled) totpSetting.setDesc("⚠️ This server requires a two-factor code (6-digit, or a backup code).");
      });
    }

    new Setting(containerEl)
      .setName("Device name")
      .setDesc("Shown in the portal's session list, so you can recognise and revoke it.")
      .addText((t) => t.setValue(deviceName).onChange((v) => (deviceName = v.trim())));

    new Setting(containerEl).addButton((b) =>
      b
        .setButtonText("Sign in")
        .setCta()
        .onClick(async () => {
          if (!this.plugin.settings.baseUrl) return new Notice("Enter the backend URL first.");
          if (!username || !password) return new Notice("Enter username and password.");
          b.setDisabled(true).setButtonText("Signing in…");
          try {
            await this.plugin.login(username, password, deviceName || defaultDeviceName(), totpCode);
            new Notice("LLM Graph: signed in.");
            this.display();
          } catch (e) {
            new Notice(`Sign-in failed: ${friendlyAuthError(e)}`);
            b.setDisabled(false).setButtonText("Sign in");
          }
        }),
    );
  }
}

function friendlyAuthError(e: unknown): string {
  const status = (e as { status?: number })?.status;
  // 401 is a single, factor-agnostic failure (ADR 0029): bad password OR bad/missing 2FA code.
  if (status === 401) return "check your username, password, and (if enabled) 2FA code.";
  if (status === 409) return "the server has no login configured yet — set it in the portal first.";
  if (status === 429) return "too many attempts — wait ~15 minutes.";
  return (e as Error)?.message ?? String(e);
}
