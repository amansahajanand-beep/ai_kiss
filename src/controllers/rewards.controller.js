import { config } from "../config.js";
import { tokensEnabled } from "../db.js";
import { ApiError } from "../errors.js";
import * as usage from "../usage.js";
import * as rewards from "../rewards.js";
import { verifySsv } from "../admob.js";

const needDb = () => {
  if (!tokensEnabled()) throw new ApiError(503, "Token balances are not enabled on this server", "TOKENS_DISABLED");
};
const needDevice = (value) => {
  const id = usage.normalizeDeviceId(value);
  if (!id) throw new ApiError(400, "device_id is required and must be 1-128 chars [A-Za-z0-9._:-]", "DEVICE_ID_INVALID");
  return id;
};

/** GET /api/rewards/status?device_id=  -> what the "Watch ad" button needs. */
export const getStatus = async (req, res) => {
  needDb();
  res.json({ success: true, ...(await rewards.status(needDevice(req.query.device_id))) });
};

/**
 * GET /api/rewards/admob-ssv  - called by GOOGLE (not by the app) after a rewarded ad was completed.
 * Set it as the "Server-side verification callback URL" of the rewarded ad unit; the app must set
 * ServerSideVerificationOptions.userId = device_id. Always 200 for a genuine callback (even when nothing is
 * credited because of the daily limit), otherwise Google would keep retrying.
 */
export const admobSsv = async (req, res) => {
  needDb();
  await verifySsv(req.originalUrl.split("?")[1] || "");

  const units = config.admob.adUnitIds;
  if (units.length && !units.includes(String(req.query.ad_unit))) throw new ApiError(403, "Unknown ad unit", "BAD_AD_UNIT");
  const deviceId = needDevice(req.query.user_id);
  const transactionId = String(req.query.transaction_id || "");
  if (!transactionId) throw new ApiError(400, "transaction_id is required");

  const result = await rewards.grant(deviceId, transactionId, "admob_ssv");
  console.log(`[reward] ${deviceId} ${result.granted ? "+" + config.reward.tokens : "not credited (" + result.reason + ")"}`);
  res.json({ success: true, ...result });
};

/**
 * POST /api/rewards/claim {device_id}  (REWARD_MODE=client) - the app calls this after the user finished the ad.
 * Adds REWARD_TOKENS and uses one of the REWARD_DAILY_LIMIT daily claims; 429 DAILY_REWARD_LIMIT when used up.
 */
export const clientClaim = async (req, res) => {
  needDb();
  if (config.reward.mode !== "client") {
    throw new ApiError(403, "Client claims are disabled (REWARD_MODE=admob_ssv)", "CLIENT_CLAIM_DISABLED");
  }
  const result = await rewards.grant(needDevice(req.body?.device_id), undefined, "client");
  if (!result.granted) {
    return res.status(429).json({ success: false, error: "Daily reward limit reached", code: "DAILY_REWARD_LIMIT", ...result });
  }
  return res.json({ success: true, ...result });
};
