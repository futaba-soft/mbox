/**
 * The trimmed content range and text of `input.slice(from, to)`, in the same
 * UTF-16 offsets the input uses. Computed from a single `trim()` call so an
 * empty or all-whitespace span yields a zero-length range anchored at the
 * span's start — one well-defined position, never an inverted `from > to`
 * range (which independently deriving `trimStart`/`trimEnd` boundaries
 * produces for that case). The table parsers and the Scrapbox table adapter
 * all rely on `content.from <= content.to` holding in their public output.
 */
export interface TrimmedRange {
  from: number;
  to: number;
  value: string;
}

export function trimmedRange(input: string, from: number, to: number): TrimmedRange {
  const raw = input.slice(from, to);
  const value = raw.trim();
  const contentFrom = from + raw.indexOf(value);
  return { from: contentFrom, to: contentFrom + value.length, value };
}
