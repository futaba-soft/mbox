import { createContentMarkSpec, type MboxDecorationSpec } from "../../editor/plugin.js";

/** @internal Constituent of the src-shared InlineStyleKitSpan; not a package export. */
export interface InlineStyleKitRange {
  from: number;
  to: number;
}

/**
 * One open-marker/content/close-marker span: emphasis, strong, strikethrough,
 * and inline code all share this shape across namespaces. `className` styles
 * the content; `tagName`, when supplied by a namespace, chooses its semantic
 * wrapper. The markers carry no class of their own (a `replace` spec's class
 * lives on its widget, and these markers have none).
 */
export interface InlineStyleKitSpan {
  openMarker: InlineStyleKitRange;
  content: InlineStyleKitRange;
  closeMarker: InlineStyleKitRange;
  className: string;
  tagName?: string;
}

/**
 * Mark the content, and hide both markers when `hideMarkers` is true. Callers
 * own the active/inactive decision — mbox reveals inline style spans only via
 * the inactive-node visitor (so it never calls this for an active node in the
 * first place), while GFM keeps the content mark on active lines too and
 * hides only the markers, gating `hideMarkers` on a multi-line "any touched
 * line is active" check. Scrapbox does both: strong and decoration keep their
 * content mark on the active line (`hideMarkers: false`), while active inline
 * code stays fully literal and never reaches this kit. None of these policies
 * lives in this kit.
 *
 * Callers guarantee a non-empty content range; this kit intentionally assigns
 * no rendering semantics to empty inline-style spans.
 */
export function createInlineStyleKitSpecs(span: InlineStyleKitSpan, hideMarkers: boolean): MboxDecorationSpec[] {
  const specs: MboxDecorationSpec[] = [createContentMarkSpec(span.content.from, span.content.to, span.className, span.tagName)];

  if (hideMarkers) {
    specs.push({ type: "replace", ...span.openMarker });
    specs.push({ type: "replace", ...span.closeMarker });
  }

  return specs;
}
