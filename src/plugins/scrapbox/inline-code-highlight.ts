import { createCodeBlockKitHighlightSpecs } from "../code-block-kit/index.js";
import { createCodeBlockKitLanguageLoader } from "../code-block-kit/language-loader.js";
import type { MboxDecorationSpec, MboxPlugin } from "../../editor/plugin.js";
import type { ScrapboxDocument } from "./parser.js";
import { getScrapboxDocumentFromState } from "./parser-cache.js";
import { scrapboxBlockLineNumbers } from "./visible-lines.js";

export const scrapboxInlineCodeTokenClassName = "mbox-scrapbox-code-token";

// Inline code (`` `...` ``) carries no language, so highlighting it at all
// means guessing. mbox does NOT guess per span: content-based language
// detection would mean a second highlighting engine alongside the Lezer one
// the code blocks already use, which is a real architectural fork for a
// feature this small. Fixing the language to Ruby instead reuses the existing
// Lezer infra with no new dependency (Ruby is already in
// @codemirror/language-data's registry, backed by @codemirror/legacy-modes,
// which is already transitively installed): many short technical snippets
// tokenize into something reasonable even when they aren't actually Ruby,
// since keywords/strings/identifiers are broadly similar shapes across
// languages. Each decoration pass simply re-tokenizes every span: measured
// medians stay around 1ms per pass at a realistic 300 spans and grow
// linearly, so no cache is kept.
const RUBY_LANGUAGE_ID = "ruby";

export interface ScrapboxInlineCodeHighlightPluginOptions {
  onLoadError?: (languageId: string, error: unknown) => void;
}

/** Whether any line outside a code/table block has an inline `code` node.
 * The language loader only starts Ruby's dynamic import once this is true,
 * so enabling this plugin costs nothing until inline code actually shows up
 * in the document. Inline code cannot nest (its matcher is disabled inside
 * decoration/strong content), so only each line's top level is inspected. */
export function scrapboxDocumentHasInlineCode(document: ScrapboxDocument): boolean {
  const blockLineNumbers = scrapboxBlockLineNumbers(document);
  return document.lines.some(
    (line) => !blockLineNumbers.has(line.line) && line.inline.some((node) => node.type === "code"),
  );
}

export function scrapboxInlineCodeHighlightPlugin(
  options: ScrapboxInlineCodeHighlightPluginOptions = {},
): MboxPlugin {
  const loader = createCodeBlockKitLanguageLoader(
    (state) => (scrapboxDocumentHasInlineCode(getScrapboxDocumentFromState(state)) ? [RUBY_LANGUAGE_ID] : []),
    {
      languages: [RUBY_LANGUAGE_ID],
      onLoadError: options.onLoadError,
    },
  );

  return {
    extensions: [loader.extension],
    name: "scrapbox/inline-code-highlight",
    decorations: (context) => {
      const language = loader.getLanguage(RUBY_LANGUAGE_ID);
      if (!language) {
        return [];
      }
      const document = getScrapboxDocumentFromState(context.state);
      const blockLineNumbers = scrapboxBlockLineNumbers(document);
      return document.lines.flatMap((line): MboxDecorationSpec[] => {
        // Token colors stay active even on the active line. The surrounding
        // backtick marker/background behavior is owned by scrapboxDecorationPlugin,
        // which still leaves active-line code literal; code block/table lines
        // are never processed as inline content.
        if (blockLineNumbers.has(line.line)) {
          return [];
        }
        return line.inline.flatMap((node) =>
          node.type === "code"
            ? createCodeBlockKitHighlightSpecs(node.value, node.content.from, language, scrapboxInlineCodeTokenClassName)
            : [],
        );
      });
    },
  };
}
