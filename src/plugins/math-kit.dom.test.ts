import { describe, expect, it } from "vitest";
import { populateMathElement, visuallyHiddenSourceTheme } from "./math-kit.js";

function render(expression: string): HTMLElement {
  const rendered = document.createElement("b");
  rendered.textContent = `R(${expression})`;
  return rendered;
}

describe("populateMathElement", () => {
  it("appends the renderer's output and a hidden source for assistive technology", () => {
    const element = document.createElement("span");
    populateMathElement(element, "x^2", render, "test-source");

    expect(element.getAttribute("role")).toBe("math");
    expect(element.querySelector("b")?.textContent).toBe("R(x^2)");
    const source = element.querySelector(".test-source");
    expect(source?.textContent).toBe("x^2");
  });

  it("omits the hidden source when the renderer declares accessible math", () => {
    const accessibleRender = Object.assign((expression: string) => render(expression), { providesAccessibleMath: true });
    const element = document.createElement("span");
    populateMathElement(element, "x^2", accessibleRender, "test-source");

    expect(element.querySelector(".test-source")).toBeNull();
  });

  it("falls back to the visible source when the renderer throws", () => {
    const element = document.createElement("div");
    populateMathElement(element, "x^2", () => { throw new Error("boom"); }, "test-source");

    expect(element.textContent).toBe("x^2");
    expect(element.querySelector(".test-source")).toBeNull();
  });

  it("shows the raw source when no renderer is given", () => {
    const element = document.createElement("span");
    populateMathElement(element, "x^2", undefined, "test-source");

    expect(element.getAttribute("role")).toBe("math");
    expect(element.textContent).toBe("x^2");
  });
});

describe("visuallyHiddenSourceTheme", () => {
  it("hides the source class visually without removing it from the accessibility tree", () => {
    const theme = visuallyHiddenSourceTheme("test-source");
    const rules = theme[".test-source"];
    expect(rules).toMatchObject({ position: "absolute", overflow: "hidden", clip: "rect(0 0 0 0)" });
  });
});
