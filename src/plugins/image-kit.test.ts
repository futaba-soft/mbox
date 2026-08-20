import { describe, expect, it } from "vitest";
import {
  ImageKitMeasureWidget,
  ImageKitPreviewWidget,
  ImageKitTokenWidget,
  createImageKitSpecs,
  imageKitTheme,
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
  it("keeps document positions out of the widget contract: same image at a new offset stays equal", () => {
    // An edit above an image moves its offsets without changing the image.
    // The widgets must compare equal across that move so CodeMirror reuses
    // their DOM instead of rebuilding it.
    const widgets: ImageKitTokenWidget[] = [];
    for (const from of [1, 5]) {
      createImageKitSpecs(
        [{ from, to: from + 7, src: "image.png", alt: "Alt", text: "Alt" }],
        false,
        "      image.png",
        classNames,
        measureClassNames,
        "token",
        {
          token: (image) => {
            const widget = new ImageKitTokenWidget(image, classNames);
            widgets.push(widget);
            return widget;
          },
        },
      );
    }

    expect(widgets[0].eq(widgets[1])).toBe(true);
  });

  it("creates only a measure widget for an active image in preview mode", () => {
    const [spec] = createImageKitSpecs(
      [{ from: 1, to: 8, src: "image.png", alt: "Alt", text: "Alt" }],
      true,
      "  image.png",
      classNames,
      measureClassNames,
      "preview",
    );

    expect(spec).toMatchObject({ type: "widget", from: 1, side: -1 });
    expect((spec as MboxReplaceDecorationSpec).widget).toBeInstanceOf(ImageKitMeasureWidget);
  });

  it("creates no specs for an active image in token mode", () => {
    expect(
      createImageKitSpecs(
        [{ from: 1, to: 8, src: "image.png", alt: "Alt", text: "Alt" }],
        true,
        "  image.png",
        classNames,
        measureClassNames,
        "token",
      ),
    ).toEqual([]);
  });

  it("leaves an inactive image raw when its source range spans a line break", () => {
    expect(
      createImageKitSpecs(
        [{ from: 0, to: 10, src: "image.png", alt: "Alt", text: "Alt" }],
        false,
        "![alt\n](x)",
        classNames,
        measureClassNames,
        "token",
      ),
    ).toEqual([]);
  });
});

describe("ImageKit widgets", () => {
  it("does not treat different token widget subclasses as equal", () => {
    class CustomTokenWidget extends ImageKitTokenWidget {}

    const base = new ImageKitTokenWidget({ src: "image.png" }, classNames);
    const custom = new CustomTokenWidget({ src: "image.png" }, classNames);

    expect(base.eq(custom)).toBe(false);
  });

  it("treats widgets built from structurally equal class-name objects as equal", () => {
    // A caller passing a fresh object literal per decoration pass must not
    // force a DOM rebuild (and, for the measure, an observer reconnect) on
    // every update: equality is by value, not by object identity.
    const token = new ImageKitTokenWidget({ src: "image.png" }, { ...classNames });
    const preview = new ImageKitPreviewWidget({ src: "image.png" }, { ...classNames });
    const measure = new ImageKitMeasureWidget({ src: "image.png" }, { ...classNames }, { ...measureClassNames });

    expect(token.eq(new ImageKitTokenWidget({ src: "image.png" }, { ...classNames }))).toBe(true);
    expect(preview.eq(new ImageKitPreviewWidget({ src: "image.png" }, { ...classNames }))).toBe(true);
    expect(measure.eq(new ImageKitMeasureWidget({ src: "image.png" }, { ...classNames }, { ...measureClassNames }))).toBe(true);
  });

  it("still distinguishes class-name objects that differ in any one field", () => {
    const token = new ImageKitTokenWidget({ src: "image.png" }, classNames);
    const preview = new ImageKitPreviewWidget({ src: "image.png" }, classNames);
    const measure = new ImageKitMeasureWidget({ src: "image.png" }, classNames, measureClassNames);

    expect(token.eq(new ImageKitTokenWidget({ src: "image.png" }, { ...classNames, token: "other" }))).toBe(false);
    expect(preview.eq(new ImageKitPreviewWidget({ src: "image.png" }, { ...classNames, preview: "other" }))).toBe(false);
    expect(measure.eq(new ImageKitMeasureWidget({ src: "image.png" }, { ...classNames, element: "other" }, measureClassNames))).toBe(false);
    expect(measure.eq(new ImageKitMeasureWidget({ src: "image.png" }, classNames, { measure: "other" }))).toBe(false);
  });
});

describe("imageKitTheme", () => {
  it("returns shared preview, measure, and image element styles", () => {
    expect(imageKitTheme(classNames, measureClassNames)).toMatchObject({
      ".test-preview": {
        display: "inline-block",
        margin: "0",
        verticalAlign: "top",
      },
      ".test-measure": {
        display: "inline-block",
        margin: "0",
        verticalAlign: "top",
        visibility: "hidden",
        pointerEvents: "none",
      },
      ".test-element": {
        display: "block",
        height: "auto",
      },
    });
  });
});
