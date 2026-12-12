import { describe, expect, it } from "vitest";
import { chunkBlocks, splitText } from "../src/ingest/chunk.js";

describe("chunkBlocks", () => {
  it("keeps a small table together with the text before it", () => {
    const chunks = chunkBlocks([
      { kind: "text", text: "Allowances by level:", page: 2 },
      { kind: "table", rows: [["Level", "Budget"], ["Junior", "$1200"]], page: 2 },
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].content).toContain("| Junior | $1200 |");
    expect(chunks[0].pageStart).toBe(2);
  });

  it("repeats the header row on every piece of a long table", () => {
    const rows = [["Region", "Q1 revenue", "Q2 revenue"]];
    for (let i = 0; i < 120; i++) rows.push([`Region number ${i}`, `$${i * 1000}`, `$${i * 1100}`]);
    const chunks = chunkBlocks([{ kind: "table", rows, page: 7 }]);

    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.content.startsWith("| Region | Q1 revenue | Q2 revenue |")).toBe(true);
      expect(c.pageStart).toBe(7);
    }
    const all = chunks.map((c) => c.content).join("\n");
    expect(all).toContain("| Region number 119 | $119000 | $130900 |");
  });

  it("tracks page ranges across pages", () => {
    const long = "This sentence is filler text for testing. ".repeat(20);
    const chunks = chunkBlocks([
      { kind: "text", text: long, page: 1 },
      { kind: "text", text: long, page: 2 },
      { kind: "text", text: long, page: 3 },
    ]);
    expect(chunks[0].pageStart).toBe(1);
    expect(chunks.at(-1)!.pageEnd).toBe(3);
    expect(chunks.every((c) => c.content.length <= 1600)).toBe(true);
  });

  it("overlaps consecutive text chunks", () => {
    const sentences = Array.from({ length: 60 }, (_, i) => `Fact number ${i} is here.`).join(" ");
    const [first, second] = chunkBlocks([{ kind: "text", text: sentences, page: 1 }]);
    const lastWords = first.content.split(" ").slice(-3).join(" ");
    expect(second.content).toContain(lastWords);
  });
});

describe("splitText", () => {
  it("hard-cuts text with no punctuation", () => {
    const pieces = splitText("x".repeat(3000));
    expect(pieces.every((p) => p.length <= 1200)).toBe(true);
    expect(pieces.join("")).toHaveLength(3000);
  });
});
