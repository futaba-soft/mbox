import type { MboxDecorationSpec, MboxPlugin } from "../../editor/plugin.js";
import type { MboxActiveLineNumbers } from "../../editor/focused-line.js";
import { createInlineStyleKitSpecs } from "../inline-style-kit/index.js";
import type { ScrapboxInlineNode } from "./inline.js";
import { collectScrapboxInlineNodeResults } from "./inline-walker.js";
import type { ScrapboxDocument } from "./parser.js";
import { getScrapboxDocumentFromState } from "./parser-cache.js";
import { scrapboxBlockLineNumbers } from "./visible-lines.js";

export const scrapboxCodeClassName = "mbox-scrapbox-code";
export const scrapboxStrongClassName = "mbox-scrapbox-strong";
export const scrapboxEmphasisClassName = "mbox-scrapbox-em";
export const scrapboxStrikethroughClassName = "mbox-scrapbox-strikethrough";
export const scrapboxUnderlineClassName = "mbox-scrapbox-underline";
export const scrapboxDecorationClassName = "mbox-scrapbox-decoration";
export const scrapboxStrongLevelClassNamePrefix = "mbox-scrapbox-strong-level";

export const scrapboxDecorationClassNames = {
  strong: scrapboxStrongClassName,
  em: scrapboxEmphasisClassName,
  strikethrough: scrapboxStrikethroughClassName,
  underline: scrapboxUnderlineClassName,
  code: scrapboxCodeClassName,
};

/**
 * The class names that must survive onto the active (revealed) line: the strong
 * weight and its font-size, plus italic, strikethrough and underline. mbox
 * keeps all of these while you edit the text: dropping them on focus would
 * change the styling under the cursor, and the weight/size ones would also
 * reflow the line. Returns an empty string when the node carries none of the
 * preserved styles (all four decoration styles qualify, so in practice this is
 * empty only for a decoration with no recognised deco char).
 */
function persistentContentClassName(decos: string[]): string {
  const classNames: string[] = [];
  for (const deco of decos) {
    if (deco.startsWith("*-"))
      classNames.push(scrapboxStrongClassName, `${scrapboxStrongLevelClassNamePrefix}-${deco.slice(2)}`);
    else if (deco === "/") classNames.push(scrapboxEmphasisClassName);
    else if (deco === "-") classNames.push(scrapboxStrikethroughClassName);
    else if (deco === "_") classNames.push(scrapboxUnderlineClassName);
  }
  return classNames.join(" ");
}

function decorationContentClassName(decos: string[]): string {
  const persistent = persistentContentClassName(decos);
  return persistent ? `${scrapboxDecorationClassName} ${persistent}` : scrapboxDecorationClassName;
}

/**
 * Build the decoration specs for one inline node.
 *
 * On the active (revealed) line nothing hides syntax. Inline code returns to
 * fully literal text. Strong and decoration keep their content styling --
 * bold, italic, strikethrough, underline and font size -- while showing the
 * raw markers: the styling stays stable under the cursor, and the weight and
 * size would otherwise also reflow the line on focus. Off the active line the
 * markers are hidden and the full styling is applied, through the same
 * inline-style kit the other notations use.
 */
function collectInlineSpecs(node: ScrapboxInlineNode, active: boolean): MboxDecorationSpec[] {
  switch (node.type) {
    case "code": {
      if (active) return [];
      // An empty "``" has no content the style kit assigns semantics to;
      // hide its markers directly.
      if (node.content.from === node.content.to) {
        return [
          { type: "replace", ...node.openingMarker },
          { type: "replace", ...node.closingMarker },
        ];
      }
      return createInlineStyleKitSpecs(
        { openMarker: node.openingMarker, content: node.content, closeMarker: node.closingMarker, className: scrapboxCodeClassName },
        true,
      );
    }
    case "strong":
      // `[[text]]` is bold with no size change; the bold weight survives onto the
      // active line (its markers stay raw) so it does not un-bold under the
      // cursor. Children carry any nested marks through the shared inline walker.
      return createInlineStyleKitSpecs(
        { openMarker: node.openingMarker, content: node.content, closeMarker: node.closingMarker, className: scrapboxStrongClassName },
        !active,
      );
    case "decoration": {
      const className = active ? persistentContentClassName(node.decos) : decorationContentClassName(node.decos);
      if (className === "") return [];
      return createInlineStyleKitSpecs(
        { openMarker: node.openingMarker, content: node.content, closeMarker: node.closingMarker, className },
        !active,
      );
    }
    default:
      // Text needs no styling; link-shaped nodes are the link plugin's.
      return [];
  }
}

function createScrapboxDecorationSpecs(
  document: ScrapboxDocument,
  activeLines: MboxActiveLineNumbers,
): MboxDecorationSpec[] {
  // Code and table blocks stay fully literal regardless of focus. Active lines
  // are not skipped outright: strong and decoration keep their content styling
  // (see {@link collectInlineSpecs}) so styled text does not change under the
  // cursor.
  const blockLineNumbers = scrapboxBlockLineNumbers(document);

  return document.lines.flatMap((line) => {
    if (blockLineNumbers.has(line.line)) return [];
    const active = activeLines.has(line.line);
    return collectScrapboxInlineNodeResults(line.inline, (node) => collectInlineSpecs(node, active));
  });
}

export function scrapboxDecorationPlugin(): MboxPlugin {
  return {
    name: "scrapbox/decoration",
    decorations: (context) => {
      const document = getScrapboxDocumentFromState(context.state);
      return createScrapboxDecorationSpecs(document, context.activeLineNumbers);
    },
  };
}
