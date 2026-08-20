import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Completion } from "@codemirror/autocomplete";
import {
  completionKitOptionClass,
  createCompletionKitPlugin,
  renderCompletionKitPreview,
  type CompletionKitClassNames,
  type CompletionKitOption,
} from "./completion-kit.js";

const classNames: CompletionKitClassNames = {
  option: "test-option",
  optionWithPreview: "test-option-with-preview",
  preview: "test-preview",
  previewImage: "test-preview-image",
};

function previewFor(completion: CompletionKitOption, view?: EditorView, replacement?: Parameters<typeof renderCompletionKitPreview>[3]): HTMLElement | null {
  return renderCompletionKitPreview(completion, classNames, view, replacement);
}

describe("renderCompletionKitPreview", () => {
  it("renders the icon image for a candidate that has one", () => {
    const preview = previewFor({ label: "page", iconUrl: "https://example.com/i.png" });
    expect(preview?.className).toBe("test-preview");
    const image = preview?.firstElementChild as HTMLImageElement;
    expect(image.className).toBe("test-preview-image");
    expect(image.src).toBe("https://example.com/i.png");
    expect(image.getAttribute("aria-hidden")).toBe("true");
  });

  it("renders nothing for a candidate without an icon", () => {
    expect(previewFor({ label: "page" })).toBeNull();
  });

  it("applies the resolver's replacement when the icon is pressed", () => {
    const view = new EditorView({ state: EditorState.create({ doc: "[ru]" }) });
    const preview = previewFor({ label: "ruby", iconUrl: "https://example.com/i.png" }, view, () => ({
      from: 0,
      to: 4,
      insert: "[ruby.icon]",
    }));

    preview?.firstElementChild?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));

    expect(view.state.doc.toString()).toBe("[ruby.icon]");
    view.destroy();
  });

  it("leaves the press inert when the resolver returns null", () => {
    const view = new EditorView({ state: EditorState.create({ doc: "#tag" }) });
    const preview = previewFor({ label: "tag", iconUrl: "https://example.com/i.png" }, view, () => null);

    preview?.firstElementChild?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));

    expect(view.state.doc.toString()).toBe("#tag");
    view.destroy();
  });
});

describe("createCompletionKitPlugin", () => {
  const source = () => null;

  it("keeps the keymap and theme even without a source, but adds no extension", () => {
    const plugin = createCompletionKitPlugin({ classNames });
    expect(plugin.extensions).toEqual([]);
    expect(plugin.keymap?.some((binding) => binding.key === "Tab")).toBe(true);
    expect(plugin.theme?.[".test-preview"]).toBeTruthy();
  });

  it("assembles the autocompletion extension when a source is given", () => {
    const plugin = createCompletionKitPlugin({ classNames, source });
    expect((plugin.extensions as unknown[]).length).toBe(1);
  });

  it("marks options that carry a preview with both option classes", () => {
    const withIcon: Completion & { iconUrl?: string } = { label: "a", iconUrl: "https://example.com/i.png" };
    const withoutIcon: Completion = { label: "b" };
    expect(completionKitOptionClass(withIcon, classNames)).toBe("test-option test-option-with-preview");
    expect(completionKitOptionClass(withoutIcon, classNames)).toBe("test-option");
  });
});
