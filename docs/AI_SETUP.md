# AI setup

I built this with Claude Code (Claude Opus 5.5) in the terminal. The setup was simple:

- [`CLAUDE.md`](../CLAUDE.md) at the repo root. Most of it is the five rules I cared about more than anything else (user scoping on every query, no answer without evidence, document text is untrusted, only the current version is searchable, delete means delete). Everything else is layout and conventions. I kept it short on purpose. A long CLAUDE.md gets skimmed by the model the same way it gets skimmed by people.
- One branch per feature (setup, auth, ingestion, chat, web, docker, docs), each merged through a PR.
- The main prompt was the brief itself plus "build the first version you'd ship, keep the code readable, no ready-made RAG frameworks". After that I worked feature by feature: describe the feature and the edge cases I was worried about, let it write the code, then run it against real requests before committing.
- I asked for tests where the logic is easy to get subtly wrong: the chunker (header repetition, overlap, page ranges), the PDF row and column logic, citation parsing, and escaping of excerpt tags.

The answering prompt is in [`apps/api/src/chat/answer.ts`](../apps/api/src/chat/answer.ts) and the document overview prompt is in [`apps/api/src/ingest/summarize.ts`](../apps/api/src/ingest/summarize.ts).

## Where the AI was wrong, and how I caught it

**The upload proxy silently cut files off at 10 MB.** To keep the auth cookie same-origin, the web app proxies `/api/*` to Express with a Next.js rewrite. The AI wrote that, the API's 25 MB upload limit and the frontend, and everything worked with the small test PDFs. I then uploaded a 20 MB file through port 3000 instead of straight to the API, and it failed with a bare "Internal Server Error". The Next log said `Request body exceeded 10MB ... Only the first 10MB will be available`. The proxy has its own body limit, and nothing in the generated code accounted for it. A real user with a big PDF would have seen a broken upload and no explanation. The fix was `experimental.proxyClientMaxBodySize` in `next.config.ts` plus a size check in the browser before uploading. Lesson: test through the same path the user takes, not the shortcut.

Two smaller ones from the same session:

- **pgvector type registration raced the migrations.** The first version of the DB pool registered pgvector's types in the pool's `connect` handler. On a fresh database the `vector` type doesn't exist until the first migration runs, so the server crashed on its very first start with `vector type not found in the database`. I caught it on the first run against an empty container. It now sends vectors as `'[...]'::vector` literals and needs no registration.
- **A full text query that never matched.** The first draft used `plainto_tsquery`, which ANDs every word. A natural question like "what is the laptop budget for a senior engineer" needs every word to be in one chunk, so keyword search returned almost nothing and hybrid search was really just vector search. It now ORs the terms and ranks by coverage.

There was also a design choice I pushed back on before any code was written: the obvious move is an HNSW index on the embeddings. With many users in one table, an approximate index finds the nearest neighbours first and filters by `user_id` afterwards, so a user can get 2 results instead of 30 without any error. For per-user document sets an exact scan scoped by user is both correct and fast enough, so there's deliberately no vector index (see the comment in `003_documents.sql`).
