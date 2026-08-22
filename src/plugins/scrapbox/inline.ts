import type { ScrapboxLine, ScrapboxRange } from "./parser.js";
// The scanner vocabulary -- input-bound instantiation, line-relative spans,
// deferred lexemes, the monotonic cursor -- lives in its own module; see its
// header for why each exists.
import {
  createMonotonicCursor,
  inlineMatchLexeme,
  lineSpan,
  regExpLexemeSource,
  translateLineSpan,
  type InlineScanMatch,
  type InlineScanner,
  type InlineScannerFactory,
  type LineSpan,
} from "./inline-scanner-kit.js";

export interface ScrapboxTextNode extends ScrapboxRange {
  type: "text";
  value: string;
}

export interface ScrapboxCodeNode extends ScrapboxRange {
  type: "code";
  openingMarker: ScrapboxRange;
  closingMarker: ScrapboxRange;
  content: ScrapboxRange;
  value: string;
}

export interface ScrapboxDecorationNode extends ScrapboxRange {
  type: "decoration";
  rawDecos: string;
  decos: string[];
  openingMarker: ScrapboxRange;
  closingMarker: ScrapboxRange;
  content: ScrapboxRange;
  children: ScrapboxInlineNode[];
}

export interface ScrapboxStrongNode extends ScrapboxRange {
  type: "strong";
  openingMarker: ScrapboxRange;
  closingMarker: ScrapboxRange;
  content: ScrapboxRange;
  children: ScrapboxInlineNode[];
}

export interface ScrapboxInternalLinkNode extends ScrapboxRange {
  type: "internalLink";
  pathType: "root" | "relative";
  href: string;
  openingMarker: ScrapboxRange;
  closingMarker: ScrapboxRange;
  target: ScrapboxRange;
}

export interface ScrapboxExternalLinkNode extends ScrapboxRange {
  type: "externalLink";
  bracketed: boolean;
  href: string;
  content: string;
  hrefRange: ScrapboxRange;
  contentRange: ScrapboxRange | null;
}

export interface ScrapboxHashTagNode extends ScrapboxRange {
  type: "hashTag";
  href: string;
  marker: ScrapboxRange;
  target: ScrapboxRange;
}

export interface ScrapboxImageNode extends ScrapboxRange {
  type: "image";
  src: string;
  link: string;
}

export interface ScrapboxStrongImageNode extends ScrapboxRange {
  type: "strongImage";
  src: string;
}

export interface ScrapboxIconNode extends ScrapboxRange {
  type: "icon";
  path: string;
  pathType: "root" | "relative";
  repeatCount: number;
}

export interface ScrapboxFormulaNode extends ScrapboxRange {
  type: "formula";
  expression: string;
  content: ScrapboxRange;
}

export type ScrapboxInlineNode =
  | ScrapboxTextNode
  | ScrapboxCodeNode
  | ScrapboxDecorationNode
  | ScrapboxStrongNode
  | ScrapboxInternalLinkNode
  | ScrapboxExternalLinkNode
  | ScrapboxHashTagNode
  | ScrapboxImageNode
  | ScrapboxStrongImageNode
  | ScrapboxIconNode
  | ScrapboxFormulaNode;

/**
 * What a scanner proved about one token, in line-relative spans -- no strings
 * are sliced until a candidate has won. The kinds are slightly finer than the
 * node types (`href-first-link` vs `content-first-link`, `image` with an
 * already-classified `src`) so that {@link materializeInlineLexeme} never has
 * to re-discover which grammar matched: the scanner's knowledge crosses this
 * boundary as data, and the builder is span arithmetic plus slicing.
 */
type InlineLexeme =
  | { kind: "code"; span: LineSpan }
  | { kind: "decoration"; span: LineSpan; content: LineSpan }
  | { kind: "formula"; span: LineSpan; content: LineSpan }
  | { kind: "strong"; span: LineSpan }
  | { kind: "image"; span: LineSpan; src: LineSpan; link: LineSpan | null }
  | { kind: "strong-image"; span: LineSpan; src: LineSpan }
  | { kind: "href-first-link"; span: LineSpan; href: LineSpan; label: LineSpan | null }
  | { kind: "content-first-link"; span: LineSpan; href: LineSpan; label: LineSpan }
  | { kind: "bare-url"; span: LineSpan }
  | { kind: "icon"; span: LineSpan }
  | { kind: "internal-link"; span: LineSpan }
  | { kind: "hash-tag"; span: LineSpan };

const isWhitespace = (character: string) => /\s/.test(character);
const nextLineTerminator = (text: string, from: number) => {
  for (let position = from; position < text.length; position += 1) {
    const character = text[position];
    if (character === "\n" || character === "\r" || character === "\u2028" || character === "\u2029") return position;
  }
  return -1;
};

function asciiEqualAt(text: string, position: number, expectedLowercase: string): boolean {
  for (let index = 0; index < expectedLowercase.length; index += 1) {
    const code = text.charCodeAt(position + index);
    const lowercaseCode = code >= 65 && code <= 90 ? code + 32 : code;
    if (lowercaseCode !== expectedLowercase.charCodeAt(index)) return false;
  }
  return true;
}

function httpSchemeLengthAt(text: string, position: number): 0 | 7 | 8 {
  if (asciiEqualAt(text, position, "http://")) return 7;
  if (asciiEqualAt(text, position, "https://")) return 8;
  return 0;
}

function hasImageExtensionAt(text: string, end: number): boolean {
  return (
    (end >= 4 && asciiEqualAt(text, end - 4, ".png")) ||
    (end >= 4 && asciiEqualAt(text, end - 4, ".jpg")) ||
    (end >= 5 && asciiEqualAt(text, end - 5, ".jpeg")) ||
    (end >= 4 && asciiEqualAt(text, end - 4, ".gif")) ||
    (end >= 4 && asciiEqualAt(text, end - 4, ".svg")) ||
    (end >= 5 && asciiEqualAt(text, end - 5, ".webp"))
  );
}

function isHex(character: string): boolean {
  const code = character.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

// Gyazo URLs carry no file extension, so extension-based matching alone
// misses them; matched by the main host + 32-hex id instead.
//
// The recorded observation excludes i.gyazo.com without establishing every
// possible subdomain. mbox conservatively generalises that fact to exclude all
// subdomains: a simpler rule than singling out `i`, but still an implementer
// choice beyond what was observed. Scheme and id case, suffixes, and the other
// existing axes are intentionally unchanged.
//
// mbox classifies a bare `https://gyazo.com/<id>` (no `/raw`, no extension) as
// image notation. Whether that raw URL is actually fetchable as-is is a
// rendering concern, not a classification one; see `ScrapboxImageSrcResolver`
// in `image.ts` for where that's handled.
function isGyazoImageToken(text: string, start: number, end: number, schemeLength: number): boolean {
  const rawSuffixLength = end >= 4 && asciiEqualAt(text, end - 4, "/raw") ? 4 : 0;
  const idEnd = end - rawSuffixLength;
  const idStart = idEnd - 32;
  const hostSuffix = "gyazo.com/";
  const hostSuffixStart = idStart - hostSuffix.length;
  if (hostSuffixStart < start + schemeLength || !asciiEqualAt(text, hostSuffixStart, hostSuffix)) return false;
  for (let position = idStart; position < idEnd; position += 1) {
    if (!isHex(text[position]!)) return false;
  }
  return hostSuffixStart === start + schemeLength;
}

function isImageUrlToken(
  text: string,
  start: number,
  end: number,
  nextQuestion: (from: number) => number,
): boolean {
  const schemeLength = httpSchemeLengthAt(text, start);
  if (schemeLength === 0) return false;

  const question = nextQuestion(start + schemeLength);
  const extensionEnd = question !== -1 && question < end ? question : end;
  const hasValidQuery = extensionEnd === end || question + 1 < end;
  if (hasValidQuery && hasImageExtensionAt(text, extensionEnd)) return true;
  return isGyazoImageToken(text, start, end, schemeLength);
}

function isExternalLinkToken(text: string, start: number, end: number): boolean {
  const schemeLength = httpSchemeLengthAt(text, start);
  const openingBracket = text.indexOf("[", start);
  return (
    schemeLength !== 0 &&
    end > start + schemeLength &&
    (openingBracket === -1 || openingBracket >= end)
  );
}

function createBracketedImageScanner(linkFirst: boolean, doubleBracket = false): InlineScannerFactory<InlineLexeme> {
  return {
    createScanner(text) {
      const openingMarker = doubleBracket ? "[[" : "[";
      const closingMarker = doubleBracket ? "]]" : "]";
      const closesNotationAt = (position: number) =>
        text.startsWith(closingMarker, position) && (!doubleBracket || text[position + closingMarker.length] !== "]");
      const findWhitespace = (from: number) => {
        for (let position = from; position < text.length; position += 1) {
          if (isWhitespace(text[position]!)) return position;
        }
        return -1;
      };
      const findNonWhitespace = (from: number) => {
        for (let position = from; position < text.length; position += 1) {
          if (!isWhitespace(text[position]!)) return position;
        }
        return -1;
      };
      const nextClosing = createMonotonicCursor((from) => text.indexOf(closingMarker, from));
      const nextQuestion = createMonotonicCursor((from) => text.indexOf("?", from));
      const nextWhitespace = createMonotonicCursor(findWhitespace);
      const nextNonWhitespace = createMonotonicCursor(findNonWhitespace);
      // The one-token double-bracket form mirrors the retired regexp's URL
      // charset, which forbade any bracket. The two-token forms keep the
      // scanner grammar, where a lone bracket may sit inside a token.
      const nextAnyOpening = createMonotonicCursor((from) => text.indexOf("[", from));
      const nextAnyClosing = createMonotonicCursor((from) => text.indexOf("]", from));
      const bracketFree = (start: number, end: number) => {
        const anyOpening = nextAnyOpening(start);
        const anyClosing = nextAnyClosing(start);
        return (anyOpening === -1 || anyOpening >= end) && (anyClosing === -1 || anyClosing >= end);
      };

      const tokenEnd = (from: number) => {
        const closing = nextClosing(from);
        const whitespace = nextWhitespace(from);
        if (closing === -1) return whitespace;
        if (whitespace === -1) return closing;
        return Math.min(closing, whitespace);
      };

      return {
        next(from) {
          let opening = text.indexOf(openingMarker, from);

          while (opening !== -1) {
            const firstStart = opening + openingMarker.length;
            const firstEnd = tokenEnd(firstStart);
            if (firstEnd === -1) return null;

            const firstIsImage = !linkFirst && isImageUrlToken(text, firstStart, firstEnd, nextQuestion);
            const firstIsLink = linkFirst && isExternalLinkToken(text, firstStart, firstEnd);
            if (text.startsWith(closingMarker, firstEnd)) {
              // A one-token image takes the first closing pair and never
              // inspects a third bracket; the two-token forms below instead
              // reject a longer closing run through closesNotationAt.
              if (firstIsImage && (!doubleBracket || bracketFree(firstStart, firstEnd))) {
                const span = lineSpan(opening, firstEnd + closingMarker.length);
                const src = lineSpan(firstStart, firstEnd);
                return {
                  index: opening,
                  lexeme: doubleBracket
                    ? { kind: "strong-image", span, src }
                    : { kind: "image", span, src, link: null },
                };
              }
              opening = text.indexOf(openingMarker, opening + 1);
              continue;
            }
            if ((!firstIsImage && !firstIsLink) || !isWhitespace(text[firstEnd]!)) {
              opening = text.indexOf(openingMarker, opening + 1);
              continue;
            }

            const secondStart = nextNonWhitespace(firstEnd);
            if (secondStart === -1) return null;
            const secondEnd = tokenEnd(secondStart);
            if (secondEnd !== -1 && closesNotationAt(secondEnd)) {
              const secondMatches = linkFirst
                ? isImageUrlToken(text, secondStart, secondEnd, nextQuestion)
                : isExternalLinkToken(text, secondStart, secondEnd);
              if (secondMatches) {
                const span = lineSpan(opening, secondEnd + closingMarker.length);
                const first = lineSpan(firstStart, firstEnd);
                const second = lineSpan(secondStart, secondEnd);
                // The scanner already classified which token is the image;
                // that decision travels in the lexeme instead of being
                // re-derived from the raw text.
                return {
                  index: opening,
                  lexeme: linkFirst
                    ? { kind: "image", span, src: second, link: first }
                    : { kind: "image", span, src: first, link: second },
                };
              }
            }

            opening = text.indexOf(openingMarker, opening + 1);
          }

          return null;
        },
      };
    },
  };
}

const srcFirstImageScanner = createBracketedImageScanner(false);
const linkFirstImageScanner = createBracketedImageScanner(true);
const doubleBracketSrcFirstImageScanner = createBracketedImageScanner(false, true);

// Marker characters from the character class in the decoration regexp below.
const decorationMarkerCharacters = '!"#%&\'()*+,-./{|}<>_~';
// Equivalent to /\[[!"#%&'()*+,\-./{|}<>_~]+ (?:\[[^[\]]+\]|[^\]])+\]/.
// The bracketed content alternative can consume a complete nested `[... ]`
// ahead of the single-character alternative. Tracking its reachable closing
// points keeps the greedy/backtracking choice while avoiding re-walking an
// unclosed suffix for every marker.
const decorationScanner: InlineScannerFactory<InlineLexeme> = {
  createScanner: (text) => ({
    next(from) {
      let opening = text.indexOf("[", from);

      while (opening !== -1) {
        let markerEnd = opening + 1;
        while (decorationMarkerCharacters.includes(text[markerEnd])) markerEnd += 1;
        if (markerEnd === opening + 1 || text[markerEnd] !== " ") {
          opening = text.indexOf("[", opening + 1);
          continue;
        }

        let contentCursor = markerEnd + 1;
        let hasContent = false;
        let nestedOpening = -1;
        let lastClosing = -1;
        while (contentCursor < text.length) {
          if (text[contentCursor] === "]") {
            if (hasContent) lastClosing = contentCursor;
            // The nested alternative can consume this bracket only when the
            // most recent `[` has non-bracket content before it. Otherwise this
            // is the outer terminator (or the candidate is invalid). Keeping
            // `lastClosing` mirrors the regexp's greedy backtracking choice.
            if (nestedOpening === -1 || nestedOpening === contentCursor - 1) break;
            nestedOpening = -1;
            contentCursor += 1;
            continue;
          }
          hasContent = true;
          if (text[contentCursor] === "[") nestedOpening = contentCursor;
          contentCursor += 1;
        }
        if (lastClosing !== -1) {
          return {
            index: opening,
            lexeme: {
              kind: "decoration",
              span: lineSpan(opening, lastClosing + 1),
              content: lineSpan(markerEnd + 1, lastClosing),
            },
          };
        }
        if (contentCursor === text.length) return null;

        opening = text.indexOf("[", opening + 1);
      }

      return null;
    },
  }),
};

// An inline formula ends on its line. Prefer the first ` ]` whose space is
// part of the content; if there is none, use the first bare `]`. The three
// searches advance independently: sharing them would either change their
// meanings or reintroduce a quadratic scan on a different failure path.
const formulaScanner: InlineScannerFactory<InlineLexeme> = {
  createScanner(text) {
    const nextTerminator = createMonotonicCursor((from) => nextLineTerminator(text, from));
    const nextSpacedClosing = createMonotonicCursor((from) => text.indexOf(" ]", from));
    const nextBareClosing = createMonotonicCursor((from) => text.indexOf("]", from));

    return {
      next(from) {
        let opening = text.indexOf("[$ ", from);

        while (opening !== -1) {
          const contentStart = opening + 3;
          const lineEnd = nextTerminator(contentStart);
          const spacedClosing = nextSpacedClosing(contentStart);
          const bareClosing = nextBareClosing(contentStart);
          const hasSpacedClosing = spacedClosing !== -1 && (lineEnd === -1 || spacedClosing + 1 < lineEnd);
          const hasBareClosing = bareClosing !== -1 && (lineEnd === -1 || bareClosing < lineEnd);

          // Spaced always wins, even when a bare closer appears earlier. The
          // expression span excludes the spaced closer's space -- that
          // distinction is decided here and travels in the lexeme.
          if (hasSpacedClosing || hasBareClosing) {
            const expressionEnd = hasSpacedClosing ? spacedClosing : bareClosing;
            const closing = hasSpacedClosing ? spacedClosing + 1 : bareClosing;
            return {
              index: opening,
              lexeme: {
                kind: "formula",
                span: lineSpan(opening, closing + 1),
                content: lineSpan(contentStart, expressionEnd),
              },
            };
          }

          if (lineEnd === -1) return null;
          opening = text.indexOf("[$ ", Math.max(opening + 1, lineEnd + 1));
        }

        return null;
      },
    };
  },
};

// Equivalent to /\[\[(?:[^[]|\[[^[]).*?\]*\]\]/. The first unit has an
// intentionally unusual opening-bracket rule, then `.*?` selects the first
// `]]` on the same line and `\]*` greedily absorbs the rest of that closing
// bracket run.
const strongScanner: InlineScannerFactory<InlineLexeme> = {
  createScanner(text) {
    const nextTerminator = createMonotonicCursor((from) => nextLineTerminator(text, from));
    const nextClosing = createMonotonicCursor((from) => text.indexOf("]]", from));

    return {
      next(from) {
        let opening = text.indexOf("[[", from);

        while (opening !== -1) {
          let contentStart = opening + 2;
          if (text[contentStart] === "[") {
            if (text[contentStart + 1] === "[" || contentStart + 1 >= text.length) {
              opening = text.indexOf("[[", opening + 1);
              continue;
            }
            contentStart += 2;
          } else if (contentStart >= text.length) {
            return null;
          } else {
            contentStart += 1;
          }

          // Query the line boundary and closer independently for every candidate.
          // Their monotonic cursors advance without rescanning; their matches and
          // empty results describe different facts, so sharing one would be wrong.
          const lineTerminator = nextTerminator(contentStart);
          const closing = nextClosing(contentStart);
          if (closing === -1 || (lineTerminator !== -1 && lineTerminator < closing)) {
            if (lineTerminator === -1) return null;
            // A candidate beginning up to three characters before the terminator
            // can consume it in the regexp's initial unit (`[[\r` or `[[[\r`).
            // All earlier candidates are blocked by `.*?`, so skip the whole
            // failed line while retaining those boundary cases.
            opening = text.indexOf("[[", Math.max(opening + 1, lineTerminator - 3));
            continue;
          }

          let closingRunEnd = closing + 2;
          while (text[closingRunEnd] === "]") closingRunEnd += 1;
          return { index: opening, lexeme: { kind: "strong", span: lineSpan(opening, closingRunEnd) } };
        }

        return null;
      },
    };
  },
};

// This is deliberately a scanner instead of /\[https?:\/\/[^\s\[\]]+\s+[^\]]*[^\s]\]/.
// The latter preserves `[` in a label, which is the behaviour mbox wants, but
// a failing exec rescans the rest of an unclosed input from every subsequent
// `[`.
const hrefFirstUrlScanner: InlineScannerFactory<InlineLexeme> = {
  createScanner: (text) => ({
    next(from) {
      let opening = text.indexOf("[", from);

      while (opening !== -1) {
        const urlStart = opening + 1;
        const schemeLength = text.startsWith("http://", urlStart) ? 7 : text.startsWith("https://", urlStart) ? 8 : 0;
        if (schemeLength === 0) {
          opening = text.indexOf("[", opening + 1);
          continue;
        }

        let urlEnd = urlStart;
        while (
          urlEnd < text.length &&
          !isWhitespace(text[urlEnd]) &&
          text[urlEnd] !== "[" &&
          text[urlEnd] !== "]"
        ) {
          urlEnd += 1;
        }
        if (urlEnd <= urlStart + schemeLength || urlEnd === text.length || !isWhitespace(text[urlEnd])) {
          opening = text.indexOf("[", opening + 1);
          continue;
        }

        let contentStart = urlEnd;
        while (contentStart < text.length && isWhitespace(text[contentStart])) contentStart += 1;
        let closing = text.indexOf("]", contentStart);
        if (closing === -1) return null;
        // The legacy regexp's final non-whitespace character can itself be a
        // closing bracket, so `]]` terminates after the second bracket.
        if (text[closing + 1] === "]") closing += 1;
        if (!isWhitespace(text[closing - 1])) {
          return {
            index: opening,
            lexeme: {
              kind: "href-first-link",
              span: lineSpan(opening, closing + 1),
              href: lineSpan(urlStart, urlEnd),
              label: lineSpan(contentStart, closing),
            },
          };
        }

        // Every candidate before this closing bracket has the same trailing
        // whitespace, so none can match. Skip them together rather than
        // repeatedly searching the same suffix.
        opening = text.indexOf("[", closing + 1);
      }

      return null;
    },
  }),
};

// The captures are the regexp's own proof of where the label and href sit;
// reading them in the adapter is scanner knowledge, not re-parsing.
const contentFirstUrlRegExp = /\[([^[\]]*[^\s])\s+(https?:\/\/[^\s\[\]]+)\]/;
const contentFirstUrlSource = regExpLexemeSource(contentFirstUrlRegExp, (match, span): InlineLexeme => {
  const label = match[1];
  const href = match[2];
  if (label === undefined || href === undefined) {
    throw new Error("scrapbox inline: content-first link regexp lost its captures");
  }
  const labelEnd = span.start + 1 + label.length;
  const labelStart = span.start + 1 + (label.length - label.trimStart().length);
  const hrefEnd = span.end - 1;
  return {
    kind: "content-first-link",
    span,
    href: lineSpan(hrefEnd - href.length, hrefEnd),
    label: lineSpan(labelStart, labelEnd),
  };
});
const bracketedUrlRegExp = /\[https?:\/\/[^\s\[\]]+\]/;
const bracketedUrlSource = regExpLexemeSource(bracketedUrlRegExp, (_match, span): InlineLexeme => ({
  // `[url]` is the label-less form of a bracketed link.
  kind: "href-first-link",
  span,
  href: lineSpan(span.start + 1, span.end - 1),
  label: null,
}));
const bareUrlScanner: InlineScannerFactory<InlineLexeme> = {
  createScanner(text) {
    const nextHttp = createMonotonicCursor((from) => text.indexOf("http://", from));
    const nextHttps = createMonotonicCursor((from) => text.indexOf("https://", from));

    return {
      next(from) {
        let http = nextHttp(from);
        let https = nextHttps(from);

        while (http !== -1 || https !== -1) {
          const index = https === -1 || (http !== -1 && http < https) ? http : https;
          const schemeLength = index === http ? 7 : 8;

          if (index + schemeLength < text.length && !isWhitespace(text[index + schemeLength]!)) {
            return {
              index,
              // Finding the run's end walks the token, so it stays deferred:
              // a losing candidate never pays for it.
              resolveLexeme: () => {
                let end = index + schemeLength;
                while (end < text.length && !isWhitespace(text[end]!)) end += 1;
                return { kind: "bare-url", span: lineSpan(index, end) };
              },
            };
          }

          if (index === http) http = nextHttp(index + 1);
          else https = nextHttps(index + 1);
        }

        return null;
      },
    };
  },
};
const codeRegExp = /`.*?`/;
// Scrapbox upstream recognizes only lowercase `.icon` (and lowercase `x`);
// mbox's own notation intentionally has a separate, case-insensitive contract.
const iconRegExp = /\[\/?[^[\]]+\.icon(?:[x*](?:[1-9]|1\d|20))?\]/;
const internalLinkRegExp = /\[\/?[^[\]]+\]/;
// A hashtag candidate is a non-whitespace run that begins with `#` and has at
// least one non-`#` character. Keep this source shared by the boundary scanner
// and the cursor scanner so they cannot silently grow different definitions.
const hashTagTokenPattern = "#(?=\\S*[^#\\s])\\S+";
const hashTagRegExp = new RegExp(`(?<=^|\\s)${hashTagTokenPattern}`);
const hashTagTokenRegExp = new RegExp(`^${hashTagTokenPattern}$`);

function isHashTagCandidate(candidate: string): boolean {
  return hashTagTokenRegExp.test(candidate);
}

// The old slice-and-exec parser treated every segment start as line start for
// hashtags. Preserve that boundary-only behavior without slicing: a tag at the
// cursor is valid even after a consumed token, which the lookbehind pattern
// above cannot see.
function hashTagAtSegmentStart(text: string, cursor: number): InlineScanMatch<InlineLexeme> | null {
  if (text[cursor] !== "#") return null;
  let end = cursor + 1;
  while (end < text.length && !/\s/.test(text[end])) end += 1;
  if (end === cursor + 1 || !isHashTagCandidate(text.slice(cursor, end))) return null;
  return { index: cursor, lexeme: { kind: "hash-tag", span: lineSpan(cursor, end) } };
}

function textNode(value: string, from: number): ScrapboxTextNode {
  return { type: "text", from, to: from + value.length, value };
}

function normaliseDecos(rawDecos: string): string[] {
  const decos = new Set<string>(rawDecos);
  if (decos.has("*")) {
    const asteriskCount = rawDecos.split("*").length - 1;
    decos.delete("*");
    decos.add(`*-${Math.min(asteriskCount, 10)}`);
  }
  return [...decos];
}

function createInternalLinkNode(raw: string, from: number): ScrapboxInternalLinkNode {
  const to = from + raw.length;
  const href = raw.slice(1, -1);
  return {
    type: "internalLink",
    from,
    to,
    pathType: href.startsWith("/") ? "root" : "relative",
    href,
    openingMarker: { from, to: from + 1 },
    closingMarker: { from: to - 1, to },
    target: { from: from + 1, to: to - 1 },
  };
}

function createIconNode(raw: string, from: number): ScrapboxIconNode {
  const content = raw.slice(1, -1);
  const repeatMatch = content.match(/[x*](\d+)$/);
  const repeatCount = repeatMatch === null ? 1 : Number(repeatMatch[1]);
  const path = content.replace(/[x*]\d+$/, "").replace(/\.icon$/, "");
  return {
    type: "icon",
    from,
    to: from + raw.length,
    path,
    pathType: path.startsWith("/") ? "root" : "relative",
    repeatCount,
  };
}

/**
 * The one total builder from a winning lexeme to a public AST node. Every
 * `kind` is handled here and nowhere else; the switch is exhaustive by type.
 * Absolute offsets exist only past {@link translateLineSpan} -- the single
 * door out of the line-relative space the scanners work in.
 */
function materializeInlineLexeme(text: string, lexeme: InlineLexeme, base: number): ScrapboxInlineNode {
  switch (lexeme.kind) {
    case "code": {
      const range = translateLineSpan(base, lexeme.span);
      return {
        type: "code",
        ...range,
        openingMarker: { from: range.from, to: range.from + 1 },
        closingMarker: { from: range.to - 1, to: range.to },
        content: { from: range.from + 1, to: range.to - 1 },
        value: text.slice(lexeme.span.start + 1, lexeme.span.end - 1),
      };
    }
    case "decoration": {
      const range = translateLineSpan(base, lexeme.span);
      const content = translateLineSpan(base, lexeme.content);
      const rawDecos = text.slice(lexeme.span.start + 1, lexeme.content.start - 1);
      return {
        type: "decoration",
        ...range,
        rawDecos,
        decos: normaliseDecos(rawDecos),
        openingMarker: { from: range.from, to: content.from },
        closingMarker: { from: content.to, to: range.to },
        content,
        children: parseScrapboxInlineNested(text.slice(lexeme.content.start, lexeme.content.end), content.from, true),
      };
    }
    case "formula": {
      const range = translateLineSpan(base, lexeme.span);
      return {
        type: "formula",
        ...range,
        expression: text.slice(lexeme.content.start, lexeme.content.end),
        content: translateLineSpan(base, lexeme.content),
      };
    }
    case "strong": {
      const range = translateLineSpan(base, lexeme.span);
      const contentFrom = range.from + 2;
      const contentTo = range.to - 2;
      const content = text.slice(lexeme.span.start + 2, lexeme.span.end - 2);
      // A double-bracket icon is still represented as a strong node containing
      // an icon. Rendering, rather than parsing, decides whether that exact
      // shape receives the larger icon treatment.
      const bracketedContent = `[${content}]`;
      const iconMatch = iconRegExp.exec(bracketedContent);
      const icon = iconMatch?.[0] === bracketedContent ? createIconNode(bracketedContent, contentFrom - 1) : undefined;
      return {
        type: "strong",
        ...range,
        openingMarker: { from: range.from, to: contentFrom },
        closingMarker: { from: contentTo, to: range.to },
        content: { from: contentFrom, to: contentTo },
        children:
          icon === undefined
            ? parseScrapboxInlineNested(content, contentFrom, true)
            : [{ ...icon, from: contentFrom, to: contentTo }],
      };
    }
    case "image": {
      const range = translateLineSpan(base, lexeme.span);
      return {
        type: "image",
        ...range,
        src: text.slice(lexeme.src.start, lexeme.src.end),
        link: lexeme.link === null ? "" : text.slice(lexeme.link.start, lexeme.link.end),
      };
    }
    case "strong-image": {
      const range = translateLineSpan(base, lexeme.span);
      return { type: "strongImage", ...range, src: text.slice(lexeme.src.start, lexeme.src.end) };
    }
    case "href-first-link":
    case "content-first-link": {
      const range = translateLineSpan(base, lexeme.span);
      const label = lexeme.label;
      return {
        type: "externalLink",
        ...range,
        bracketed: true,
        href: text.slice(lexeme.href.start, lexeme.href.end),
        content: label === null ? "" : text.slice(label.start, label.end),
        hrefRange: translateLineSpan(base, lexeme.href),
        contentRange: label === null ? null : translateLineSpan(base, label),
      };
    }
    case "bare-url": {
      // The whole scanned run: Scrapbox ends a bare URL at whitespace only
      // (fixture inline-bare-url.observed.json). One recorded deviation:
      // upstream styles a content-free run like "https://]" as a link without
      // an observable target, while mbox links it to the run itself -- the
      // uniform rule wins over reproducing that gap.
      const range = translateLineSpan(base, lexeme.span);
      return {
        type: "externalLink",
        ...range,
        bracketed: false,
        href: text.slice(lexeme.span.start, lexeme.span.end),
        content: "",
        hrefRange: { from: range.from, to: range.to },
        contentRange: null,
      };
    }
    case "icon": {
      const range = translateLineSpan(base, lexeme.span);
      return createIconNode(text.slice(lexeme.span.start, lexeme.span.end), range.from);
    }
    case "internal-link": {
      const range = translateLineSpan(base, lexeme.span);
      return createInternalLinkNode(text.slice(lexeme.span.start, lexeme.span.end), range.from);
    }
    case "hash-tag": {
      const range = translateLineSpan(base, lexeme.span);
      return {
        type: "hashTag",
        ...range,
        href: text.slice(lexeme.span.start + 1, lexeme.span.end),
        marker: { from: range.from, to: range.from + 1 },
        target: { from: range.from + 1, to: range.to },
      };
    }
  }
}

interface InlineTokenSource {
  nestedAllowed: boolean;
  scanner: InlineScannerFactory<InlineLexeme>;
}

/**
 * Grammar priority: candidates are selected by their leftmost start position,
 * and list order breaks ties at the same position. This is Scrapbox's own
 * ambiguity-resolution order, not a general framework convention.
 */
const tokenSources: InlineTokenSource[] = [
  { nestedAllowed: false, scanner: regExpLexemeSource(codeRegExp, (_match, span): InlineLexeme => ({ kind: "code", span })) },
  { nestedAllowed: false, scanner: decorationScanner },
  { nestedAllowed: true, scanner: formulaScanner },
  { nestedAllowed: false, scanner: doubleBracketSrcFirstImageScanner },
  { nestedAllowed: false, scanner: strongScanner },
  { nestedAllowed: true, scanner: srcFirstImageScanner },
  { nestedAllowed: true, scanner: linkFirstImageScanner },
  { nestedAllowed: true, scanner: hrefFirstUrlScanner },
  { nestedAllowed: true, scanner: contentFirstUrlSource },
  { nestedAllowed: true, scanner: bracketedUrlSource },
  { nestedAllowed: true, scanner: bareUrlScanner },
  { nestedAllowed: true, scanner: regExpLexemeSource(iconRegExp, (_match, span): InlineLexeme => ({ kind: "icon", span })) },
  { nestedAllowed: true, scanner: regExpLexemeSource(internalLinkRegExp, (_match, span): InlineLexeme => ({ kind: "internal-link", span })) },
  { nestedAllowed: true, scanner: regExpLexemeSource(hashTagRegExp, (_match, span): InlineLexeme => ({ kind: "hash-tag", span })) },
];

interface InlineCursorSource {
  nestedAllowed: boolean;
  /**
   * A grammar whose validity depends on where the cursor IS -- not merely on
   * positions at or after it -- cannot use the cached-candidate contract, so
   * the driver asks this afresh at every cursor. A candidate returned here
   * loses every same-position tie to token-source candidates.
   */
  match: (text: string, cursor: number) => InlineScanMatch<InlineLexeme> | null;
}

const cursorSources: InlineCursorSource[] = [{ nestedAllowed: true, match: hashTagAtSegmentStart }];

/**
 * Parse the inline content of a single Scrapbox line into offset-aware nodes.
 *
 * Tokens are selected by their leftmost start position; source order breaks
 * ties at the same position. Each source is bound to this input once and its
 * next match is cached, so its scan position only advances through the input
 * once. `nested` content skips the sources mbox does not re-enter (code,
 * decoration, strong).
 */
export function parseScrapboxInline(text: string, base = 0): ScrapboxInlineNode[] {
  return parseScrapboxInlineNested(text, base, false);
}

function parseScrapboxInlineNested(text: string, base: number, nested: boolean): ScrapboxInlineNode[] {
  interface ScannerState {
    scanner: InlineScanner<InlineLexeme>;
    next: InlineScanMatch<InlineLexeme> | null;
    initialized: boolean;
  }

  // Every source is bound to this parse's input here, once. A scanner cannot
  // read another document's positions, because it never sees another document.
  const states: ScannerState[] = tokenSources
    .filter((source) => !nested || source.nestedAllowed)
    .map((source) => ({ scanner: source.scanner.createScanner(text), next: null, initialized: false }));
  const activeCursorSources = cursorSources.filter((source) => !nested || source.nestedAllowed);
  const nodes: ScrapboxInlineNode[] = [];

  let cursor = 0;
  while (cursor < text.length) {
    // Holds the MATCH, not its lexeme. Arbitration compares `index` only, and
    // a deferred match has no lexeme to read until it wins -- enforced by the
    // type, not by discipline.
    let candidate: InlineScanMatch<InlineLexeme> | null = null;

    for (const state of states) {
      // A cached match stays valid until it has been consumed.
      if (!state.initialized || (state.next !== null && state.next.index < cursor)) {
        state.next = state.scanner.next(cursor);
        state.initialized = true;
      }

      if (state.next !== null && (candidate === null || state.next.index < candidate.index)) {
        candidate = state.next;
      }
    }

    // Cursor-dependent grammars sit outside the cache above, so ask them
    // afresh; their candidates lose same-position ties by the strict `<`.
    for (const source of activeCursorSources) {
      const match = source.match(text, cursor);
      if (match !== null && (candidate === null || match.index < candidate.index)) {
        candidate = match;
      }
    }

    if (candidate === null) {
      nodes.push(textNode(text.slice(cursor), base + cursor));
      break;
    }

    // Only now is the lexeme produced -- for the one candidate that won.
    const lexeme = inlineMatchLexeme(candidate);
    if (lexeme.span.start !== candidate.index || lexeme.span.end <= lexeme.span.start || lexeme.span.end > text.length) {
      throw new Error("scrapbox inline: a scanner's lexeme span disagrees with its candidate");
    }
    if (candidate.index > cursor) nodes.push(textNode(text.slice(cursor, candidate.index), base + cursor));
    nodes.push(materializeInlineLexeme(text, lexeme, base));
    cursor = lexeme.span.end;
  }

  return nodes;
}

/**
 * Parse the inline content of one already-parsed line, resolving absolute
 * offsets. Number-list markers (`N. `) are excluded from the inline region.
 */
export function parseScrapboxLineInline(input: string, line: ScrapboxLine): ScrapboxInlineNode[] {
  const start = line.numberMarker ? line.numberMarker.to : line.content.from;
  return parseScrapboxInline(input.slice(start, line.logicalTo), start);
}
