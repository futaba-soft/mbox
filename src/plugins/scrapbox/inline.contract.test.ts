// Contract guards for the inline driver's arbitration: candidates are
// compared by start position only, and the single materialization door is
// walked through exactly once per consumed token -- never for a candidate
// that lost. The door is spied via a module mock so the assertions hold no
// matter how the scanners themselves are shaped.
import { beforeEach, describe, expect, it, vi } from "vitest";

const materializations: unknown[] = [];

vi.mock("./inline-scanner-kit.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./inline-scanner-kit.js")>();
  return {
    ...actual,
    inlineMatchLexeme: (match: Parameters<typeof actual.inlineMatchLexeme>[0]) => {
      materializations.push(match);
      return actual.inlineMatchLexeme(match);
    },
  };
});

const { parseScrapboxInline } = await import("./inline.js");

beforeEach(() => {
  materializations.length = 0;
});

describe("inline arbitration contract", () => {
  it("materializes exactly the one winner when a deferred candidate loses", () => {
    // The bare-URL scanner defers a candidate at the second scheme (index 12),
    // but the internal link at index 2 starts earlier and consumes past it.
    // The loser must never be materialized; only the winning internal link is.
    const nodes = parseScrapboxInline("  [https:// https://]");

    expect(nodes.map((node) => node.type)).toEqual(["text", "internalLink"]);
    expect(materializations).toHaveLength(1);
  });

  it("materializes a deferred winner exactly once", () => {
    const nodes = parseScrapboxInline("see https://x too");

    expect(nodes.map((node) => node.type)).toEqual(["text", "externalLink", "text"]);
    expect(materializations).toHaveLength(1);
  });

  it("walks the door once per consumed token, not per arbitration round", () => {
    // Three tokens are consumed over several cursor advances; a driver that
    // re-materialized cached candidates while comparing would call more often.
    const nodes = parseScrapboxInline("`a` #b [c]");

    expect(nodes.map((node) => node.type)).toEqual(["code", "text", "hashTag", "text", "internalLink"]);
    expect(materializations).toHaveLength(3);
  });
});
