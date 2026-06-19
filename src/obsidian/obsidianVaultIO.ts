import { Vault, normalizePath } from "obsidian";
import type { VaultIO } from "../core/vaultIO";

/**
 * VaultIO over Obsidian's vault adapter.
 *
 * Two modes:
 *  - **subfolder** (`root = "Knowledge Base"`): the plugin owns just that subtree.
 *  - **whole vault** (`root = ""`): the entire vault IS the database — notes live at the
 *    root (`People/…`, `Organizations/…`) and delete-reconcile cleans up anything stale.
 *    Intended for a dedicated vault. `.`-folders (e.g. `.obsidian`, `.trash`) are always
 *    skipped, so plugin/app config is never touched.
 *
 * All paths in/out are root-relative ("People/Jason.md").
 */
export class ObsidianVaultIO implements VaultIO {
  /** "" for whole-vault mode, else "Knowledge Base/". */
  private readonly prefix: string;
  /** Directory to enumerate from: "/" at the vault root, else the normalized folder. */
  private readonly rootDir: string;

  constructor(private vault: Vault, root: string) {
    const clean = (root ?? "").trim().replace(/^\/+|\/+$/g, "");
    this.prefix = clean ? `${normalizePath(clean)}/` : "";
    this.rootDir = clean ? normalizePath(clean) : "/";
  }

  private get adapter() { return this.vault.adapter; }
  private abs(relPath: string): string { return normalizePath(this.prefix + relPath); }

  async list(): Promise<string[]> {
    if (!(await this.adapter.exists(this.rootDir))) return [];
    const out: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      const listing = await this.adapter.list(dir);
      for (const f of listing.files) {
        if (f.toLowerCase().endsWith(".md")) {
          out.push(this.prefix && f.startsWith(this.prefix) ? f.slice(this.prefix.length) : f);
        }
      }
      for (const sub of listing.folders) {
        if (this.isDotFolder(sub)) continue; // never descend into .obsidian/.trash/etc.
        await walk(sub);
      }
    };
    await walk(this.rootDir);
    return out;
  }

  async read(relPath: string): Promise<string | null> {
    const p = this.abs(relPath);
    if (!(await this.adapter.exists(p))) return null;
    return this.adapter.read(p);
  }

  async write(relPath: string, content: string): Promise<void> {
    const p = this.abs(relPath);
    await this.ensureParent(p);
    await this.adapter.write(p, content);
  }

  async remove(relPath: string): Promise<void> {
    const p = this.abs(relPath);
    if (await this.adapter.exists(p)) await this.adapter.remove(p);
    await this.pruneEmptyParents(p);
  }

  private isDotFolder(path: string): boolean {
    const base = path.split("/").pop() ?? "";
    return base.startsWith(".");
  }

  /** Create each ancestor folder of an absolute file path if missing. */
  private async ensureParent(absFile: string): Promise<void> {
    const segs = absFile.split("/");
    segs.pop(); // drop filename
    let cur = "";
    for (const seg of segs) {
      cur = cur ? `${cur}/${seg}` : seg;
      if (cur && !(await this.adapter.exists(cur))) {
        await this.adapter.mkdir(cur);
      }
    }
  }

  /** Walk up from a removed file, deleting now-empty managed folders so the vault
   *  doesn't accumulate empty directories (e.g. after a folder rename or cleanup).
   *  Stops at the managed root and never touches `.`-folders. */
  private async pruneEmptyParents(absFile: string): Promise<void> {
    let dir = absFile.split("/").slice(0, -1).join("/");
    const stop = this.rootDir === "/" ? "" : this.rootDir;
    while (dir && dir !== stop && !this.isDotFolder(dir)) {
      let listing;
      try {
        listing = await this.adapter.list(dir);
      } catch {
        return;
      }
      if (listing.files.length || listing.folders.length) return; // not empty → done
      try {
        await this.adapter.rmdir(dir, false);
      } catch {
        return;
      }
      dir = dir.split("/").slice(0, -1).join("/");
    }
  }
}
