import { sha256Hex } from "./hash";

export interface WriteOp { path: string; content: string; hash: string; }
export interface ReconcilePlan {
  writes: WriteOp[];
  deletes: string[];
  /** New manifest (path → hash) reflecting exactly the desired set. */
  manifest: Record<string, string>;
}

/**
 * Full-sync reconcile: given the COMPLETE desired set of files, the prior manifest,
 * and what managed files actually exist on disk, compute the minimal writes + the
 * deletes.
 *
 * - write a file when its content hash changed OR it's missing on disk (so a note the
 *   user deleted is restored — the vault is a derived view).
 * - delete any managed file that exists (on disk or in the prior manifest) but is no
 *   longer desired (handles entity deletes, merges, renames, type-folder moves).
 */
export function reconcileFull(
  desired: Map<string, string>,
  priorManifest: Record<string, string>,
  existingPaths: string[],
): ReconcilePlan {
  const existing = new Set(existingPaths);
  const writes: WriteOp[] = [];
  const manifest: Record<string, string> = {};

  for (const [path, content] of desired) {
    const hash = sha256Hex(content);
    manifest[path] = hash;
    if (priorManifest[path] !== hash || !existing.has(path)) {
      writes.push({ path, content, hash });
    }
  }

  const deletes: string[] = [];
  const seen = new Set<string>([...Object.keys(priorManifest), ...existingPaths]);
  for (const path of seen) {
    if (!desired.has(path)) deletes.push(path);
  }

  return { writes, deletes: dedupe(deletes), manifest };
}

/**
 * Incremental reconcile: we only rendered a DIRTY subset. Apply explicit writes
 * (hash-guarded against the manifest) and explicit deletes, returning the updated
 * manifest. Unlike full reconcile, this never deletes files outside `deletePaths`.
 */
export function reconcileIncremental(
  rendered: Map<string, string>,
  deletePaths: string[],
  priorManifest: Record<string, string>,
): ReconcilePlan {
  const manifest: Record<string, string> = { ...priorManifest };
  const writes: WriteOp[] = [];

  for (const [path, content] of rendered) {
    const hash = sha256Hex(content);
    if (manifest[path] !== hash) {
      writes.push({ path, content, hash });
      manifest[path] = hash;
    }
  }

  const deletes = dedupe(deletePaths.filter((p) => !rendered.has(p)));
  for (const p of deletes) delete manifest[p];

  return { writes, deletes, manifest };
}

function dedupe(xs: string[]): string[] {
  return [...new Set(xs)];
}
