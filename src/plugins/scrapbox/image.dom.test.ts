import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { createEditorView } from "../../editor/create-editor.js";
import { createMboxExtension } from "../../editor/plugin.js";
import {
  scrapboxImageElementClassName,
  scrapboxImagePlugin,
  scrapboxImagePreviewClassName,
  scrapboxImageStrongClassName,
  scrapboxImageTokenClassName,
  ScrapboxImagePreviewWidget,
  ScrapboxImageWidget,
} from "./image.js";
import { createTestContext } from "../../editor/test-context.js";
import type { MboxReplaceDecorationSpec } from "../../editor/plugin.js";

const noActiveLines = new Set<number>();
const IMG = "[https://i.com/a.png]";

function specsFor(input: string, options = {}, activeLines: Iterable<number> = noActiveLines) {
  return scrapboxImagePlugin(options).decorations!(createTestContext(input, { activeLines }));
}

describe("createScrapboxImageSpecs", () => {
  it.each([
    ["an image URL containing an opening bracket", "[https://placehold.jp/150[x150.png]", "https://placehold.jp/150[x150.png"],
    ["the extension-only lexical URL form", "[https://.png]", "https://.png"],
  ])("turns %s into an image widget", (_description, input, src) => {
    const [spec] = specsFor(input);

    expect(spec).toMatchObject({ type: "replace", from: 0, to: input.length });
    expect((spec as MboxReplaceDecorationSpec).widget).toBeInstanceOf(ScrapboxImageWidget);
    const dom = ((spec as MboxReplaceDecorationSpec).widget as ScrapboxImageWidget).toDOM();
    expect(dom.dataset.src).toBe(src);
    // jsdom can establish classification and widget creation, but it does not
    // reproduce a browser's broken-image appearance for `https://.png`.
  });

  it("replaces an image with a token widget by default", () => {
    const [spec] = specsFor(IMG);

    expect(spec).toMatchObject({ type: "replace", from: 0, to: 21 });
    const dom = ((spec as MboxReplaceDecorationSpec).widget as ScrapboxImageWidget).toDOM();
    expect((spec as MboxReplaceDecorationSpec).widget).toBeInstanceOf(ScrapboxImageWidget);
    expect(dom.className).toContain(scrapboxImageTokenClassName);
    expect(dom.dataset.src).toBe("https://i.com/a.png");
    expect(dom.textContent).toBe("https://i.com/a.png");
  });

  it("replaces an image with a preview figure in preview mode", () => {
    const [spec] = specsFor(IMG, { renderMode: "preview" });

    expect((spec as MboxReplaceDecorationSpec).widget).toBeInstanceOf(ScrapboxImagePreviewWidget);
    const dom = ((spec as MboxReplaceDecorationSpec).widget as ScrapboxImagePreviewWidget).toDOM();
    expect(dom.className).toContain(scrapboxImagePreviewClassName);
    expect(dom.querySelector<HTMLImageElement>(`img.${scrapboxImageElementClassName}`)?.src).toBe(
      "https://i.com/a.png",
    );
  });

  it("wraps the preview image in an anchor when the image has a link", () => {
    const [spec] = specsFor("[https://i.com/a.png https://link.com]", { renderMode: "preview" });
    const dom = ((spec as MboxReplaceDecorationSpec).widget as ScrapboxImagePreviewWidget).toDOM();

    const anchor = dom.querySelector<HTMLAnchorElement>("a");
    expect(anchor?.getAttribute("href")).toBe("https://link.com");
    expect(anchor?.querySelector("img")).not.toBeNull();
  });

  it("renders a double-bracket src-first image as a linked, non-strong image widget", () => {
    const input = "[[https://i.com/a.png https://link.com]]";
    const [spec] = specsFor(input, { renderMode: "preview" });

    expect(spec).toMatchObject({ type: "replace", from: 0, to: input.length });
    const dom = ((spec as MboxReplaceDecorationSpec).widget as ScrapboxImagePreviewWidget).toDOM();
    expect(dom.querySelector<HTMLAnchorElement>("a")?.getAttribute("href")).toBe("https://link.com");
    expect(dom.querySelector<HTMLImageElement>(`img.${scrapboxImageElementClassName}`)?.src).toBe(
      "https://i.com/a.png",
    );
    expect(dom.classList.contains(scrapboxImageStrongClassName)).toBe(false);
  });

  it("does not wrap a single-bracket image without a link in an anchor", () => {
    const [spec] = specsFor("[https://i.com/a.png]", { renderMode: "preview" });
    const dom = ((spec as MboxReplaceDecorationSpec).widget as ScrapboxImagePreviewWidget).toDOM();

    expect(dom.querySelector("a")).toBeNull();
  });

  it("adds the strong class for a double-bracket image", () => {
    const [spec] = specsFor("[[https://i.com/a.png]]");

    expect(((spec as MboxReplaceDecorationSpec).widget as ScrapboxImageWidget).toDOM().className).toContain(scrapboxImageStrongClassName);
  });

  it("resolves a bare Gyazo url to its /raw form for the <img> src by default, keeping the original as text while dataset.src mirrors the resolved src", () => {
    const gyazo = "https://gyazo.com/0123456789abcdef0123456789abcdef";
    const [tokenSpec] = specsFor(`[${gyazo}]`);
    const tokenDom = ((tokenSpec as MboxReplaceDecorationSpec).widget as ScrapboxImageWidget).toDOM();
    // `src` (and dataset.src, which mirrors it) resolves to the /raw form via
    // the default resolveSrc, while `text` keeps the original url for display.
    // See defaultScrapboxImageSrcResolver for why the default rewrites it.
    expect(tokenDom.dataset.src).toBe(`${gyazo}/raw`);
    expect(tokenDom.textContent).toBe(gyazo);

    const [previewSpec] = specsFor(`[${gyazo}]`, { renderMode: "preview" });
    const previewDom = ((previewSpec as MboxReplaceDecorationSpec).widget as ScrapboxImagePreviewWidget).toDOM();
    expect(previewDom.querySelector<HTMLImageElement>(`img.${scrapboxImageElementClassName}`)?.src).toBe(
      `${gyazo}/raw`,
    );
  });

  it("resolves a bare Gyazo url the same way for a double-bracket (strongImage) notation", () => {
    const gyazo = "https://gyazo.com/0123456789abcdef0123456789abcdef";
    const [spec] = specsFor(`[[${gyazo}]]`);
    const dom = ((spec as MboxReplaceDecorationSpec).widget as ScrapboxImageWidget).toDOM();

    expect(dom.dataset.src).toBe(`${gyazo}/raw`);
  });

  it("lets resolveSrc replace the default resolver entirely", () => {
    const [spec] = specsFor(IMG, { resolveSrc: (src: string) => `${src}?proxied` });
    const dom = ((spec as MboxReplaceDecorationSpec).widget as ScrapboxImageWidget).toDOM();

    expect(dom.dataset.src).toBe("https://i.com/a.png?proxied");
    expect(dom.textContent).toBe("https://i.com/a.png");
  });

  it("does not apply the default Gyazo resolver once a custom resolveSrc is given", () => {
    const gyazo = "https://gyazo.com/0123456789abcdef0123456789abcdef";
    const [spec] = specsFor(`[${gyazo}]`, { resolveSrc: (src: string) => src });
    const dom = ((spec as MboxReplaceDecorationSpec).widget as ScrapboxImageWidget).toDOM();

    expect(dom.dataset.src).toBe(gyazo);
  });
});

// The measure widget's resize lifecycle (observe, cancel, disconnect) is the
// kit's mechanism and is pinned in image-kit.dom.test.ts.

describe("scrapboxImagePlugin", () => {
  it("renders a preview image element in the editor view", () => {
    const parent = document.createElement("div");
    const view = createEditorView({
      parent,
      state: EditorState.create({
        doc: IMG,
        selection: EditorSelection.cursor(0),
        extensions: [createMboxExtension({ plugins: [scrapboxImagePlugin({ renderMode: "preview" })] })],
      }),
    });

    expect(parent.querySelector<HTMLImageElement>(`img.${scrapboxImageElementClassName}`)?.getAttribute("src")).toBe(
      "https://i.com/a.png",
    );

    view.destroy();
  });
});
