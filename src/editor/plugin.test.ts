import { describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { keymap, WidgetType } from "@codemirror/view";
import { createEditorState } from "./create-editor.js";
import {
  createMboxDecorationSetSafe,
  createMboxDecorationSetStrict,
  createMboxExtension,
  createContentMarkSpec,
  filterSpecsThroughDecorationFirewallRanges,
  sortDecorationFirewallRanges,
} from "./plugin.js";
import type { MboxDecorationSpec, MboxLineDecorationSpec, MboxWidgetDecorationSpec } from "./plugin.js";

describe("createMboxExtension", () => {
  it("adds plain-value plugin hooks without thunk indirection", () => {
    const command = () => true;
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              extensions: [EditorState.readOnly.of(true)],
              keymap: [{ key: "Mod-b", run: command }],
              theme: { ".cm-line": { color: "red" } },
              decorations: () => [{ from: 0, to: 1, className: "mbox-plain-hook" }],
            },
          ],
        }),
      ],
    });

    expect(state.facet(EditorState.readOnly)).toBe(true);
    expect(state.facet(keymap).flat()).toContainEqual({ key: "Mod-b", run: command });
  });

});

describe("decoration firewall range lookup", () => {
  class ProbeWidget extends WidgetType {
    toDOM(): HTMLElement {
      return document.createElement("span");
    }
  }

  it("sorts ranges and filters half-open intersections without changing spec order", () => {
    // The empty, reversed, and NaN input ranges must vanish: under the
    // half-open predicate they can never intersect anything, and keeping
    // them would break the merged union's monotonic starts and ends (a NaN
    // endpoint would silently corrupt the binary search).
    const ranges = sortDecorationFirewallRanges([
      { from: 8, to: 10 },
      { from: 6, to: 6 },
      { from: 12, to: 7 },
      { from: Number.NaN, to: 5 },
      { from: 2, to: 5 },
    ]);
    const keptAtLeftBoundary: MboxDecorationSpec = { type: "mark", from: 0, to: 2, className: "left" };
    const crossingLeftBoundary: MboxDecorationSpec = { type: "mark", from: 1, to: 3, className: "crossing" };
    const keptWidgetAtEnd: MboxDecorationSpec = { type: "widget", from: 5, widget: new ProbeWidget() };
    const blockedWidgetInside: MboxDecorationSpec = { type: "widget", from: 4, widget: new ProbeWidget() };
    const line: MboxDecorationSpec = { type: "line", from: 3, className: "line" };
    const lineRange: MboxDecorationSpec = { type: "lineRange", from: 3, to: 9, className: "line-range" };
    const keptAfterRanges: MboxDecorationSpec = { type: "mark", from: 10, to: 12, className: "after" };
    const blockedInSecondRange: MboxDecorationSpec = { type: "replace", from: 8, to: 9 };

    expect(ranges).toEqual([{ from: 2, to: 5 }, { from: 8, to: 10 }]);
    expect(filterSpecsThroughDecorationFirewallRanges([
      keptAfterRanges,
      crossingLeftBoundary,
      keptWidgetAtEnd,
      blockedWidgetInside,
      line,
      lineRange,
      keptAtLeftBoundary,
      blockedInSecondRange,
    ], ranges)).toEqual([
      keptAfterRanges,
      keptWidgetAtEnd,
      line,
      lineRange,
      keptAtLeftBoundary,
    ]);
  });
});

describe("createMboxDecorationSetStrict", () => {
  it("lowers a well-formed spec array to a sorted DecorationSet", () => {
    const state = EditorState.create({ doc: "abc" });
    const decorationSet = createMboxDecorationSetStrict(state, [
      { type: "mark", from: 1, to: 2, className: "x" },
    ]);

    expect(decorationSet.size).toBe(1);
  });

  it("drops empty mark and widget-less replace ranges", () => {
    const state = EditorState.create({ doc: "abc" });

    expect(createMboxDecorationSetStrict(state, [
      { type: "mark", from: 1, to: 1, className: "empty-mark" },
      { type: "replace", from: 2, to: 2 },
    ]).size).toBe(0);
  });

  it("promotes an empty replace range with a widget to a point widget", () => {
    const state = EditorState.create({ doc: "abc" });
    const widget = new (class extends WidgetType { toDOM(): HTMLElement { return document.createElement("span"); } })();

    expect(createMboxDecorationSetStrict(state, [{ type: "replace", from: 1, to: 1, widget }]).size).toBe(1);
  });

  it.each<MboxDecorationSpec>([
    { type: "mark", from: 2, to: 1, className: "backwards-mark" },
    { type: "replace", from: 2, to: 1 },
    { type: "lineRange", from: 2, to: 1, className: "backwards-line-range" },
  ])("throws for a reverse-ordered $type range", (spec) => {
    const state = EditorState.create({ doc: "abc" });

    expect(() => createMboxDecorationSetStrict(state, [spec])).toThrow(/from.*to|empty/i);
  });

  it.each<[string, { from: number; to: number }]>([
    ["an empty line range", { from: 1, to: 1 }],
    ["a non-empty line range within one line", { from: 0, to: 2 }],
  ])("keeps %s as one line with both boundary classes", (_description, range) => {
    const state = EditorState.create({ doc: "abc" });
    const decorations = createMboxDecorationSetStrict(state, [{ type: "lineRange", ...range, className: "range" }]);
    const classes: string[] = [];

    decorations.between(0, state.doc.length, (_from, _to, value) => {
      classes.push(value.spec.class);
    });

    expect(classes).toEqual(["range range-first range-last"]);
  });

  it.each<MboxDecorationSpec>([
    { type: "mark", from: -1, to: 1, className: "negative-mark" },
    { type: "replace", from: 0, to: 4 },
    { type: "widget", from: 4, widget: new (class extends WidgetType { toDOM(): HTMLElement { return document.createElement("span"); } })() },
  ])("rejects an out-of-bounds $type position through the decoration position validator", (spec) => {
    const state = EditorState.create({ doc: "abc" });

    expect(() => createMboxDecorationSetStrict(state, [spec])).toThrow(/Invalid decoration position .*: expected an integer from 0 to 3/);
  });

  it.each<MboxDecorationSpec>([
    { type: "line", from: 4, className: "out-of-bounds-line" },
    { type: "lineRange", from: 0, to: 4, className: "out-of-bounds-line-range" },
  ])("rejects an out-of-bounds $type position before resolving its line", (spec) => {
    const state = EditorState.create({ doc: "abc" });

    expect(() => createMboxDecorationSetStrict(state, [spec])).toThrow("Invalid decoration position 4: expected an integer from 0 to 3");
  });

  // Two axes: every non-integer VALUE class once (through one spec shape),
  // and every position FIELD of every spec type rejecting a non-integer.
  // The per-field cases are not redundant with the out-of-bounds cases
  // above -- a bounds check alone (position < 0 || position > length) is
  // false for NaN, so each field must reject non-integers on its own.
  it.each<[string, MboxDecorationSpec]>([
    ["NaN", { type: "mark", from: Number.NaN, to: 1, className: "mark" }],
    ["a fractional position", { type: "mark", from: 0.5, to: 1, className: "mark" }],
    ["positive infinity", { type: "mark", from: Number.POSITIVE_INFINITY, to: 1, className: "mark" }],
    ["negative infinity", { type: "mark", from: Number.NEGATIVE_INFINITY, to: 1, className: "mark" }],
  ])("rejects %s through the decoration position validator", (_description, spec) => {
    const state = EditorState.create({ doc: "abc" });

    expect(() => createMboxDecorationSetStrict(state, [spec])).toThrowError(
      expect.objectContaining({
        name: "RangeError",
        message: expect.stringMatching(/^Invalid decoration position .*: expected an integer from 0 to 3$/),
      }),
    );
  });

  it.each<[string, MboxDecorationSpec]>([
    ["an implicit mark's from", { from: Number.NaN, to: 1, className: "implicit-mark" }],
    ["a mark's to", { type: "mark", from: 1, to: Number.NaN, className: "mark" }],
    ["a replace's from", { type: "replace", from: Number.NaN, to: 1 }],
    ["a replace's to", { type: "replace", from: 1, to: Number.NaN }],
    ["a widget's from", { type: "widget", from: Number.NaN, widget: new (class extends WidgetType { toDOM(): HTMLElement { return document.createElement("span"); } })() }],
    ["a line's from", { type: "line", from: Number.NaN, className: "line" }],
    ["a line range's from", { type: "lineRange", from: Number.NaN, to: 1, className: "line-range" }],
    ["a line range's to", { type: "lineRange", from: 1, to: Number.NaN, className: "line-range" }],
  ])("rejects a non-integer in $0", (_description, spec) => {
    const state = EditorState.create({ doc: "abc" });

    expect(() => createMboxDecorationSetStrict(state, [spec])).toThrowError(
      new RangeError("Invalid decoration position NaN: expected an integer from 0 to 3"),
    );
  });
});

describe("createContentMarkSpec", () => {
  it("creates one inclusive mark spec", () => {
    expect(createContentMarkSpec(1, 2, "x")).toEqual({
      type: "mark", from: 1, to: 2, className: "x", inclusiveStart: true, inclusiveEnd: true,
    });
  });

  it("keeps an empty range for lowering to handle", () => {
    expect(createContentMarkSpec(1, 1, "x")).toEqual({
      type: "mark", from: 1, to: 1, className: "x", inclusiveStart: true, inclusiveEnd: true,
    });
  });

  it("keeps a supplied semantic tag name on the mark spec", () => {
    expect(createContentMarkSpec(1, 2, "x", "strong")).toEqual({
      type: "mark", from: 1, to: 2, className: "x", tagName: "strong", inclusiveStart: true, inclusiveEnd: true,
    });
  });
});

describe("point decoration specs", () => {
  it("do not expose an unused to offset", () => {
    const line: MboxLineDecorationSpec = {
      type: "line", from: 0, className: "line",
      // @ts-expect-error -- line decorations are positioned by from only
      to: 0,
    };
    const widget: MboxWidgetDecorationSpec = {
      type: "widget", from: 0, widget: new (class extends WidgetType { toDOM(): HTMLElement { return document.createElement("span"); } })(),
      // @ts-expect-error -- widget decorations are positioned by from only
      to: 0,
    };
    void line;
    void widget;
  });

  it("allows a fractional widget side because it is ordering metadata, not a document position", () => {
    const state = EditorState.create({ doc: "abc" });
    const widget = new (class extends WidgetType { toDOM(): HTMLElement { return document.createElement("span"); } })();

    expect(createMboxDecorationSetStrict(state, [{ type: "widget", from: 1, widget, side: 0.5 }]).size).toBe(1);
  });
});

describe("createMboxDecorationSetSafe", () => {
  it("keeps the valid specs when one spec in the array is reverse ordered", () => {
    const state = EditorState.create({ doc: "abc" });
    const onDecorationError = vi.fn();
    const brokenSpec: MboxDecorationSpec = { type: "mark", from: 2, to: 1, className: "broken" };

    const decorationSet = createMboxDecorationSetSafe(state, [
      { type: "mark", from: 0, to: 1, className: "good-one" },
      brokenSpec,
      { type: "mark", from: 2, to: 3, className: "good-two" },
    ], onDecorationError);

    expect(decorationSet.size).toBe(2);
    expect(onDecorationError).toHaveBeenCalledWith({ phase: "lowering", error: expect.any(Error), spec: brokenSpec });
  });

  it("matches createMboxDecorationSetStrict's output when every spec is well-formed", () => {
    const state = EditorState.create({ doc: "abc" });
    const specs: MboxDecorationSpec[] = [
      { type: "mark", from: 0, to: 1, className: "a" },
      { type: "mark", from: 1, to: 2, className: "b" },
    ];

    const safeSet = createMboxDecorationSetSafe(state, specs);
    const strictSet = createMboxDecorationSetStrict(state, specs);

    expect(safeSet.size).toBe(strictSet.size);
  });

  it("contains an aggregation failure from deeply overlapping valid specs and reports it without provenance", { timeout: 15_000 }, () => {
    // Every spec here passes validation on its own; the failure exists only in
    // combination. CodeMirror's RangeSetBuilder recurses once per simultaneous
    // overlap, and ~10,000 identical marks overflow the call stack (measured;
    // the threshold is engine-dependent, so this uses a wide margin). The
    // margin is free: runtime is flat from 15k to 100k marks — the cost is the
    // build-until-overflow, not the count. The explicit timeout is for the
    // absolute cost: the two aggregation attempts take ~2s under coverage
    // instrumentation, which a loaded machine can push past the 5s default.
    // No single spec is responsible, so the report carries no spec or plugin
    // provenance. If a future CodeMirror release makes this aggregate cleanly,
    // the finalizer's catch is up for re-evaluation along with this test.
    const state = EditorState.create({ doc: "a" });
    const onDecorationError = vi.fn();
    const specs: MboxDecorationSpec[] = Array.from({ length: 100_000 }, () => ({ type: "mark", from: 0, to: 1, className: "x" }));

    // Strict first: if a future CodeMirror aggregates this cleanly, the test
    // stops here without building the huge set a second time.
    expect(() => createMboxDecorationSetStrict(state, specs)).toThrow(RangeError);

    const decorations = createMboxDecorationSetSafe(state, specs, onDecorationError);

    expect(decorations.size).toBe(0);
    expect(onDecorationError).toHaveBeenCalledWith({
      phase: "lowering",
      error: expect.objectContaining({ name: "RangeError" }),
    });
  });

  it("drops normalized empty ranges without reporting an error", () => {
    const state = EditorState.create({ doc: "abc" });
    const onDecorationError = vi.fn();

    const decorations = createMboxDecorationSetSafe(
      state,
      [
        { type: "mark", from: 1, to: 1, className: "empty-mark" },
        { type: "replace", from: 2, to: 2 },
        { type: "replace", from: 3, to: 3, widget: new (class extends WidgetType { toDOM(): HTMLElement { return document.createElement("span"); } })() },
      ],
      onDecorationError,
    );

    expect(decorations.size).toBe(1);
    expect(onDecorationError).not.toHaveBeenCalled();
  });

});
