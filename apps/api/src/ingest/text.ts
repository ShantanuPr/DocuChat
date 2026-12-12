import type { Block, ParsedDocument } from "./types.js";

// Markdown pipe tables are kept as tables; everything else is plain text.
export function parseText(raw: string): ParsedDocument {
  const blocks: Block[] = [];
  let text: string[] = [];
  let table: string[][] = [];

  const flushText = () => {
    if (text.join("").trim()) blocks.push({ kind: "text", text: text.join("\n").trim(), page: null });
    text = [];
  };
  const flushTable = () => {
    if (table.length) blocks.push({ kind: "table", rows: table, page: null });
    table = [];
  };

  for (const line of raw.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length > 2) {
      if (/^\|[\s:|-]+\|$/.test(trimmed)) continue; // the |---|---| separator row
      flushText();
      table.push(trimmed.slice(1, -1).split("|").map((c) => c.trim()));
    } else {
      flushTable();
      text.push(line);
    }
  }
  flushTable();
  flushText();
  return { blocks, pageCount: null };
}
