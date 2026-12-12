import { pool, toVector } from "../db/pool.js";
import { embedQuery } from "../ingest/embed.js";

export interface Excerpt {
  chunkId: string;
  documentId: string;
  documentName: string;
  version: number;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  similarity: number;
  keywordHit: boolean;
}

const CANDIDATES = 30;
const TOP_K = 8;
// bge-small cosine similarity for "clearly about the same thing" sits around 0.6+,
// unrelated text lands near 0.4. Below this we don't trust the match.
export const MIN_SIMILARITY = 0.5;

// Only chunks of the current version of a ready document, owned by this user.
const SCOPE = `
  FROM chunks c
  JOIN documents d ON d.id = c.document_id AND d.version = c.version AND d.status = 'ready'
  WHERE c.user_id = $1 AND d.user_id = $1
    AND ($3::uuid[] IS NULL OR c.document_id = ANY($3::uuid[]))`;

interface Row {
  id: string;
  document_id: string;
  name: string;
  version: number;
  page_start: number | null;
  page_end: number | null;
  content: string;
  similarity: number;
}

// Hybrid search: vectors catch paraphrases, full text catches exact terms like
// product codes, clause numbers and figures that embeddings blur together.
// The two rankings are merged with reciprocal rank fusion.
export async function retrieve(userId: string, query: string, documentIds: string[] | null): Promise<Excerpt[]> {
  const vector = toVector(await embedQuery(query));
  const ids = documentIds?.length ? documentIds : null;

  const [semantic, keyword] = await Promise.all([
    pool.query<Row>(
      `SELECT c.id, c.document_id, d.name, c.version, c.page_start, c.page_end, c.content,
              1 - (c.embedding <=> $2::vector) AS similarity
       ${SCOPE}
       ORDER BY c.embedding <=> $2::vector
       LIMIT ${CANDIDATES}`,
      [userId, vector, ids],
    ),
    pool.query<Row>(
      // plainto_tsquery ANDs every word, which almost never matches a natural question.
      // Turning it into an OR query and ranking by coverage works much better.
      `SELECT c.id, c.document_id, d.name, c.version, c.page_start, c.page_end, c.content,
              1 - (c.embedding <=> $4::vector) AS similarity
       ${SCOPE}
         AND c.tsv @@ to_tsquery('english', replace(plainto_tsquery('english', $2)::text, '&', '|'))
       ORDER BY ts_rank_cd(c.tsv, to_tsquery('english', replace(plainto_tsquery('english', $2)::text, '&', '|'))) DESC
       LIMIT ${CANDIDATES}`,
      [userId, query, ids, vector],
    ),
  ]);

  const scores = new Map<string, { row: Row; score: number; keywordHit: boolean }>();
  const fuse = (rows: Row[], isKeyword: boolean) => {
    rows.forEach((row, rank) => {
      const entry = scores.get(row.id) ?? { row, score: 0, keywordHit: false };
      entry.score += 1 / (60 + rank);
      entry.keywordHit ||= isKeyword;
      scores.set(row.id, entry);
    });
  };
  fuse(semantic.rows, false);
  fuse(keyword.rows, true);

  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K)
    .map(({ row, keywordHit }) => ({
      chunkId: String(row.id),
      documentId: row.document_id,
      documentName: row.name,
      version: row.version,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      content: row.content,
      similarity: Number(row.similarity),
      keywordHit,
    }));
}

// The gate in front of the model. If nothing retrieved is close enough, we say
// "not found" without asking the model at all, so it can't make something up.
export function hasEnoughEvidence(excerpts: Excerpt[]) {
  if (!excerpts.length) return false;
  const best = Math.max(...excerpts.map((e) => e.similarity));
  if (best >= MIN_SIMILARITY) return true;
  // weak semantic match but the exact words appear: let the model look
  return excerpts.some((e) => e.keywordHit) && best >= MIN_SIMILARITY - 0.08;
}
