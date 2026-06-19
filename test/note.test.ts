import { describe, it, expect } from "vitest";
import { renderEntityNote, humanize, type RenderContext } from "../src/render/note";
import type { Entity, Edge, AttributeSchema } from "../src/types";
import { entity, edge } from "./fakes";

const names: Record<string, string> = {
  jason: "Jason",
  korsmet: "Korsmet",
  vancouver: "Vancouver",
  sarah: "Sarah Chen",
};

function ctx(over: Partial<RenderContext> = {}): RenderContext {
  return {
    resolveName: (id) => names[id] ?? null,
    resolveAttrLink: (v) => {
      const k = v.trim().toLowerCase();
      return k === "korsmet" ? "Korsmet" : k === "vancouver" ? "Vancouver" : null;
    },
    showIncoming: false,
    ...over,
  };
}

describe("humanize", () => {
  it("turns snake_case into words", () => {
    expect(humanize("works_with")).toBe("works with");
  });
});

describe("renderEntityNote", () => {
  const jason: Entity = entity("jason", "Jason", "person", {
    aliases: ["Jason Lee", "J"],
    summary: "Engineer at Korsmet.",
    eff_mentions: 7,
    attributes: { organization: "Korsmet", role: "Engineer", location: "Vancouver" },
  });
  const outEdges: Edge[] = [
    edge("e1", "jason", "sarah", "works_with", { strength: 4, transformation: "separate", cardinality: "many_to_many" }),
    edge("e2", "jason", "korsmet", "reports_to", { strength: 5 }),
  ];

  it("renders frontmatter, summary, attributes, and relationships", () => {
    const md = renderEntityNote(jason, outEdges, [], ctx());
    expect(md).toContain("llm_connector: managed");
    expect(md).toContain("entity_id: jason");
    expect(md).toContain("tags: [person]");
    expect(md).toContain("aliases: [Jason Lee, J]");
    expect(md).toContain("mention_count: 7");
    // entity-valued attributes become wikilinks (frontmatter quoted)
    expect(md).toContain('organization: "[[Korsmet]]"');
    expect(md).toContain("# Jason");
    expect(md).toContain("> Engineer at Korsmet.");
    expect(md).toContain("## Attributes");
    expect(md).toContain("- **Organization**: [[Korsmet]]");
    expect(md).toContain("- **Role**: Engineer");
    expect(md).toContain("## Relationships");
    // edges sorted by relation: reports_to before works_with
    const rel = md.slice(md.indexOf("## Relationships"));
    expect(rel.indexOf("reports to")).toBeLessThan(rel.indexOf("works with"));
    expect(md).toContain("- **works with** → [[Sarah Chen]]  _(strength 4 · separate · many_to_many)_");
    expect(md).toContain("- **reports to** → [[Korsmet]]  _(strength 5)_");
  });

  it("is deterministic (byte-identical on repeat)", () => {
    expect(renderEntityNote(jason, outEdges, [], ctx())).toBe(renderEntityNote(jason, outEdges, [], ctx()));
  });

  it("carries no per-sync timestamp (so files don't churn)", () => {
    const md = renderEntityNote(jason, outEdges, [], ctx());
    expect(md).not.toMatch(/synced_at/);
  });

  it("renders authored body verbatim under the summary", () => {
    const proj = entity("p1", "Warehouse Revamp", "project", {
      summary: "Receiving rework.",
      body: "Rebuild of receiving. [[Jason]] owns rollout.",
    });
    const md = renderEntityNote(proj, [], [], ctx());
    const afterSummary = md.slice(md.indexOf("> Receiving rework."));
    expect(afterSummary).toContain("Rebuild of receiving. [[Jason]] owns rollout.");
    expect(md.indexOf("Rebuild of receiving")).toBeGreaterThan(md.indexOf("> Receiving rework."));
  });

  it("falls back to stored edge name when the id is unknown", () => {
    const e = edge("e9", "jason", "ghost", "knows", {});
    e.to_name = "Ghost Person";
    const md = renderEntityNote(jason, [e], [], ctx());
    expect(md).toContain("→ [[Ghost Person]]");
  });

  it("omits empty sections", () => {
    const bare = entity("x", "Bare", "concept");
    const md = renderEntityNote(bare, [], [], ctx());
    expect(md).not.toContain("## Attributes");
    expect(md).not.toContain("## Relationships");
    expect(md).not.toContain("aliases:");
    expect(md).toContain("# Bare");
  });

  it("renders incoming edges only when enabled", () => {
    const inEdge = edge("e3", "sarah", "jason", "mentor_of", {});
    inEdge.from_name = "Sarah Chen";
    expect(renderEntityNote(jason, [], [inEdge], ctx({ showIncoming: false }))).not.toContain("Referenced by");
    const withIn = renderEntityNote(jason, [], [inEdge], ctx({ showIncoming: true }));
    expect(withIn).toContain("## Referenced by");
    expect(withIn).toContain("- ← **mentor of** [[Sarah Chen]]");
  });

  it("orders attributes by schema, then leftover keys alphabetically", () => {
    const schema: AttributeSchema = {
      schema: { person: [{ attr_key: "role", value_type: "text" }, { attr_key: "organization", value_type: "text" }] },
    };
    const e = entity("z", "Z", "person", { attributes: { zeta: "1", organization: "Korsmet", role: "Eng", alpha: "2" } });
    const md = renderEntityNote(e, [], [], ctx({ schema }));
    const list = md.slice(md.indexOf("## Attributes"));
    // schema order first: Role, Organization; then leftovers alpha-sorted: Alpha, Zeta
    expect(list.indexOf("Role")).toBeLessThan(list.indexOf("Organization"));
    expect(list.indexOf("Organization")).toBeLessThan(list.indexOf("Alpha"));
    expect(list.indexOf("Alpha")).toBeLessThan(list.indexOf("Zeta"));
  });
});
