import { ApiError } from "../errors.js";
import { tokensEnabled } from "../db.js";
import * as usage from "../usage.js";
import * as quota from "../quota/service.js";

/** POST /api/register-device  { device_id } -> balance. First time grants WELCOME_TOKENS. */
export const registerDevice = async (req, res) => {
  if (!tokensEnabled()) throw new ApiError(503, "Token balances are not enabled on this server", "TOKENS_DISABLED");

  const deviceId = usage.normalizeDeviceId(req.body?.device_id);
  if (!deviceId) throw new ApiError(400, "device_id is required and must be 1-128 chars [A-Za-z0-9._:-]", "DEVICE_ID_INVALID");

  const { tokens } = await usage.registerDevice(deviceId, usage.deviceMetadata(req.body));
  // Registering also starts the device's day 1 for the quota schedule (and shows its limit).
  res.json({ success: true, tokens, ...(await quota.status(deviceId, req)) });
};

/** GET /api/quota/status?device_id=  -> today's limit, used, remaining. Read-only (a first-time device is registered). */
export const quotaStatus = async (req, res) => {
  if (!tokensEnabled()) throw new ApiError(503, "Token balances are not enabled on this server", "TOKENS_DISABLED");
  const deviceId = usage.normalizeDeviceId(req.query?.device_id);
  if (!deviceId) throw new ApiError(400, "device_id is required and must be 1-128 chars [A-Za-z0-9._:-]", "DEVICE_ID_INVALID");
  const view = await quota.status(deviceId, req);
  const { tokens } = await usage.registerDevice(deviceId);
  res.json({ success: true, tokens, ...view });
};
