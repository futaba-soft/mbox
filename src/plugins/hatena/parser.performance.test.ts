import { describe, expect, it } from "vitest";
import { measureDoubledSizeRatio } from "../../test-kit/performance.js";
import { parseHatenaDocument } from "./parser.js";

describe("parseHatenaDocument performance", () => {
  it("keeps unclosed footnote openers linear without collecting footnotes", () => {
    const count = 50_000;
    const result = measureDoubledSizeRatio({
      count,
      samples: 5,
      makeInput: (size) => "((".repeat(size),
      run: (input) => parseHatenaDocument(input),
    });

    for (const size of [count, count * 2]) {
      expect(parseHatenaDocument("((".repeat(size)).lines[0].footnotes).toEqual([]);
    }
    // The ratio detects superlinear scaling. This is only a coarse
    // post-completion ceiling; it cannot interrupt a synchronous parse.
    expect(result.ratio).toBeLessThan(3);
    expect(result.larger).toBeLessThan(5_000);
  }, 15_000);
});
