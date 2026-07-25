import app from "./app";
import { logger } from "./lib/logger";
import { seedLogos } from "./routes/logos/index";
import { startOracleCron } from "./lib/oracleCron.js";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // Seed logos into DB in background — non-blocking, runs once
  seedLogos().catch((e) => logger.error({ err: e }, "Logo seed failed"));

  // Oracle cron disabled — prices are now pushed just-in-time before each trade (jitPrice.ts)
  // startOracleCron();
});
