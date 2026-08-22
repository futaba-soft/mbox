// The base-translation law: parsing at base B must equal parsing at base 0
// with every public range shifted by B. A missed `base +` shows up as an
// unshifted range, a doubled one as an over-shifted range -- this catches
// both, across every node kind and nesting shape the fixture corpus holds.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseScrapboxInline } from "./inline.js";
import type { ScrapboxRange } from "./parser.js";

const fixturePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../tests/fixtures/scrapbox/inline-nesting-current.json",
);
const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { cases: Array<{ input: string }> };

const BASE = 137;

function isRange(value: object): value is ScrapboxRange {
  return typeof (value as ScrapboxRange).from === "number" && typeof (value as ScrapboxRange).to === "number";
}

/** Shift every `{from, to}` in a parsed tree -- nodes, markers, content,
 * href/content ranges, children -- leaving every other field untouched. */
function shifted(value: unknown, offset: number): unknown {
  if (Array.isArray(value)) return value.map((entry) => shifted(entry, offset));
  if (typeof value === "object" && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) result[key] = shifted(entry, offset);
    if (isRange(value)) {
      result.from = value.from + offset;
      result.to = value.to + offset;
    }
    return result;
  }
  return value;
}

describe("base translation", () => {
  it("parses every nesting-fixture input at base 137 as the base-0 parse shifted by 137", () => {
    const inputs = new Set(fixture.cases.map((entry) => entry.input));
    expect(inputs.size).toBeGreaterThan(100);

    for (const input of inputs) {
      expect(parseScrapboxInline(input, BASE), JSON.stringify(input)).toEqual(
        shifted(parseScrapboxInline(input, 0), BASE),
      );
    }
  });

  it("holds for inputs mixing every remaining top-level kind", () => {
    for (const input of [
      "see https://example.com/a]b too",
      "[label https://x.test] and #tag [p.icon] `c` [$ x ]",
      "[* deep [[nest]] and [link]]",
    ]) {
      expect(parseScrapboxInline(input, BASE), input).toEqual(shifted(parseScrapboxInline(input, 0), BASE));
    }
  });
});
