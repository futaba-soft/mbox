import { Facet, Prec, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, keymap, type KeyBinding, type WidgetType } from "@codemirror/view";
import { getActiveLineNumbersFromView, type MboxActiveLineNumbers } from "./focused-line.js";
import { pointerLeaseController, pointerLeaseField } from "./pointer-lease.js";

// The plugin contract and its runtime: how an MboxPlugin's decoration output
// reaches the screen. In one update cycle the live facet builds a context
// (state + active lines), collects firewall ranges, asks every provider for
// specs, filters them through the firewall, validates and lowers each spec to
// CodeMirror decorations, and aggregates the sorted set -- containing plugin
// failures (throws, non-array or malformed plain-data returns, and spec
// combinations that break aggregation) as onDecorationError reports instead
// of letting them take the editor down. Adversarial exotic objects, such as
// Proxies with stateful traps, are outside this containment.

export type MboxThemeSpec = Parameters<typeof EditorView.theme>[0];

/**
 * Style the text in the range with a class (and optional attributes).
 * `inclusiveStart`/`inclusiveEnd` claim a widget/replace decoration that
 * starts/ends at the same position as this mark's own start/end, nesting it
 * inside this mark's DOM element instead of splitting it out as a sibling
 * (CodeMirror's default when a mark and a lower-precedence decoration share
 * a boundary offset).
 */
export interface MboxMarkDecorationSpec {
  type?: "mark";
  from: number;
  to: number;
  className: string;
  /** Optional semantic element used to wrap the marked content. */
  tagName?: string;
  attributes?: Record<string, string>;
  inclusiveStart?: boolean;
  inclusiveEnd?: boolean;
}

/**
 * Style the whole line containing `from` with a class (and optional
 * attributes). `from` may be ANY offset on the line — the renderer resolves
 * the line start.
 */
export interface MboxLineDecorationSpec {
  type: "line";
  from: number;
  className: string;
  attributes?: Record<string, string>;
}

/**
 * Hide the text in the range, optionally rendering a widget in its place.
 * The widget's own DOM carries any classes — CodeMirror does not apply a
 * class to a replace decoration.
 */
export interface MboxReplaceDecorationSpec {
  type: "replace";
  from: number;
  to: number;
  widget?: WidgetType;
}

/**
 * Render a widget at `from` without hiding any text. As with replace
 * decorations, classes live on the widget's own DOM.
 */
export interface MboxWidgetDecorationSpec {
  type: "widget";
  from: number;
  widget: WidgetType;
  /** Ordering relative to `from` and to other decorations at the same
   * position, as in CodeMirror's `Decoration.widget`. Defaults to 1 (the
   * after side), not CodeMirror's 0. */
  side?: number;
}

/**
 * Style the whole GROUP of lines containing `from`..`to` as one container.
 * Every line in the range gets `className` (and `attributes`); the renderer
 * additionally marks the boundary lines with `${className}-first` and
 * `${className}-last`, so CSS can draw real container edges (top border /
 * radius on -first, bottom on -last, left border on all).
 *
 * Ranges may nest or overlap — each lowers independently, so a line inside two
 * ranges carries both classes. For depth-dependent styling (nested quote
 * indent), pass a CSS custom property per range via `attributes`.
 *
 * The lines themselves always remain in the layout: mbox has no primitive for
 * removing a whole line (see the Decoration.replace boundary notes in todo.md),
 * so a hidden marker line inside a range renders as an empty styled row.
 */
export interface MboxLineRangeDecorationSpec {
  type: "lineRange";
  from: number;
  to: number;
  className: string;
  attributes?: Record<string, string>;
}

export type MboxDecorationSpec =
  | MboxMarkDecorationSpec
  | MboxLineDecorationSpec
  | MboxLineRangeDecorationSpec
  | MboxReplaceDecorationSpec
  | MboxWidgetDecorationSpec;

/**
 * The per-update context shared by every decoration provider: the editor
 * state, and the 1-based line numbers whose raw syntax is revealed (the
 * selected lines while the editor has focus).
 *
 * The context is deliberately notation-agnostic. A notation plugin reads its
 * parsed document with the matching public `getXxxDocumentFromState` accessor.
 */
export interface MboxDecorationContext {
  state: EditorState;
  activeLineNumbers: MboxActiveLineNumbers;
}
export type MboxDecorationProvider = (context: MboxDecorationContext) => MboxDecorationSpec[];

/** @internal An inactive source range whose non-owner decorations must not render. */
export interface MboxDecorationFirewallRange {
  from: number;
  to: number;
}
type MboxDecorationFirewallProvider = (context: MboxDecorationContext) => MboxDecorationFirewallRange[];

export interface MboxDecorationProviderEntry {
  provider: MboxDecorationProvider;
  firewallRanges?: MboxDecorationFirewallProvider;
  pluginName?: string;
  pluginIndex?: number;
}

export interface CreateMboxExtensionOptions {
  plugins?: MboxPlugin[];
  /**
   * Called for each recoverable decoration failure (a plugin's `decorations()`
   * threw, or returned a spec with malformed coordinates) instead of
   * crashing the whole `EditorView`. If a provider throws, that provider's
   * entire output for the update is dropped. If lowering one returned spec
   * fails, only that spec is dropped and the provider's other specs remain.
   * Everything else keeps rendering. Route this to your own error tracking --
   * by default these failures are silent. Exceptions thrown by this handler
   * are swallowed so a failing error reporter cannot interrupt rendering or
   * prevent the other handlers from receiving the failure.
   */
  onDecorationError?: (error: MboxDecorationError) => void;
}

/**
 * One editor feature as plain data: CodeMirror extensions, key bindings, a
 * theme fragment, and a decoration provider. Every field is a direct value —
 * build laziness, if needed, into the plugin factory function that returns
 * this object.
 */
export interface MboxPlugin {
  name?: string;
  extensions?: Extension[];
  keymap?: KeyBinding[];
  theme?: MboxThemeSpec;
  decorations?: MboxDecorationProvider;
  /**
   * Internal structural ownership boundary. Its ranges suppress mark, replace,
   * and widget output from every other provider before lowering; the declaring
   * provider is exempt by provenance, not by decoration shape.
   */
  decorationFirewallRanges?: MboxDecorationFirewallProvider;
}

export const mboxDecorationProviders = Facet.define<MboxDecorationProviderEntry, MboxDecorationProviderEntry[]>({
  combine: (providers) => [...providers],
});

/**
 * Lower a plugin-produced spec array to the same sorted `DecorationSet` a real
 * `EditorView` renders -- the ONE place spec-to-CodeMirror-decoration
 * conversion happens, shared between the live facet below and
 * `validateDecorationSpecs` (test-context.ts). Internal only: a spec that
 * violates a decoration invariant (for example reversed or out-of-bounds
 * coordinates) throws here, exactly as it would in production, so a unit test
 * that runs specs through this function catches what raw spec assertions alone
 * cannot.
 */
export function createMboxDecorationSetStrict(state: EditorState, specs: MboxDecorationSpec[]) {
  return Decoration.set(
    specs.flatMap((spec) => createDecorationRanges(spec, state)),
    true,
  );
}

/**
 * A recoverable failure while turning plugin output into live decorations.
 * "provider" means a plugin's own `decorations()` function threw; "lowering"
 * means a spec it returned violates a lowering invariant (e.g. reversed or
 * out-of-bounds coordinates). Passed to `createMboxExtension`'s
 * `onDecorationError`.
 */
export interface MboxDecorationError {
  phase: "provider" | "lowering";
  error: unknown;
  spec?: MboxDecorationSpec;
  pluginName?: string;
  pluginIndex?: number;
}

/**
 * Like {@link createMboxDecorationSetStrict}, but a spec with malformed
 * coordinates (for example reversed or out-of-bounds coordinates) is dropped
 * instead of throwing --
 * one broken spec from one plugin should not take the whole live EditorView
 * down for every subsequent update. Used by the live `mboxDecorations` facet;
 * `validateDecorationSpecs` (test-context.ts) uses the throwing variant on
 * purpose, so a broken spec still fails a unit test.
 *
 * This is the exact lowering the live facet applies -- the same per-spec
 * containment and the same aggregation finalizer, minus firewall filtering
 * and plugin provenance -- exported so unit tests can pin the safe semantics
 * without constructing a view.
 */
export function createMboxDecorationSetSafe(
  state: EditorState,
  specs: MboxDecorationSpec[],
  onDecorationError?: (error: MboxDecorationError) => void,
) {
  const ranges: ReturnType<typeof createDecorationRanges> = [];
  appendMboxDecorationRangesSafe(state, specs, ranges, undefined, onDecorationError);
  return finalizeMboxDecorationSet(ranges, onDecorationError);
}

/**
 * Aggregation is the one lowering step per-spec validation cannot cover:
 * every spec can be individually valid while their combination still breaks
 * CodeMirror. Measured: ~10,000 identical overlapping marks overflow the
 * RangeSetBuilder's per-overlap recursion (the threshold is engine-
 * dependent). No single spec is responsible, so the failure is reported
 * without spec or plugin provenance and the editor keeps rendering with an
 * empty set for the update.
 */
function finalizeMboxDecorationSet(
  ranges: ReturnType<typeof createDecorationRanges>,
  onDecorationError?: (error: MboxDecorationError) => void,
) {
  try {
    return Decoration.set(ranges, true);
  } catch (error) {
    onDecorationError?.({ phase: "lowering", error });
    return Decoration.none;
  }
}

/**
 * Build a mark that represents the FULL styled
 * content of a span (a list item's body, emphasis/strong content, etc.) --
 * one that may fully or partially coincide with an embedded widget/replace
 * decoration (a link, image, checkbox...). Always sets inclusiveStart and
 * inclusiveEnd, so CodeMirror nests the coincident widget inside this mark's
 * DOM element instead of splitting it out as a sibling -- which would
 * silently drop the mark's own styling from that widget's content. Narrow
 * marks that only ever style a fixed syntax fragment (a footnote marker, a
 * heading's hidden `#`, ...) do not need these inclusive boundaries.
 */
export function createContentMarkSpec(
  from: number,
  to: number,
  className: string,
  tagName?: string,
): MboxMarkDecorationSpec {
  return {
    type: "mark",
    from,
    to,
    className,
    ...(tagName === undefined ? {} : { tagName }),
    inclusiveStart: true,
    inclusiveEnd: true,
  };
}

const mboxDecorationErrorHandlers = Facet.define<(error: MboxDecorationError) => void, Array<(error: MboxDecorationError) => void>>({
  combine: (handlers) => [...handlers],
});

const mboxDecorations = EditorView.decorations.of((view) => {
  const providers = view.state.facet(mboxDecorationProviders);
  if (providers.length === 0) {
    return Decoration.none;
  }

  const handlers = view.state.facet(mboxDecorationErrorHandlers);
  const onDecorationError = (error: MboxDecorationError) => {
    for (const handler of handlers) {
      try {
        handler(error);
      } catch {
        // A failing error reporter must not break rendering.
      }
    }
  };

  const context = createMboxDecorationContext(view);
  const collectedFirewallRanges: MboxDecorationFirewallRange[] = [];
  for (const entry of providers) {
    if (!entry.firewallRanges) continue;
    try {
      const entryRanges = requireArray(entry.firewallRanges(context), "decorationFirewallRanges()");
      for (const range of entryRanges) {
        // Element-level shape check for JavaScript hosts: a null (or other
        // non-range) element would otherwise crash the sort outside this try.
        if (typeof range?.from !== "number" || typeof range?.to !== "number") {
          throw new TypeError("decorationFirewallRanges() must return { from, to } number ranges");
        }
      }
      collectedFirewallRanges.push(...entryRanges);
    } catch (error) {
      onDecorationError({ phase: "provider", error, pluginName: entry.pluginName, pluginIndex: entry.pluginIndex });
    }
  }
  const firewallRanges = sortDecorationFirewallRanges(collectedFirewallRanges);
  const ranges: ReturnType<typeof createDecorationRanges> = [];
  for (const entry of providers) {
    let specs: MboxDecorationSpec[];
    try {
      specs = requireArray(entry.provider(context), "decorations()");
    } catch (error) {
      onDecorationError({ phase: "provider", error, pluginName: entry.pluginName, pluginIndex: entry.pluginIndex });
      continue;
    }
    appendMboxDecorationRangesSafe(
      view.state,
      specs,
      ranges,
      entry,
      onDecorationError,
      decorationFirewallFilterFor(firewallRanges, entry),
    );
  }
  return finalizeMboxDecorationSet(ranges, onDecorationError);
});

/**
 * TypeScript already promises an array here; this is for JavaScript hosts,
 * whose null/undefined return would otherwise escape the provider try/catch
 * and crash the view where a thrown error would have been contained.
 */
function requireArray<T>(value: T[], label: string): T[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`${label} must return an array, received ${value === null ? "null" : typeof value}`);
  }
  return value;
}

export function createMboxExtension(options: CreateMboxExtensionOptions = {}): Extension[] {
  const { plugins = [], onDecorationError } = options;
  const themeSpecs = plugins.flatMap((plugin) => (plugin.theme ? [plugin.theme] : []));
  // A plugin participates in the decoration cycle when it has either hook: a
  // firewall-only plugin still owns structure, so its ranges must not be
  // silently ignored just because it draws nothing itself.
  const decorationProviders = plugins.flatMap((plugin, pluginIndex) =>
    plugin.decorations || plugin.decorationFirewallRanges
      ? [{
          provider: plugin.decorations ?? (() => []),
          firewallRanges: plugin.decorationFirewallRanges,
          pluginName: plugin.name,
          pluginIndex,
        }]
      : [],
  );
  const pluginKeymaps = plugins.flatMap((plugin) => plugin.keymap ?? []);

  return [
    themeSpecs.map((theme) => EditorView.theme(theme)),
    decorationProviders.map((entry) => mboxDecorationProviders.of(entry)),
    onDecorationError ? mboxDecorationErrorHandlers.of(onDecorationError) : [],
    pointerLeaseField,
    pointerLeaseController,
    mboxDecorations,
    pluginKeymaps.length > 0 ? Prec.high(keymap.of(pluginKeymaps)) : [],
    plugins.flatMap((plugin) => plugin.extensions ?? []),
  ];
}

/**
 * Per-spec firewall predicate for one producer, or undefined when nothing
 * filters it. Applied INSIDE the per-spec containment try (see
 * appendMboxDecorationRangesSafe): a malformed spec must be reported the same
 * way whether or not a firewall happens to be active.
 */
function decorationFirewallFilterFor(
  firewallRanges: readonly MboxDecorationFirewallRange[],
  producer: MboxDecorationProviderEntry,
): ((spec: MboxDecorationSpec) => boolean) | undefined {
  if (firewallRanges.length === 0) return undefined;
  // A provider that declares firewall ranges owns structure, so no firewall
  // filters it -- not even another one's. Every owner that contributed to
  // `firewallRanges` has this field, while a producer reaching the lookup does
  // not, so an owner/producer comparison would always be true. This exemption
  // also preserves duplicate registration: neither owning entry can swallow
  // the other's replace (measured broken result: `keepalso| gone |`).
  if (producer.firewallRanges) return undefined;
  return (spec) => decorationSpecSurvivesFirewall(spec, firewallRanges);
}

/** @internal Sort and merge firewall ranges into a searchable union. */
export function sortDecorationFirewallRanges(
  ranges: readonly MboxDecorationFirewallRange[],
): MboxDecorationFirewallRange[] {
  // Empty and reversed ranges never intersected under the half-open predicate;
  // omit them so the merged ranges have monotonic starts and ends.
  const sorted = ranges
    .filter((range) => range.from < range.to)
    .map((range) => ({ ...range }))
    .sort((left, right) => left.from - right.from || left.to - right.to);
  const merged: MboxDecorationFirewallRange[] = [];
  for (const range of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && range.from <= previous.to) previous.to = Math.max(previous.to, range.to);
    else merged.push(range);
  }
  return merged;
}

/** @internal Filter specs through a sorted, merged firewall range union. */
export function filterSpecsThroughDecorationFirewallRanges(
  specs: MboxDecorationSpec[],
  firewallRanges: readonly MboxDecorationFirewallRange[],
): MboxDecorationSpec[] {
  return specs.filter((spec) => decorationSpecSurvivesFirewall(spec, firewallRanges));
}

function decorationSpecSurvivesFirewall(
  spec: MboxDecorationSpec,
  firewallRanges: readonly MboxDecorationFirewallRange[],
): boolean {
  if (spec.type === "line" || spec.type === "lineRange") return true;
  let low = 0;
  let high = firewallRanges.length;
  // The sorted union has monotonic ends. Find the first range whose end is
  // after the spec start; every earlier range is disjoint on the left.
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (firewallRanges[middle].to <= spec.from) low = middle + 1;
    else high = middle;
  }
  const range = firewallRanges[low];
  if (!range) return true;
  const intersects = spec.type === "widget"
    ? range.from <= spec.from
    : range.from < spec.to;
  return !intersects;
}

function appendMboxDecorationRangesSafe(
  state: EditorState,
  specs: MboxDecorationSpec[],
  ranges: ReturnType<typeof createDecorationRanges>,
  provenance: Pick<MboxDecorationProviderEntry, "pluginName" | "pluginIndex"> | undefined,
  onDecorationError?: (error: MboxDecorationError) => void,
  keepSpec?: (spec: MboxDecorationSpec) => boolean,
) {
  for (const spec of specs) {
    try {
      // The firewall predicate runs inside this try: it reads spec fields, so
      // a malformed spec must land in the same per-spec report either way.
      if (keepSpec && !keepSpec(spec)) continue;
      ranges.push(...createDecorationRanges(spec, state));
    } catch (error) {
      onDecorationError?.({
        phase: "lowering",
        error,
        spec,
        pluginName: provenance?.pluginName,
        pluginIndex: provenance?.pluginIndex,
      });
    }
  }
}

function createMboxDecorationContext(view: Pick<EditorView, "state" | "hasFocus">): MboxDecorationContext {
  return {
    state: view.state,
    activeLineNumbers: getActiveLineNumbersFromView(view),
  };
}

function createDecorationRanges(spec: MboxDecorationSpec, state: EditorState) {
  const normalizedSpecs = normalizeDecorationSpec(spec, state.doc);

  return normalizedSpecs.flatMap((normalizedSpec) => lowerDecorationSpec(normalizedSpec, state));
}

/** Validates coordinates and turns every input spec into zero or more specs
 * that CodeMirror can lower. Empty ranges are valid input: marks and plain
 * replacements disappear, while a replacement widget becomes a point widget. */
function normalizeDecorationSpec(spec: MboxDecorationSpec, doc: EditorState["doc"]): MboxDecorationSpec[] {
  const documentLength = doc.length;
  switch (spec.type) {
    case undefined:
    case "mark":
      validateDecorationPosition(spec.from, documentLength);
      validateDecorationPosition(spec.to, documentLength);
      validateDecorationRange(spec.from, spec.to);
      return spec.from === spec.to ? [] : [spec];
    case "replace":
      validateDecorationPosition(spec.from, documentLength);
      validateDecorationPosition(spec.to, documentLength);
      validateDecorationRange(spec.from, spec.to);
      if (doc.sliceString(spec.from, spec.to).includes("\n")) {
        throw new RangeError(`Replace decorations must not span line breaks (from ${spec.from} to ${spec.to})`);
      }
      if (spec.from !== spec.to) return [spec];
      return spec.widget ? [{ type: "widget", from: spec.from, widget: spec.widget }] : [];
    case "lineRange":
      validateDecorationPosition(spec.from, documentLength);
      validateDecorationPosition(spec.to, documentLength);
      validateDecorationRange(spec.from, spec.to);
      return [spec];
    case "widget":
      validateDecorationPosition(spec.from, documentLength);
      return [spec];
    case "line":
      validateDecorationPosition(spec.from, documentLength);
      return [spec];
  }
}

function validateDecorationRange(from: number, to: number) {
  if (from > to) {
    throw new RangeError(`Decoration range from ${from} must not be greater than to ${to}`);
  }
}

function validateDecorationPosition(position: number, documentLength: number) {
  if (!Number.isInteger(position) || position < 0 || position > documentLength) {
    throw new RangeError(`Invalid decoration position ${position}: expected an integer from 0 to ${documentLength}`);
  }
}

function lowerDecorationSpec(spec: MboxDecorationSpec, state: EditorState) {
  if (spec.type === "lineRange") {
    return lowerLineRange(spec, state);
  }

  if (spec.type === "line") {
    // Accept any offset on the line: tree-based parsers naturally hand out a
    // node's real offset (a nested bullet sits mid-line), while CodeMirror
    // demands the line START. Resolve the containing line here so both work.
    return [
      Decoration.line({ class: spec.className, attributes: spec.attributes }).range(
        state.doc.lineAt(spec.from).from,
      ),
    ];
  }

  return [createDecorationRange(spec)];
}

/**
 * Lower one line-range spec to a line decoration per member line, tagging the
 * boundary lines with `-first` / `-last` suffix classes.
 */
function lowerLineRange(spec: MboxLineRangeDecorationSpec, state: EditorState) {
  const firstLine = state.doc.lineAt(spec.from).number;
  const lastLine = state.doc.lineAt(spec.to).number;
  const ranges = [];

  for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber += 1) {
    const line = state.doc.line(lineNumber);
    const className = [
      spec.className,
      lineNumber === firstLine ? `${spec.className}-first` : "",
      lineNumber === lastLine ? `${spec.className}-last` : "",
    ]
      .filter(Boolean)
      .join(" ");
    ranges.push(Decoration.line({ class: className, attributes: spec.attributes }).range(line.from));
  }

  return ranges;
}

function createDecorationRange(
  spec: Exclude<MboxDecorationSpec, MboxLineRangeDecorationSpec | MboxLineDecorationSpec>,
) {
  if (spec.type === "replace") {
    return Decoration.replace(spec.widget ? { widget: spec.widget } : {}).range(spec.from, spec.to);
  }

  if (spec.type === "widget") {
    return Decoration.widget({
      widget: spec.widget,
      side: spec.side ?? 1,
    }).range(spec.from);
  }

  return Decoration.mark({
    class: spec.className,
    tagName: spec.tagName,
    attributes: spec.attributes,
    inclusiveStart: spec.inclusiveStart,
    inclusiveEnd: spec.inclusiveEnd,
  }).range(spec.from, spec.to);
}
