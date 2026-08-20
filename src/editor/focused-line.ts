import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { pointerLeaseField } from "./pointer-lease.js";

// The active-line model: which lines show their raw syntax. A line is active
// while the focused editor's selection touches it, minus any line a pointer
// lease is holding rendered (see pointer-lease.ts). A blurred editor has no
// active lines -- every line shows its rendered form.

/** Read-only on purpose: one context object is shared by every decoration
 * provider in an update, so a mutable set would let one plugin silently
 * change what the next one sees. */
export type MboxActiveLineNumbers = ReadonlySet<number>;

export function getActiveLineNumbersFromState(state: EditorState): Set<number> {
  const numbers = new Set<number>();

  for (const range of state.selection.ranges) {
    // A range's `to` sits AFTER its last selected character, so a selection
    // ending exactly at a line start selects nothing on that line. EditorState
    // guarantees every range is ordered and inside the document.
    const startLine = state.doc.lineAt(range.from).number;
    const endLine = state.doc.lineAt(range.empty ? range.to : range.to - 1).number;

    for (let number = startLine; number <= endLine; number += 1) {
      numbers.add(number);
    }
  }

  return numbers;
}

/** The state must carry `pointerLeaseField` (createMboxExtension installs it). */
export function getActiveLineNumbersFromView(view: Pick<EditorView, "state" | "hasFocus">): MboxActiveLineNumbers {
  if (!view.hasFocus) {
    return new Set();
  }

  const numbers = getActiveLineNumbersFromState(view.state);
  for (const lineNumber of view.state.field(pointerLeaseField).values()) {
    numbers.delete(lineNumber);
  }
  return numbers;
}
