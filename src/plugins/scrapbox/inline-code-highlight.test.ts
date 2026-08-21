import { describe, expect, it } from "vitest";
import { createTestContext } from "../../editor/test-context.js";
import {
  scrapboxDocumentHasInlineCode,
  scrapboxInlineCodeHighlightPlugin,
} from "./inline-code-highlight.js";
import { parseScrapboxDocument } from "./parser.js";

describe("scrapboxDocumentHasInlineCode", () => {
  it("is false for a document with no inline code", () => {
    expect(scrapboxDocumentHasInlineCode(parseScrapboxDocument("just plain text"))).toBe(false);
  });

  it("is true once an inline code span appears outside a block", () => {
    expect(scrapboxDocumentHasInlineCode(parseScrapboxDocument("a `code` b"))).toBe(true);
  });

  it("ignores backtick-like text inside a code block", () => {
    // The parser doesn't even produce a `code` inline node for a code
    // block's own lines, but this guards the intent regardless.
    expect(scrapboxDocumentHasInlineCode(parseScrapboxDocument("code:x\n `not inline code`"))).toBe(false);
  });

  it("ignores backticks inside decoration content, where the code matcher is disabled", () => {
    // "[* a `b` c]" parses as one decoration whose children are text: inline
    // code cannot nest, so the top-level scan must not find any -- and Ruby
    // must not start loading for it.
    expect(scrapboxDocumentHasInlineCode(parseScrapboxDocument("[* a `b` c]"))).toBe(false);
  });
});

describe("scrapboxInlineCodeHighlightPlugin", () => {
  it("produces no specs before Ruby has finished loading", () => {
    const specs = scrapboxInlineCodeHighlightPlugin().decorations!(
      createTestContext("`describe User do`", { activeLines: new Set() }),
    );
    expect(specs).toEqual([]);
  });
});
