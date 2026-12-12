import type { Block } from "./types.js";

export interface Chunk {
  content: string;
  pageStart: number | null;
  pageEnd: number | null;
}

// ~300 tokens. bge-small reads up to 512 tokens, and table rows full of
// numbers tokenize worse than prose, so stay well under that.
const TARGET = 1200;
const OVERLAP = 200;

export function renderRow(cells: string[]) {
  return `| ${cells.join(" | ")} |`;
}

export function chunkBlocks(blocks: Block[]): Chunk[] {
  const chunks: Chunk[] = [];
  let parts: string[] = [];
  let size = 0;
  let pageStart: number | null = null;
  let pageEnd: number | null = null;

  const emit = () => {
    const content = parts.join("\n").trim();
    if (content) chunks.push({ content, pageStart, pageEnd });
    parts = [];
    size = 0;
    pageStart = null;
    pageEnd = null;
  };

  const add = (text: string, page: number | null) => {
    if (pageStart === null) pageStart = page;
    pageEnd = page ?? pageEnd;
    parts.push(text);
    size += text.length + 1;
  };

  for (const block of blocks) {
    if (block.kind === "table") {
      const lines = block.rows.map(renderRow);
      const tableText = lines.join("\n");

      // Small table: keep it with the text around it (usually its caption).
      if (size + tableText.length <= TARGET) {
        add(tableText, block.page);
        continue;
      }

      emit();
      // Big table: split by rows and repeat the header on every piece, so a
      // chunk with row 40 still says what each column means.
      const header = lines[0];
      let piece: string[] = [header];
      let pieceSize = header.length;
      for (const line of lines.slice(1)) {
        if (pieceSize + line.length > TARGET && piece.length > 1) {
          chunks.push({ content: piece.join("\n"), pageStart: block.page, pageEnd: block.page });
          piece = [header];
          pieceSize = header.length;
        }
        piece.push(line);
        pieceSize += line.length + 1;
      }
      if (piece.length > 1 || lines.length === 1) {
        chunks.push({ content: piece.join("\n"), pageStart: block.page, pageEnd: block.page });
      }
      continue;
    }

    for (const sentence of splitText(block.text)) {
      if (size + sentence.length > TARGET && size > 0) {
        const tail = overlapTail(parts.join("\n"));
        const tailPage = pageEnd;
        emit();
        if (tail) add(tail, tailPage);
      }
      add(sentence, block.page);
    }
  }
  emit();
  return chunks;
}

// Split prose into pieces no longer than TARGET, preferring line and sentence breaks.
export function splitText(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (line.length <= TARGET) {
      out.push(line);
      continue;
    }
    const sentences = line.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [line];
    let buf = "";
    for (const s of sentences) {
      if (buf.length + s.length > TARGET && buf) {
        out.push(buf.trim());
        buf = "";
      }
      // a single "sentence" longer than TARGET (no punctuation at all): hard cut
      if (s.length > TARGET) {
        for (let i = 0; i < s.length; i += TARGET) out.push(s.slice(i, i + TARGET).trim());
        continue;
      }
      buf += s;
    }
    if (buf.trim()) out.push(buf.trim());
  }
  return out;
}

// Last ~OVERLAP chars of a chunk, starting at a word boundary, so a fact that
// straddles two chunks is fully present in at least one of them.
function overlapTail(text: string): string {
  if (text.length <= OVERLAP) return "";
  const tail = text.slice(-OVERLAP);
  const space = tail.indexOf(" ");
  return space === -1 ? tail : tail.slice(space + 1);
}
