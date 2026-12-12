import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { config } from "../config.js";

// bge-small runs on CPU inside the API process. Document text never goes to an
// embedding provider; the only outside service that sees it is the LLM, and
// only the few excerpts needed to answer a question.
const MODEL = "Xenova/bge-small-en-v1.5";
export const EMBEDDING_DIMS = 384;
const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

env.cacheDir = config.modelCacheDir;

let extractor: Promise<FeatureExtractionPipeline> | null = null;

function getExtractor() {
  extractor ??= pipeline("feature-extraction", MODEL, { dtype: "q8" });
  return extractor;
}

// Load the model at startup so the first upload doesn't pay for the download.
export function warmUpEmbeddings() {
  return getExtractor();
}

async function embed(texts: string[]): Promise<number[][]> {
  const model = await getExtractor();
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 16) {
    const batch = texts.slice(i, i + 16);
    const tensor = await model(batch, { pooling: "cls", normalize: true });
    out.push(...(tensor.tolist() as number[][]));
  }
  return out;
}

export function embedPassages(texts: string[]) {
  return embed(texts);
}

export async function embedQuery(text: string) {
  const [vector] = await embed([QUERY_PREFIX + text]);
  return vector;
}
