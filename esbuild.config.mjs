import esbuild from "esbuild";
import builtins from "builtin-modules";

const production = process.argv[2] === "production";

const banner = `/* llm-note-obs-connector — generated bundle. Do not edit. Source in src/. */`;

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  // Obsidian provides these at runtime; never bundle them.
  external: ["obsidian", "electron", ...builtins],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: production ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  banner: { js: banner },
  minify: production,
});

if (production) {
  await ctx.rebuild();
  await ctx.dispose();
} else {
  await ctx.watch();
  console.log("[esbuild] watching…");
}
