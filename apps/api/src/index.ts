import { config } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createApp } from "./app.js";

async function main() {
  await migrate();
  const app = createApp();
  app.listen(config.port, () => {
    console.log(`api listening on :${config.port}`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
