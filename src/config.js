import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const int = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
};
// "", unset or "unlimited" -> null (no limit), otherwise a non-negative integer.
const optInt = (value) => {
  if (value === undefined || value === null || String(value).trim() === "" || /^unlimited$/i.test(String(value).trim())) return null;
  const n = parseInt(value, 10);
  return Number.isInteger(n) && n >= 0 ? n : null;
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
  // Tokens charged per generation (refunded when it fails). One price per type, not per template.
  pricing: {
    get imageTokens() { return int(process.env.IMAGE_TOKEN_COST, 30); },
    get videoTokens() { return int(process.env.VIDEO_TOKEN_COST, 60); },
  },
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
  // Country / day-wise generation limits (see src/quota). Unset limits mean "unlimited".
  quota: {
    get timeZone() { return process.env.QUOTA_TZ || "UTC"; },
    // Flat daily limit for new users with no rule (admin can override it in the panel) and for existing users.
    get fallbackLimit() { return optInt(process.env.DEFAULT_DAILY_LIMIT); },
    get legacyLimit() { return optInt(process.env.LEGACY_DAILY_LIMIT); },
  },
  get trustProxy() { return int(process.env.TRUST_PROXY, 1); }, // reverse proxies in front of the app (X-Forwarded-For)
  admin: {
    get username() { return process.env.ADMIN_USERNAME || ""; },
    get sessionHours() { return int(process.env.ADMIN_SESSION_HOURS, 12) || 12; },
    get password() { return process.env.ADMIN_PASSWORD || ""; },
    get secret() { return process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_SECRET || process.env.ADMIN_PASSWORD || ""; },
  },
  // DigitalOcean Spaces (S3 compatible) for template preview images. Without a key the images are
  // saved under public/templates on this server instead (fine for development, lost on redeploys).
  spaces: {
    get key() { return process.env.DO_SPACES_KEY || ""; },
    get secret() { return process.env.DO_SPACES_SECRET || ""; },
    get endpoint() { return (process.env.DO_SPACES_ENDPOINT || "").replace(/\/+$/, ""); }, // https://blr1.digitaloceanspaces.com
    get region() { return process.env.DO_SPACES_REGION || "us-east-1"; },
    get bucket() { return process.env.DO_SPACES_BUCKET || ""; },
    get prefix() { return (process.env.DO_SPACES_PREFIX || "templates").replace(/^\/+|\/+$/g, ""); },
    get publicUrl() { return (process.env.DO_SPACES_PUBLIC_URL || "").replace(/\/+$/, ""); }, // CDN url, optional
    get pathStyle() { return flag("DO_SPACES_PATH_STYLE"); }, // only for tests / non-DO S3 servers
    get enabled() { return Boolean(this.key && this.secret && this.endpoint && this.bucket); },
  },
  get mockAi() { return flag("MOCK_AI"); },
  get mockAiFree() { return flag("MOCK_AI_FREE"); },
  get mockAiImage() { return process.env.MOCK_AI_IMAGE || "/templates/mockup.png"; },
};
