import Anthropic from "@anthropic-ai/sdk";
import { Router, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { pool, withTransaction } from "../db/pool.js";
import { currentUser, requireAuth } from "../auth/session.js";
import { HttpError } from "../lib/http.js";
import { hasLlm } from "../llm/client.js";
import { citedNumbers, isNotFound, NOT_FOUND, streamAnswer, type HistoryTurn } from "./answer.js";
import { hasEnoughEvidence, retrieve, type Excerpt } from "./retrieve.js";

const askBody = z.object({
  question: z.string().trim().min(1, "Ask a question").max(2000, "That question is too long"),
  conversationId: z.string().uuid().optional(),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
});

const idParam = z.object({ id: z.string().uuid("Conversation not found") });

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  keyGenerator: (req) => req.userId ?? "anon",
  message: { error: "Too many questions in a minute. Give it a moment." },
});

export const chatRouter = Router();
chatRouter.use(requireAuth);

chatRouter.get("/conversations", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id, title, created_at, updated_at FROM conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 100",
    [currentUser(req)],
  );
  res.json({ conversations: rows });
});

chatRouter.get("/conversations/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const userId = currentUser(req);
  const convo = await pool.query("SELECT id, title FROM conversations WHERE id = $1 AND user_id = $2", [id, userId]);
  if (!convo.rows[0]) throw new HttpError(404, "Conversation not found");
  const { rows } = await pool.query(
    `SELECT id, role, content, status, citations, created_at FROM messages
     WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at`,
    [id, userId],
  );
  res.json({ conversation: convo.rows[0], messages: rows });
});

chatRouter.delete("/conversations/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { rowCount } = await pool.query("DELETE FROM conversations WHERE id = $1 AND user_id = $2", [
    id,
    currentUser(req),
  ]);
  if (!rowCount) throw new HttpError(404, "Conversation not found");
  res.json({ ok: true });
});

// Streams the answer as server-sent events: meta, delta*, done (or error).
chatRouter.post("/ask", chatLimiter, async (req, res) => {
  const { question, conversationId, documentIds } = askBody.parse(req.body);
  const userId = currentUser(req);
  if (!hasLlm()) throw new HttpError(503, "The server has no ANTHROPIC_API_KEY set, so it can't answer questions.");

  const convoId = await ensureConversation(userId, conversationId, question);
  const history = await loadHistory(userId, convoId);
  await pool.query(
    "INSERT INTO messages (conversation_id, user_id, role, content) VALUES ($1, $2, 'user', $3)",
    [convoId, userId, question],
  );

  // Follow-ups like "what about seniors?" mean nothing on their own, so search
  // with the previous question too.
  const lastQuestion = [...history].reverse().find((t) => t.role === "user")?.content;
  const searchText = lastQuestion && question.split(/\s+/).length < 8 ? `${lastQuestion}\n${question}` : question;
  const excerpts = await retrieve(userId, searchText, documentIds ?? null);

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  send(res, "meta", { conversationId: convoId });

  if (!hasEnoughEvidence(excerpts)) {
    send(res, "delta", { text: NOT_FOUND });
    const message = await saveAnswer(userId, convoId, NOT_FOUND, "not_found", []);
    send(res, "done", { message });
    res.end();
    return;
  }

  const stream = streamAnswer(history, question, excerpts);
  let clientGone = false;
  res.on("close", () => {
    if (!res.writableFinished) {
      clientGone = true;
      stream.abort();
    }
  });

  let answer = "";
  try {
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        answer += event.delta.text;
        send(res, "delta", { text: event.delta.text });
      }
    }
    const final = await stream.finalMessage();
    if (final.stop_reason === "refusal") {
      answer = "I can't help with that question.";
      send(res, "replace", { text: answer });
      const message = await saveAnswer(userId, convoId, answer, "error", []);
      send(res, "done", { message });
      res.end();
      return;
    }
  } catch (err) {
    if (clientGone) return;
    console.error("answer stream failed", err);
    const text =
      err instanceof Anthropic.RateLimitError
        ? "The AI service is busy right now. Try again in a minute."
        : "Something went wrong while writing the answer. Try again.";
    await saveAnswer(userId, convoId, text, "error", []);
    send(res, "error", { error: text });
    res.end();
    return;
  }

  const cited = citedNumbers(answer, excerpts.length);
  const citations = cited.map((n) => snapshot(n, excerpts[n - 1]));
  const status = isNotFound(answer) ? "not_found" : cited.length ? "answered" : "unverified";
  const message = await saveAnswer(userId, convoId, answer.trim(), status, citations);
  send(res, "done", { message });
  res.end();
});

function send(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function snapshot(n: number, e: Excerpt) {
  return {
    n,
    documentId: e.documentId,
    documentName: e.documentName,
    version: e.version,
    pageStart: e.pageStart,
    pageEnd: e.pageEnd,
    text: e.content,
  };
}

async function ensureConversation(userId: string, conversationId: string | undefined, question: string) {
  if (conversationId) {
    const { rowCount } = await pool.query(
      "UPDATE conversations SET updated_at = now() WHERE id = $1 AND user_id = $2",
      [conversationId, userId],
    );
    if (!rowCount) throw new HttpError(404, "Conversation not found");
    return conversationId;
  }
  const title = question.length > 80 ? `${question.slice(0, 77)}...` : question;
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING id",
    [userId, title],
  );
  return rows[0].id;
}

async function loadHistory(userId: string, conversationId: string): Promise<HistoryTurn[]> {
  const { rows } = await pool.query<HistoryTurn & { status: string | null }>(
    `SELECT role, content, status FROM messages
     WHERE conversation_id = $1 AND user_id = $2
     ORDER BY created_at DESC LIMIT 6`,
    [conversationId, userId],
  );
  // drop failed turns, they'd only teach the model to apologise
  return rows
    .reverse()
    .filter((r) => r.status !== "error" && r.status !== "removed")
    .map(({ role, content }) => ({ role, content }));
}

async function saveAnswer(
  userId: string,
  conversationId: string,
  content: string,
  status: string,
  citations: ReturnType<typeof snapshot>[],
) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO messages (conversation_id, user_id, role, content, status, citations)
       VALUES ($1, $2, 'assistant', $3, $4, $5)
       RETURNING id, role, content, status, citations, created_at`,
      [conversationId, userId, content, status, JSON.stringify(citations)],
    );
    const docIds = [...new Set(citations.map((c) => c.documentId))];
    for (const docId of docIds) {
      await client.query("INSERT INTO message_sources (message_id, document_id) VALUES ($1, $2)", [rows[0].id, docId]);
    }
    return rows[0];
  });
}
