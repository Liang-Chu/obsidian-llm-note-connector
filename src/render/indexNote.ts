import type { Entity } from "../types";
import { emitFrontmatter } from "./frontmatter";
import { folderForType } from "./sanitize";
import { MANAGED_MARKER } from "./note";

/**
 * The `_Index.md` MOC — the one file that DOES carry a "last synced" line (kept here,
 * not on every note, so a pull doesn't churn the whole vault). Counts are derived from
 * the renderable entity set.
 */
export function renderIndexNote(
  entities: Entity[],
  edgeCount: number,
  cursor: number,
  syncedAtISO: string,
  title = "Knowledge Base",
): string {
  // Aggregate by FOLDER (so distinct unmapped types don't each show as "Other").
  const byFolder = new Map<string, number>();
  for (const e of entities) {
    const f = folderForType(e.entity_type);
    byFolder.set(f, (byFolder.get(f) ?? 0) + 1);
  }

  const fm = emitFrontmatter([
    ["llm_connector", MANAGED_MARKER],
    ["tags", ["llm-graph-index"]],
  ]);

  const typeLine = [...byFolder.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([f, n]) => `${f} (${n})`)
    .join(" · ");

  return (
    `${fm}\n` +
    `# ${title}\n\n` +
    `Last synced **${syncedAtISO}** · **${entities.length}** entities · **${edgeCount}** edges · cursor \`${cursor}\`\n\n` +
    `## By type\n${typeLine || "_(empty)_"}\n`
  );
}

export const INDEX_PATH = "_Index.md";
