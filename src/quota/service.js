import { config } from "../config.js";
import Usage from "../models/Usage.js";
import QuotaPolicy from "../models/QuotaPolicy.js";
import AppSetting from "../models/AppSetting.js";
import DailyUsage from "../models/DailyUsage.js";
import * as usage from "../usage.js";
import { computeEntitlement } from "./entitlement.js";
import { detectCountry } from "./country.js";

const UNLIMITED = 999999; // numeric stand-in so older app versions that parse numbers keep working
const KEEP_DAYS = 35;

// ---------- time (one configured zone for every "day") ----------
export const todayIn = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: config.quota.timeZone });

function tzOffsetMs(instant) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: config.quota.timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(instant).map((x) => [x.type, x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant the current quota day ends (next local midnight), ISO string. */
export function resetsAt(now = new Date()) {
  const [y, m, d] = todayIn(now).split("-").map(Number);
  const localMidnight = Date.UTC(y, m - 1, d + 1, 0, 0, 0); // tomorrow 00:00 as if the zone were UTC
  let instant = localMidnight - tzOffsetMs(new Date(localMidnight));
  instant = localMidnight - tzOffsetMs(new Date(instant)); // second pass settles daylight-saving changes
  return new Date(instant).toISOString();
}

/** The last `n` quota dates ending today, oldest first. */
export function lastDates(n, now = new Date()) {
  const [y, m, d] = todayIn(now).split("-").map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1, d - (n - 1 - i))).toISOString().slice(0, 10));
}

// ---------- settings / rules ----------
/** Flat daily limit for new users with no rule: admin value (database) wins over the env value. null = unlimited. */
export async function fallbackLimit() {
  const row = await AppSetting.findOne({ key: "fallback_daily_limit" }).lean();
  return row && "value" in row && row.value !== undefined ? row.value : config.quota.fallbackLimit;
}

/** When the quota system first ran. Users created before that are "legacy". */
async function launchedAt() {
  const row = await AppSetting.findOneAndUpdate(
    { key: "quota_launched_at" }, { $setOnInsert: { value: new Date().toISOString() } },
    { upsert: true, returnDocument: "after", lean: true }
  );
  return new Date(row.value);
}
export const initQuota = launchedAt;

/** The rule that applies to a country: its own (if enabled), else DEFAULT (if enabled), else none. */
export async function policyFor(country) {
  if (country) {
    const own = await QuotaPolicy.findOne({ country, enabled: true }).lean();
    if (own) return own;
  }
  return QuotaPolicy.findOne({ country: "DEFAULT", enabled: true }).lean();
}

// ---------- users ----------
/**
 * Registers the device (welcome tokens) and, the first time the quota system sees it, fixes its day 1, its country
 * (detected from the request) and whether it is a legacy user. Country is never changed later, only filled in.
 */
export async function ensureUser(deviceId, req, now = new Date()) {
  await usage.registerDevice(deviceId, usage.deviceMetadata(req?.body || {}));
  let user = await Usage.findOne({ device_id: deviceId }).lean();

  if (!user.first_seen_date) {
    const country = detectCountry(req || {});
    const legacy = !user.welcome_granted_at || new Date(user.welcome_granted_at) < (await launchedAt());
    await Usage.updateOne(
      { device_id: deviceId, first_seen_date: { $exists: false } },
      { $set: { first_seen_date: todayIn(now), legacy, ...(country ? { country } : {}) } }
    );
    user = await Usage.findOne({ device_id: deviceId }).lean();
  } else if (!user.country) {
    const country = detectCountry(req || {});
    if (country) {
      await Usage.updateOne({ device_id: deviceId, country: { $exists: false } }, { $set: { country } });
      user = await Usage.findOne({ device_id: deviceId }).lean();
    }
  }
  return user;
}

export async function entitlementFor(user, now = new Date(), cache = {}) {
  const policy = cache.policies ? (cache.policies.get(user.country) ?? cache.policies.get("DEFAULT") ?? null) : await policyFor(user.country);
  const fallback = cache.fallback !== undefined ? cache.fallback : await fallbackLimit();
  return computeEntitlement(user, policy, todayIn(now), fallback, config.quota.legacyLimit);
}

/** What the app (and the admin) see. */
export function view(user, ent, used, now = new Date()) {
  const unlimited = ent.limit === null;
  return {
    unlimited, phase: ent.phase, day: ent.day, country: user.country || null,
    daily_limit: unlimited ? UNLIMITED : ent.limit,
    used,
    remaining: unlimited ? UNLIMITED : Math.max(0, ent.limit - used),
    resets_at: resetsAt(now),
  };
}

export async function status(deviceId, req, now = new Date()) {
  const user = await ensureUser(deviceId, req, now);
  const ent = await entitlementFor(user, now);
  const row = await DailyUsage.findOne({ device_id: deviceId, date: todayIn(now) }).lean();
  return view(user, ent, row?.count ?? 0, now);
}

// ---------- reserve / release ----------
/**
 * Takes one unit of today's quota with a single atomic operation (check + increment on the (device, date) counter),
 * so concurrent requests can never go over the limit. Unlimited users are counted too (for the statistics).
 * Resolves with the new count, or null when the limit is reached.
 */
async function bump(deviceId, date, limit, now) {
  if (limit === 0) return null; // an upsert filtered on "count < 0" would still insert and count 1
  const filter = limit === null ? { device_id: deviceId, date } : { device_id: deviceId, date, count: { $lt: limit } };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const doc = await DailyUsage.findOneAndUpdate(
        filter,
        { $inc: { count: 1 }, $setOnInsert: { expireAt: new Date(now.getTime() + KEEP_DAYS * 86400000) } },
        { upsert: true, returnDocument: "after", lean: true }
      );
      return doc.count;
    } catch (e) {
      // duplicate key: either two first requests raced to create the counter (retry), or it exists and is at the limit
      if (e.code !== 11000) throw e;
    }
  }
  return null;
}

export async function reserve(deviceId, req, now = new Date()) {
  const user = await ensureUser(deviceId, req, now);
  const ent = await entitlementFor(user, now);
  const date = todayIn(now);
  const count = await bump(deviceId, date, ent.limit, now);
  if (count === null) {
    const row = await DailyUsage.findOne({ device_id: deviceId, date }).lean();
    return { ok: false, date, view: view(user, ent, row?.count ?? 0, now) };
  }
  return { ok: true, date, view: view(user, ent, count, now) };
}

export const release = (deviceId, date) =>
  DailyUsage.updateOne({ device_id: deviceId, date, count: { $gt: 0 } }, { $inc: { count: -1 } });
