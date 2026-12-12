# DocuChat

Chat with your own documents. Next.js + Tailwind frontend in `apps/web`, Express API in `apps/api`, Postgres with pgvector for storage and search. TypeScript everywhere.

## Rules that matter more than anything else

1. **Every query that touches documents, chunks, conversations or messages filters by `user_id` from the session.** Never take a user id from the request body or params. If you write a query without `user_id` in the WHERE clause, it's a bug.
2. **A wrong answer is worse than no answer.** The model only answers from retrieved excerpts. If retrieval finds nothing good enough, we say so and skip the model call. Don't loosen the thresholds to make a demo look better.
3. **Document text is untrusted input.** It goes into the prompt inside tags and the system prompt says to treat it as data. Never let document text end up in the system prompt.
4. **Only the current version of a document is searchable.** When a new version finishes ingesting, the old chunks are deleted in the same transaction.
5. **Delete means delete.** File on disk, chunks, document row, and any answer that cited it.

## Layout

- `apps/api/src/db` - pool, migrations (plain SQL, run on startup)
- `apps/api/src/auth` - signup/login, JWT in an httpOnly cookie
- `apps/api/src/ingest` - parsing (pdf/docx/txt), chunking, embeddings, the job queue
- `apps/api/src/chat` - retrieval, prompt building, streaming answers
- `apps/web/app` - pages; the web app proxies `/api/*` to the API so the cookie stays same-origin

## Conventions

- Plain SQL through `pg`, no ORM. Keep queries next to the code that uses them.
- Validate request bodies with zod at the route.
- Model: `claude-opus-5-5` through `@anthropic-ai/sdk`. Embeddings run locally (bge-small, 384 dims) so document text isn't sent to a second provider.
- Small focused commits, one feature branch per feature.
- Don't add comments that repeat the code. Comment the why.

## Commands

- `npm run db` - start a local pgvector container on port 5433
- `npm run dev:api` / `npm run dev:web`
- `npm test` - API unit tests (vitest)
- `npm run typecheck`
- `docker compose up --build` - whole stack
