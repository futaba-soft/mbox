import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import {
  createTaskCheckboxInput,
  createTaskCheckboxSlot,
  updateTaskCheckboxInput,
  updateTaskCheckboxSlot,
} from "./task-checkbox-kit.js";

function createView(doc: string, extensions: Extension = []): EditorView {
  return new EditorView({ state: EditorState.create({ doc, extensions }) });
}

describe("createTaskCheckboxInput", () => {
  it("creates a checkbox input reflecting the checked state", () => {
    const view = createView("- [ ] task");
    const input = createTaskCheckboxInput(view, { checked: false, from: 2, to: 5 });

    expect(input.tagName).toBe("INPUT");
    expect(input.type).toBe("checkbox");
    expect(input.checked).toBe(false);
    expect(input.getAttribute("aria-label")).toBe("unchecked task");

    view.destroy();
  });

  it("sets the given class name on the input, or none at all", () => {
    const view = createView("- [ ] task");
    const withClass = createTaskCheckboxInput(view, { checked: false, from: 2, to: 5, className: "test-checkbox" });
    const withoutClass = createTaskCheckboxInput(view, { checked: false, from: 2, to: 5 });

    expect(withClass.className).toBe("test-checkbox");
    expect(withoutClass.className).toBe("");

    view.destroy();
  });

  it("updates an existing input in place and clicks its current marker range", () => {
    const view = createView("- [ ] first\n- [x] second");
    const input = createTaskCheckboxInput(view, { checked: false, from: 2, to: 5, className: "old-checkbox" });

    updateTaskCheckboxInput(input, view, { checked: true, from: 14, to: 17, className: "new-checkbox" });

    expect(input.checked).toBe(true);
    expect(input.disabled).toBe(false);
    expect(input.className).toBe("new-checkbox");
    expect(input.getAttribute("aria-label")).toBe("checked task");
    input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(view.state.doc.toString()).toBe("- [ ] first\n- [ ] second");

    view.destroy();
  });

  it("toggles an unchecked marker to checked on click", () => {
    const view = createView("- [ ] task");
    const input = createTaskCheckboxInput(view, { checked: false, from: 2, to: 5 });

    input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    expect(view.state.doc.toString()).toBe("- [x] task");

    view.destroy();
  });

  it("toggles a checked marker back to unchecked on click", () => {
    const view = createView("- [x] task");
    const input = createTaskCheckboxInput(view, { checked: true, from: 2, to: 5 });

    input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    expect(view.state.doc.toString()).toBe("- [ ] task");

    view.destroy();
  });

  it("does not change a read-only document when a synthetic click is dispatched", () => {
    const view = createView("- [ ] task", [EditorState.readOnly.of(true)]);
    const input = createTaskCheckboxInput(view, { checked: false, from: 2, to: 5 });

    input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    expect(view.state.doc.toString()).toBe("- [ ] task");

    view.destroy();
  });

  it.each([
    [false, "- [ ] task"],
    [true, "- [x] task"],
  ])("creates a disabled read-only input for a %s task", (checked, doc) => {
    const view = createView(doc, [EditorState.readOnly.of(true)]);
    const input = createTaskCheckboxInput(view, { checked, from: 2, to: 5 });

    expect(input.checked).toBe(checked);
    expect(input.disabled).toBe(true);

    view.destroy();
  });

  it("does not change a document when an existing input is reconfigured read-only", () => {
    const readOnly = new Compartment();
    const view = createView("- [ ] task", [readOnly.of([])]);
    const input = createTaskCheckboxInput(view, { checked: false, from: 2, to: 5 });

    view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(true)) });
    input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    expect(view.state.doc.toString()).toBe("- [ ] task");

    view.destroy();
  });
});

describe("createTaskCheckboxSlot", () => {
  it("creates a wrapper carrying the slot class with the checkbox as its only child", () => {
    const view = createView("- [ ] task");
    const slot = createTaskCheckboxSlot(view, { checked: false, from: 2, to: 5, className: "test-checkbox" }, "test-slot");

    expect(slot.tagName).toBe("SPAN");
    expect(slot.className).toBe("test-slot");
    expect(slot.childElementCount).toBe(1);
    const input = slot.firstElementChild;
    expect(input).toBeInstanceOf(HTMLInputElement);
    expect((input as HTMLInputElement).type).toBe("checkbox");
    expect((input as HTMLInputElement).className).toBe("test-checkbox");

    view.destroy();
  });
});

describe("updateTaskCheckboxSlot", () => {
  it("rebinds the input inside a slot it created and reports success", () => {
    const view = createView("- [ ] first\n- [x] second");
    const slot = createTaskCheckboxSlot(view, { checked: false, from: 2, to: 5 }, "test-slot");

    const updated = updateTaskCheckboxSlot(slot, view, { checked: true, from: 14, to: 17 }, "test-slot");

    expect(updated).toBe(true);
    const input = slot.firstElementChild as HTMLInputElement;
    expect(input.checked).toBe(true);
    input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(view.state.doc.toString()).toBe("- [ ] first\n- [ ] second");

    view.destroy();
  });

  it("rejects an element whose class is not the slot class", () => {
    const view = createView("- [ ] task");
    const slot = createTaskCheckboxSlot(view, { checked: false, from: 2, to: 5 }, "test-slot");

    expect(updateTaskCheckboxSlot(slot, view, { checked: true, from: 2, to: 5 }, "other-slot")).toBe(false);

    view.destroy();
  });

  it("rejects a slot that no longer holds exactly one child", () => {
    const view = createView("- [ ] task");
    const slot = createTaskCheckboxSlot(view, { checked: false, from: 2, to: 5 }, "test-slot");
    slot.appendChild(document.createElement("span"));

    expect(updateTaskCheckboxSlot(slot, view, { checked: true, from: 2, to: 5 }, "test-slot")).toBe(false);

    view.destroy();
  });

  it("rejects a slot whose only child is not a checkbox input", () => {
    const view = createView("- [ ] task");
    const impostor = document.createElement("span");
    impostor.className = "test-slot";
    impostor.appendChild(document.createElement("span"));

    expect(updateTaskCheckboxSlot(impostor, view, { checked: true, from: 2, to: 5 }, "test-slot")).toBe(false);

    view.destroy();
  });

  it("rejects a checkbox input the kit did not create", () => {
    const view = createView("- [ ] task");
    const impostor = document.createElement("span");
    impostor.className = "test-slot";
    const foreignInput = document.createElement("input");
    foreignInput.type = "checkbox";
    impostor.appendChild(foreignInput);

    expect(updateTaskCheckboxSlot(impostor, view, { checked: true, from: 2, to: 5 }, "test-slot")).toBe(false);

    view.destroy();
  });
});
