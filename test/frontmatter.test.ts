import { describe, it, expect } from "vitest";
import { emitFrontmatter } from "../src/render/frontmatter";

describe("emitFrontmatter", () => {
  it("returns empty string when nothing to emit", () => {
    expect(emitFrontmatter([["a", null], ["b", undefined]])).toBe("");
  });
  it("emits scalars and skips null/undefined", () => {
    expect(emitFrontmatter([["entity_id", "01J"], ["mention_count", 7], ["x", null]]))
      .toBe("---\nentity_id: 01J\nmention_count: 7\n---\n");
  });
  it("quotes values with YAML-significant chars (e.g. wikilinks)", () => {
    expect(emitFrontmatter([["organization", "[[Korsmet]]"]]))
      .toBe('---\norganization: "[[Korsmet]]"\n---\n');
  });
  it("renders arrays as flow lists and skips empty arrays", () => {
    expect(emitFrontmatter([["tags", ["person"]], ["aliases", []]]))
      .toBe("---\ntags: [person]\n---\n");
  });
  it("quotes array items needing quotes", () => {
    expect(emitFrontmatter([["aliases", ["Jason Lee", "[[x]]"]]]))
      .toBe('---\naliases: [Jason Lee, "[[x]]"]\n---\n');
  });
});
