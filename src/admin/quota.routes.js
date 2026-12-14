import { Router } from "express";
import { config } from "../config.js";
import { ApiError } from "../errors.js";
import Usage from "../models/Usage.js";
import DailyUsage from "../models/DailyUsage.js";
import RewardDay from "../models/RewardDay.js";
import RewardClaim from "../models/RewardClaim.js";
import QuotaPolicy from "../models/QuotaPolicy.js";
import AppSetting from "../models/AppSetting.js";
import { computeEntitlement } from "../quota/entitlement.js";
import { fallbackLimit, todayIn, lastDates } from "../quota/service.js";

/** Country / day-wise generation limits: rules, users, statistics. Mounted behind the admin login. */
const router = Router();

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const COUNTRY = /^([A-Z]{2}|DEFAULT)$/;

/** number 0-1000 | null (unlimited) */
function parseLimit(v, name) {
  if (v === null || v === "unlimited") return null;
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1000) return v;
  if (typeof v === "string" && /^\d{1,4}$/.test(v) && Number(v) <= 1000) return Number(v);
  throw new ApiError(400, `${name} must be a whole number 0-1000 or unlimited`);
}

// ---------- settings ----------
router.get("/settings", async (req, res) => {
  res.json({
    fallback_daily_limit: await fallbackLimit(), // "other countries" limit in use (null = unlimited)
    env_fallback: config.quota.fallbackLimit,
    legacy_limit: config.quota.legacyLimit,
    timezone: config.quota.timeZone,
    today: todayIn(),
  });
});

router.put("/settings/fallback", async (req, res) => {
  const value = parseLimit(req.body?.limit, "limit");
  await AppSetting.updateOne({ key: "fallback_daily_limit" }, { $set: { value } }, { upsert: true });
  res.json({ success: true, fallback_daily_limit: value });
});

// ---------- rules ----------
const policyOut = (p) => ({
  country: p.country, enabled: p.enabled !== false, day_limits: p.day_limits,
  after_limit: p.after_limit === undefined ? undefined : p.after_limit, updated_by: p.updated_by || null, updated_at: p.updatedAt,
});

router.get("/policies", async (req, res) => {
  const rows = await QuotaPolicy.find().lean();
  rows.sort((a, b) => (a.country === "DEFAULT") - (b.country === "DEFAULT") || a.country.localeCompare(b.country));
  res.json({ data: rows.map(policyOut) });
});

router.get("/policies/:country", async (req, res) => {
  const p = await QuotaPolicy.findOne({ country: req.params.country.toUpperCase() }).lean();
  if (!p) throw new ApiError(404, "No rule for this country");
  res.json({ data: policyOut(p) });
});

router.put("/policies/:country", async (req, res) => {
  const country = req.params.country.toUpperCase();
  if (!COUNTRY.test(country)) throw new ApiError(400, "country must be a 2-letter ISO code or DEFAULT");
  const b = req.body || {};
  if (!Array.isArray(b.day_limits) || b.day_limits.length < 1 || b.day_limits.length > 90) {
    throw new ApiError(400, "day_limits must have 1 to 90 days");
  }
  const day_limits = b.day_limits.map((v, i) => parseLimit(v, `Day ${i + 1}`));
  const set = { enabled: b.enabled !== false && b.enabled !== "false", day_limits, updated_by: "admin" };
  const update = { $set: set };
  if (b.after_limit === undefined) update.$unset = { after_limit: "" }; // unset = the last day keeps applying
  else set.after_limit = parseLimit(b.after_limit, "After the last day");

  const doc = await QuotaPolicy.findOneAndUpdate({ country }, update, { upsert: true, runValidators: true, returnDocument: "after", lean: true });
  res.json({ success: true, data: policyOut(doc) });
});

router.delete("/policies/:country", async (req, res) => {
  const r = await QuotaPolicy.deleteOne({ country: req.params.country.toUpperCase() });
  if (!r.deletedCount) throw new ApiError(404, "No rule for this country");
  res.json({ success: true });
});

// ---------- overview ----------
async function context() {
  const policies = new Map((await QuotaPolicy.find({ enabled: true }).lean()).map((p) => [p.country, p]));
  return { policies, fallback: await fallbackLimit() };
}

router.get("/overview", async (req, res) => {
  const today = todayIn();
  const dates = lastDates(7);
  const ctx = await context();

  const [newToday, usedTodayAgg, trendAgg, topAgg, activeRules, totalRules] = await Promise.all([
    Usage.countDocuments({ first_seen_date: today, legacy: false }),
    DailyUsage.aggregate([{ $match: { date: today } }, { $group: { _id: null, n: { $sum: "$count" }, users: { $sum: 1 } } }]),
    DailyUsage.aggregate([{ $match: { date: { $in: dates } } }, { $group: { _id: "$date", n: { $sum: "$count" } } }]),
    Usage.aggregate([
      { $match: { legacy: false, first_seen_date: { $in: dates } } },
      { $group: { _id: { $ifNull: ["$country", null] }, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 8 },
    ]),
    QuotaPolicy.countDocuments({ enabled: true }),
    QuotaPolicy.countDocuments(),
  ]);

  // Users still inside their schedule: depends on each country's own schedule length.
  let inSchedule = 0;
  const since = lastDates(90)[0];
  for await (const u of Usage.find({ legacy: false, first_seen_date: { $gte: since } }).select("country first_seen_date legacy").lean().cursor()) {
    const policy = ctx.policies.get(u.country) ?? ctx.policies.get("DEFAULT") ?? null;
    if (policy && todayDay(u, today) <= policy.day_limits.length) inSchedule++;
  }

  const trend = new Map(trendAgg.map((r) => [r._id, r.n]));
  res.json({
    today, timezone: config.quota.timeZone,
    new_users_today: newToday,
    users_in_schedule: inSchedule,
    usage_today: usedTodayAgg[0]?.n ?? 0,
    active_users_today: usedTodayAgg[0]?.users ?? 0,
    active_rules: activeRules, total_rules: totalRules,
    trend: dates.map((date) => ({ date, count: trend.get(date) ?? 0 })),
    top_countries: topAgg.map((r) => ({ country: r._id, new_users: r.n })),
  });
});

const todayDay = (u, today) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${u.first_seen_date}T00:00:00Z`)) / 86400000) + 1;

// ---------- users ----------
router.get("/users", async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
  const filter = {};
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 128) : "";
  if (search) filter.device_id = { $regex: escapeRegex(search), $options: "i" };
  const country = typeof req.query.country === "string" ? req.query.country.trim().toUpperCase() : "";
  if (/^[A-Z]{2}$/.test(country)) filter.country = country;
  else if (country === "UNKNOWN") filter.country = { $exists: false };
  if (req.query.type === "new") filter.legacy = false;
  else if (req.query.type === "existing") filter.legacy = true;

  const [total, rows, ctx] = await Promise.all([
    Usage.countDocuments(filter),
    Usage.find(filter).sort({ _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    context(),
  ]);
  const today = todayIn();
  const used = new Map((await DailyUsage.find({ date: today, device_id: { $in: rows.map((r) => r.device_id) } }).lean()).map((r) => [r.device_id, r.count]));

  res.json({
    page, limit, total, total_pages: Math.max(1, Math.ceil(total / limit)),
    data: rows.map((u) => {
      const policy = ctx.policies.get(u.country) ?? ctx.policies.get("DEFAULT") ?? null;
      const seen = Boolean(u.first_seen_date);
      const ent = seen ? computeEntitlement(u, policy, today, ctx.fallback, config.quota.legacyLimit) : null;
      return {
        device_id: u.device_id, country: u.country || null, joined: u.first_seen_date || null, legacy: Boolean(u.legacy),
        tokens: u.tokens, used_today: used.get(u.device_id) ?? 0,
        stage: ent && {
          phase: ent.phase, day: ent.day, limit: ent.limit,
          of: !u.legacy && policy ? policy.day_limits.length : null,
        },
      };
    }),
  });
});

router.delete("/users/:id", async (req, res) => {
  const id = req.params.id;
  const r = await Usage.deleteOne({ device_id: id });
  if (!r.deletedCount) throw new ApiError(404, "User not found");
  await Promise.all([DailyUsage.deleteMany({ device_id: id }), RewardDay.deleteMany({ device_id: id }), RewardClaim.deleteMany({ device_id: id })]);
  res.json({ success: true });
});

export default router;
