# DocuChat

Sign up, upload your documents, ask questions about them. Answers come only from your files, every sentence links to the passage it came from, and when the answer isn't in your documents the app says so instead of guessing.

Next.js + Tailwind frontend, Express API, Postgres with pgvector. TypeScript throughout. Answers are written by Claude (`claude-opus-5-5`); embeddings are computed locally.

## Running it

You need Docker and an Anthropic API key.

```bash
cp .env.example .env
# put your ANTHROPIC_API_KEY in .env, and any long random string as JWT_SECRET
# (openssl rand -hex 32)
docker compose up --build
```

Open http://localhost:3000 and create an account. The first build takes a few minutes because the API image downloads the embedding model (about 35 MB) so it doesn't have to at runtime.

### Without Docker (for development)

```bash
npm install
npm run db          # pgvector container on port 5433
npm run dev:api     # http://localhost:4000, reads ../../.env
npm run dev:web     # http://localhost:3000
npm test            # api unit tests
```

## How it works

```
upload -> parse -> chunk -> embed (local) -> postgres (chunks + vectors + full text index)

question -> embed -> vector search + keyword search (only this user's current versions)
         -> merge rankings -> good enough match? -- no --> "I couldn't find this in your documents."
                                         | yes
                                         v
         claude answers from the top 8 excerpts, citing [n] after each sentence
         -> stream to the browser -> store answer with a snapshot of the cited excerpts
```

**Parsing.** PDFs go through pdf.js, but not its plain text output. That output glues table cells into one long string, which is useless for "what's the laptop budget for a senior?". Instead I use the x/y position of every text fragment to rebuild rows, and split a row into cells wherever the gap is wider than normal word spacing. Consecutive multi-cell rows become a table. Two-column page layouts look like a two-column table to that logic, so if both "cells" are mostly long prose they're read as two columns of text instead. DOCX goes through mammoth to HTML so tables survive. TXT and Markdown are read as is (Markdown pipe tables count as tables).

**Chunking.** About 1,200 characters per chunk with a 200 character overlap between text chunks. Small tables stay in one chunk with the text before them (usually the caption). Long tables are split by row and every piece repeats the header row, so a chunk holding row 40 still says what each column means. Every chunk remembers its page range for citations.

**Embeddings.** `bge-small-en-v1.5` running on CPU inside the API process via transformers.js. The document name is embedded along with each chunk.

**Retrieval.** Two searches, both limited to the logged-in user's chunks from the current version of each ready document:
- exact cosine similarity over that user's vectors
- Postgres full text search, which catches exact terms such as clause numbers, product codes and figures that embeddings blur

The two rankings are merged with reciprocal rank fusion and the top 8 go to the model. Short follow-up questions ("and for contractors?") are searched together with the previous question.

**The gate.** If the best match is below a similarity threshold, the API answers "not found" without calling the model at all. That's the cheap first line of defence. The second is the prompt: answer only from the excerpts, cite every factual sentence, say "I couldn't find this" when the excerpts don't cover it, say what's missing when they only cover part of it, point out conflicts instead of picking a side. After the answer streams in, the server checks which `[n]` markers point at real excerpts. An answer with no valid citation is stored as unverified and shown with a warning.

## How each user complaint is handled

| What users said | What the app does |
|---|---|
| "A wrong answer is worse than no answer, and I need to see where each answer came from" | Retrieval gate plus an answer-only-from-excerpts prompt. Every sentence carries a citation, and clicking it opens the exact excerpt with document name, page and version. Uncited answers are flagged. |
| "Nobody else should ever see them, or anything taken from them" | Every query that touches documents, chunks, conversations or messages filters on the user id from the signed session cookie, never one from the request. Embeddings are computed locally, so document text isn't sent to an embedding provider. The only outside service that sees content is Claude, and only the excerpts needed for one question. Raw files are deleted once processed. |
| "I can't have answers coming from the old one" | Uploading a file with the same name (or using "Upload new version") bumps the version on the same document, and the old chunks are deleted in the same transaction, before the new version is processed. Search also requires `chunk.version = document.version`. Old answers that cited the earlier version show a warning when you open the source. |
| "Long PDFs full of tables" | Position-based table reconstruction, table-aware chunking with repeated headers, keyword search for exact figures, and a prompt rule to check both row and column before quoting a value. Up to 25 MB per file. |
| "Half my documents were written by other people" | After indexing, each document gets a short summary and three questions it can answer, so you can find out what's in it. Document text is treated as untrusted: it goes into the prompt inside tags it can't close, the model is told to ignore instructions inside it, and answers are rendered as React elements, never raw HTML. |
| "When I delete something, I expect it to be gone" | Deleting a document removes the row, every chunk and vector (cascade), any file still waiting to be processed, and every chat answer that cited it. Those answers are replaced with a note saying they were removed. Deleting a chat deletes its messages. |

## Decisions and trade-offs

- **Delete old versions' chunks immediately, not after the new one is ready.** For the few seconds while the new version is processing, that document can't be searched. I'd rather show "still processing" than answer from a version the user just told us is out of date.
- **Exact vector search instead of an HNSW index.** pgvector's approximate indexes find neighbours first and filter by user afterwards, which can quietly return fewer results than asked for when many users share the table. One user's chunks are few enough that an exact scan over them (through a btree index on `user_id`) is fast and always correct. At a much larger scale I'd partition by user or turn on pgvector's iterative scans.
- **Local embeddings.** One less company that receives users' documents, no second API key, and it works offline. The cost is CPU time during ingestion and a model that's weaker than the best hosted embeddings. Hybrid search makes up for a lot of that.
- **Answer "not found" before calling the model.** Cheaper and safer, but the threshold is a judgment call. Too strict and it refuses answerable questions; too loose and the model sees irrelevant excerpts (the prompt still tells it to refuse then).
- **The raw file isn't kept.** We store extracted text and vectors, which is all the product needs. Less data at rest, and nothing extra to forget on delete. The downside is that there's no "view original PDF" and reprocessing needs a re-upload.
- **In-process job queue.** Uploads return immediately and are processed one at a time in the API process, and jobs left mid-flight are resumed on restart. Simple and fine for one machine. It doesn't scale horizontally.
- **JWT in an httpOnly cookie, proxied through Next.** The browser only ever talks to the Next origin, so there's no CORS and the cookie isn't readable by scripts.
- **Plain SQL, no ORM.** The queries that matter (scoping, versioning, delete) are easy to read and review in one place.

## What I didn't build, and why

- **OCR for scanned PDFs.** It's a different pipeline with its own accuracy problems. Scanned files are detected and rejected with a clear message instead of being indexed as empty.
- **Sharing and teams.** The brief is about private documents. Sharing changes the access model everywhere and deserves its own design.
- **Spreadsheets, slides, images.** PDF, DOCX, TXT and MD cover most of the "contracts, policies, manuals, reports" case.
- **Version history you can browse or query.** Old versions are gone on purpose. Comparing versions is a real feature, but it fights the "never answer from the old one" rule and needs careful UI.
- **Email verification and password reset.** They need an email provider. Signup works without them for an evaluation build.
- **A reranker model or query rewriting with an LLM.** Both would probably improve retrieval, but they add latency or another model to run. The next thing I'd add is an evaluation set to measure whether they're worth it.

## Biggest risks

1. **Confidently wrong answers from a misread table.** Position-based table parsing is a heuristic. Merged cells, rotated headers or tables drawn as images will come out wrong, and the model can quote a wrong number with a correct-looking citation. The citation lets the user check, but many won't.
2. **The relevance threshold is tuned by hand** on a small number of documents. It needs a proper evaluation set of questions with known answers, including unanswerable ones, before it can be trusted.
3. **Prompt injection through documents.** Tag escaping and instructions reduce the risk but don't remove it. The model has no tools and can't take actions, which limits the damage to a misleading answer.
4. **Excerpts are sent to Anthropic.** For some users that's a dealbreaker no matter what the retention policy says. A self-hosted model would be the answer for them.
5. **Single process.** Ingestion competes with chat for CPU, and a very large upload slows everything down. There's a cap of 5,000 chunks per document, but the real fix is a separate worker.
6. **Two-column layouts and headers/footers** can still produce odd chunks on some PDFs, which hurts retrieval quality.

## AI setup

See [docs/AI_SETUP.md](docs/AI_SETUP.md) for the CLAUDE.md I worked with, how I used Claude Code, and the places where the AI got it wrong.

## Repo layout

```
apps/api     Express API: auth, ingestion, retrieval, chat
apps/web     Next.js app
CLAUDE.md    instructions Claude Code followed while building this
docs/        AI setup notes
```
