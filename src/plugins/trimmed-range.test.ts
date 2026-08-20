import { describe, expect, it } from "vitest";
import { trimmedRange } from "./trimmed-range.js";

describe("trimmedRange", () => {
  it("returns the trimmed content range inside a padded span", () => {
    expect(trimmedRange("| a |", 1, 4)).toEqual({ from: 2, to: 3, value: "a" });
  });

  it("keeps interior whitespace and trims only the edges", () => {
    expect(trimmedRange("x  a b  y", 1, 8)).toEqual({ from: 3, to: 6, value: "a b" });
  });

  it("anchors an all-whitespace span's empty range at the span start", () => {
    expect(trimmedRange("|   |", 1, 4)).toEqual({ from: 1, to: 1, value: "" });
  });

  it("anchors an empty span's empty range at the span position", () => {
    expect(trimmedRange("||", 1, 1)).toEqual({ from: 1, to: 1, value: "" });
  });

  it("keeps UTF-16 offsets for astral characters", () => {
    expect(trimmedRange("| 😀 |", 1, 5)).toEqual({ from: 2, to: 4, value: "😀" });
  });
});
