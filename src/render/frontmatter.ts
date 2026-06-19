// Minimal, safe YAML frontmatter emitter. We only emit the small, known set of
// value shapes the projection uses (string, number, boolean, string[]), so we can
// avoid a YAML dependency and keep output deterministic. Anything that could break
// YAML is quoted.

type FmValue = string | number | boolean | string[] | null | undefined;

const NEEDS_QUOTE = /[:#\[\]{}",&*!|>'%@`]|^\s|\s$|^$|^-\s|^[-?]/;

function scalar(v: string | number | boolean): string {
  if (typeof v !== "string") return String(v);
  // Quote when the string contains YAML-significant chars or edge whitespace.
  if (NEEDS_QUOTE.test(v)) {
    return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return v;
}

/**
 * Emit a frontmatter block from ordered key/value pairs. Keys with null/undefined
 * values are skipped. Arrays render as inline flow lists `[a, b]` (quoted as needed);
 * an empty array is skipped. Returns "" if nothing to emit (no stray `---\n---`).
 */
export function emitFrontmatter(pairs: Array<[string, FmValue]>): string {
  const lines: string[] = [];
  for (const [key, value] of pairs) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      lines.push(`${key}: [${value.map((s) => scalar(s)).join(", ")}]`);
    } else {
      lines.push(`${key}: ${scalar(value)}`);
    }
  }
  if (lines.length === 0) return "";
  return `---\n${lines.join("\n")}\n---\n`;
}
