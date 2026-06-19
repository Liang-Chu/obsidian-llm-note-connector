import { describe, it, expect } from "vitest";
import { SyncEngine } from "../src/core/syncEngine";
import { GraphIndex } from "../src/core/graphIndex";
import { DEFAULT_SETTINGS, EMPTY_STATE, type Settings, type PluginState } from "../src/types";
import { FakeBackend, FakeVault, entity, edge } from "./fakes";

function harness(backend: FakeBackend, over: Partial<Settings> = {}) {
  const vault = new FakeVault();
  const index = new GraphIndex();
  const state: PluginState = structuredClone(EMPTY_STATE);
  const settings: Settings = { ...DEFAULT_SETTINGS, baseUrl: "http://x", token: "t", ...over };
  let persists = 0;
  const engine = new SyncEngine({
    client: backend,
    vault,
    index,
    settings,
    state,
    persist: async () => { persists++; },
    now: () => "2026-06-19T12:00:00Z", // fixed clock → deterministic index note
  });
  return { engine, vault, index, state, persists: () => persists };
}

function baseGraph(): FakeBackend {
  const b = new FakeBackend();
  b.entities = [
    entity("jason", "Jason", "person", { summary: "Engineer.", attributes: { organization: "Korsmet" } }),
    entity("korsmet", "Korsmet", "org"),
  ];
  b.edges = [edge("e1", "jason", "korsmet", "works_at", { strength: 4 })];
  return b;
}

describe("SyncEngine — full sync", () => {
  it("writes one note per entity (in type folders), no index note by default", async () => {
    const { engine, vault, state } = harness(baseGraph());
    const res = await engine.fullSync();
    expect(res.mode).toBe("full");
    expect([...vault.files.keys()].sort()).toEqual(["Organizations/Korsmet.md", "People/Jason.md"]);
    expect(vault.files.get("People/Jason.md")).toContain("- **works at** → [[Korsmet]]");
    // organization attribute linked because Korsmet is a known entity
    expect(vault.files.get("People/Jason.md")).toContain('organization: "[[Korsmet]]"');
    expect(state.files["People/Jason.md"]).toBeTruthy(); // manifest recorded
    expect(state.entities.length).toBe(2); // index serialized into state
  });

  it("emits the index note only when enabled, titled after the folder", async () => {
    const { engine, vault } = harness(baseGraph(), { generateIndexNote: true, managedFolder: "Knowledge Base" });
    await engine.fullSync();
    expect(vault.files.has("_Index.md")).toBe(true);
    expect(vault.files.get("_Index.md")).toContain("# Knowledge Base");
    expect(vault.files.get("_Index.md")).toContain("## By type");
  });

  it("never deletes unmanaged user notes (whole-vault safety)", async () => {
    const { engine, vault } = harness(baseGraph());
    vault.files.set("My Private Note.md", "# mine\nnot managed by the plugin");
    await engine.fullSync();
    expect(vault.files.has("My Private Note.md")).toBe(true); // survived reconcile
    expect(vault.files.has("People/Jason.md")).toBe(true); // managed note written
  });

  it("does delete a STALE managed file (carries the marker, gone from the graph)", async () => {
    const { engine, vault } = harness(baseGraph());
    vault.files.set("Organizations/Ghost.md", "---\nllm_connector: managed\n---\n# Ghost");
    await engine.fullSync();
    expect(vault.files.has("Organizations/Ghost.md")).toBe(false);
  });

  it("is idempotent — a second sync writes and deletes nothing", async () => {
    const b = baseGraph();
    const { engine, vault } = harness(b);
    await engine.fullSync();
    const writesAfterFirst = vault.writes;
    await engine.sync(); // no changes in the feed → incremental no-op
    expect(vault.writes).toBe(writesAfterFirst);
    expect(vault.removes).toBe(0);
  });
});

describe("SyncEngine — incremental", () => {
  it("applies an edge upsert and re-renders both endpoints", async () => {
    const b = baseGraph();
    const { engine, vault } = harness(b);
    await engine.fullSync();
    b.pushEdge(edge("e2", "korsmet", "jason", "employs", { strength: 5 }));
    const res = await engine.sync();
    expect(res.mode).toBe("incremental");
    expect(vault.files.get("Organizations/Korsmet.md")).toContain("- **employs** → [[Jason]]");
  });

  it("renames an entity: updates neighbor links, deletes the old file, writes the new", async () => {
    const b = baseGraph();
    const { engine, vault, state } = harness(b);
    await engine.fullSync();
    b.pushEntity(entity("korsmet", "Korsmet Industries", "org"));
    await engine.sync();
    expect(vault.files.has("Organizations/Korsmet.md")).toBe(false);
    expect(vault.files.has("Organizations/Korsmet Industries.md")).toBe(true);
    // Jason's relationship now points at the renamed note
    expect(vault.files.get("People/Jason.md")).toContain("→ [[Korsmet Industries]]");
    expect(state.files["Organizations/Korsmet.md"]).toBeUndefined(); // manifest pruned
  });

  it("deletes an entity: removes its note and re-renders neighbors", async () => {
    const b = baseGraph();
    const { engine, vault } = harness(b);
    await engine.fullSync();
    b.deleteEntity("korsmet");
    await engine.sync();
    expect(vault.files.has("Organizations/Korsmet.md")).toBe(false);
    // Jason's edge target no longer resolves to a known entity; falls back to stored name
    expect(vault.files.get("People/Jason.md")).toContain("works at");
  });

  it("handles a merge: the merged note is removed, the survivor remains", async () => {
    const b = baseGraph();
    b.entities.push(entity("sarah", "Sarah", "person"));
    b.edges.push(edge("e3", "sarah", "korsmet", "works_at"));
    const { engine, vault } = harness(b);
    await engine.fullSync();
    expect(vault.files.has("People/Sarah.md")).toBe(true);
    b.pushEntity(entity("sarah", "Sarah", "person", { merged_into: "jason" }));
    await engine.sync();
    expect(vault.files.has("People/Sarah.md")).toBe(false);
    expect(vault.files.has("People/Jason.md")).toBe(true);
  });

  it("ignores unit_state changes (no entity files touched)", async () => {
    const b = baseGraph();
    const { engine, vault } = harness(b);
    await engine.fullSync();
    const before = new Set(vault.files.keys());
    b.pushUnitState("cap1:0");
    await engine.sync();
    // entity notes unchanged (only the index note may refresh for the new cursor)
    expect(vault.files.has("People/Jason.md")).toBe(true);
    expect(vault.files.has("Organizations/Korsmet.md")).toBe(true);
    expect([...vault.files.keys()].filter((p) => !before.has(p))).toEqual([]);
  });

  it("falls back to a full re-sync when the server cursor reset (snapshot)", async () => {
    const b = baseGraph();
    const { engine, vault, state } = harness(b);
    await engine.fullSync();
    // Simulate the client's cursor being ahead of the server (DB reset)
    state.cursor = 999999;
    b.deleteEntity("korsmet"); // change the snapshot truth too
    b.entities = b.entities.filter((e) => e.entity_id !== "korsmet");
    b.edges = [];
    const res = await engine.sync();
    expect(res.mode).toBe("full");
    expect(vault.files.has("Organizations/Korsmet.md")).toBe(false);
  });

  it("advances and persists the cursor after applying", async () => {
    const b = baseGraph();
    const { engine, state, persists } = harness(b);
    await engine.fullSync();
    const p0 = persists();
    b.pushEdge(edge("e2", "korsmet", "jason", "employs"));
    await engine.sync();
    expect(state.cursor).toBeGreaterThan(0);
    expect(persists()).toBeGreaterThan(p0);
  });
});
