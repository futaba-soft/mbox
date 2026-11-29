// Smoke-tests the packed artifact — the thing `npm publish` ships — not src/.
// Unit tests import source through a bundler alias, so exports-map, `files`,
// and dist-resolution mistakes are invisible to them; this catches those by
// packing the tarball, installing it into a throwaway project next to the
// declared peer dependencies, importing every public subpath, and mounting one
// real editor in a happy-dom document.
//
// Run via `npm run test:package` (which builds first; `npm pack` itself does
// not trigger prepublishOnly).
//
// `--import-only` skips the happy-dom install and the editor mount, leaving
// subpath resolution and the pure API assertions. That is the deepest check
// possible on Node 18: the `engines` floor the package declares to consumers
// is below the floor of the dev toolchain (vite 7 / happy-dom need >=20), so
// the Node 18 CI job runs this mode against a dist built on a newer Node.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

function run(command, args, cwd) {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

const importOnly = process.argv.includes("--import-only");

const SMOKE_DOM_IMPORT = `import { GlobalRegistrator } from "@happy-dom/global-registrator";`;

const SMOKE_DOM = `
// One real editor against the DOM: the most load-bearing peer integration.
GlobalRegistrator.register();
const parent = document.createElement("div");
document.body.appendChild(parent);
const view = root.createMboxEditor({ parent, doc: "[Page]" });
assert.ok(parent.querySelector(".cm-editor"), "editor mounted");
view.destroy();
await GlobalRegistrator.unregister();
`;

const SMOKE = `
${importOnly ? "" : SMOKE_DOM_IMPORT}
import assert from "node:assert/strict";

// Every exports-map subpath must resolve from the installed package.
const root = await import("@futaba-soft/mbox");
const testing = await import("@futaba-soft/mbox/testing");
const gfm = await import("@futaba-soft/mbox/gfm");
const hatena = await import("@futaba-soft/mbox/hatena");
const scrapbox = await import("@futaba-soft/mbox/scrapbox");

// createDocumentCache is the only removed API with a runtime value. Type-only
// exports are checked by the consumer typecheck below.
assert.ok(!("createDocumentCache" in root), "createDocumentCache is not importable from the package root");

// Pure paths: parser and the public plugin-author test helpers.
assert.equal(root.parseMboxDocument("# Hello").blocks[0]?.type, "heading");
const context = testing.createTestContext("plain");
testing.validateDecorationSpecs(context, []);

// Per-notation state construction (no DOM required).
gfm.createGfmEditorState({ doc: "# Hello" });
hatena.createHatenaEditorState({ doc: "*Title" });
scrapbox.createScrapboxEditorState({ doc: "Title" });
${importOnly ? "" : SMOKE_DOM}
console.log("smoke assertions passed");
`;

// This fixture is compiled from the installed consumer project so the package
// exports map and generated declaration files, rather than source aliases,
// define the public surface under test.
const PUBLIC_SURFACE = `
import { createContentMarkSpec, createEditorState, createMboxExtension } from "@futaba-soft/mbox";
import type { CreateEditorStateOptions, ImageKitMeasureClassNames, MboxPlugin, SharedMboxEditorOptions } from "@futaba-soft/mbox";

const imageKitMeasureClassNames: ImageKitMeasureClassNames = { measure: "measure" };
void imageKitMeasureClassNames;

const contentMark: {
  type?: "mark";
  from: number;
  to: number;
  className: string;
  inclusiveStart?: boolean;
  inclusiveEnd?: boolean;
} = createContentMarkSpec(1, 2, "content");
void contentMark;

// Keep the guide's plugin example type-checked against the installed package.
const todoHighlightPlugin: MboxPlugin = {
  theme: { ".todo-highlight": { backgroundColor: "#fff3b0" } },
  decorations: ({ state }) => {
    const index = state.doc.toString().indexOf("TODO");
    return index === -1
      ? []
      : [{ type: "mark", from: index, to: index + 4, className: "todo-highlight" }];
  },
};
void todoHighlightPlugin;

// The guide also shows a notation assembled from scratch rather than added to
// an existing one, so that path stays type-checked too.
const scratchNotationState = createEditorState({
  doc: "TODO: write docs",
  extensions: [createMboxExtension({ plugins: [todoHighlightPlugin] })],
});
void scratchNotationState;

// @ts-expect-error -- MboxPluginsOptions is not public
import type { MboxPluginsOptions } from "@futaba-soft/mbox";
// @ts-expect-error -- ParseMboxDocumentOptions is not public
import type { ParseMboxDocumentOptions } from "@futaba-soft/mbox";
// @ts-expect-error -- MboxBlockParser is not public
import type { MboxBlockParser } from "@futaba-soft/mbox";
// @ts-expect-error -- MboxBlockParserContext is not public
import type { MboxBlockParserContext } from "@futaba-soft/mbox";
// @ts-expect-error -- MboxBlockParseResult is not public
import type { MboxBlockParseResult } from "@futaba-soft/mbox";
// @ts-expect-error -- createDocumentCache is not public
import { createDocumentCache } from "@futaba-soft/mbox";
// @ts-expect-error -- createMarkSpec is not public
import { createMarkSpec } from "@futaba-soft/mbox";
// @ts-expect-error -- createReplaceSpec is not public
import { createReplaceSpec } from "@futaba-soft/mbox";
// @ts-expect-error -- createWidgetSpec is not public
import { createWidgetSpec } from "@futaba-soft/mbox";
// @ts-expect-error -- createMboxDecorationSet is not public
import { createMboxDecorationSet } from "@futaba-soft/mbox";
// @ts-expect-error -- DocumentCache is not public
import type { DocumentCache } from "@futaba-soft/mbox";
// @ts-expect-error -- DocumentCacheEntry is not public
import type { DocumentCacheEntry } from "@futaba-soft/mbox";
// @ts-expect-error -- ScrapboxInlineOptions is not public
import type { ScrapboxInlineOptions as RootScrapboxInlineOptions } from "@futaba-soft/mbox";
// @ts-expect-error -- ScrapboxInlineOptions is not public
import type { ScrapboxInlineOptions as SubpathScrapboxInlineOptions } from "@futaba-soft/mbox/scrapbox";

// Notation-specific APIs are subpath-only; keeping them out of the root makes
// the root entry point a focused mbox/core surface.
// @ts-expect-error -- gfmPlugins is not public from the root
import { gfmPlugins as rootGfmPlugins } from "@futaba-soft/mbox";
// @ts-expect-error -- gfmDefaultPresentationTheme is not public from the root
import { gfmDefaultPresentationTheme as rootGfmDefaultPresentationTheme } from "@futaba-soft/mbox";
// @ts-expect-error -- GfmDocument is not public from the root
import type { GfmDocument as RootGfmDocument } from "@futaba-soft/mbox";
// @ts-expect-error -- GfmPluginsOptions is not public from the root
import type { GfmPluginsOptions as RootGfmPluginsOptions } from "@futaba-soft/mbox";
import { gfmDefaultPresentationTheme, gfmPlugins } from "@futaba-soft/mbox/gfm";
import type { GfmDocument, GfmPluginsOptions } from "@futaba-soft/mbox/gfm";

// @ts-expect-error -- hatenaPlugins is not public from the root
import { hatenaPlugins as rootHatenaPlugins } from "@futaba-soft/mbox";
// @ts-expect-error -- hatenaDefaultPresentationTheme is not public from the root
import { hatenaDefaultPresentationTheme as rootHatenaDefaultPresentationTheme } from "@futaba-soft/mbox";
// @ts-expect-error -- HatenaDocument is not public from the root
import type { HatenaDocument as RootHatenaDocument } from "@futaba-soft/mbox";
// @ts-expect-error -- HatenaPluginsOptions is not public from the root
import type { HatenaPluginsOptions as RootHatenaPluginsOptions } from "@futaba-soft/mbox";
import { hatenaDefaultPresentationTheme, hatenaPlugins } from "@futaba-soft/mbox/hatena";
import type { HatenaDocument, HatenaPluginsOptions } from "@futaba-soft/mbox/hatena";

// @ts-expect-error -- scrapboxPlugins is not public from the root
import { scrapboxPlugins as rootScrapboxPlugins } from "@futaba-soft/mbox";
// @ts-expect-error -- scrapboxDefaultPresentationTheme is not public from the root
import { scrapboxDefaultPresentationTheme as rootScrapboxDefaultPresentationTheme } from "@futaba-soft/mbox";
// @ts-expect-error -- ScrapboxDocument is not public from the root
import type { ScrapboxDocument as RootScrapboxDocument } from "@futaba-soft/mbox";
// @ts-expect-error -- ScrapboxPluginsOptions is not public from the root
import type { ScrapboxPluginsOptions as RootScrapboxPluginsOptions } from "@futaba-soft/mbox";
import { scrapboxDefaultPresentationTheme, scrapboxPlugins } from "@futaba-soft/mbox/scrapbox";
import type { ScrapboxDocument, ScrapboxPluginsOptions } from "@futaba-soft/mbox/scrapbox";

// @ts-expect-error -- debugLineNumbers is not public
createEditorState({ debugLineNumbers: true } satisfies CreateEditorStateOptions);
// @ts-expect-error -- debugLineNumbers is not public
const options: SharedMboxEditorOptions = { debugLineNumbers: true };
void options;
`;

const PUBLIC_SURFACE_TSCONFIG = JSON.stringify(
  {
    compilerOptions: {
      module: "NodeNext",
      moduleResolution: "NodeNext",
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      target: "ES2022",
    },
    files: ["public-surface.ts"],
  },
  null,
  2,
);

const tmp = mkdtempSync(join(tmpdir(), "mbox-smoke-"));
try {
  console.log(`[package-smoke] packing into ${tmp}`);
  const packOutput = run("npm", ["pack", "--pack-destination", tmp], root);
  const tarball = packOutput.trim().split("\n").at(-1);

  writeFileSync(
    join(tmp, "package.json"),
    JSON.stringify({ name: "mbox-smoke", private: true, type: "module" }, null, 2),
  );

  const peers = Object.entries(pkg.peerDependencies).map(([name, range]) => `${name}@${range}`);
  const happyDomRange = pkg.devDependencies["happy-dom"];
  const domDeps = importOnly ? [] : [`happy-dom@${happyDomRange}`, `@happy-dom/global-registrator@${happyDomRange}`];
  console.log(`[package-smoke] installing tarball + peer dependencies${importOnly ? " (import-only)" : ""}`);
  run("npm", ["install", "--no-audit", "--no-fund", join(tmp, tarball), ...peers, ...domDeps], tmp);

  // Public docs linked from the packaged README must ship with the tarball.
  const packageDir = join(tmp, "node_modules", ...pkg.name.split("/"));
  const readmePath = join(packageDir, "README.md");
  const readme = readFileSync(readmePath, "utf8");
  const guideLink = readme.match(/\[guide\]\((\.\/docs\/guide\.md)\)/)?.[1];
  assert.ok(guideLink, "README links to ./docs/guide.md");
  const guidePath = fileURLToPath(new URL(guideLink, pathToFileURL(readmePath)));
  const guide = readFileSync(guidePath, "utf8");
  assert.match(guide, /^# Guide\s*$/m);
  assert.ok(guide.trim().length > "# Guide".length, "guide contains public documentation");

  writeFileSync(join(tmp, "smoke.mjs"), SMOKE);
  console.log("[package-smoke] running smoke.mjs");
  run("node", ["smoke.mjs"], tmp);
  writeFileSync(join(tmp, "public-surface.ts"), PUBLIC_SURFACE);
  writeFileSync(join(tmp, "tsconfig.json"), PUBLIC_SURFACE_TSCONFIG);
  console.log("[package-smoke] typechecking public-surface.ts as an installed consumer");
  run(join(root, "node_modules", ".bin", "tsc"), ["--project", "tsconfig.json"], tmp);
  console.log("[package-smoke] OK");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
