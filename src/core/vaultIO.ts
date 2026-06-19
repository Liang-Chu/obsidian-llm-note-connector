// The vault write seam. Obsidian implements this over its Vault adapter
// (src/obsidian/obsidianVaultIO.ts), scoped to the managed root folder; tests pass a
// fake in-memory map. All paths are managed-root-relative (e.g. "People/Jason.md").

export interface VaultIO {
  /** Managed-root-relative paths of files the plugin currently owns on disk. */
  list(): Promise<string[]>;
  read(path: string): Promise<string | null>;
  /** Write content, creating any parent folders. Overwrites. */
  write(path: string, content: string): Promise<void>;
  /** Delete a managed file. No-op if it's already gone. */
  remove(path: string): Promise<void>;
}
