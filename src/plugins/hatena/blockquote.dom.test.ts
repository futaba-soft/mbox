import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { createEditorView } from "../../editor/create-editor.js";
import { createMboxExtension } from "../../editor/plugin.js";
import { hatenaBlockquotePlugin, hatenaQuoteCiteClassName } from "./blockquote.js";

describe("hatenaBlockquotePlugin cite widget", () => {
  it("renders a `>URL>` opener as a cite link and re-renders it when the URL changes", () => {
    const parent = document.createElement("div");
    const view = createEditorView({
      parent,
      state: EditorState.create({
        doc: ">http://example.com/>\nquoted\n<<",
        extensions: [createMboxExtension({ plugins: [hatenaBlockquotePlugin()] })],
      }),
    });

    const cite = parent.querySelector(`cite.${hatenaQuoteCiteClassName}`);
    const link = cite?.querySelector("a");
    expect(cite?.textContent).toBe("— http://example.com/");
    expect(link?.getAttribute("href")).toBe("http://example.com/");
    expect(link?.getAttribute("rel")).toBe("noreferrer");

    // A same-length URL swap keeps every decoration position identical, so a
    // stale cite after this dispatch can only mean the widget's `eq` wrongly
    // claimed the old and new URLs are the same rendering.
    view.dispatch({ changes: { from: 8, to: 15, insert: "changed" } });

    const updatedLink = parent.querySelector(`cite.${hatenaQuoteCiteClassName} a`);
    expect(updatedLink?.textContent).toBe("http://changed.com/");
    expect(updatedLink?.getAttribute("href")).toBe("http://changed.com/");

    view.destroy();
  });
});
