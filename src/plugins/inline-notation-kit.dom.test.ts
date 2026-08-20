import { describe, expect, it } from "vitest";
import { createAnchorElement, createFootnoteRefElement } from "./inline-notation-kit.js";

describe("createAnchorElement", () => {
  it("creates an anchor with the given href, text, and class", () => {
    const anchor = createAnchorElement({ href: "https://example.com", text: "Example", className: "test-link" });
    expect(anchor.tagName).toBe("A");
    expect(anchor.getAttribute("href")).toBe("https://example.com");
    expect(anchor.textContent).toBe("Example");
    expect(anchor.className).toBe("test-link");
  });

  it("sets any extra attributes given", () => {
    const anchor = createAnchorElement({
      href: "https://example.com",
      text: "Example",
      className: "test-link",
      attributes: { target: "_blank", rel: "noreferrer" },
    });
    expect(anchor.getAttribute("target")).toBe("_blank");
    expect(anchor.getAttribute("rel")).toBe("noreferrer");
  });

  it("skips an extra attribute whose value is undefined", () => {
    const anchor = createAnchorElement({
      href: "https://example.com",
      text: "Example",
      className: "test-link",
      attributes: { target: undefined },
    });
    expect(anchor.hasAttribute("target")).toBe(false);
  });
});

describe("createFootnoteRefElement", () => {
  it("creates a doc-noteref link when the definition target is known", () => {
    const element = createFootnoteRefElement({ label: "1", note: "the note", targetId: "fn-9", className: "test-ref" });
    expect(element.tagName).toBe("A");
    expect(element.className).toBe("test-ref");
    expect(element.textContent).toBe("1");
    expect(element.getAttribute("href")).toBe("#fn-9");
    expect(element.getAttribute("role")).toBe("doc-noteref");
    expect(element.getAttribute("aria-label")).toBe("Footnote 1");
    expect(element.title).toBe("the note");
  });

  it("creates a plain chip without link semantics when there is no target", () => {
    const element = createFootnoteRefElement({ label: "1", note: "", className: "test-ref" });
    expect(element.tagName).toBe("SPAN");
    expect(element.hasAttribute("href")).toBe(false);
    expect(element.hasAttribute("role")).toBe(false);
    expect(element.hasAttribute("aria-label")).toBe(false);
    expect(element.hasAttribute("title")).toBe(false);
  });
});
