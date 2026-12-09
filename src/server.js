import { config } from "./config.js";
import { connectDB, disconnectDB } from "./db.js";
import { createApp } from "./app.js";

await connectDB();
const app = createApp();

if (!config.mockAi && !config.ailab.apiKey) {
  console.warn("AILAB_API_KEY is not set: generation requests will fail (or set MOCK_AI=true).");
}

const server = app.listen(config.port, () => {
  console.log(`ai-effects-backend listening on :${config.port}${config.mockAi ? " (MOCK_AI)" : ""}`);
});

const shutdown = () => server.close(async () => { await disconnectDB(); process.exit(0); });
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
