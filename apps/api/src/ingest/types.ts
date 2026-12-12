// A block is either running text or a table. Tables are kept as rows so the
// chunker can split them without losing the header.
export type Block =
  | { kind: "text"; text: string; page: number | null }
  | { kind: "table"; rows: string[][]; page: number | null };

export interface ParsedDocument {
  blocks: Block[];
  pageCount: number | null;
}
