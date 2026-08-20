import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export type MboxActiveLineNumbers = Set<number>;

export interface PointerLease {
  pointerId: number;
  lineNumber: number;
}

export const setPointerLease = StateEffect.define<PointerLease>();
export const clearPointerLease = StateEffect.define<number>();

export const pointerLeaseField = StateField.define<ReadonlyMap<number, number>>({
  create: () => new Map(),
  update(value, transaction) {
    let next = value;
    for (const effect of transaction.effects) {
      if (effect.is(setPointerLease)) {
        next = new Map(next).set(effect.value.pointerId, effect.value.lineNumber);
      }
      if (effect.is(clearPointerLease) && next.has(effect.value)) {
        const remaining = new Map(next);
        remaining.delete(effect.value);
        next = remaining;
      }
    }
    return next;
  },
});

export function getActiveLineNumbersFromState(state: EditorState): MboxActiveLineNumbers {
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

export function getActiveLineNumbersFromView(view: Pick<EditorView, "state" | "hasFocus">): MboxActiveLineNumbers {
  if (!view.hasFocus) {
    return new Set();
  }

  const numbers = getActiveLineNumbersFromState(view.state);
  const leases = view.state.field(pointerLeaseField, false);
  if (leases !== undefined) {
    for (const lineNumber of leases.values()) {
      numbers.delete(lineNumber);
    }
  }
  return numbers;
}
