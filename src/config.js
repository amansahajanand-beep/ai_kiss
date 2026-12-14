import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const int = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
};
const flag = (name) => /^(1|true|yes|on)$/i.test(process.env[name] || "");

// Read lazily so tests can change process.env between requests.
export const config = {
  get port() { return int(process.env.PORT, 3002); },
  get corsOrigin() { return process.env.CORS_ORIGIN || "*"; },
  get cdnBase() { return (process.env.CDN_BASE_URL || "").replace(/\/+$/, ""); },
  get mongoUri() { return process.env.MONGODB_URI || ""; },
  get welcomeTokens() { return int(process.env.WELCOME_TOKENS, 50); },
  get seedFile() {
    return path.resolve(ROOT, process.env.SEED_FILE || "data/ai_body_beauty_templates.json");
  },
  get uploadsDir() { return path.resolve(ROOT, process.env.UPLOADS_DIR || "uploads"); },
  get publicDir() { return path.resolve(ROOT, "public"); },
  ailab: {
    get apiKey() { return process.env.AILAB_API_KEY || ""; },
    get baseUrl() { return process.env.AILAB_BASE_URL || "https://www.ailabapi.com"; },
    get pollMs() { return int(process.env.AILAB_POLL_MS, 5000) || 5000; },
    get maxWaitMs() { return int(process.env.AILAB_MAX_WAIT_MS, 5 * 60 * 1000); },
  },
  mytrend: {
    get baseUrl() { return (process.env.MYTREND_API_URL || "").replace(/\/+$/, ""); },
    get partnerKey() { return process.env.MYTREND_PARTNER_KEY || ""; },
    get category() { return process.env.MYTREND_CATEGORY || "romance_kissing"; },
  },
  reward: {
    get tokens() { return int(process.env.REWARD_TOKENS, 10); },
    get dailyLimit() { return int(process.env.REWARD_DAILY_LIMIT, 25); },
    get timeZone() { return process.env.REWARD_TZ || "UTC"; }, // when "a day" starts/ends
    // client (default): the app calls POST /rewards/claim after the ad; the server trusts it and enforces the daily limit.
    // admob_ssv: tokens are only credited by Google's signed callback (cannot be faked by the app).
    get mode() { return (process.env.REWARD_MODE || "client").toLowerCase(); },
  },
  admob: {
    get keysUrl() { return process.env.ADMOB_KEYS_URL || "https://www.gstatic.com/admob/reward/verifier-keys.json"; },
    // Optional allow-list of your rewarded ad unit ids (comma separated). Empty = accept any.
    get adUnitIds() { return (process.env.ADMOB_AD_UNIT_IDS || "").split(",").map((v) => v.trim()).filter(Boolean); },
  },
  get mockAi() { return flag("MOCK_AI"); },
  get mockAiFree() { return flag("MOCK_AI_FREE"); },
  get mockAiImage() { return process.env.MOCK_AI_IMAGE || "/templates/mockup.png"; },
};
