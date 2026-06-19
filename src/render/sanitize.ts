import type { Entity } from "../types";

// Characters Obsidian/OSes reject in filenames, plus the wikilink-significant ones.
// (`#`, `^`, `[`, `]`, `|` break links/headings; the rest are illegal on Windows.)
const ILLEGAL = /[\\/:*?"<>|#^[\]]/g;

/** Sanitize a canonical name into a safe note basename (no extension, no folder).
 *  Deterministic and lossless-ish: illegal chars → space, whitespace collapsed,
 *  trimmed, truncated to ~120 chars. Empty input falls back to "Untitled". */
export function sanitizeFilename(name: string): string {
  const cleaned = (name ?? "")
    .replace(ILLEGAL, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .trim()
    // A trailing dot makes an invalid Windows filename.
    .replace(/\.+$/, "")
    .trim();
  return cleaned || "Untitled";
}

/** Folder name for an entity type (organisation only; doesn't affect link resolution).
 *  Keys are the backend's CANONICAL types (see organizer core/models.py ENTITY_CLASS:
 *  person, organization, geolocation, concept, category, document, software, hardware,
 *  idea, event, project). Alias spellings are also mapped, defensively. */
const TYPE_FOLDER: Record<string, string> = {
  person: "People",
  organization: "Organizations",
  geolocation: "Places",
  concept: "Concepts",
  category: "Topics",
  document: "Documents",
  software: "Software",
  hardware: "Hardware",
  idea: "Ideas",
  event: "Events",
  project: "Projects",
  // alias spellings (in case a raw, un-canonicalised type ever arrives)
  org: "Organizations",
  company: "Organizations",
  team: "Organizations",
  place: "Places",
  location: "Places",
  geo: "Places",
  book: "Documents",
  doc: "Documents",
  file: "Documents",
  paper: "Documents",
  tool: "Software",
  app: "Software",
  system: "Software",
  platform: "Software",
  device: "Hardware",
  machine: "Hardware",
  equipment: "Hardware",
  topic: "Topics",
  tag: "Topics",
};

export function folderForType(entityType: string): string {
  return TYPE_FOLDER[entityType] || "Other";
}

/**
 * Assign every entity a UNIQUE note basename. Identity is entity_id; the basename
 * is cosmetic but must be unique so `[[Name]]` resolves unambiguously.
 *
 * Rule (matches PROJECTION_MAPPING §2): start from the sanitized canonical_name;
 * if two surviving entities sanitize to the same basename, suffix BOTH with their
 * type — `Mercury (place)` vs `Mercury (concept)`; if that still collides (same
 * name AND type), suffix with a short id slice to guarantee uniqueness.
 *
 * Returns a map entity_id → basename. Deterministic given the same input set
 * (entities are processed in a stable, id-sorted order so results don't depend on
 * arrival order).
 */
export function disambiguateNames(entities: Entity[]): Map<string, string> {
  // Stable order → deterministic suffixing regardless of input ordering.
  const sorted = [...entities].sort((a, b) => (a.entity_id < b.entity_id ? -1 : a.entity_id > b.entity_id ? 1 : 0));

  // Group by base sanitized name to detect collisions.
  const byBase = new Map<string, Entity[]>();
  for (const e of sorted) {
    const base = sanitizeFilename(e.canonical_name);
    const list = byBase.get(base) ?? [];
    list.push(e);
    byBase.set(base, list);
  }

  const out = new Map<string, string>();
  for (const [base, group] of byBase) {
    if (group.length === 1) {
      out.set(group[0].entity_id, base);
      continue;
    }
    // Collision on base name → add ` (type)`; resolve any remaining ties by id slice.
    const byTyped = new Map<string, Entity[]>();
    for (const e of group) {
      const typed = sanitizeFilename(`${base} (${e.entity_type})`);
      const list = byTyped.get(typed) ?? [];
      list.push(e);
      byTyped.set(typed, list);
    }
    for (const [typed, sub] of byTyped) {
      if (sub.length === 1) {
        out.set(sub[0].entity_id, typed);
      } else {
        for (const e of sub) {
          out.set(e.entity_id, sanitizeFilename(`${typed} ${e.entity_id.slice(-6)}`));
        }
      }
    }
  }
  return out;
}
