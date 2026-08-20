import { describe, expect, it, vi } from "vitest";
import { EditorState, Prec } from "@codemirror/state";
import { WidgetType, type EditorView } from "@codemirror/view";
import { createEditorState, createEditorView } from "./create-editor.js";
import { createMboxExtension, mboxDecorationProviders } from "./plugin.js";
import { createImageKitSpecs } from "../plugins/image-kit.js";
import { gfmPlugins } from "../plugins/gfm/index.js";
import { gfmTablePlugin } from "../plugins/gfm/table.js";
import type { MboxDecorationContext, MboxDecorationSpec, MboxPlugin } from "./plugin.js";

function withEditorView<T>(state: EditorState, run: (context: { parent: HTMLElement; view: EditorView }) => T): T {
  const parent = document.createElement("div");
  document.body.append(parent);
  const view = createEditorView({ parent, state });

  try {
    return run({ parent, view });
  } finally {
    view.destroy();
    parent.remove();
  }
}

class LinkWidget extends WidgetType {
  toDOM(): HTMLElement {
    const anchor = document.createElement("a");
    anchor.href = "https://example.com";
    anchor.textContent = "link";
    return anchor;
  }
}

class ControlWidget extends WidgetType {
  toDOM(): HTMLElement {
    const button = document.createElement("button");
    button.dataset.mboxInteractionLease = "";
    button.textContent = "control";
    return button;
  }
}

class OtherWidget extends WidgetType {
  toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "other-widget";
    element.textContent = "other";
    return element;
  }
}

function createPointerLeaseState(readOnly = false): EditorState {
  return createEditorState({
    doc: "[link]\nplain",
    extensions: [createMboxExtension({
      plugins: [{
        decorations: (context) => context.activeLineNumbers.has(1)
          ? [{ from: 0, to: 6, className: "raw-link" }]
          : [{ type: "replace", from: 0, to: 6, widget: new LinkWidget() }],
      }],
    })],
    readOnly,
  });
}

function dispatchPointer(target: EventTarget, type: string, options: PointerEventInit = {}): void {
  target.dispatchEvent(new PointerEvent(type, {
    bubbles: true,
    button: 0,
    isPrimary: true,
    pointerId: 1,
    ...options,
  }));
}

/**
 * Make line 1 the active line, which is what gives a pointer lease its
 * observable effect: an unleased line 1 immediately reveals its raw syntax
 * (the widget disappears), while a leased one keeps rendering its widget
 * until the lease is released. Returns the focus spy for restoration.
 */
function activateLineOne(view: EditorView) {
  const hasFocus = vi.spyOn(view, "hasFocus", "get").mockReturnValue(true);
  view.dispatch({ selection: { anchor: 1 } });
  return hasFocus;
}

function createTwoLinkPointerLeaseState(): EditorState {
  return createEditorState({
    doc: "[one] [two]",
    extensions: [createMboxExtension({
      plugins: [{
        decorations: (context) => context.activeLineNumbers.has(1)
          ? [{ from: 0, to: 11, className: "raw-link" }]
          : [
              { type: "replace", from: 0, to: 5, widget: new LinkWidget() },
              { type: "replace", from: 6, to: 11, widget: new LinkWidget() },
            ],
      }],
    })],
  });
}

function createRichPointerLeaseState(): EditorState {
  return createEditorState({
    doc: "[link] control other",
    extensions: [createMboxExtension({
      plugins: [{
        decorations: (context) => context.activeLineNumbers.has(1)
          ? [{ from: 0, to: 20, className: "raw-link" }]
          : [
              { type: "replace", from: 0, to: 6, widget: new LinkWidget() },
              { type: "replace", from: 7, to: 14, widget: new ControlWidget() },
              { type: "replace", from: 15, to: 20, widget: new OtherWidget() },
            ],
      }],
    })],
  });
}

describe("createMboxExtension", () => {
  it("keeps an anchor's line rendered from pointerdown until click completes, then reveals the raw syntax", () => {
    vi.useFakeTimers();
    try {
      withEditorView(createPointerLeaseState(), ({ parent, view }) => {
        const anchor = parent.querySelector<HTMLAnchorElement>("a[href]");
        expect(anchor).not.toBeNull();

        dispatchPointer(anchor!, "pointerdown");
        const hasFocus = activateLineOne(view);
        // Leased: the selection sits on the line, but the widget must survive
        // so the in-flight click lands on a live anchor.
        const leasedAnchor = parent.querySelector<HTMLAnchorElement>("a[href]");
        expect(leasedAnchor).not.toBeNull();

        leasedAnchor!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        expect(parent.querySelector("a[href]")).not.toBeNull();
        vi.runAllTimers();
        // Released: the active line now shows its raw syntax.
        expect(parent.querySelector("a[href]")).toBeNull();
        expect(parent.querySelector(".raw-link")?.textContent).toBe("[link]");
        hasFocus.mockRestore();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("releases a press with no click after window pointerup", () => {
    vi.useFakeTimers();
    try {
      withEditorView(createPointerLeaseState(), ({ parent, view }) => {
        dispatchPointer(parent.querySelector("a[href]")!, "pointerdown");
        const hasFocus = activateLineOne(view);
        dispatchPointer(window, "pointerup");

        expect(parent.querySelector("a[href]")).not.toBeNull();
        vi.runAllTimers();
        expect(parent.querySelector("a[href]")).toBeNull();
        hasFocus.mockRestore();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("releases a leased line on pointercancel", () => {
    withEditorView(createPointerLeaseState(), ({ parent, view }) => {
      dispatchPointer(parent.querySelector("a[href]")!, "pointerdown");
      const hasFocus = activateLineOne(view);
      expect(parent.querySelector("a[href]")).not.toBeNull();

      dispatchPointer(window, "pointercancel");
      expect(parent.querySelector("a[href]")).toBeNull();
      hasFocus.mockRestore();
    });
  });

  it("releases a leased line on window blur", () => {
    withEditorView(createPointerLeaseState(), ({ parent, view }) => {
      dispatchPointer(parent.querySelector("a[href]")!, "pointerdown", { pointerId: 2 });
      // The focus spy keeps the view "focused" through the window blur, so the
      // release itself stays observable as the raw syntax appearing.
      const hasFocus = activateLineOne(view);
      expect(parent.querySelector("a[href]")).not.toBeNull();

      window.dispatchEvent(new Event("blur"));
      expect(parent.querySelector("a[href]")).toBeNull();
      hasFocus.mockRestore();
    });
  });

  it("releases a leased line when its pointer becomes a drag", () => {
    withEditorView(createPointerLeaseState(), ({ parent, view }) => {
      dispatchPointer(parent.querySelector("a[href]")!, "pointerdown", { clientX: 10, clientY: 10 });
      const hasFocus = activateLineOne(view);
      dispatchPointer(window, "pointermove", { clientX: 13, clientY: 14 });
      expect(parent.querySelector("a[href]")).not.toBeNull();

      dispatchPointer(window, "pointermove", { clientX: 14, clientY: 14 });
      expect(parent.querySelector("a[href]")).toBeNull();
      hasFocus.mockRestore();
    });
  });

  it("does not lease a non-anchor interaction", () => {
    withEditorView(createPointerLeaseState(), ({ parent, view }) => {
      dispatchPointer(parent.querySelector(".cm-line")!, "pointerdown");
      const hasFocus = activateLineOne(view);

      // No lease was taken, so activating the line reveals raw syntax at once.
      expect(parent.querySelector("a[href]")).toBeNull();
      hasFocus.mockRestore();
    });
  });

  it("does not lease a read-only interaction", () => {
    // A read-only viewer never reveals raw syntax, so a lease there has no
    // visible effect either way. What must not happen is the controller
    // dispatching lease transactions into a viewer at all.
    withEditorView(createPointerLeaseState(true), ({ parent, view }) => {
      const dispatch = vi.spyOn(view, "dispatch");
      dispatchPointer(parent.querySelector("a[href]")!, "pointerdown");

      expect(dispatch).not.toHaveBeenCalled();
    });
  });

  it("leases an anchor when the ambient Element constructor differs", () => {
    withEditorView(createPointerLeaseState(), ({ parent, view }) => {
      const anchor = parent.querySelector<HTMLAnchorElement>("a[href]")!;
      vi.stubGlobal("Element", class DifferentElement {});
      try {
        dispatchPointer(anchor, "pointerdown", {
          pointerId: 1,
        });
      } finally {
        vi.unstubAllGlobals();
      }

      const hasFocus = activateLineOne(view);
      expect(parent.querySelector("a[href]")).not.toBeNull();
      hasFocus.mockRestore();
    });
  });

  it("observes pointerup through a propagation-stopping interaction descendant", () => {
    vi.useFakeTimers();
    try {
      withEditorView(createPointerLeaseState(), ({ parent, view }) => {
        const anchor = parent.querySelector("a[href]")!;
        dispatchPointer(anchor, "pointerdown");
        const hasFocus = activateLineOne(view);
        const child = document.createElement("span");
        parent.querySelector("a[href]")!.append(child);
        child.addEventListener("pointerup", (event) => event.stopPropagation());
        dispatchPointer(child, "pointerup");
        vi.runAllTimers();

        expect(parent.querySelector("a[href]")).toBeNull();
        hasFocus.mockRestore();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not let an earlier same-line click release a later pointer's lease", () => {
    vi.useFakeTimers();
    try {
      withEditorView(createTwoLinkPointerLeaseState(), ({ parent, view }) => {
        const [first] = [...parent.querySelectorAll("a[href]")];
        dispatchPointer(first, "pointerdown", { pointerId: 1 });
        const [, second] = [...parent.querySelectorAll("a[href]")];
        dispatchPointer(second, "pointerdown", { pointerId: 2 });
        const hasFocus = activateLineOne(view);
        expect(parent.querySelectorAll("a[href]")).toHaveLength(2);

        const [currentFirst] = [...parent.querySelectorAll("a[href]")];
        dispatchPointer(currentFirst, "pointerup", { pointerId: 1 });
        currentFirst.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        vi.runAllTimers();

        // Pointer 2's lease still holds the LINE, so both widgets survive.
        expect(parent.querySelectorAll("a[href]")).toHaveLength(2);

        dispatchPointer(window, "pointercancel", { pointerId: 2 });
        expect(parent.querySelectorAll("a[href]")).toHaveLength(0);
        expect(parent.querySelector(".raw-link")?.textContent).toBe("[one] [two]");
        hasFocus.mockRestore();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("leases a marked non-anchor control and retains other same-line widgets", () => {
    withEditorView(createRichPointerLeaseState(), ({ parent, view }) => {
      const control = parent.querySelector<HTMLButtonElement>("[data-mbox-interaction-lease]")!;
      dispatchPointer(control, "pointerdown");
      const hasFocus = activateLineOne(view);

      expect(parent.querySelector("a[href]")).not.toBeNull();
      expect(parent.querySelector("[data-mbox-interaction-lease]")).not.toBeNull();
      expect(parent.querySelector(".other-widget")).not.toBeNull();
      hasFocus.mockRestore();
    });
  });

  it("keeps image-kit's linked preview rather than switching it to its active-line measure widget while leased", () => {
    const classNames = { image: "lease-image", token: "lease-token", preview: "lease-preview", element: "lease-element" };
    const measureClassNames = { measure: "lease-measure" };
    const state = createEditorState({
      doc: "image",
      extensions: [createMboxExtension({
        plugins: [{
          decorations: (context) => createImageKitSpecs(
            [{ from: 0, to: 5, src: "image.png", link: "https://example.com" }],
            context.activeLineNumbers.has(1),
            context.state.doc,
            classNames,
            measureClassNames,
            "preview",
          ),
        }],
      })],
    });

    withEditorView(state, ({ parent, view }) => {
      const anchor = parent.querySelector("a[href]")!;
      dispatchPointer(anchor, "pointerdown");
      const hasFocus = vi.spyOn(view, "hasFocus", "get").mockReturnValue(true);
      view.dispatch({ selection: { anchor: 1 } });

      expect(parent.querySelector("a[href]")).not.toBeNull();
      expect(parent.querySelector(".lease-preview.lease-measure")).toBeNull();
      expect(parent.querySelector(".lease-preview")).not.toBeNull();
      hasFocus.mockRestore();
    });
  });

  it("cancels a pending pointerup cleanup when the view is destroyed", () => {
    vi.useFakeTimers();
    const parent = document.createElement("div");
    document.body.append(parent);
    const view = createEditorView({ parent, state: createPointerLeaseState() });
    const dispatch = vi.spyOn(view, "dispatch");
    try {
      dispatchPointer(parent.querySelector("a[href]")!, "pointerdown");
      dispatchPointer(parent.querySelector("a[href]")!, "pointerup");
      dispatch.mockClear();
      view.destroy();
      vi.runAllTimers();

      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      view.destroy();
      parent.remove();
      vi.useRealTimers();
    }
  });

  it("reports a named provider failure with its original plugin position", () => {
    const error = new Error("provider failed");
    const onDecorationError = vi.fn();
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          onDecorationError,
          plugins: [{ name: "test/broken", decorations: () => { throw error; } }],
        }),
      ],
    });

    withEditorView(state, () => {
      expect(onDecorationError).toHaveBeenCalledWith({ phase: "provider", error, pluginName: "test/broken", pluginIndex: 0 });
    });
  });

  it("reports a named lowering failure while retaining that provider's valid specs", () => {
    const onDecorationError = vi.fn();
    const brokenSpec = { type: "mark" as const, from: 2, to: 1, className: "broken" };
    const state = createEditorState({
      doc: "abc",
      extensions: [createMboxExtension({
        onDecorationError,
        plugins: [{ name: "test/mixed", decorations: () => [
          { from: 0, to: 1, className: "good-first" }, brokenSpec, { from: 2, to: 3, className: "good-last" },
        ] }],
      })],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".good-first")?.textContent).toBe("a");
      expect(parent.querySelector(".good-last")?.textContent).toBe("c");
      expect(onDecorationError).toHaveBeenCalledTimes(1);
      expect(onDecorationError).toHaveBeenCalledWith({
        phase: "lowering", error: expect.any(Error), spec: brokenSpec, pluginName: "test/mixed", pluginIndex: 0,
      });
    });
  });

  it("contains throwing error handlers while continuing to render and report lowering failures", () => {
    const reported: unknown[] = [];
    const brokenSpec = { type: "mark" as const, from: 2, to: 1, className: "broken" };
    const state = createEditorState({
      doc: "abc",
      extensions: [
        createMboxExtension({
          onDecorationError: () => {
            throw new Error("reporter failed");
          },
          plugins: [
            {
              name: "test/mixed",
              decorations: () => [
                { from: 0, to: 1, className: "good-before" },
                brokenSpec,
                { from: 1, to: 2, className: "good-after" },
              ],
            },
            { name: "test/following", decorations: () => [{ from: 2, to: 3, className: "following-provider" }] },
          ],
        }),
        createMboxExtension({ onDecorationError: (error) => reported.push(error) }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".good-before")?.textContent).toBe("a");
      expect(parent.querySelector(".good-after")?.textContent).toBe("b");
      expect(parent.querySelector(".following-provider")?.textContent).toBe("c");
      expect(reported).toEqual([
        expect.objectContaining({ phase: "lowering", spec: brokenSpec, pluginName: "test/mixed", pluginIndex: 0 }),
      ]);
    });
  });

  it("keeps healthy providers rendering when another provider throws", () => {
    const state = createEditorState({
      doc: "ab",
      extensions: [createMboxExtension({
        plugins: [
          { name: "test/broken", decorations: () => { throw new Error("broken"); } },
          { name: "test/healthy", decorations: () => [{ from: 0, to: 2, className: "healthy" }] },
        ],
      })],
    });

    withEditorView(state, ({ parent }) => expect(parent.querySelector(".healthy")?.textContent).toBe("ab"));
  });

  it("preserves an unnamed plugin's position for provider and lowering failures", () => {
    const providerError = vi.fn();
    const loweringError = vi.fn();
    const providerState = createEditorState({
      extensions: [createMboxExtension({ plugins: [{ extensions: [], }, { decorations: () => { throw new Error("provider"); } }], onDecorationError: providerError })],
    });
    const loweringState = createEditorState({
      extensions: [createMboxExtension({ plugins: [{ extensions: [], }, { decorations: () => [{ type: "mark", from: 1, to: 0, className: "broken" }] }], onDecorationError: loweringError })],
    });

    withEditorView(providerState, () => expect(providerError).toHaveBeenCalledWith(expect.objectContaining({ phase: "provider", pluginName: undefined, pluginIndex: 1 })));
    withEditorView(loweringState, () => expect(loweringError).toHaveBeenCalledWith(expect.objectContaining({ phase: "lowering", pluginName: undefined, pluginIndex: 1 })));
  });

  it("leaves direct facet registration without provenance while rendering and reporting both failure phases", () => {
    const thrown = new Error("direct provider failed");
    const onDecorationError = vi.fn();
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({ onDecorationError }),
        mboxDecorationProviders.of({ provider: () => [{ from: 0, to: 2, className: "direct-good" }, { type: "mark", from: 1, to: 0, className: "direct-broken" }] }),
        mboxDecorationProviders.of({ provider: () => { throw thrown; } }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".direct-good")?.textContent).toBe("ab");
      expect(onDecorationError).toHaveBeenCalledWith(expect.objectContaining({ phase: "lowering", pluginName: undefined, pluginIndex: undefined }));
      expect(onDecorationError).toHaveBeenCalledWith({ phase: "provider", error: thrown, pluginName: undefined, pluginIndex: undefined });
    });
  });

  it("preserves the order of overlapping decorations from multiple providers", () => {
    const state = createEditorState({
      doc: "ab",
      extensions: [createMboxExtension({
        plugins: [
          { decorations: () => [{ from: 0, to: 2, className: "first-provider" }] },
          { decorations: () => [{ from: 0, to: 2, className: "second-provider" }] },
        ],
      })],
    });

    withEditorView(state, ({ parent }) => {
      const first = parent.querySelector(".first-provider");
      const second = parent.querySelector(".second-provider");

      expect(first?.textContent).toBe("ab");
      expect(second?.textContent).toBe("ab");
      expect(second?.contains(first)).toBe(true);
    });
  });

  it("numbers each createMboxExtension call's plugins from zero regardless of facet precedence", () => {
    const onDecorationError = vi.fn();
    const broken = (name: string) => ({ name, decorations: () => { throw new Error(name); } });
    const state = createEditorState({
      extensions: [
        Prec.low(createMboxExtension({ plugins: [{ extensions: [] }, broken("low")], onDecorationError })),
        Prec.high(createMboxExtension({ plugins: [broken("high")], onDecorationError })),
      ],
    });

    withEditorView(state, () => {
      expect(onDecorationError.mock.calls.map(([reported]) => [reported.pluginName, reported.pluginIndex])).toEqual(expect.arrayContaining([["low", 1], ["high", 0]]));
    });
  });

  it("connects plugin theme fragments to the editor view", () => {
    const state = createEditorState({
      extensions: [createMboxExtension({
        plugins: [{ theme: { ".cm-line": { color: "rgb(4, 8, 15)" } } }],
      })],
    });

    withEditorView(state, () => {
      const styleText = Array.from(document.querySelectorAll("style"))
        .map((style) => style.textContent ?? "")
        .join("\n");
      expect(styleText).toContain("rgb(4, 8, 15)");
    });
  });

  it("gives a plugin keymap precedence over the editor's default keymap", () => {
    const run = vi.fn(() => true);
    const state = createEditorState({
      doc: "ab",
      extensions: [createMboxExtension({ plugins: [{ keymap: [{ key: "Enter", run }] }] })],
    });

    withEditorView(state, ({ view }) => {
      view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

      expect(run).toHaveBeenCalledTimes(1);
      expect(view.state.doc.toString()).toBe("ab");
    });
  });

  it("derives an unfocused decoration context through the real decoration path without stringifying the document", () => {
    let received: MboxDecorationContext | undefined;
    const state = createEditorState({
      doc: "# Heading",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: (context) => {
                received = context;
                return [];
              },
            },
          ],
        }),
      ],
    });
    const toString = vi.spyOn(state.doc, "toString");

    withEditorView(state, ({ view }) => {
      expect(received?.state).toBe(view.state);
      expect([...(received?.activeLineNumbers ?? [])]).toEqual([]);
      // The context is deliberately notation-agnostic: exactly these two
      // fields, nothing a specific notation could grow to depend on.
      expect(Object.keys(received ?? {}).sort()).toEqual(["activeLineNumbers", "state"]);
      expect(toString).not.toHaveBeenCalled();
    });
  });

  it("connects plugin context decoration providers to the editor view", () => {
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: (context) => [{ from: 0, to: context.state.doc.length, className: "mbox-test-context-decoration" }],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".mbox-test-context-decoration")?.textContent).toBe("ab");
    });
  });

  it("connects context decoration providers registered directly through the facet", () => {
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension(),
        mboxDecorationProviders.of({
          provider: (context) => [{ from: 0, to: context.state.doc.length, className: "mbox-direct-context-decoration" }],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".mbox-direct-context-decoration")?.textContent).toBe("ab");
    });
  });

  it("does not render facet context decorations twice when the mbox extension is installed twice", () => {
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension(),
        createMboxExtension(),
        mboxDecorationProviders.of({
          provider: (context) => [{ from: 0, to: context.state.doc.length, className: "mbox-shared-context-decoration" }],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelectorAll(".mbox-shared-context-decoration")).toHaveLength(1);
    });
  });

  it("creates one shared context for context decoration providers in a decoration cycle", () => {
    const seenContexts: unknown[] = [];
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: (context) => {
                seenContexts.push(context);
                return [];
              },
            },
            {
              decorations: (context) => {
                seenContexts.push(context);
                return [];
              },
            },
          ],
        }),
      ],
    });

    withEditorView(state, () => {
      expect(seenContexts).toHaveLength(2);
      expect(seenContexts[1]).toBe(seenContexts[0]);
    });
  });

  it("connects plugin line decoration providers to the editor view", () => {
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: () => [ { type: "line", from: 0, className: "mbox-test-line-decoration", attributes: { style: "--mbox-test-depth: 2" }, }, ],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      const line = parent.querySelector(".cm-line");

      expect(line?.classList.contains("mbox-test-line-decoration")).toBe(true);
      expect(line?.getAttribute("style")).toContain("--mbox-test-depth: 2");
    });
  });

  it("normalizes a mid-line offset in a line decoration to its line start", () => {
    // Tree-based parsers naturally hand out a node's real offset (e.g. a nested
    // bullet, mid-line); CodeMirror line decorations demand the line START. The
    // renderer resolves the containing line so either offset works.
    const state = createEditorState({
      doc: "aa\n  bb",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: () => [{ type: "line", from: 5, className: "mbox-test-midline" }],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect([...parent.querySelectorAll(".cm-line")][1]?.classList.contains("mbox-test-midline")).toBe(true);
    });
  });

  it("lowers a line-range decoration onto every line with boundary classes", () => {
    const state = createEditorState({
      doc: "aa\nbb\ncc",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: () => [
                { type: "lineRange", from: 1, to: 7, className: "mbox-test-range", attributes: { style: "--mbox-test-depth: 1" } },
              ],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      const lines = [...parent.querySelectorAll(".cm-line")];

      expect(lines.map((line) => line.classList.contains("mbox-test-range"))).toEqual([true, true, true]);
      expect(lines.map((line) => line.classList.contains("mbox-test-range-first"))).toEqual([true, false, false]);
      expect(lines.map((line) => line.classList.contains("mbox-test-range-last"))).toEqual([false, false, true]);
      expect(lines[1]?.getAttribute("style")).toContain("--mbox-test-depth: 1");
    });
  });

  it("stacks overlapping line ranges on shared lines", () => {
    const state = createEditorState({
      doc: "aa\nbb\ncc",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: () => [
                { type: "lineRange", from: 0, to: 8, className: "mbox-test-outer" },
                { type: "lineRange", from: 3, to: 5, className: "mbox-test-inner" },
              ],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      const middle = [...parent.querySelectorAll(".cm-line")][1];

      expect(middle?.classList.contains("mbox-test-outer")).toBe(true);
      expect(middle?.classList.contains("mbox-test-inner")).toBe(true);
      expect(middle?.classList.contains("mbox-test-inner-first")).toBe(true);
      expect(middle?.classList.contains("mbox-test-inner-last")).toBe(true);
    });
  });

  it("connects plugin mark decoration attributes to the editor view", () => {
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: () => [ { from: 0, to: 2, className: "mbox-test-mark-decoration", attributes: { style: "--mbox-test-width: 4ch" }, }, ],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      const mark = parent.querySelector(".mbox-test-mark-decoration");

      expect(mark?.getAttribute("style")).toContain("--mbox-test-width: 4ch");
    });
  });

  it("connects plugin replace widget decoration providers to the editor view", () => {
    class TestWidget extends WidgetType {
      toDOM(): HTMLElement {
        const element = document.createElement("span");
        element.className = "mbox-test-widget";
        element.textContent = "widget";
        return element;
      }
    }

    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: () => [ { type: "replace", from: 0, to: 2, widget: new TestWidget(), }, ],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".mbox-test-widget")?.textContent).toBe("widget");
      expect(parent.querySelector(".cm-line")?.textContent).toBe("widget");
    });
  });

  it("nests an exactly coincident replace widget in a mark only when both mark boundaries are inclusive", () => {
    class TestWidget extends WidgetType {
      toDOM(): HTMLElement {
        const element = document.createElement("span");
        element.className = "mbox-test-coincident-widget";
        element.textContent = "widget";
        return element;
      }
    }

    const createState = (inclusive: boolean) => createEditorState({
      doc: "ab",
      extensions: [createMboxExtension({
        plugins: [{
          decorations: () => [
            {
              from: 0,
              to: 2,
              className: "mbox-test-coincident-mark",
              ...(inclusive ? { inclusiveStart: true, inclusiveEnd: true } : {}),
            },
            { type: "replace", from: 0, to: 2, widget: new TestWidget() },
          ],
        }],
      })],
    });

    withEditorView(createState(false), ({ parent }) => {
      expect(parent.querySelector(".mbox-test-coincident-mark")).toBeNull();
      expect(parent.querySelector(".mbox-test-coincident-widget")).not.toBeNull();
    });
    withEditorView(createState(true), ({ parent }) => {
      const mark = parent.querySelector(".mbox-test-coincident-mark");
      expect(mark?.querySelector(".mbox-test-coincident-widget")).not.toBeNull();
    });
  });

  it("connects plugin point widget decoration providers to the editor view without replacing text", () => {
    class TestWidget extends WidgetType {
      toDOM(): HTMLElement {
        const element = document.createElement("span");
        element.className = "mbox-test-point-widget";
        element.textContent = "widget";
        return element;
      }
    }

    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: () => [ { type: "widget", from: 2, widget: new TestWidget(), }, ],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".mbox-test-point-widget")?.textContent).toBe("widget");
      expect(parent.querySelector(".cm-line")?.textContent).toBe("abwidget");
    });
  });

  it("connects widgetless replace decoration providers to the editor view", () => {
    const state = createEditorState({
      doc: "# h1",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: () => [ { type: "replace", from: 0, to: 2, }, ],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".cm-line")?.textContent).toBe("h1");
    });
  });

  it("defaults a widget's side to 1: it renders after a side:0 widget at the same position", () => {
    class TextWidget extends WidgetType {
      constructor(private readonly text: string) {
        super();
      }

      toDOM(): HTMLElement {
        const element = document.createElement("span");
        element.textContent = this.text;
        return element;
      }
    }

    // The no-side widget comes FIRST in the input: only the side-1 default
    // moves it after the explicit side:0 widget. CodeMirror's own default
    // (0) would leave the input order, and a negative default would also
    // keep "R" first, so this pins the exact default, not just its sign.
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          plugins: [
            {
              decorations: () => [
                { type: "widget", from: 1, widget: new TextWidget("R") },
                { type: "widget", from: 1, widget: new TextWidget("L"), side: 0 },
              ],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".cm-line")?.textContent).toBe("aLRb");
    });
  });

  it("reports a throwing firewall provider and keeps rendering without its ranges", () => {
    const thrown = new Error("firewall failed");
    const onDecorationError = vi.fn();
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          onDecorationError,
          plugins: [
            { extensions: [] },
            {
              name: "test/firewall",
              decorationFirewallRanges: () => {
                throw thrown;
              },
              decorations: () => [{ from: 0, to: 1, className: "mbox-firewall-own" }],
            },
            { name: "test/other", decorations: () => [{ from: 1, to: 2, className: "mbox-firewall-other" }] },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".mbox-firewall-own")?.textContent).toBe("a");
      expect(parent.querySelector(".mbox-firewall-other")?.textContent).toBe("b");
      // pluginIndex 1: the position in the original plugins array, not a
      // separate counter over firewall-declaring plugins.
      expect(onDecorationError).toHaveBeenCalledWith({ phase: "provider", error: thrown, pluginName: "test/firewall", pluginIndex: 1 });
    });
  });

  it("reports a decorations() result that is not an array and keeps other plugins rendering", () => {
    // TypeScript rules this out; a JavaScript host's null return must be
    // contained like a throw, not crash the view outside the try/catch.
    const onDecorationError = vi.fn();
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          onDecorationError,
          plugins: [
            { name: "test/non-array", decorations: (() => null) as unknown as MboxPlugin["decorations"] },
            { name: "test/healthy", decorations: () => [{ from: 0, to: 1, className: "mbox-healthy-after-non-array" }] },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".mbox-healthy-after-non-array")?.textContent).toBe("a");
      expect(onDecorationError).toHaveBeenCalledWith(expect.objectContaining({
        phase: "provider",
        pluginName: "test/non-array",
        error: expect.objectContaining({ name: "TypeError" }),
      }));
    });
  });

  it("reports a firewall result that is not an array and keeps rendering", () => {
    const onDecorationError = vi.fn();
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          onDecorationError,
          plugins: [
            {
              name: "test/non-array-firewall",
              decorationFirewallRanges: (() => null) as unknown as MboxPlugin["decorationFirewallRanges"],
              decorations: () => [{ from: 0, to: 1, className: "mbox-non-array-firewall-own" }],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".mbox-non-array-firewall-own")?.textContent).toBe("a");
      expect(onDecorationError).toHaveBeenCalledWith(expect.objectContaining({
        phase: "provider",
        pluginName: "test/non-array-firewall",
        error: expect.objectContaining({ name: "TypeError" }),
      }));
    });
  });

  it("reports a firewall element that is not a range and keeps rendering", () => {
    const onDecorationError = vi.fn();
    const state = createEditorState({
      doc: "ab",
      extensions: [
        createMboxExtension({
          onDecorationError,
          plugins: [
            {
              name: "test/null-firewall-element",
              decorationFirewallRanges: (() => [null]) as unknown as MboxPlugin["decorationFirewallRanges"],
              decorations: () => [{ from: 0, to: 1, className: "mbox-null-firewall-own" }],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".mbox-null-firewall-own")?.textContent).toBe("a");
      expect(onDecorationError).toHaveBeenCalledWith(expect.objectContaining({
        phase: "provider",
        pluginName: "test/null-firewall-element",
        error: expect.objectContaining({ name: "TypeError" }),
      }));
    });
  });

  it("contains a malformed spec from a non-owner plugin while a firewall is active", () => {
    // The firewall predicate reads spec fields, so it must run inside the
    // per-spec containment: a null spec has to produce the same lowering
    // report whether or not a firewall happens to be filtering its producer.
    const onDecorationError = vi.fn();
    const state = createEditorState({
      doc: "abc",
      extensions: [
        createMboxExtension({
          onDecorationError,
          plugins: [
            { name: "test/owner", decorationFirewallRanges: () => [{ from: 0, to: 1 }] },
            {
              name: "test/non-owner",
              decorations: () => [null as unknown as MboxDecorationSpec, { type: "mark", from: 1, to: 2, className: "mbox-survives-null-sibling" }],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".mbox-survives-null-sibling")?.textContent).toBe("b");
      expect(onDecorationError).toHaveBeenCalledWith(expect.objectContaining({
        phase: "lowering",
        pluginName: "test/non-owner",
        spec: null,
      }));
    });
  });

  it("applies a firewall from a plugin that draws nothing itself", () => {
    const state = createEditorState({
      doc: "abc",
      extensions: [
        createMboxExtension({
          plugins: [
            { name: "test/firewall-only", decorationFirewallRanges: () => [{ from: 0, to: 2 }] },
            {
              name: "test/other",
              decorations: () => [
                { type: "mark", from: 0, to: 2, className: "mbox-firewalled-mark" },
                { type: "mark", from: 2, to: 3, className: "mbox-free-mark" },
              ],
            },
          ],
        }),
      ],
    });

    withEditorView(state, ({ parent }) => {
      expect(parent.querySelector(".mbox-firewalled-mark")).toBeNull();
      expect(parent.querySelector(".mbox-free-mark")?.textContent).toBe("c");
    });
  });

});


// The GFM table plugin declares the source it discards while idle, and every
// other provider's mark/replace/widget output over that range is dropped before
// lowering. The shipped GFM plugins show no difference either way -- the table's
// own replace already covers the tail, and CodeMirror does not render
// decorations inside a replaced range. What this guards is a HOST plugin, which
// `MboxPlugin` invites: measured, a point widget at the tail's first position
// renders even inside that replace, and a mark reaching into the tail from the
// last kept cell survives too.
describe("decoration firewall", () => {
  const doc = "| a | b |\n| --- | --- |\n| keep | also | gone |";
  const discardedTailStart = doc.indexOf("| gone");

  class FirewallProbeWidget extends WidgetType {
    eq(other: WidgetType): boolean {
      return other instanceof FirewallProbeWidget;
    }

    toDOM(): HTMLElement {
      const element = document.createElement("span");
      element.className = "probe-widget";
      element.textContent = "W";
      return element;
    }
  }

  const hostPlugin = (decorations: MboxPlugin["decorations"]): MboxPlugin => ({ name: "probe", decorations });

  function renderWith(decorations: MboxPlugin["decorations"]): { widgets: number; marks: number; text: string } {
    return withEditorView(
      EditorState.create({ doc, extensions: [createMboxExtension({ plugins: [...gfmPlugins(), hostPlugin(decorations)] })] }),
      ({ parent }) => ({
        widgets: parent.querySelectorAll(".probe-widget").length,
        marks: parent.querySelectorAll(".probe-crossing-mark").length,
        text: parent.querySelector(".cm-content")?.textContent ?? "",
      }),
    );
  }

  it("drops a host widget placed at the first position of a discarded tail", () => {
    // Without the firewall this renders: measured `keepalsoW`, one widget.
    expect(renderWith(() => [{ type: "widget", from: discardedTailStart, widget: new FirewallProbeWidget(), side: -1 }]))
      .toEqual({ widgets: 0, marks: 0, text: "ab------keepalso" });
  });

  it("drops a host mark that reaches from a kept cell into a discarded tail", () => {
    expect(renderWith(() => [{
      type: "mark",
      from: doc.indexOf("also"),
      to: discardedTailStart + 3,
      className: "probe-crossing-mark",
    }])).toEqual({ widgets: 0, marks: 0, text: "ab------keepalso" });
  });

  it.each([
    ["the same plugin object twice", true],
    ["two separate table plugins", false],
  ])("keeps discarding the tail when the table plugin is registered twice (%s)", (_label, sameObject) => {
    // Exempting only the declaring entry was not enough: two registrations are
    // two entries, so each firewall dropped the other's own tail replace and
    // the discarded source came back. Measured before the fix: `keepalso| gone |`.
    const table = gfmTablePlugin();
    const plugins = sameObject ? [...gfmPlugins(), table, table] : [...gfmPlugins(), gfmTablePlugin()];
    const text = withEditorView(
      EditorState.create({ doc, extensions: [createMboxExtension({ plugins })] }),
      ({ parent }) => [...parent.querySelectorAll(".cm-line")][2]?.textContent ?? "",
    );

    expect(text).toBe("keep also".replace(" ", ""));
  });

  it("leaves a host decoration outside the discarded tail alone", () => {
    // The negative control: without it, a firewall that dropped everything
    // would pass both tests above.
    expect(renderWith(() => [{
      type: "mark",
      from: doc.indexOf("keep"),
      to: doc.indexOf("keep") + 4,
      className: "probe-crossing-mark",
    }])).toEqual({ widgets: 0, marks: 1, text: "ab------keepalso" });
  });
});
