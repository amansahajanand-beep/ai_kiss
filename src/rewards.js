import crypto from "node:crypto";
import { config } from "./config.js";
import RewardDay from "./models/RewardDay.js";
import RewardClaim from "./models/RewardClaim.js";
import * as usage from "./usage.js";

/** "Today" in REWARD_TZ as YYYY-MM-DD, and seconds until that day ends. */
export function today(now = new Date()) {
  const tz = config.reward.timeZone;
  const day = now.toLocaleDateString("en-CA", { timeZone: tz });
  const [h, m, s] = now.toLocaleTimeString("en-GB", { timeZone: tz, hour12: false }).split(":").map(Number);
  return { day, resetsInSeconds: 86400 - (h * 3600 + m * 60 + s) };
}

export async function status(deviceId) {
  const { day, resetsInSeconds } = today();
  const { tokens } = await usage.registerDevice(deviceId);
  const row = await RewardDay.findOne({ device_id: deviceId, day }).lean();
  const watched = row?.count ?? 0;
  const limit = config.reward.dailyLimit;
  return {
    tokens, reward_tokens: config.reward.tokens, daily_limit: limit,
    watched_today: watched, remaining: Math.max(0, limit - watched), resets_in_seconds: resetsInSeconds,
  };
}

/**
 * Credits one rewarded ad. Safe against races and replays:
 *  1. take a slot in today's counter (atomic, capped at the daily limit)
 *  2. record the transaction id (unique -> a replayed callback is not paid twice)
 *  3. add the tokens; if that fails, undo 1 and 2
 * Returns { granted, reason?: "LIMIT"|"DUPLICATE", ...status }.
 */
export async function grant(deviceId, transactionId = crypto.randomUUID(), source = "admob_ssv") {
  const { day } = today();
  const limit = config.reward.dailyLimit;
  const amount = config.reward.tokens;
  const done = async (granted, reason) => ({ granted, ...(reason ? { reason } : {}), ...(await status(deviceId)) });

  await usage.registerDevice(deviceId);
  if (limit <= 0) return done(false, "LIMIT");

  try {
    await RewardDay.findOneAndUpdate(
      { device_id: deviceId, day, count: { $lt: limit } },
      { $inc: { count: 1 }, $setOnInsert: { expireAt: new Date(Date.now() + 3 * 24 * 3600 * 1000) } },
      { upsert: true }
    );
  } catch (e) {
    if (e.code === 11000) return done(false, "LIMIT"); // row exists and is already at the limit
    throw e;
  }
  const release = () => RewardDay.updateOne({ device_id: deviceId, day }, { $inc: { count: -1 } });

  try {
    await RewardClaim.create({ transaction_id: transactionId, device_id: deviceId, day, tokens: amount, source });
  } catch (e) {
    await release();
    if (e.code === 11000) return done(false, "DUPLICATE");
    throw e;
  }

  try {
    await usage.creditTokens(deviceId, amount);
  } catch (e) {
    await RewardClaim.deleteOne({ transaction_id: transactionId });
    await release();
    throw e;
  }
  return done(true);
}
