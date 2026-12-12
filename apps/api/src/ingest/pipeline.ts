import fs from "node:fs/promises";
import { pool, toVector, withTransaction } from "../db/pool.js";
import { hasLlm } from "../llm/client.js";
import { chunkBlocks, type Chunk } from "./chunk.js";
import { embedPassages } from "./embed.js";
import { parseFile } from "./parse.js";
import { summarizeDocument } from "./summarize.js";

// In-process queue, one document at a time. Embedding is CPU bound, so running
// several in parallel would just make each one slower. Good enough for one box;
// a real deployment would move this to a worker with a proper job table.
const queue: string[] = [];
// ~6 MB of text, roughly a 2,500 page book. Past that, one upload would hog the queue for minutes.
const MAX_CHUNKS = 5000;
let running = false;

export function enqueue(documentId: string) {
  if (!queue.includes(documentId)) queue.push(documentId);
  void drain();
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      await processDocument(id).catch((err) => console.error(`ingest ${id} crashed`, err));
    }
  } finally {
    running = false;
  }
}

// Anything that was mid-flight when the server stopped gets picked up again.
export async function resumePendingJobs() {
  await pool.query("UPDATE documents SET status = 'queued' WHERE status = 'processing'");
  const { rows } = await pool.query<{ id: string }>(
    "SELECT id FROM documents WHERE status = 'queued' ORDER BY updated_at",
  );
  rows.forEach((r) => enqueue(r.id));
}

interface Claimed {
  user_id: string;
  name: string;
  mime: string;
  version: number;
  pending_path: string;
}

async function processDocument(id: string) {
  const { rows } = await pool.query<Claimed>(
    `UPDATE documents SET status = 'processing', updated_at = now()
     WHERE id = $1 AND status = 'queued' AND pending_path IS NOT NULL
     RETURNING user_id, name, mime, version, pending_path`,
    [id],
  );
  const doc = rows[0];
  if (!doc) return; // deleted or replaced while waiting

  const started = Date.now();
  try {
    const buffer = await fs.readFile(doc.pending_path);
    const parsed = await parseFile(buffer, doc.mime);
    const chunks = chunkBlocks(parsed.blocks);
    if (!chunks.length) throw new Error("No text found in this file.");
    if (chunks.length > MAX_CHUNKS) {
      throw new Error(`This file has too much text (about ${Math.round(chunks.length * 1.2)}k characters). Split it into smaller files.`);
    }

    // The name goes into the embedded text so "what does the travel policy say" finds the travel policy.
    const vectors = await embedPassages(chunks.map((c) => `${doc.name}\n${c.content}`));

    const saved = await withTransaction(async (client) => {
      // A newer version may have been uploaded while we were embedding. If so, drop this work.
      const current = await client.query<{ version: number }>(
        "SELECT version FROM documents WHERE id = $1 FOR UPDATE",
        [id],
      );
      if (current.rows[0]?.version !== doc.version) return false;

      await client.query("DELETE FROM chunks WHERE document_id = $1", [id]);
      await insertChunks(client, id, doc.user_id, doc.version, chunks, vectors);
      await client.query(
        `UPDATE documents SET status = 'ready', error = NULL, pending_path = NULL,
           page_count = $2, chunk_count = $3, updated_at = now()
         WHERE id = $1`,
        [id, parsed.pageCount, chunks.length],
      );
      return true;
    });

    await removeFile(doc.pending_path);
    if (!saved) return;
    console.log(`ingested ${doc.name} v${doc.version}: ${chunks.length} chunks in ${Date.now() - started}ms`);

    if (hasLlm()) {
      await addOverview(id, doc.version, doc.name, chunks).catch((err) =>
        console.warn(`summary failed for ${id}:`, err.message),
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`ingest failed for ${doc.name}: ${message}`);
    await pool.query(
      `UPDATE documents SET status = 'failed', error = $2, pending_path = NULL, updated_at = now()
       WHERE id = $1 AND version = $3`,
      [id, friendlyError(message), doc.version],
    );
    await removeFile(doc.pending_path);
  }
}

async function insertChunks(
  client: import("pg").PoolClient,
  documentId: string,
  userId: string,
  version: number,
  chunks: Chunk[],
  vectors: number[][],
) {
  for (let start = 0; start < chunks.length; start += 200) {
    const values: unknown[] = [];
    const placeholders: string[] = [];
    chunks.slice(start, start + 200).forEach((chunk, i) => {
      const n = values.length;
      placeholders.push(`($${n + 1}, $${n + 2}, $${n + 3}, $${n + 4}, $${n + 5}, $${n + 6}, $${n + 7}, $${n + 8}::vector)`);
      values.push(documentId, userId, version, start + i, chunk.pageStart, chunk.pageEnd, chunk.content, toVector(vectors[start + i]));
    });
    await client.query(
      `INSERT INTO chunks (document_id, user_id, version, position, page_start, page_end, content, embedding)
       VALUES ${placeholders.join(", ")}`,
      values,
    );
  }
}

async function addOverview(id: string, version: number, name: string, chunks: Chunk[]) {
  const overview = await summarizeDocument(name, chunks.map((c) => c.content));
  if (!overview) return;
  await pool.query(
    "UPDATE documents SET summary = $2, suggested_questions = $3 WHERE id = $1 AND version = $4",
    [id, overview.summary, JSON.stringify(overview.questions), version],
  );
}

function friendlyError(message: string) {
  if (/password/i.test(message)) return "This PDF is password protected. Remove the password and upload it again.";
  if (/Invalid PDF|corrupted|end of file/i.test(message)) return "This file looks damaged and couldn't be read.";
  return message.length > 300 ? message.slice(0, 300) : message;
}

export async function removeFile(filePath: string | null | undefined) {
  if (!filePath) return;
  await fs.rm(filePath, { force: true }).catch(() => {});
}
