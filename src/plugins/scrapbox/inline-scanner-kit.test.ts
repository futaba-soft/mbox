import { describe, expect, it, vi } from "vitest";
import {
  createMonotonicCursor,
  inlineMatchLexeme,
  lineSpan,
  regExpLexemeSource,
  translateLineSpan,
  type InlineScanMatch,
  type LineSpan,
} from "./inline-scanner-kit.js";

describe("InlineScanMatch", () => {
  it("keeps a candidate's lexeme unreadable without narrowing", () => {
    const match = { index: 0, resolveLexeme: () => "x" } as InlineScanMatch<string>;
    // @ts-expect-error the union has no common lexeme member to read
    void match.lexeme;
    // @ts-expect-error resolving requires narrowing to the deferred member
    void match.resolveLexeme;
    expect(match.index).toBe(0);
  });
});

describe("lineSpan", () => {
  it("rejects an inverted span at its source", () => {
    expect(() => lineSpan(3, 2)).toThrow();
    expect(lineSpan(2, 2)).toMatchObject({ start: 2, end: 2 });
  });

  it("is the only way to make a LineSpan: a bare literal does not type-check", () => {
    // @ts-expect-error a hand-written {start, end} literal is not branded
    const forged: LineSpan = { start: 0, end: 1 };
    expect(forged.start).toBe(0);
  });

  it("keeps the line-relative and document spaces structurally apart", () => {
    const relative = lineSpan(0, 1);
    // @ts-expect-error a line-relative span is not a document {from, to} range
    const range: { from: number; to: number } = relative;
    const documentRange = { from: 0, to: 1 };
    // @ts-expect-error a document range is not a line-relative span
    const span: LineSpan = documentRange;
    expect(range).toBe(relative);
    expect(span).toBe(documentRange);
  });
});

describe("translateLineSpan", () => {
  it("projects a relative span into an absolute {from, to} range", () => {
    expect(translateLineSpan(10, lineSpan(2, 5))).toEqual({ from: 12, to: 15 });
  });
});

describe("regExpLexemeSource", () => {
  it("binds the parse input and searches from the requested position", () => {
    const scanner = regExpLexemeSource(/a+/, (match, span) => ({ text: match[0], span })).createScanner("xaaxa");

    expect(inlineMatchLexeme(scanner.next(0)!)).toMatchObject({ text: "aa", span: { start: 1, end: 3 } });
    expect(inlineMatchLexeme(scanner.next(3)!)).toMatchObject({ text: "a" });
    expect(scanner.next(5)).toBeNull();
  });

  it("never advances the source RegExp's own lastIndex", () => {
    // The wrapper drives a clone. If the source itself carried the position,
    // two parses sharing one pattern would share that position.
    const source = /a/g;
    const scanner = regExpLexemeSource(source, (_match, span) => span).createScanner("aa");

    scanner.next(0);
    scanner.next(1);

    expect(source.lastIndex).toBe(0);
  });

  it("keeps two instances of one RegExp on separate positions", () => {
    const pattern = regExpLexemeSource(/a/i, (_match, span) => span);
    const first = pattern.createScanner("aba");
    const second = pattern.createScanner("aba");

    expect(first.next(1)).toMatchObject({ index: 2 });
    // The second instance has advanced nowhere, so the first `a` is intact.
    expect(second.next(0)).toMatchObject({ index: 0 });
  });

  it("preserves the RegExp's own flags", () => {
    const scanner = regExpLexemeSource(/A/i, (_match, span) => span).createScanner("xa");

    expect(scanner.next(0)).toMatchObject({ index: 1 });
  });
});

describe("inlineMatchLexeme", () => {
  it("reads an eager match's lexeme", () => {
    expect(inlineMatchLexeme({ index: 2, lexeme: "abc" })).toBe("abc");
  });

  it("produces a deferred match's lexeme on demand, once", () => {
    const resolveLexeme = vi.fn(() => "abc");

    expect(inlineMatchLexeme({ index: 2, resolveLexeme })).toBe("abc");
    expect(resolveLexeme).toHaveBeenCalledTimes(1);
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
