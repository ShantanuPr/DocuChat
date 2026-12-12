import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { buildLines, linesToBlocks, parsePdf } from "../src/ingest/pdf.js";

const item = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 5, height: 10 });

describe("pdf layout", () => {
  it("splits a row into cells on wide gaps but not on word spacing", () => {
    const [line] = buildLines([item("Senior", 50, 500), item("$2000", 200, 500), item("$500", 300, 500)]);
    expect(line.cells).toEqual(["Senior", "$2000", "$500"]);

    const [prose] = buildLines([item("Claims must", 50, 400), item("be filed", 108, 400)]);
    expect(prose.cells).toEqual(["Claims must be filed"]);
  });

  it("reads a two-column page as two columns of text, not a table", () => {
    const left = "This is a long sentence in the left column of the page";
    const right = "And this one sits in the right hand column of the page";
    const lines = [0, 1, 2].map((i) => ({ y: 700 - i * 12, cells: [`${left} ${i}`, `${right} ${i}`] }));
    const blocks = linesToBlocks(lines, 1);
    expect(blocks.map((b) => b.kind)).toEqual(["text", "text"]);
  });

  it("extracts the allowance table from the sample handbook", async () => {
    const data = new Uint8Array(fs.readFileSync("test/fixtures/handbook-v1.pdf"));
    const doc = await parsePdf(data);
    const table = doc.blocks.find((b) => b.kind === "table");
    expect(doc.pageCount).toBe(2);
    expect(table && table.kind === "table" && table.rows).toContainEqual(["Senior", "$2000", "$500", "$1,500"]);
    expect(table?.page).toBe(2);
  });
});
