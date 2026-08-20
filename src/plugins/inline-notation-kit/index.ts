import type { WidgetType } from "@codemirror/view";
import type { MboxReplaceDecorationSpec } from "../../editor/plugin.js";

export interface InlineNotationKitRange {
  from: number;
  to: number;
}

/** The smallest document surface inline-notation lowering needs. */
export type InlineNotationSource = string | { sliceString(from: number, to: number): string };

/**
 * CodeMirror plugins cannot replace a range containing a line break. Keep this
 * decision beside the shared inline-notation reveal rule so a new caller
 * cannot accidentally reintroduce the crash by forgetting a second guard.
 *
 * Multiline inline notation therefore stays raw. Rendering it would take a
 * widget-plus-hidden-lines model (the block formula plugin's shape); no inline
 * caller has needed that so far, so the simpler rule stands.
 */
export function canReplaceInlineNotation(range: InlineNotationKitRange, source: InlineNotationSource): boolean {
  const text = typeof source === "string" ? source.slice(range.from, range.to) : source.sliceString(range.from, range.to);
  return !text.includes("\n");
}

/**
 * Replaces `range` with a widget the caller's factory creates, on an inactive
 * line -- the reveal/hide rule shared by every inline notation (emoji, link,
 * footnote reference, formula, ...). On an active line, the raw source stays
 * as-is: no spec at all, and `createWidget` is never even called.
 */
export function createInactiveInlineNotationSpecs(
  range: InlineNotationKitRange,
  active: boolean,
  source: InlineNotationSource,
  createWidget: () => WidgetType,
): MboxReplaceDecorationSpec[] {
  return active || !canReplaceInlineNotation(range, source)
    ? []
    : [{ type: "replace", from: range.from, to: range.to, widget: createWidget() }];
}

export interface FootnoteRefElementOptions {
  /** The reference's label, shown as the chip's text. */
  label: string;
  /** The definition's flattened body, shown as the chip's tooltip when non-empty. */
  note: string;
  /** The definition element's id; without one the chip stays a plain span. */
  targetId?: string;
  className: string;
}

/** Builds the chip a footnote reference collapses to on an idle line: a
 * doc-noteref link to its definition when one exists, a plain span otherwise.
 * mbox and GFM render the identical element; only the class name differs. */
export function createFootnoteRefElement(options: FootnoteRefElementOptions): HTMLElement {
  const element = document.createElement(options.targetId ? "a" : "span");
  element.className = options.className;
  element.textContent = options.label;
  if (options.targetId) {
    element.setAttribute("href", `#${options.targetId}`);
    element.setAttribute("role", "doc-noteref");
    element.setAttribute("aria-label", `Footnote ${options.label}`);
  }
  if (options.note) {
    element.title = options.note;
  }
  return element;
}

export interface AnchorElementOptions {
  href: string;
  text: string;
  className: string;
  /** Extra attributes beyond href/class (e.g. `target`/`rel`); an `undefined`
   * value is skipped, so callers can pass a conditional attribute inline. */
  attributes?: Record<string, string | undefined>;
}

/** Builds the `<a>` DOM every link-shaped inline notation widget renders --
 * href, text, class, and any extra attributes. Notation-specific policy
 * (autolink styling, external-link target/rel, ...) is the caller's own
 * className/attributes, not something this function decides. */
export function createAnchorElement(options: AnchorElementOptions): HTMLAnchorElement {
  const anchor = document.createElement("a");
  anchor.className = options.className;
  anchor.setAttribute("href", options.href);
  anchor.textContent = options.text;

  for (const [name, value] of Object.entries(options.attributes ?? {})) {
    if (value !== undefined) {
      anchor.setAttribute(name, value);
    }
  }

  return anchor;
}
