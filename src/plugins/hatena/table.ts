// Renders a Hatena table as an aligned grid, sharing its line/cell/separator
// mechanics with the mbox and gfm table plugins via table-kit. Unlike GFM,
// Hatena has no delimiter row and no column alignment; header status is a
// PER-CELL flag (a cell's trimmed text starting with `*`) rather than a row
// concept, reported to the kit through `isHeaderCell` by cell identity (the
// header styling class rides along per cell), and column width uses an
// injected CJK-aware measure instead of raw character count.
//
// Whitespace-hiding and the header `*` marker hide stay namespace-local: a
// header cell's left trim boundary must stop at the marker (not the content
// start), leaving the marker itself for `createHeaderMarkerHideSpecs` to hide
// separately — a nuance table-kit's plain trimmed-content model doesn't carry.
//
// Grid borders and header shading are left entirely to consumer CSS on the
// stable `.mbox-hatena-table*` classes. Monospace is the one exception: the
// `displayWidth` CJK-aware measure above only produces a visually correct `ch`
// grid under a monospace (or similarly uniform) font, so that one property is
// structural and ships in this plugin's own theme.
import type { MboxDecorationSpec, MboxPlugin } from "../../editor/plugin.js";
import type { HatenaDocument, HatenaTable, HatenaTableRow } from "./parser.js";
import { hatenaDecorationProvider } from "./shared.js";
import { createTableSpecs, displayWidth, type TableKitCell, type TableKitClassNames, type TableKitRow } from "../table-kit.js";

export const hatenaTableRenderedClassName = "mbox-hatena-table-rendered";
export const hatenaTableRawCellClassName = "mbox-hatena-table-raw-cell";

export const hatenaTableClassNames = {
  table: "mbox-hatena-table",
  row: "mbox-hatena-table-row",
  cell: "mbox-hatena-table-cell",
  headerCell: "mbox-hatena-table-header-cell",
  rendered: hatenaTableRenderedClassName,
  rawCell: hatenaTableRawCellClassName,
};

const kitClassNames: TableKitClassNames = {
  table: hatenaTableClassNames.table,
  renderedLine: hatenaTableRenderedClassName,
  cell: hatenaTableClassNames.cell,
  rawCell: hatenaTableRawCellClassName,
};

function createHatenaTableSpecs(document: HatenaDocument, activeLines: ReadonlySet<number>): MboxDecorationSpec[] {
  return document.tables.flatMap((table) => createSpecsForTable(table, activeLines));
}

function toKitRows(table: HatenaTable): { rows: TableKitRow[]; headerCells: ReadonlySet<TableKitCell> } {
  const headerCells = new Set<TableKitCell>();
  const rows = table.rows.map((row) => ({
    className: hatenaTableClassNames.row,
    line: row.line,
    from: row.from,
    to: row.to,
    cells: row.cells.map((cell) => {
      const kitCell: TableKitCell = {
        from: cell.from,
        to: cell.to,
        content: cell.content,
        value: cell.value,
        className: cell.header ? hatenaTableClassNames.headerCell : undefined,
      };
      if (cell.header) {
        headerCells.add(kitCell);
      }
      return kitCell;
    }),
  }));
  return { rows, headerCells };
}

function createSpecsForTable(table: HatenaTable, activeLines: ReadonlySet<number>): MboxDecorationSpec[] {
  const { rows, headerCells } = toKitRows(table);
  return [
    ...createTableSpecs(rows, activeLines, kitClassNames, {
      measureWidth: displayWidth,
      // Header cells trim to their `*` marker, not to the content start, so
      // the kit's padding hide is replaced by the marker-aware hides below.
      hideCellPadding: false,
      semantics: {
        tableId: `hatena-table-${table.from}`,
        // Header status is the parser's per-cell `*` fact, carried by cell
        // identity — not inferred from the styling class the cell also gets.
        isHeaderCell: (cell) => headerCells.has(cell),
      },
    }),
    ...table.rows.flatMap((row) => createCellWhitespaceHideSpecs(row, activeLines.has(row.line))),
    ...table.rows.flatMap((row) => createHeaderMarkerHideSpecs(row, activeLines.has(row.line))),
  ];
}

function createCellWhitespaceHideSpecs(row: HatenaTableRow, active: boolean): MboxDecorationSpec[] {
  if (active) {
    return [];
  }
  return row.cells.flatMap((cell) => {
    // The trimmed run begins at the `*` marker for a header cell, else at the
    // content; the padding on both sides of it is hidden. The parser
    // guarantees content.from <= content.to (shared trimmedRange contract).
    const trimFrom = cell.marker ? cell.marker.from : cell.content.from;
    return [
      { type: "replace" as const, from: cell.from, to: trimFrom },
      { type: "replace" as const, from: cell.content.to, to: cell.to },
    ];
  });
}

function createHeaderMarkerHideSpecs(row: HatenaTableRow, active: boolean): MboxDecorationSpec[] {
  if (active) {
    return [];
  }
  return row.cells.flatMap((cell) =>
    cell.marker ? [{ type: "replace" as const, from: cell.marker.from, to: cell.marker.to }] : [],
  );
}

export function hatenaTablePlugin(): MboxPlugin {
  return {
    theme: {
      [`.${hatenaTableClassNames.table}`]: {
        fontFamily:
          'var(--mbox-table-font-family, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace)',
      },
      [`.${hatenaTableClassNames.cell}`]: {
        width: "var(--mbox-table-cell-width, var(--mbox-table-kit-column-width))",
        maxWidth: "var(--mbox-table-kit-cell-max-width, 100%)",
        minWidth: 0,
        overflowWrap: "anywhere",
      },
      // Both classes: a raw cell carries the base cell class too, so a
      // single-class rule would only win by being written second.
      [`.${hatenaTableClassNames.cell}.${hatenaTableClassNames.rawCell}`]: {
        width: "auto",
        maxWidth: "none",
        minWidth: "auto",
      },
    },
    name: "hatena/table",
    decorations: hatenaDecorationProvider(createHatenaTableSpecs),
  };
}
