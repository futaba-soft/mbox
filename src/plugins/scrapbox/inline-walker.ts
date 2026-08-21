import type { ScrapboxInlineNode } from "./inline.js";

export function collectScrapboxInlineNodeResults<T>(
  nodes: ScrapboxInlineNode[],
  visitor: (node: ScrapboxInlineNode) => T[],
): T[] {
  // Scrapbox inline children currently belong only to decoration/strong nodes.
  // We always walk them after visiting the parent so parent styling specs and
  // nested child specs keep parser order. A parent that replaces its whole
  // range as a widget cannot use this all-descendants walk -- link.ts's strong
  // icon is that case, and it keeps a local recursion instead. A second
  // pruning consumer is the point to reconsider a skip-children option here.
  return nodes.flatMap((node) => [
    ...visitor(node),
    ...(node.type === "decoration" || node.type === "strong"
      ? collectScrapboxInlineNodeResults(node.children, visitor)
      : []),
  ]);
}
