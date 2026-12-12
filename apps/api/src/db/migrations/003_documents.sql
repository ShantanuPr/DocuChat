-- One row per logical document. Uploading a file with the same name (or using
-- "upload new version") bumps `version` on the same row instead of adding a new one.
CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  mime text NOT NULL,
  version int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  error text,
  sha256 text NOT NULL,
  size_bytes bigint NOT NULL,
  page_count int,
  chunk_count int,
  -- the uploaded file waiting to be processed; removed once ingestion finishes
  pending_path text,
  summary text,
  suggested_questions jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX documents_user_name_idx ON documents (user_id, lower(name));

CREATE TABLE chunks (
  id bigserial PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- search only uses chunks whose version matches documents.version
  version int NOT NULL,
  position int NOT NULL,
  page_start int,
  page_end int,
  content text NOT NULL,
  embedding vector(384) NOT NULL,
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED
);

CREATE INDEX chunks_user_doc_idx ON chunks (user_id, document_id, version);
-- No HNSW index on purpose. An approximate index filters by user *after* finding
-- neighbours, which can silently return too few results. One user's chunks are few
-- enough that an exact scan over them (via chunks_user_doc_idx) is fast and always right.
CREATE INDEX chunks_tsv_idx ON chunks USING gin (tsv);
