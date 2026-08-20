import { StateEffect, StateField } from "@codemirror/state";
import { ViewPlugin, type EditorView } from "@codemirror/view";

// Why pointer leases exist: pressing an interactive element inside a widget
// (a link's anchor, a button marked data-mbox-interaction-lease) moves the
// selection onto that line. Without intervention the line becomes active and
// swaps its widget for raw syntax BEFORE the browser finishes the click --
// the element under the pointer disappears mid-press and its activation
// (navigation, button behavior) never happens.
//
// A lease keeps the pressed line rendered from pointerdown until the press
// settles: the click completes, the pointer is released or cancelled, the
// press becomes a drag, or the window loses focus. Leases are keyed by
// pointerId so overlapping touches hold their own; the active-line derivation
// (focused-line.ts) subtracts leased lines from the active set.

export interface PointerLease {
  pointerId: number;
  lineNumber: number;
}

export const setPointerLease = StateEffect.define<PointerLease>();
export const clearPointerLease = StateEffect.define<number>();

/** pointerId -> leased line number. */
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

const pointerLeaseDragThreshold = 5;

interface ActivePointerLease {
  pointerId: number;
  lineNumber: number;
  startX: number;
  startY: number;
  /** Pending deferred release, owned by this lease alone -- a stale timer can
   * never touch a newer lease on the same pointer id. */
  releaseTimer?: ReturnType<typeof setTimeout>;
}

class PointerLeaseController {
  private readonly window: Window;
  private readonly leases = new Map<number, ActivePointerLease>();

  constructor(private readonly view: EditorView) {
    this.window = view.dom.ownerDocument.defaultView ?? window;
    view.contentDOM.addEventListener("pointerdown", this.onPointerDown, true);
    view.contentDOM.addEventListener("click", this.onClick, true);
    this.window.addEventListener("pointermove", this.onPointerMove, true);
    this.window.addEventListener("pointerup", this.onPointerUp, true);
    this.window.addEventListener("pointercancel", this.onPointerCancel, true);
    this.window.addEventListener("blur", this.onBlur);
  }

  destroy(): void {
    this.view.contentDOM.removeEventListener("pointerdown", this.onPointerDown, true);
    this.view.contentDOM.removeEventListener("click", this.onClick, true);
    this.window.removeEventListener("pointermove", this.onPointerMove, true);
    this.window.removeEventListener("pointerup", this.onPointerUp, true);
    this.window.removeEventListener("pointercancel", this.onPointerCancel, true);
    this.window.removeEventListener("blur", this.onBlur);
    for (const lease of this.leases.values()) {
      clearTimeout(lease.releaseTimer);
    }
    this.leases.clear();
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.view.state.readOnly || event.button !== 0 || !event.isPrimary) {
      return;
    }
    const target = interactionLeaseTarget(event.target, this.view.contentDOM);
    if (target === undefined) {
      return;
    }

    const lineNumber = this.view.state.doc.lineAt(this.view.posAtDOM(target, 0)).number;
    const lease = {
      pointerId: event.pointerId,
      lineNumber,
      startX: event.clientX,
      startY: event.clientY,
    };
    const existing = this.leases.get(lease.pointerId);
    if (existing !== undefined) {
      this.release(existing);
    }
    this.leases.set(lease.pointerId, lease);
    this.view.dispatch({ effects: setPointerLease.of({ pointerId: lease.pointerId, lineNumber }) });
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const lease = this.leases.get(event.pointerId);
    if (lease === undefined) {
      return;
    }
    if (Math.hypot(event.clientX - lease.startX, event.clientY - lease.startY) > pointerLeaseDragThreshold) {
      this.release(lease);
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const lease = this.leases.get(event.pointerId);
    if (lease !== undefined) {
      this.scheduleRelease(lease);
    }
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    const lease = this.leases.get(event.pointerId);
    if (lease !== undefined) {
      this.release(lease);
    }
  };

  private readonly onBlur = (): void => {
    for (const lease of [...this.leases.values()]) {
      this.release(lease);
    }
  };

  private readonly onClick = (event: MouseEvent): void => {
    const target = interactionLeaseTarget(event.target, this.view.contentDOM);
    if (target === undefined) {
      return;
    }
    const lineNumber = this.view.state.doc.lineAt(this.view.posAtDOM(target, 0)).number;
    const leases = [...this.leases.values()].filter((lease) => lease.lineNumber === lineNumber);
    // Click does not expose a pointer id. It can release a lease only when
    // exactly one lease began on this line; otherwise pointerup owns cleanup.
    if (leases.length === 1) {
      this.scheduleRelease(leases[0]);
    }
  };

  private scheduleRelease(lease: ActivePointerLease): void {
    if (lease.releaseTimer !== undefined) {
      return;
    }
    // This task runs after click dispatch and native activation.
    lease.releaseTimer = setTimeout(() => this.release(lease), 0);
  }

  private release(lease: ActivePointerLease): void {
    // Identity is the generation check. Native event ordering alone cannot
    // produce a stale call here -- every removal path cancels the lease's
    // timer first -- but view.dispatch() below hands control to host code
    // synchronously, and a reentrant press on the same pointer id can replace
    // this lease while one of its callbacks is still on the stack.
    if (this.leases.get(lease.pointerId) !== lease) {
      return;
    }
    clearTimeout(lease.releaseTimer);
    this.leases.delete(lease.pointerId);
    this.view.dispatch({ effects: clearPointerLease.of(lease.pointerId) });
  }
}

export const pointerLeaseController = ViewPlugin.fromClass(PointerLeaseController);

function interactionLeaseTarget(target: EventTarget | null, contentDOM: HTMLElement): Element | undefined {
  // Use a structural check so differing DOM realms do not reject a valid target.
  if (target === null || typeof (target as { closest?: unknown }).closest !== "function") {
    return undefined;
  }
  const interaction = (target as Element).closest("a[href], [data-mbox-interaction-lease]");
  return interaction !== null && contentDOM.contains(interaction) ? interaction : undefined;
}
