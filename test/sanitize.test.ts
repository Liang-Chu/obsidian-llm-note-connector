import { describe, it, expect } from "vitest";
import { sanitizeFilename, disambiguateNames, folderForType } from "../src/render/sanitize";
import { entity } from "./fakes";

describe("sanitizeFilename", () => {
  it("replaces illegal + wikilink-breaking chars", () => {
    expect(sanitizeFilename('a/b:c*d?e"f<g>h|i#j^k[l]m')).toBe("a b c d e f g h i j k l m");
  });
  it("collapses whitespace and trims", () => {
    expect(sanitizeFilename("  hello   world  ")).toBe("hello world");
  });
  it("falls back to Untitled for empty/illegal-only", () => {
    expect(sanitizeFilename("")).toBe("Untitled");
    expect(sanitizeFilename("///")).toBe("Untitled");
  });
  it("strips a trailing dot (invalid on Windows)", () => {
    expect(sanitizeFilename("Mr. Smith.")).toBe("Mr. Smith");
  });
  it("truncates very long names", () => {
    expect(sanitizeFilename("x".repeat(300)).length).toBeLessThanOrEqual(120);
  });
});

describe("disambiguateNames", () => {
  it("keeps unique names as-is", () => {
    const m = disambiguateNames([entity("1", "Jason"), entity("2", "Sarah")]);
    expect(m.get("1")).toBe("Jason");
    expect(m.get("2")).toBe("Sarah");
  });
  it("suffixes cross-type collisions with the type", () => {
    const m = disambiguateNames([
      entity("1", "Mercury", "place"),
      entity("2", "Mercury", "concept"),
    ]);
    expect(m.get("1")).toBe("Mercury (place)");
    expect(m.get("2")).toBe("Mercury (concept)");
  });
  it("falls back to an id slice when name AND type collide", () => {
    const m = disambiguateNames([
      entity("aaaaaa", "Mercury", "concept"),
      entity("bbbbbb", "Mercury", "concept"),
    ]);
    expect(m.get("aaaaaa")).toBe("Mercury (concept) aaaaaa");
    expect(m.get("bbbbbb")).toBe("Mercury (concept) bbbbbb");
  });
  it("is deterministic regardless of input order", () => {
    const a = disambiguateNames([entity("1", "X", "org"), entity("2", "X", "person")]);
    const b = disambiguateNames([entity("2", "X", "person"), entity("1", "X", "org")]);
    expect(a.get("1")).toBe(b.get("1"));
    expect(a.get("2")).toBe(b.get("2"));
  });
});

describe("folderForType", () => {
  it("maps known types and defaults unknown to Other", () => {
    expect(folderForType("person")).toBe("People");
    expect(folderForType("project")).toBe("Projects");
    expect(folderForType("weird")).toBe("Other");
  });
});
