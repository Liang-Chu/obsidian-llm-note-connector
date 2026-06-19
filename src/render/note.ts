import type { Entity, Edge, AttributeSchema } from "../types";
import { emitFrontmatter } from "./frontmatter";

export const MANAGED_MARKER = "managed";

export interface RenderContext {
  /** Resolve an entity_id to its disambiguated note basename (for wikilinks).
   *  Returns null when the id is unknown (then we fall back to the stored name). */
  resolveName: (entityId: string) => string | null;
  /** Resolve a free-text value to an entity basename if it names a known entity
   *  (case-insensitive match on canonical_name/alias). null = not an entity. */
  resolveAttrLink?: (value: string) => string | null;
  schema?: AttributeSchema;
  showIncoming?: boolean;
}

/** Humanise a snake_case key/relation: works_with → "works with". */
export function humanize(key: string): string {
  return (key || "").replace(/_/g, " ").trim();
}

/** Title-case a humanised attribute label for the `## Attributes` list. */
function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function wikilink(basename: string): string {
  return `[[${basename}]]`;
}

/** Resolve an edge's target to a wikilink basename: prefer id→basename (rename-safe),
 *  fall back to the edge's stored name. */
function targetBasename(ctx: RenderContext, id: string, storedName?: string): string {
  return ctx.resolveName(id) || storedName || id;
}

function sourceBasename(ctx: RenderContext, id: string, storedName?: string): string {
  return ctx.resolveName(id) || storedName || id;
}

/** Join non-null edge qualifiers as ` · `-separated italic detail. */
function qualifiers(edge: Edge): string {
  const parts: string[] = [];
  if (edge.strength !== null && edge.strength !== undefined && edge.strength !== "") {
    parts.push(`strength ${edge.strength}`);
  }
  if (edge.transformation) parts.push(String(edge.transformation));
  if (edge.cardinality) parts.push(String(edge.cardinality));
  return parts.length ? `  _(${parts.join(" · ")})_` : "";
}

/** Stable edge sort: by relation, then target/source name, then id. */
function sortEdges(edges: Edge[], nameOf: (e: Edge) => string): Edge[] {
  return [...edges].sort((a, b) => {
    const r = a.relation.localeCompare(b.relation);
    if (r !== 0) return r;
    const n = nameOf(a).localeCompare(nameOf(b));
    if (n !== 0) return n;
    return a.edge_id.localeCompare(b.edge_id);
  });
}

interface AttrRendered {
  /** frontmatter pairs (raw schema-exact keys; entity values already wikilinked) */
  fmPairs: Array<[string, string | number | boolean | string[]]>;
  /** `## Attributes` list lines (humanised labels) */
  listLines: string[];
}

function isEmpty(v: unknown): boolean {
  return v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
}

/** Render one attribute value to a display string, wikilinking entity-named values. */
function valueToDisplay(ctx: RenderContext, v: unknown): string {
  if (typeof v === "string") {
    const link = ctx.resolveAttrLink?.(v);
    return link ? wikilink(link) : v;
  }
  return String(v);
}

function renderAttributes(ctx: RenderContext, entity: Entity): AttrRendered {
  const attrs = entity.attributes;
  const out: AttrRendered = { fmPairs: [], listLines: [] };
  if (!attrs || typeof attrs !== "object") return out;

  // Order: schema order for this type first, then any leftover keys alphabetically —
  // deterministic regardless of object key order on the wire.
  const schemaKeys = ctx.schema?.schema?.[entity.entity_type]?.map((d) => d.attr_key) ?? [];
  const present = Object.keys(attrs).filter((k) => !isEmpty(attrs[k]));
  const ordered = [
    ...schemaKeys.filter((k) => present.includes(k)),
    ...present.filter((k) => !schemaKeys.includes(k)).sort(),
  ];

  for (const key of ordered) {
    const v = attrs[key];
    const label = titleCase(humanize(key));
    if (Array.isArray(v)) {
      const items = v.filter((x) => !isEmpty(x)).map((x) => valueToDisplay(ctx, x));
      if (!items.length) continue;
      out.listLines.push(`- **${label}**: ${items.join(", ")}`);
      // Frontmatter: keep arrays as-is (linked items keep their [[...]] form).
      out.fmPairs.push([key, items]);
    } else {
      const display = valueToDisplay(ctx, v);
      out.listLines.push(`- **${label}**: ${display}`);
      out.fmPairs.push([key, display]);
    }
  }
  return out;
}

/**
 * Render one entity as a markdown note. PURE: same inputs → byte-identical output.
 * Deliberately carries NO per-sync timestamp (that would churn every file each pull);
 * "last synced" lives once in the index note instead.
 */
export function renderEntityNote(
  entity: Entity,
  outEdges: Edge[],
  inEdges: Edge[],
  ctx: RenderContext,
): string {
  const attr = renderAttributes(ctx, entity);

  const fm = emitFrontmatter([
    ["llm_connector", MANAGED_MARKER],
    ["entity_id", entity.entity_id],
    ["tags", [entity.entity_type]],
    ["aliases", (entity.aliases ?? []).filter((a) => a && a.trim())],
    ["mention_count", entity.eff_mentions ?? entity.mention_count ?? undefined as unknown as number],
    ["first_seen_at", entity.first_seen_at ?? undefined as unknown as string],
    ["last_mentioned_at", entity.last_mentioned_at ?? undefined as unknown as string],
    ...attr.fmPairs,
  ]);

  const blocks: string[] = [];
  blocks.push(`# ${entity.canonical_name}`);

  const summary = (entity.summary ?? "").trim();
  if (summary) blocks.push(`> ${summary.replace(/\n/g, "\n> ")}`);

  const body = (entity.body ?? "").trim();
  if (body) blocks.push(body);

  if (attr.listLines.length) {
    blocks.push(["## Attributes", ...attr.listLines].join("\n"));
  }

  const sortedOut = sortEdges(outEdges, (e) => e.to_name ?? "");
  if (sortedOut.length) {
    const lines = sortedOut.map((e) => {
      const target = targetBasename(ctx, e.to_entity_id, e.to_name);
      return `- **${humanize(e.relation)}** → ${wikilink(target)}${qualifiers(e)}`;
    });
    blocks.push(["## Relationships", ...lines].join("\n"));
  }

  if (ctx.showIncoming) {
    const sortedIn = sortEdges(inEdges, (e) => e.from_name ?? "");
    if (sortedIn.length) {
      const lines = sortedIn.map((e) => {
        const src = sourceBasename(ctx, e.from_entity_id, e.from_name);
        return `- ← **${humanize(e.relation)}** ${wikilink(src)}${qualifiers(e)}`;
      });
      blocks.push(["## Referenced by", ...lines].join("\n"));
    }
  }

  // fm already ends with a newline; one blank line between blocks; single trailing \n.
  return `${fm}\n${blocks.join("\n\n")}\n`;
}
