import { config } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createApp } from "./app.js";
import { warmUpEmbeddings } from "./ingest/embed.js";
import { resumePendingJobs } from "./ingest/pipeline.js";
import { hasLlm } from "./llm/client.js";

async function main() {
  await migrate();
  if (!hasLlm()) {
    console.warn("ANTHROPIC_API_KEY is not set: uploads will work, but chat answers and summaries won't.");
  }
  const app = createApp();
  app.listen(config.port, () => {
    console.log(`api listening on :${config.port}`);
  });
  await warmUpEmbeddings();
  console.log("embedding model loaded");
  await resumePendingJobs();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
