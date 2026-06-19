import { describe, it, expect } from "vitest";
import { reconcileFull, reconcileIncremental } from "../src/core/reconcile";
import { sha256Hex } from "../src/core/hash";

describe("reconcileFull", () => {
  it("writes new files and records the manifest", () => {
    const desired = new Map([["A.md", "a"], ["B.md", "b"]]);
    const plan = reconcileFull(desired, {}, []);
    expect(plan.writes.map((w) => w.path).sort()).toEqual(["A.md", "B.md"]);
    expect(plan.deletes).toEqual([]);
    expect(plan.manifest["A.md"]).toBe(sha256Hex("a"));
  });

  it("skips unchanged files (hash guard) but rewrites missing-on-disk ones", () => {
    const desired = new Map([["A.md", "a"], ["B.md", "b"]]);
    const prior = { "A.md": sha256Hex("a"), "B.md": sha256Hex("b") };
    // A exists on disk, B was deleted by the user → only B is rewritten
    const plan = reconcileFull(desired, prior, ["A.md"]);
    expect(plan.writes.map((w) => w.path)).toEqual(["B.md"]);
  });

  it("deletes managed files no longer desired (from manifest or disk)", () => {
    const desired = new Map([["A.md", "a"]]);
    const plan = reconcileFull(desired, { "Old.md": "h" }, ["A.md", "Stale.md"]);
    expect(plan.deletes.sort()).toEqual(["Old.md", "Stale.md"]);
  });

  it("is a no-op on a second identical run", () => {
    const desired = new Map([["A.md", "a"]]);
    const first = reconcileFull(desired, {}, []);
    const second = reconcileFull(desired, first.manifest, ["A.md"]);
    expect(second.writes).toEqual([]);
    expect(second.deletes).toEqual([]);
  });
});

describe("reconcileIncremental", () => {
  it("writes only changed renders and applies explicit deletes", () => {
    const prior = { "A.md": sha256Hex("a"), "B.md": sha256Hex("b") };
    const rendered = new Map([["A.md", "a"], ["B.md", "b2"]]); // A unchanged, B changed
    const plan = reconcileIncremental(rendered, ["C.md"], prior);
    expect(plan.writes.map((w) => w.path)).toEqual(["B.md"]);
    expect(plan.deletes).toEqual(["C.md"]);
    expect(plan.manifest["B.md"]).toBe(sha256Hex("b2"));
    expect(plan.manifest["C.md"]).toBeUndefined();
  });

  it("never deletes a path it also rendered", () => {
    const plan = reconcileIncremental(new Map([["A.md", "a"]]), ["A.md"], {});
    expect(plan.deletes).toEqual([]);
    expect(plan.writes.map((w) => w.path)).toEqual(["A.md"]);
  });
});
