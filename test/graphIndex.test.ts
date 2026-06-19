import { describe, it, expect } from "vitest";
import { GraphIndex } from "../src/core/graphIndex";
import { entity, edge } from "./fakes";

describe("GraphIndex", () => {
  function seeded(): GraphIndex {
    const idx = new GraphIndex();
    idx.seedEntities([
      entity("jason", "Jason", "person", { aliases: ["J"] }),
      entity("korsmet", "Korsmet", "org"),
      entity("sarah", "Sarah", "person"),
    ]);
    idx.seedEdges([
      edge("e1", "jason", "korsmet", "works_at"),
      edge("e2", "jason", "sarah", "works_with"),
    ]);
    return idx;
  }

  it("resolves names and paths", () => {
    const idx = seeded();
    expect(idx.resolveName("jason")).toBe("Jason");
    expect(idx.pathFor("jason")).toBe("People/Jason.md");
    expect(idx.pathFor("korsmet")).toBe("Organizations/Korsmet.md");
  });

  it("returns outgoing edges of an entity", () => {
    const idx = seeded();
    const out = idx.outEdgesOf("jason").map((e) => e.edge_id).sort();
    expect(out).toEqual(["e1", "e2"]);
    expect(idx.inEdgesOf("korsmet").map((e) => e.edge_id)).toEqual(["e1"]);
  });

  it("resolves attribute links by name and alias (case-insensitive)", () => {
    const idx = seeded();
    expect(idx.resolveAttrLink("korsmet")).toBe("Korsmet");
    expect(idx.resolveAttrLink("  J ")).toBe("Jason"); // alias
    expect(idx.resolveAttrLink("nobody")).toBeNull();
  });

  it("follows merges so links point at the survivor, and the merged entity gets no note", () => {
    const idx = seeded();
    idx.upsertEntity(entity("sarah", "Sarah", "person", { merged_into: "jason" }));
    expect(idx.resolveName("sarah")).toBe("Jason"); // redirect to survivor
    expect(idx.isRenderable("sarah")).toBe(false);
    expect(idx.renderableEntities().map((e) => e.entity_id).sort()).toEqual(["jason", "korsmet"]);
  });

  it("marks edge-neighbors dirty on rename (their wikilinks use the name)", () => {
    const idx = seeded();
    const affected = idx.upsertEntity(entity("korsmet", "Korsmet Industries", "org"));
    expect(affected.has("korsmet")).toBe(true);
    expect(affected.has("jason")).toBe(true); // neighbor via e1
    expect(idx.pathFor("korsmet")).toBe("Organizations/Korsmet Industries.md");
  });

  it("marks neighbors dirty on delete and drops the entity", () => {
    const idx = seeded();
    const affected = idx.deleteEntity("korsmet");
    expect(affected.has("jason")).toBe(true);
    expect(idx.getEntity("korsmet")).toBeUndefined();
    expect(idx.resolveName("korsmet")).toBeNull();
  });

  it("flags both colliding entities when a name collision is created", () => {
    const idx = seeded();
    // add a second 'Korsmet' of a different type → both should re-render with (type) suffix
    const affected = idx.upsertEntity(entity("k2", "Korsmet", "place"));
    expect(affected.has("k2")).toBe(true);
    expect(affected.has("korsmet")).toBe(true);
    expect(idx.pathFor("korsmet")).toBe("Organizations/Korsmet (org).md");
    expect(idx.pathFor("k2")).toBe("Places/Korsmet (place).md");
  });

  it("upsert/delete edge reports both endpoints", () => {
    const idx = seeded();
    expect([...idx.upsertEdge(edge("e3", "sarah", "korsmet", "knows"))].sort()).toEqual(["korsmet", "sarah"]);
    expect([...idx.deleteEdge("e1")].sort()).toEqual(["jason", "korsmet"]);
    expect(idx.outEdgesOf("jason").map((e) => e.edge_id)).toEqual(["e2"]);
  });
});
