import { config } from "./config.js";
import { connectDB, disconnectDB } from "./db.js";
import { initQuota } from "./quota/service.js";
import { seedCatalog } from "./catalog.js";
import { createApp } from "./app.js";

await connectDB();
await seedCatalog();
if (config.mongoUri) await initQuota();
const app = createApp();

if (!config.mockAi && !config.ailab.apiKey) {
  console.warn("AILAB_API_KEY is not set: generation requests will fail (or set MOCK_AI=true).");
}

if (config.reward.mode === "client") console.warn("REWARD_MODE=client: the app is trusted to call /rewards/claim only after a finished ad (the daily limit is still enforced server-side).");

if (config.mongoUri && !config.admin.password) console.warn("ADMIN_PASSWORD is not set: the /admin panel is disabled.");

const server = app.listen(config.port, () => {
  console.log(`ai-effects-backend listening on :${config.port}${config.mockAi ? " (MOCK_AI)" : ""}`);
});

const shutdown = () => server.close(async () => { await disconnectDB(); process.exit(0); });
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
