import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Block, ParsedDocument } from "./types.js";

interface Item {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Line {
  y: number;
  cells: string[];
}

// Plain text extraction (what most PDF libraries give you) glues table cells
// together into one long string per row, or worse, reads columns top to bottom.
// We use the x/y positions pdf.js gives us to rebuild rows and cut them into
// cells wherever there's a gap wider than normal word spacing.
export async function parsePdf(data: Uint8Array): Promise<ParsedDocument> {
  const task = getDocument({ data, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  const pdf = await task.promise;

  const blocks: Block[] = [];
  let textChars = 0;

  try {
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const raw of content.items) {
        if (!("str" in raw) || !raw.str.trim()) continue;
        items.push({
          str: raw.str,
          x: raw.transform[4],
          y: raw.transform[5],
          width: raw.width,
          height: Math.abs(raw.height) || Math.abs(raw.transform[3]) || 10,
        });
      }
      page.cleanup();

      const lines = buildLines(items);
      for (const block of linesToBlocks(lines, pageNo)) {
        textChars += block.kind === "text" ? block.text.length : block.rows.flat().join("").length;
        blocks.push(block);
      }
    }
  } finally {
    await task.destroy();
  }

  if (textChars < 20 * Math.max(1, Math.min(pdf.numPages, 5))) {
    throw new Error(
      "This PDF has no readable text layer (it's probably a scan). OCR isn't supported yet, so it can't be searched.",
    );
  }

  return { blocks, pageCount: pdf.numPages };
}

export function buildLines(items: Item[]): Line[] {
  // Top of the page first, then left to right.
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Item[][] = [];

  for (const item of sorted) {
    const row = rows[rows.length - 1];
    const tolerance = Math.max(2, item.height * 0.5);
    if (row && Math.abs(row[0].y - item.y) <= tolerance) {
      row.push(item);
    } else {
      rows.push([item]);
    }
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const cells: string[] = [];
    let current = "";
    let prev: Item | null = null;

    for (const item of row) {
      if (prev) {
        const gap = item.x - (prev.x + prev.width);
        const fontSize = Math.max(prev.height, item.height);
        if (gap > fontSize * 1.2) {
          cells.push(current.trim());
          current = "";
        } else if (gap > fontSize * 0.15 && !current.endsWith(" ") && !item.str.startsWith(" ")) {
          current += " ";
        }
      }
      current += item.str;
      prev = item;
    }
    cells.push(current.trim());

    return { y: row[0].y, cells: cells.filter(Boolean) };
  });
}

export function linesToBlocks(lines: Line[], page: number): Block[] {
  const blocks: Block[] = [];
  let textBuffer: string[] = [];
  let tableBuffer: string[][] = [];

  const flushText = () => {
    if (textBuffer.length) blocks.push({ kind: "text", text: textBuffer.join("\n"), page });
    textBuffer = [];
  };
  const flushTable = () => {
    if (tableBuffer.length >= 2) {
      blocks.push(...tableOrColumns(tableBuffer, page));
    } else if (tableBuffer.length === 1) {
      // a single wide-spaced line (like "Total ........ 4,200") is just text
      textBuffer.push(tableBuffer[0].join("  "));
    }
    tableBuffer = [];
  };

  for (const line of lines) {
    if (line.cells.length >= 2) {
      if (!tableBuffer.length) flushText();
      tableBuffer.push(line.cells);
    } else {
      if (tableBuffer.length) {
        flushTable();
      }
      textBuffer.push(line.cells[0] ?? "");
    }
  }
  flushTable();
  flushText();
  return blocks;
}

// Two-column page layouts look exactly like a two-column table to the logic
// above. If both "cells" are mostly long prose, read the left column then the
// right one instead of zipping them together row by row.
function tableOrColumns(rows: string[][], page: number): Block[] {
  const twoCols = rows.every((r) => r.length === 2);
  if (twoCols) {
    const avgLen = rows.reduce((sum, r) => sum + r[0].length + r[1].length, 0) / (rows.length * 2);
    if (avgLen > 40) {
      return [
        { kind: "text", text: rows.map((r) => r[0]).join("\n"), page },
        { kind: "text", text: rows.map((r) => r[1]).join("\n"), page },
      ];
    }
  }
  return [{ kind: "table", rows, page }];
}
