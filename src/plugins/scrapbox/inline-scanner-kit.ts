// The pieces the inline driver needs before a scanner can carry state.
//
// This is Scrapbox-internal machinery: the compatibility and linear-time
// devices behind one notation's legacy regexp grammar, not a template or
// extension API for writing a new notation. A new notation should start from
// the public plugin contract and its own, simpler tokenizer.
//
// Four separate problems, kept separate on purpose:
//
//  1. A scanner's state (cursors, caches) belongs to one input. Binding the
//     input at construction -- createScanner(text) -- makes reading one
//     document's positions against another impossible by construction; there
//     is no reset protocol to get right.
//
//  2. Scanners and the driver work in LINE-RELATIVE positions while the
//     public AST speaks absolute document offsets. Both are numbers, so a
//     mix-up is silent. The LineSpan brand keeps relative spans structurally
//     incompatible with the public `{from, to}` ranges, and `translateLineSpan`
//     is the one door between the spaces.
//
//  3. Repeatedly asking "where is the next X at or after here?" from a loop
//     that only moves forward rescans the same tail over and over. A monotonic
//     cursor answers from a cached position instead -- and, being per-parse, it
//     cannot leak across documents.
//
//  4. Candidate arbitration only ever compares START POSITIONS. Building a
//     lexeme for candidates that go on to lose can be wasted work, and on a
//     pathological input it is most of the work. A deferred match carries only
//     an index plus a way to produce the lexeme later.
//
// (4) is a separate type rather than an optional field on the existing match,
// so that reading a candidate's lexeme mid-comparison does not type-check.
// An optional field would leave the mistake available and only discourage it.

declare const lineSpanBrand: unique symbol;

/**
 * A half-open [start, end) range in LINE-RELATIVE offsets: positions inside
 * the single line slice a parse works on. The field names deliberately differ
 * from the public `{from, to}` document ranges, so a relative span cannot be
 * assigned where an absolute range is expected (or vice versa) -- the
 * structural mismatch, not just the brand, blocks it. The brand blocks the
 * other direction: a hand-written `{start, end}` literal is not a LineSpan,
 * so every span goes through the checked constructor.
 */
export interface LineSpan {
  readonly start: number;
  readonly end: number;
  readonly [lineSpanBrand]: true;
}

/** The one LineSpan constructor; an inverted span fails here, at its source. */
export function lineSpan(start: number, end: number): LineSpan {
  if (end < start) throw new Error(`scrapbox inline: inverted span ${start}..${end}`);
  return { start, end } as LineSpan;
}

/** The one door from line-relative spans to absolute document ranges. */
export function translateLineSpan(base: number, span: LineSpan): { from: number; to: number } {
  return { from: base + span.start, to: base + span.end };
}

/** A match whose lexeme is already built. */
interface EagerInlineMatch<L> {
  readonly index: number;
  readonly lexeme: L;
}

/**
 * A match that knows only where it starts. `resolveLexeme` finishes the scan
 * (for example, finding a bare URL's end) and is called at most once, after
 * this candidate has won.
 */
interface DeferredInlineMatch<L> {
  readonly index: number;
  readonly resolveLexeme: () => L;
}

/**
 * What a scanner may return. Deliberately a union with no common lexeme
 * member: neither `candidate.lexeme` nor `candidate.resolveLexeme` compiles
 * without narrowing, which is the point.
 *
 * The two members are not exported. A scanner writes `{ index, lexeme }` or
 * `{ index, resolveLexeme }` and structural typing does the rest; naming them
 * publicly before anything needs the names would be one more export to keep.
 */
export type InlineScanMatch<L> = EagerInlineMatch<L> | DeferredInlineMatch<L>;

/** The winner's lexeme, produced now if the match deferred it. */
export function inlineMatchLexeme<L>(match: InlineScanMatch<L>): L {
  return "resolveLexeme" in match ? match.resolveLexeme() : match.lexeme;
}

/**
 * The per-parse instance of one pattern, bound to its input. `next(from)`
 * finds the first match at or after `from`, or null when there is none --
 * final: a null stays null for every later `from`.
 */
export interface InlineScanner<L> {
  next: (from: number) => InlineScanMatch<L> | null;
}

/**
 * How a pattern joins a parse. The factory receives the parse's input and
 * returns a scanner bound to it; any cursors or caches the scanner builds
 * belong to that input alone.
 */
export interface InlineScannerFactory<L> {
  createScanner: (text: string) => InlineScanner<L>;
}

/**
 * A scanner factory over a RegExp. The clone carries the global flag because
 * the wrapper drives `lastIndex`; `toLexeme` turns the exec result into the
 * grammar's lexeme -- the match array is the regexp's proof, so a capture
 * group read there is scanner knowledge, not re-parsing.
 */
export function regExpLexemeSource<L>(
  pattern: RegExp,
  toLexeme: (match: RegExpExecArray, span: LineSpan) => L,
): InlineScannerFactory<L> {
  return {
    createScanner(text) {
      const clone = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
      return {
        next(from) {
          clone.lastIndex = from;
          const match = clone.exec(text);
          if (match === null) return null;
          return { index: match.index, lexeme: toLexeme(match, lineSpan(match.index, match.index + match[0].length)) };
        },
      };
    },
  };
}

/**
 * Wraps a monotone search so that a forward-only caller does not rescan.
 *
 * `find(from)` must return the first position at or after `from` that matches,
 * or -1. Monotone means: if `find(a)` is -1 then `find(b)` is -1 for every
 * `b >= a`, and results never move backwards as `from` grows. Every "next
 * newline", "next `]`", "next whitespace" search over a fixed string satisfies
 * this.
 *
 * Given that, a cached result at or after the requested position is still the
 * answer, and once the search comes up empty it stays empty.
 *
 * BUILD ONE PER PARSE. A shared cursor keeps positions from whichever document
 * it saw last, and the failure is silent: the cached index is a perfectly
 * plausible number for the new text.
 */
export function createMonotonicCursor(find: (from: number) => number): (from: number) => number {
  // The cache is a single fact: `cached` is the FIRST match at or after
  // `cachedFrom`. That is only an answer for a query in `[cachedFrom, cached]`
  // -- inside that window there is provably nothing earlier. A query below
  // `cachedFrom` is asking about text this cursor has never looked at, and
  // returning `cached` there would skip a match that is really present.
  //
  // Keeping only the match, and answering whenever `cached >= from`, is the
  // tempting shorter version. It is wrong for a caller that moves backwards,
  // and wrong silently: over "a.b.c", asking from 2 and then from 0 answered 3
  // instead of 1 -- a plausible position, just not the right one.
  let cachedFrom = -1;
  let cached = -1;
  // The lowest position known to have nothing at or after it. A position
  // rather than a flag, so a backwards-moving caller gets a real answer
  // instead of a stale -1.
  let emptyFrom = Number.POSITIVE_INFINITY;

  return (from: number) => {
    if (from >= emptyFrom) return -1;
    if (cached !== -1 && cachedFrom <= from && from <= cached) return cached;

    const found = find(from);
    if (found === -1) {
      emptyFrom = Math.min(emptyFrom, from);
      return -1;
    }
    cachedFrom = from;
    cached = found;
    return found;
  };
}
