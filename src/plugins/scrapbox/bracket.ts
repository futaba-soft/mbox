import type { MboxPlugin } from "../../editor/plugin.js";
import { bracketPairInputPlugin } from "../bracket-pair-kit/index.js";

const scrapboxBracketPair = { open: "[", close: "]" };

/**
 * Auto-close the Scrapbox `[` bracket: typing `[` inserts the matching `]` and
 * drops the caret between them, so the user starts an empty `[]` ready for a
 * page link, icon or (later) an autocomplete popup. A non-empty selection is
 * wrapped instead. Everything else — IME composition, paste, other keys — falls
 * through untouched.
 */
export function scrapboxBracketPlugin(): MboxPlugin {
  return bracketPairInputPlugin(scrapboxBracketPair);
}
