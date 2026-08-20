import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it, vi } from "vitest";
import { createCodeBlockKitLanguageLoader } from "./code-block-language-loader.js";

describe("createCodeBlockKitLanguageLoader's extension", () => {
  // These two tests never call ensureLanguageLoaded themselves: the load they
  // observe can only have been started by the extension's own scan, so
  // deleting either scan turns exactly one of them red.
  it("loads a language found by the constructor-time scan alone", async () => {
    const loader = createCodeBlockKitLanguageLoader(() => ["python"]);
    const parent = document.createElement("div");
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: "```python\nx = 1\n```", extensions: [loader.extension] }),
    });

    await vi.waitFor(() => {
      expect(loader.getLanguage("python")).not.toBeNull();
    });
    view.destroy();
  });

  it("picks up a language first typed into the document", async () => {
    const loader = createCodeBlockKitLanguageLoader((state) => (state.doc.toString().includes("```ruby") ? ["ruby"] : []));
    const parent = document.createElement("div");
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: "", extensions: [loader.extension] }),
    });
    expect(loader.getLanguage("ruby")).toBeNull();

    view.dispatch({ changes: { from: 0, insert: "```ruby\nx = 1\n```" } });

    await vi.waitFor(() => {
      expect(loader.getLanguage("ruby")).not.toBeNull();
    });
    view.destroy();
  });

  it("dispatches an empty transaction to live views once a language finishes loading", async () => {
    const loader = createCodeBlockKitLanguageLoader(() => ["python"]);
    const parent = document.createElement("div");
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: "```python\nx = 1\n```", extensions: [loader.extension] }),
    });
    const dispatchSpy = vi.spyOn(view, "dispatch");

    // Shares the cache with whatever the extension's own constructor-time
    // scan already kicked off; awaiting it settles once that resolves too.
    await loader.ensureLanguageLoaded("python");

    expect(dispatchSpy).toHaveBeenCalled();
    view.destroy();
  });

  it("still notifies the remaining views, and settles, when one view's dispatch throws", async () => {
    const loader = createCodeBlockKitLanguageLoader(() => ["python"]);
    const parent = document.createElement("div");
    const first = new EditorView({
      parent,
      state: EditorState.create({ doc: "```python\nx = 1\n```", extensions: [loader.extension] }),
    });
    const second = new EditorView({
      parent,
      state: EditorState.create({ doc: "```python\nx = 1\n```", extensions: [loader.extension] }),
    });
    vi.spyOn(first, "dispatch").mockImplementation(() => {
      throw new Error("broken update listener");
    });
    const secondDispatch = vi.spyOn(second, "dispatch");

    await expect(loader.ensureLanguageLoaded("python")).resolves.toBeUndefined();

    expect(secondDispatch).toHaveBeenCalled();
    first.destroy();
    second.destroy();
  });

  it("stops dispatching to a destroyed view", async () => {
    const loader = createCodeBlockKitLanguageLoader(() => ["python"]);
    const parent = document.createElement("div");
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: "```python\nx = 1\n```", extensions: [loader.extension] }),
    });
    const dispatchSpy = vi.spyOn(view, "dispatch");
    view.destroy();

    await loader.ensureLanguageLoaded("python");

    expect(dispatchSpy).not.toHaveBeenCalled();
  });
});
