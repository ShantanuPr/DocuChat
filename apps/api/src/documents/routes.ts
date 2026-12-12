import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Router, type Request } from "express";
import multer from "multer";
import { z } from "zod";
import { config } from "../config.js";
import { pool, withTransaction } from "../db/pool.js";
import { currentUser, requireAuth } from "../auth/session.js";
import { enqueue, removeFile } from "../ingest/pipeline.js";
import { SUPPORTED_TYPES } from "../ingest/parse.js";
import { HttpError } from "../lib/http.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 },
});

const REMOVED_ANSWER = "This answer was removed because a document it was based on has been deleted.";

const idParam = z.object({ id: z.string().uuid("Document not found") });

const DOC_COLUMNS = `id, name, mime, version, status, error, size_bytes, page_count, chunk_count,
  summary, suggested_questions, created_at, updated_at`;

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

documentsRouter.get("/", async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${DOC_COLUMNS} FROM documents WHERE user_id = $1 ORDER BY updated_at DESC`,
    [currentUser(req)],
  );
  res.json({ documents: rows });
});

documentsRouter.get("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { rows } = await pool.query(`SELECT ${DOC_COLUMNS} FROM documents WHERE id = $1 AND user_id = $2`, [
    id,
    currentUser(req),
  ]);
  if (!rows[0]) throw new HttpError(404, "Document not found");
  res.json({ document: rows[0] });
});

// Upload. A file with the same name as an existing document becomes its next version.
documentsRouter.post("/", upload.single("file"), async (req, res) => {
  const file = readUpload(req);
  const userId = currentUser(req);
  const existing = await pool.query<{ id: string }>(
    "SELECT id FROM documents WHERE user_id = $1 AND lower(name) = lower($2)",
    [userId, file.name],
  );
  const result = existing.rows[0]
    ? await newVersion(userId, existing.rows[0].id, file)
    : await createDocument(userId, file);
  res.status(result.unchanged ? 200 : 201).json(result);
});

// Explicit "upload new version" for when the new file has a different name.
documentsRouter.post("/:id/versions", upload.single("file"), async (req, res) => {
  const { id } = idParam.parse(req.params);
  const file = readUpload(req);
  const userId = currentUser(req);
  const clash = await pool.query(
    "SELECT 1 FROM documents WHERE user_id = $1 AND lower(name) = lower($2) AND id <> $3",
    [userId, file.name, id],
  );
  if (clash.rowCount) {
    throw new HttpError(409, `You already have another document called "${file.name}".`);
  }
  res.status(201).json(await newVersion(userId, id, file));
});

// Delete means gone: the document row, its chunks (cascade), any file still
// waiting to be processed, and every chat answer that quoted it.
documentsRouter.delete("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const userId = currentUser(req);
  const pendingPath = await withTransaction(async (client) => {
    const { rows } = await client.query<{ pending_path: string | null }>(
      "DELETE FROM documents WHERE id = $1 AND user_id = $2 RETURNING pending_path",
      [id, userId],
    );
    if (!rows[0]) throw new HttpError(404, "Document not found");
    await client.query(
      `UPDATE messages SET content = $3, status = 'removed', citations = '[]'
       WHERE user_id = $2 AND id IN (SELECT message_id FROM message_sources WHERE document_id = $1)`,
      [id, userId, REMOVED_ANSWER],
    );
    await client.query("DELETE FROM message_sources WHERE document_id = $1", [id]);
    return rows[0].pending_path;
  });
  await removeFile(pendingPath);
  res.json({ ok: true });
});

interface UploadedFile {
  name: string;
  mime: string;
  buffer: Buffer;
  sha256: string;
}

function readUpload(req: Request): UploadedFile {
  if (!req.file) throw new HttpError(400, "No file uploaded");
  // multer decodes the filename as latin1; browsers send utf8
  const name = Buffer.from(req.file.originalname, "latin1").toString("utf8").trim().slice(0, 200);
  const ext = path.extname(name).toLowerCase();
  const mime = SUPPORTED_TYPES[ext];
  if (!mime) {
    throw new HttpError(415, `Unsupported file type. Upload ${Object.keys(SUPPORTED_TYPES).join(", ")}.`);
  }
  if (!req.file.size) throw new HttpError(400, "That file is empty");
  if (ext === ".pdf" && req.file.buffer.subarray(0, 5).toString() !== "%PDF-") {
    throw new HttpError(415, "That file has a .pdf extension but isn't a PDF");
  }
  const sha256 = crypto.createHash("sha256").update(req.file.buffer).digest("hex");
  return { name, mime, buffer: req.file.buffer, sha256 };
}

async function saveFile(userId: string, buffer: Buffer) {
  const dir = path.join(config.uploadDir, userId);
  await fs.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, crypto.randomUUID());
  await fs.writeFile(filePath, buffer);
  return filePath;
}

async function createDocument(userId: string, file: UploadedFile) {
  const filePath = await saveFile(userId, file.buffer);
  try {
    const { rows } = await pool.query(
      `INSERT INTO documents (user_id, name, mime, sha256, size_bytes, pending_path)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${DOC_COLUMNS}`,
      [userId, file.name, file.mime, file.sha256, file.buffer.length, filePath],
    );
    enqueue(rows[0].id);
    return { document: rows[0], unchanged: false };
  } catch (err) {
    await removeFile(filePath);
    throw err;
  }
}

async function newVersion(userId: string, documentId: string, file: UploadedFile) {
  const filePath = await saveFile(userId, file.buffer);
  try {
    const result = await withTransaction(async (client) => {
      const { rows } = await client.query<{ sha256: string; status: string; pending_path: string | null }>(
        "SELECT sha256, status, pending_path FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE",
        [documentId, userId],
      );
      const current = rows[0];
      if (!current) throw new HttpError(404, "Document not found");

      if (current.sha256 === file.sha256 && current.status !== "failed") {
        const doc = await client.query(`SELECT ${DOC_COLUMNS} FROM documents WHERE id = $1`, [documentId]);
        return { document: doc.rows[0], unchanged: true, oldPending: null };
      }

      // The old version stops being searchable right now, not when the new one finishes.
      // A few seconds of "still processing" beats answering from a document the user just replaced.
      await client.query("DELETE FROM chunks WHERE document_id = $1", [documentId]);
      const updated = await client.query(
        `UPDATE documents SET name = $2, mime = $3, sha256 = $4, size_bytes = $5, pending_path = $6,
           version = version + 1, status = 'queued', error = NULL, page_count = NULL, chunk_count = NULL,
           summary = NULL, suggested_questions = NULL, updated_at = now()
         WHERE id = $1
         RETURNING ${DOC_COLUMNS}`,
        [documentId, file.name, file.mime, file.sha256, file.buffer.length, filePath],
      );
      return { document: updated.rows[0], unchanged: false, oldPending: current.pending_path };
    });

    if (result.unchanged) await removeFile(filePath);
    else enqueue(documentId);
    await removeFile(result.oldPending);
    return { document: result.document, unchanged: result.unchanged };
  } catch (err) {
    await removeFile(filePath);
    throw err;
  }
}
