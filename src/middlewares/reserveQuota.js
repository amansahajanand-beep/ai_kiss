import { tokensEnabled } from "../db.js";
import * as usage from "../usage.js";
import * as quota from "../quota/service.js";

/**
 * Daily generation limit (country / day-wise rules, see src/quota). Runs BEFORE the expensive provider call:
 * one unit is reserved atomically, and released again if the request fails for any reason (validation error,
 * not enough tokens, provider error). Over the limit: 429 DAILY_QUOTA_EXCEEDED, the provider is never called.
 * Route order: upload -> mockAiFree -> reserveQuota -> spendTokens -> mockAi -> controller.
 */
export const reserveQuota = async (req, res, next) => {
  try {
    if (!tokensEnabled()) return next();

    const raw = req.body?.device_id;
    if (typeof raw !== "string" || !raw.trim()) {
      return res.status(400).json({ success: false, error: "device_id is required", code: "DEVICE_ID_REQUIRED" });
    }
    const deviceId = usage.normalizeDeviceId(raw);
    if (!deviceId) return res.status(400).json({ success: false, error: "device_id is invalid", code: "DEVICE_ID_INVALID" });

    const { ok, date, view } = await quota.reserve(deviceId, req);
    if (!ok) {
      return res.status(429).json({
        success: false, code: "DAILY_QUOTA_EXCEEDED",
        error: "Daily generation limit reached. Please come back tomorrow.", ...view,
      });
    }

    let released = false;
    const json = res.json.bind(res);
    res.json = (body) => {
      const failed = res.statusCode >= 400 || body?.success === false;
      if (failed && !released) {
        released = true;
        quota.release(deviceId, date).catch((e) => console.error("Quota release failed:", e));
      }
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const unlimited = view.unlimited;
        body = {
          ...body, ...view,
          used: failed ? Math.max(0, view.used - 1) : view.used,
          remaining: unlimited ? view.remaining : (failed ? view.remaining + 1 : view.remaining),
        };
      }
      return json(body);
    };
    return next();
  } catch (e) {
    console.error("reserveQuota error:", e);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
};
