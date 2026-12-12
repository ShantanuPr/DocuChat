import mammoth from "mammoth";
import { parse, type HTMLElement } from "node-html-parser";
import type { Block, ParsedDocument } from "./types.js";

// mammoth's raw text mode flattens tables, so convert to HTML and walk it.
export async function parseDocx(buffer: Buffer): Promise<ParsedDocument> {
  const { value: html } = await mammoth.convertToHtml({ buffer });
  const root = parse(html);
  const blocks: Block[] = [];
  let text: string[] = [];

  const flush = () => {
    if (text.length) blocks.push({ kind: "text", text: text.join("\n"), page: null });
    text = [];
  };

  for (const el of root.childNodes as HTMLElement[]) {
    if (el.tagName === "TABLE") {
      flush();
      const rows = el
        .querySelectorAll("tr")
        .map((tr) => tr.querySelectorAll("td, th").map((cell) => clean(cell.text)))
        .filter((row) => row.some(Boolean));
      if (rows.length) blocks.push({ kind: "table", rows, page: null });
    } else {
      const line = clean(el.text ?? "");
      if (line) text.push(line);
    }
  }
  flush();

  return { blocks, pageCount: null };
}

function clean(s: string) {
  return s.replace(/\s+/g, " ").trim();
}
