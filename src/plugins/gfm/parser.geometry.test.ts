// Geometry invariants for the GFM adapter: every source range it recovers by
// scanning between mdast positions must slice back to the exact syntax it
// claims to represent, and source that spells a construct must be recognized
// as one. mdast positions change shape with content (the task extension
// excludes the checkbox from a paragraph only when the paragraph starts with
// a text node — the bug this suite exists to catch), so the corpus varies the
// shapes that bend them: non-text first inlines, nesting, container prefixes,
// escapes, CRLF, and non-BMP characters.
import { describe, expect, it } from "vitest";
import { parseGfmDocument, type GfmDocument } from "./parser.js";

const slice = (input: string, range: { from: number; to: number }) => input.slice(range.from, range.to);

function checkInvariants(input: string): string[] {
  const doc = parseGfmDocument(input);
  const failures: string[] = [];
  const fail = (what: string, detail: string) => failures.push(`${what}: ${detail} in ${JSON.stringify(input)}`);

  for (const item of doc.listItems) {
    const bullet = slice(input, item.bullet);
    if (!/^(?:[-*+]|\d+[.)])(?:[ \t]+)?$/.test(bullet) || bullet.length === 0) {
      fail("listItem.bullet", JSON.stringify(bullet));
    }
    if (item.task) {
      const marker = slice(input, item.task.marker);
      if (!/^\[[ xX]\][ \t]*$/.test(marker)) fail("listItem.task.marker", JSON.stringify(marker));
    }
  }

  for (const heading of doc.headings) {
    const marker = slice(input, heading.marker);
    if (heading.setextUnderline) {
      if (marker !== "") fail("setext.marker", JSON.stringify(marker));
      const underline = slice(input, heading.setextUnderline);
      if (!/^[ \t>]*(=+|-+)[ \t]*$/.test(underline)) fail("setext.underline", JSON.stringify(underline));
    } else if (!/^#{1,6}[ \t]*$/.test(marker) || marker.replace(/[ \t]+$/, "").length !== heading.level) {
      fail("heading.marker", `${JSON.stringify(marker)} level=${heading.level}`);
    }
  }

  for (const style of doc.inlineStyles) {
    const open = slice(input, style.open);
    const close = slice(input, style.close);
    if (!/^(\*{1,2}|_{1,2}|~{1,2})$/.test(open)) fail("inlineStyle.open", JSON.stringify(open));
    if (close !== open) fail("inlineStyle.close", `${JSON.stringify(open)} vs ${JSON.stringify(close)}`);
    if (style.open.to !== style.content.from || style.content.to !== style.close.from) {
      fail("inlineStyle.contiguity", JSON.stringify([style.open, style.content, style.close]));
    }
  }

  for (const code of doc.inlineCodes) {
    const open = slice(input, code.open);
    const close = slice(input, code.close);
    if (!/^`+ ?$/.test(open)) fail("inlineCode.open", JSON.stringify(open));
    if (!/^ ?`+$/.test(close)) fail("inlineCode.close", JSON.stringify(close));
    if ((open.match(/`/g) ?? []).length !== (close.match(/`/g) ?? []).length) {
      fail("inlineCode.fenceBalance", `${JSON.stringify(open)} vs ${JSON.stringify(close)}`);
    }
    if (code.open.to !== code.content.from || code.content.to !== code.close.from) {
      fail("inlineCode.contiguity", JSON.stringify([code.open, code.content, code.close]));
    }
  }

  for (const link of doc.links) {
    for (const node of link.label) {
      if (node.from < 0 || node.to > link.labelSource.length || node.from > node.to) {
        fail("link.label.bounds", `${JSON.stringify(node)} in labelSource ${JSON.stringify(link.labelSource)}`);
      }
    }
    if (link.autolink) continue;
    if (link.textFrom === link.from && link.textTo === link.to) continue; // empty-label form keeps the whole run
    const openBracket = input.slice(link.from, link.textFrom);
    const tail = input.slice(link.textTo, link.to);
    if (openBracket !== "[") fail("link.openBracket", JSON.stringify(openBracket));
    if (!tail.startsWith("]") || !tail.endsWith(")")) fail("link.tail", JSON.stringify(tail));
    if (link.labelSource !== input.slice(link.textFrom, link.textTo)) fail("link.labelSource", JSON.stringify(link.labelSource));
  }

  for (const reference of doc.footnoteReferences) {
    const raw = slice(input, reference);
    if (!/^\[\^.+\]$/.test(raw)) fail("footnoteReference", JSON.stringify(raw));
  }
  for (const definition of doc.footnoteDefinitions) {
    const marker = slice(input, definition.marker);
    if (!/^\[\^.+\]:$/.test(marker)) fail("footnoteDefinition.marker", JSON.stringify(marker));
    if (definition.marker.from !== definition.from || definition.marker.to > definition.to) {
      fail("footnoteDefinition.markerBounds", JSON.stringify(definition.marker));
    }
  }

  for (const block of doc.codeBlocks) {
    if (block.fenced) {
      const fence = slice(input, block.openingFence);
      if (!/^(`{3,}|~{3,})$/.test(fence)) fail("codeBlock.openingFence", JSON.stringify(fence));
      if (block.closingFence) {
        const closing = slice(input, block.closingFence);
        if (!/^(`{3,}|~{3,})$/.test(closing) || closing[0] !== fence[0]) fail("codeBlock.closingFence", JSON.stringify(closing));
      }
    }
    for (const segment of block.contentSegments) {
      if (slice(input, segment) !== segment.text) {
        fail("codeBlock.contentSegment", `${JSON.stringify(slice(input, segment))} vs ${JSON.stringify(segment.text)}`);
      }
    }
    if (block.contentSegments.length > 0 && block.contentSegments.map((segment) => segment.text).join("\n") !== block.value) {
      fail("codeBlock.segmentsJoin", JSON.stringify(block.value));
    }
  }

  for (const marker of doc.quoteMarkers) {
    const raw = slice(input, marker);
    if (!/^> ?$/.test(raw)) fail("quoteMarker", JSON.stringify(raw));
  }

  for (const escape of doc.escapes) {
    if (slice(input, escape) !== "\\") fail("escape", JSON.stringify(slice(input, escape)));
  }

  for (const hardBreak of doc.hardBreaks) {
    if (hardBreak.backslash && input[hardBreak.from] !== "\\") fail("hardBreak", JSON.stringify(input[hardBreak.from]));
  }

  for (const math of doc.inlineMath) {
    if (input[math.from] !== "$" || input[math.to - 1] !== "$") {
      fail("inlineMath.dollars", JSON.stringify(slice(input, math)));
    }
  }

  // Recognition completeness: a range-correctness check is vacuous when the
  // adapter fails to RECOGNIZE the construct at all (the actual bf2974a
  // symptom was task: null). Source lines that spell a task or an ATX heading
  // outside code blocks must produce the corresponding record.
  const inCodeBlock = (offset: number) => doc.codeBlocks.some((block) => block.from <= offset && offset < block.to);
  let lineStart = 0;
  let lineNumber = 1;
  const lines = input.split("\n");
  for (const lineText of lines) {
    if (!inCodeBlock(lineStart)) {
      // GitHub only makes a task of a checkbox followed by whitespace and
      // content (mdast: checked=null for a bare "- [ ]"), so the presence
      // demand requires a non-space after the marker.
      if (/^[ \t>]*(?:[-*+]|\d+[.)])[ \t]+\[[ xX]\][ \t]+\S/.test(lineText)) {
        const item = doc.listItems.find((candidate) => candidate.line === lineNumber);
        if (!item) fail("task.recognition", `no listItem on line ${lineNumber}`);
        else if (!item.task) fail("task.recognition", `task is null on line ${lineNumber}`);
      }
      if (/^#{1,6}(?:[ \t]|$)/.test(lineText) && !doc.headings.some((heading) => heading.line === lineNumber)) {
        fail("heading.recognition", `no heading on line ${lineNumber}`);
      }
    }
    lineStart += lineText.length + 1;
    lineNumber += 1;
  }

  return failures;
}

const corpus: string[] = [
  // Lists: bullet kinds, ordered punctuation, nesting, bare markers, tasks with
  // every non-text first inline, emoji, tabs.
  "- a\n* b\n+ c",
  "1. a\n1) b\n42. c",
  "- a\n  - b\n    - c",
  "-",
  "1.",
  "- [ ] plain\n- [x] done\n- [X] caps",
  "- [ ] `code`\n- [x] *em*\n- [ ] **strong**\n- [x] ~~del~~",
  "1. [ ] `code`\n2) [x] *em*",
  "- [ ] [link](https://example.com)\n- [x] ![alt](https://example.com/i.png)",
  "- [ ] [^fn]\n\n[^fn]: body",
  "- [ ] $`x`$",
  "- [ ] 😀 emoji\n- 😀😀 plain",
  "-\t[ ] tab bullet",
  "- [ ]",
  // Headings: ATX with non-text first inline, closed form, setext variants.
  "# plain",
  "# `code`",
  "## *em* rest",
  "### **strong**",
  "#### ~~del~~ x",
  "# [link](u)",
  "# 😀",
  "#",
  "## closed ##",
  "text\n===",
  "*em first*\n===",
  "`code first`\n---",
  "> quoted\n> ===",
  // Emphasis family: nesting, non-text first children, emoji, multiline.
  "*`code`*",
  "**[link](u)**",
  "~~*nested*~~",
  "***triple***",
  "_under_ __double__",
  "*😀*",
  "*multi\nline*",
  "**a `b` c**",
  // Inline code: fences, padding, all-space, multiline, emoji.
  "`a`",
  "``a``",
  "``` x ```",
  "` padded `",
  "`  `",
  "`multi\nline`",
  "`😀`",
  "a``b`c``d",
  // Links: label shapes, escapes, titles, autolinks.
  "[*em*](https://example.com)",
  "[`code`](https://example.com)",
  "[a](https://example.com \"title\")",
  "[a\\]b](https://example.com)",
  "[![alt](https://example.com/i.png)](https://example.com)",
  "[](https://example.com)",
  "https://example.com/path",
  "www.example.com",
  "<https://example.com>",
  // Footnotes: labels with punctuation, multiline bodies.
  "ref[^a]\n\n[^a]: body",
  "ref[^a-b.c]\n\n[^a-b.c]: body\n    continued",
  "[^x]: `code` *em*",
  // Code blocks: containers, info strings, tildes, unterminated, indented.
  "```js\ncode\n```",
  "~~~py\ncode\n~~~",
  "````\n```\n````",
  "```c++ meta info\nx\n```",
  "```\n\ncode\n\n```",
  "```js",
  "```js\nunterminated",
  "    indented\n    block",
  "> ```\n> quoted\n> ```",
  "- ```\n  listed\n  ```",
  "1. ```\n   ordered\n   ```",
  "> - ```\n>   deep\n>   ```",
  "```\n😀\n```",
  // Blockquotes: nesting, lazy continuation, indentation.
  "> a",
  ">> b",
  "> > c",
  "> lazy\ncontinuation",
  "   > indented",
  // Escapes and hard breaks.
  "\\*not em\\*",
  "\\\\*real em*",
  "a\\\nb",
  "a  \nb",
  "back\\`tick",
  // Math: backtick and dollar forms, escapes, tables reuse.
  "$`x^2`$",
  "$x$",
  "$$x\ny$$",
  "\\$not$ math$",
  "| $x$ | `c` |\n| --- | --- |\n| **b** | [l](u) |",
  // Second wave: conditional-position shapes closest to the checkbox bug.
  "- [ ] <b>html first</b>",
  "- [x]\ttab after checkbox",
  "10. [ ] `two digit`",
  "- [ ] first\n  continuation line",
  "- ```\n  fence first child\n  ```",
  "- > quote first child",
  "# ![image only](https://example.com/i.png)",
  "# [^hf]\n\n[^hf]: def",
  "#   spaced   marker",
  "*![img](u)*",
  "*[^ef]*\n\n[^ef]: def",
  "*a ![img](u)*",
  "- item\n  ===",
  "> - a\n>   ===",
  "a\r\n```js\r\ncode\r\n```",
  "*a\r\nb*",
  "`a\r\nb`",
  "[a\\]b\\[c](u) and [^l\\]x]\n\n[^l\\]x]: maybe",
  "***em in strong* rest**",
  "**`code` leads strong**",
  "- [ ]\nlazy task content",
  "- [x]  \ntrailing spaces then lazy",
];

describe("gfm adapter geometry invariants", () => {
  it.each(corpus.map((input) => [input] as const))("holds for %j", (input) => {
    expect(checkInvariants(input)).toEqual([]);
  });

  it("holds across the corpus joined into one document", () => {
    expect(checkInvariants(corpus.join("\n\n"))).toEqual([]);
  });
});
