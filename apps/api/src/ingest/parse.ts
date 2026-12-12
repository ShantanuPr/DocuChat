import { parseDocx } from "./docx.js";
import { parsePdf } from "./pdf.js";
import { parseText } from "./text.js";
import type { ParsedDocument } from "./types.js";

export const SUPPORTED_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".txt": "text/plain",
  ".md": "text/markdown",
};

export async function parseFile(buffer: Buffer, mime: string): Promise<ParsedDocument> {
  switch (mime) {
    case "application/pdf":
      return parsePdf(new Uint8Array(buffer));
    case SUPPORTED_TYPES[".docx"]:
      return parseDocx(buffer);
    case "text/plain":
    case "text/markdown":
      return parseText(buffer.toString("utf8"));
    default:
      throw new Error(`Unsupported file type: ${mime}`);
  }
}
