import { describe, expect, it } from "vitest";
import {
  ImageKitMeasureWidget,
  ImageKitPreviewWidget,
  ImageKitTokenWidget,
  createImageKitSpecs,
} from "./image-kit.js";
import type { MboxReplaceDecorationSpec } from "../editor/plugin.js";

const classNames = {
  image: "test-image",
  token: "test-token",
  preview: "test-preview",
  element: "test-element",
};

const measureClassNames = {
  measure: "test-measure",
};

describe("createImageKitSpecs", () => {
  it("creates a token replace widget for an inactive image in token mode", () => {
    const [spec] = createImageKitSpecs(
      [{ from: 1, to: 8, src: "image.png", alt: "Alt", text: "Alt" }],
      false,
      "  image.png",
      classNames,
      measureClassNames,
      "token",
    );

    expect(spec).toMatchObject({ type: "replace", from: 1, to: 8 });
    expect((spec as MboxReplaceDecorationSpec).widget).toBeInstanceOf(ImageKitTokenWidget);
    expect(((spec as MboxReplaceDecorationSpec).widget as ImageKitTokenWidget).toDOM().textContent).toBe("Alt");
  });

  it("creates a preview replace widget for an inactive image in preview mode", () => {
    const [spec] = createImageKitSpecs(
      [
        {
          from: 1,
          to: 8,
          src: "image.png",
          alt: "Alt",
          text: "Alt",
          link: "https://example.com",
          className: "test-extra",
        },
      ],
      false,
      "  image.png",
      classNames,
      measureClassNames,
      "preview",
    );

    const dom = ((spec as MboxReplaceDecorationSpec).widget as ImageKitPreviewWidget).toDOM();
    const anchor = dom.querySelector<HTMLAnchorElement>("a");
    const image = dom.querySelector<HTMLImageElement>("img");

    expect((spec as MboxReplaceDecorationSpec).widget).toBeInstanceOf(ImageKitPreviewWidget);
    expect(dom.className).toContain(classNames.preview);
    expect(dom.className).toContain("test-extra");
    expect(anchor?.getAttribute("href")).toBe("https://example.com");
    expect(image?.className).toBe(classNames.element);
    expect(image?.alt).toBe("Alt");
    // The kit owns these loading attributes for every notation's images.
    expect(image?.loading).toBe("lazy");
    expect(image?.decoding).toBe("async");
  });

  it("carries the image's extra class into the measure widget too, so the reserved size matches the preview", () => {
    const [spec] = createImageKitSpecs(
      [{ from: 1, to: 8, src: "image.png", alt: "Alt", text: "Alt", className: "test-extra" }],
      true,
      "  image.png",
      classNames,
      measureClassNames,
      "preview",
    );

    const dom = ((spec as MboxReplaceDecorationSpec).widget as ImageKitMeasureWidget).toDOM();
    expect(dom.className).toContain("test-extra");
  });
});

describe("ImageKitMeasureWidget figure shape", () => {
  it("mirrors the preview's alt and link wrapper so the reserved size matches what the preview renders", () => {
    const image = { src: "image.png", alt: "Alt", link: "https://example.com" };
    const dom = new ImageKitMeasureWidget(image, classNames, measureClassNames).toDOM();
    const anchor = dom.querySelector<HTMLAnchorElement>("a");
    const element = dom.querySelector<HTMLImageElement>("img");

    // A failed load renders the preview's alt text at the alt text's height;
    // an alt-less hidden figure would reserve the height of nothing.
    expect(element?.alt).toBe("Alt");
    // Host CSS styling the preview's anchor (borders, padding) must size the
    // hidden figure identically -- but a hidden figure must not be reachable.
    expect(anchor?.getAttribute("href")).toBe("https://example.com");
    expect(anchor?.tabIndex).toBe(-1);
    expect(dom.getAttribute("aria-hidden")).toBe("true");
  });

  it("treats measures differing only in link as unequal, since the link changes the figure DOM", () => {
    const linked = new ImageKitMeasureWidget({ src: "image.png", link: "https://example.com" }, classNames, measureClassNames);
    const bare = new ImageKitMeasureWidget({ src: "image.png" }, classNames, measureClassNames);

    expect(linked.eq(bare)).toBe(false);
    expect(bare.eq(linked)).toBe(false);
  });
});

describe("ImageKitMeasureWidget resize lifecycle", () => {
  it("observes the figure, cancels its laid-out inline size, and disconnects on destroy", () => {
    const observed: Element[] = [];
    const captured: { callback: ResizeObserverCallback | null } = { callback: null };
    let disconnects = 0;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        captured.callback = cb;
      }
      observe(element: Element): void {
        observed.push(element);
      }
      unobserve(): void {}
      disconnect(): void {
        disconnects += 1;
      }
    }
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    try {
      const widget = new ImageKitMeasureWidget({ src: "image.png" }, classNames, measureClassNames);
      const dom = widget.toDOM();

      // The measure figure itself is observed, and it is not pre-cancelled: the
      // margin only settles once the observer reports the laid-out size.
      expect(observed).toEqual([dom]);
      expect(dom.style.marginInlineEnd).toBe("0px");

      captured.callback?.(
        [{ target: dom, borderBoxSize: [{ inlineSize: 320, blockSize: 200 }] } as unknown as ResizeObserverEntry],
        {} as ResizeObserver,
      );
      // The full laid-out inline size is cancelled, so the widget adds ~0 inline advance.
      expect(dom.style.marginInlineEnd).toBe("-320px");

      widget.destroy(dom);
      expect(disconnects).toBe(1);
    } finally {
      globalThis.ResizeObserver = original;
    }
  });

  it("reserves the full width, not a stale cancel, when ResizeObserver is unavailable", () => {
    const original = globalThis.ResizeObserver;
    // @ts-expect-error -- simulating an environment without ResizeObserver
    delete globalThis.ResizeObserver;
    try {
      const dom = new ImageKitMeasureWidget({ src: "image.png" }, classNames, measureClassNames).toDOM();
      expect(dom.style.marginInlineEnd).toBe("0px");
    } finally {
      globalThis.ResizeObserver = original;
    }
  });
});
