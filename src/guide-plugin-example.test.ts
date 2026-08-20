// Pins the reveal-pattern plugin example in docs/guide.md ("Writing your own
// plugin"). The plugin below mirrors the guide's code verbatim — only the
// import specifiers differ (source barrels here, package names there). If a
// public-surface change breaks this file, the guide's example is broken too.
import { describe, expect, it } from "vitest";
import type { Text } from "@codemirror/state";
import { createContentMarkSpec, type MboxDecorationSpec, type MboxPlugin } from "./index.js";
import { createTestContext, validateDecorationSpecs } from "./testing.js";

// ==text== renders highlighted, with the == markers hidden until edited.
const cache = new WeakMap<Text, { from: number; to: number; line: number }[]>();

function parseHighlights(doc: Text) {
  const cached = cache.get(doc);
  if (cached) return cached;
  const spans = [...doc.toString().matchAll(/==([^=\n]+)==/g)].map((match) => ({
    from: match.index,
    to: match.index + match[0].length,
    line: doc.lineAt(match.index).number,
  }));
  cache.set(doc, spans);
  return spans;
}

const highlightPlugin: MboxPlugin = {
  theme: { ".my-highlight": { backgroundColor: "#fff3b0" } },
  decorations: ({ state, activeLineNumbers }) =>
    parseHighlights(state.doc).flatMap((span): MboxDecorationSpec[] => {
      const content = createContentMarkSpec(span.from + 2, span.to - 2, "my-highlight");
      return activeLineNumbers.has(span.line)
        ? [content]
        : [
            content,
            { type: "replace", from: span.from, to: span.from + 2 },
            { type: "replace", from: span.to - 2, to: span.to },
          ];
    }),
};

function specsFor(doc: string, options?: Parameters<typeof createTestContext>[1]): MboxDecorationSpec[] {
  const context = createTestContext(doc, options);
  const specs = highlightPlugin.decorations!(context) as MboxDecorationSpec[];
  validateDecorationSpecs(context, specs);
  return specs;
}

describe("guide example: reveal-pattern highlight plugin", () => {
  it("hides both markers and marks the content on an idle line", () => {
    expect(specsFor("some ==bright== words")).toEqual([
      expect.objectContaining({ from: 7, to: 13, className: "my-highlight" }),
      { type: "replace", from: 5, to: 7 },
      { type: "replace", from: 13, to: 15 },
    ]);
  });

  it("reveals the raw markers when the caret is on the span's line", () => {
    expect(specsFor("some ==bright== words", { selection: 0 })).toEqual([
      expect.objectContaining({ from: 7, to: 13, className: "my-highlight" }),
    ]);
  });

  it("keeps a span on another line hidden while the caret edits line one", () => {
    expect(specsFor("plain\n==lit==", { selection: 0 })).toEqual([
      expect.objectContaining({ from: 8, to: 11, className: "my-highlight" }),
      { type: "replace", from: 6, to: 8 },
      { type: "replace", from: 11, to: 13 },
    ]);
  });

  it("reuses the cached parse for the same document object", () => {
    const context = createTestContext("==a==");
    expect(parseHighlights(context.state.doc)).toBe(parseHighlights(context.state.doc));
  });

  it("validateDecorationSpecs rejects a reversed range as the guide promises", () => {
    const context = createTestContext("abc");
    expect(() => validateDecorationSpecs(context, [{ type: "mark", from: 2, to: 1, className: "x" }])).toThrow();
  });
});
