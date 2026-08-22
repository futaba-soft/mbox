import { describe, expect, it, vi } from "vitest";
import {
  createMonotonicCursor,
  inlineMatchText,
  instantiateInlinePattern,
  type InlineScanner,
  type InlineScannerFactory,
  type InlineScanMatch,
} from "./inline-scanner-kit.js";

describe("InlineScanMatch", () => {
  it("keeps a candidate's text unreadable without narrowing", () => {
    const match = { index: 0, resolve: () => "x" } as InlineScanMatch;
    // @ts-expect-error the union has no common text member to read
    void match[0];
    // @ts-expect-error resolving requires narrowing to the deferred member
    void match.resolve;
    expect(match.index).toBe(0);
  });
});

describe("instantiateInlinePattern", () => {
  it("binds a RegExp to the parse input and searches from the requested position", () => {
    const scanner = instantiateInlinePattern(/a/, "xaxa");

    expect(scanner.next(0)).toMatchObject({ index: 1 });
    expect(scanner.next(2)).toMatchObject({ index: 3 });
    expect(scanner.next(4)).toBeNull();
  });

  it("never advances the source RegExp's own lastIndex", () => {
    // The wrapper drives a clone. If the source itself carried the position,
    // two parses sharing one pattern would share that position.
    const source = /a/g;
    const scanner = instantiateInlinePattern(source, "aa");

    scanner.next(0);
    scanner.next(1);

    expect(source.lastIndex).toBe(0);
  });

  it("keeps two instances of one RegExp on separate positions", () => {
    const source = /a/i;
    const first = instantiateInlinePattern(source, "aba");
    const second = instantiateInlinePattern(source, "aba");

    expect(first.next(1)).toMatchObject({ index: 2 });
    // The second instance has advanced nowhere, so the first `a` is intact.
    expect(second.next(0)).toMatchObject({ index: 0 });
  });

  it("preserves the RegExp's own flags", () => {
    const scanner = instantiateInlinePattern(/A/i, "xa");

    expect(scanner.next(0)).toMatchObject({ index: 1 });
  });

  it("hands a factory the parse input and builds a fresh scanner on every call", () => {
    const createScanner = vi.fn((): InlineScanner => ({ next: () => null }));
    const factory: InlineScannerFactory = { createScanner };

    const first = instantiateInlinePattern(factory, "abc");
    const second = instantiateInlinePattern(factory, "abc");

    expect(createScanner).toHaveBeenCalledTimes(2);
    expect(createScanner).toHaveBeenLastCalledWith("abc");
    expect(first).not.toBe(second);
  });
});

describe("inlineMatchText", () => {
  it("reads the text a match already carries", () => {
    expect(inlineMatchText({ 0: "abc", index: 2 })).toBe("abc");
  });

  it("produces a deferred match's text on demand, once", () => {
    const resolve = vi.fn(() => "abc");

    expect(inlineMatchText({ index: 2, resolve })).toBe("abc");
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("reads a RegExp match array", () => {
    const match = /b(c)/.exec("abc")!;

    expect(inlineMatchText(match)).toBe("bc");
  });
});

describe("createMonotonicCursor", () => {
  /** Wraps indexOf so the calls it makes can be counted. */
  function countingCursor(text: string, needle: string) {
    const find = vi.fn((from: number) => text.indexOf(needle, from));
    return { next: createMonotonicCursor(find), find };
  }

  it("returns the first match at or after the requested position", () => {
    const { next } = countingCursor("a.b.c", ".");

    expect(next(0)).toBe(1);
    expect(next(2)).toBe(3);
  });

  it("answers from the cached result instead of searching again", () => {
    const { next, find } = countingCursor("a.b.c", ".");

    expect(next(0)).toBe(1);
    expect(next(1)).toBe(1);
    expect(next(1)).toBe(1);
    // The whole point: a forward-only caller asking about the same region does
    // not re-walk it.
    expect(find).toHaveBeenCalledTimes(1);
  });

  it("searches again only once the caller has moved past the cached match", () => {
    const { next, find } = countingCursor("a.b.c", ".");

    next(0);
    expect(next(2)).toBe(3);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("stops searching once nothing is left, without calling find again", () => {
    const { next, find } = countingCursor("abc", ".");

    expect(next(0)).toBe(-1);
    expect(next(1)).toBe(-1);
    expect(next(2)).toBe(-1);
    // The position that came up empty counts as empty too, not just the ones
    // after it. Asking again from exactly there is what a caller does when
    // several patterns share one cursor.
    expect(next(0)).toBe(-1);
    expect(find).toHaveBeenCalledTimes(1);
  });

  it("still answers correctly for a caller that moves backwards past an empty result", () => {
    // Forward-only is the documented contract, but a wrong answer here would be
    // silent: -1 is a plausible result, not an obvious bug.
    const { next } = countingCursor("a.bc", ".");

    expect(next(2)).toBe(-1);
    expect(next(0)).toBe(1);
  });

  it("still answers correctly for a caller that moves backwards past a cached match", () => {
    // The one the first version got wrong. After caching the dot at 3, asking
    // from 0 must find the dot at 1 -- the cache is only an answer for the
    // window the cursor has actually searched.
    const { next } = countingCursor("a.b.c", ".");

    expect(next(2)).toBe(3);
    expect(next(0)).toBe(1);
    // And the earlier answer must not be lost again on the way forward.
    expect(next(2)).toBe(3);
  });

  it("keeps two cursors over the same text independent", () => {
    const text = "a.b.c";
    const first = createMonotonicCursor((from) => text.indexOf(".", from));
    const second = createMonotonicCursor((from) => text.indexOf(".", from));

    expect(first(0)).toBe(1);
    expect(first(2)).toBe(3);
    // The second cursor has advanced nowhere, so it must still see the first
    // dot. A shared cursor would report 3 here -- a position from someone
    // else's scan.
    expect(second(0)).toBe(1);
  });
});
