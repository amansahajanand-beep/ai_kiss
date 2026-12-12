import crypto from "node:crypto";
import axios from "axios";
import { config } from "./config.js";
import { ApiError } from "./errors.js";

/**
 * AdMob rewarded-ad server-side verification (SSV).
 * Google calls our callback with ...&signature=<ECDSA, base64url>&key_id=<id>; the signed content is the raw
 * query string up to (not including) "&signature=". Public keys: Google's verifier-keys.json.
 */
let keys = {};
let fetchedAt = 0;

async function loadKeys() {
  try {
    const { data } = await axios.get(config.admob.keysUrl, { timeout: 10 * 1000 });
    keys = Object.fromEntries((data.keys || []).map((k) => [String(k.keyId), k.pem]));
    fetchedAt = Date.now();
  } catch {
    throw new ApiError(502, "Could not load the AdMob verifier keys", "ADMOB_KEYS_UNAVAILABLE");
  }
}

export async function verifySsv(rawQuery) {
  const idx = rawQuery.indexOf("&signature=");
  if (idx < 0) throw new ApiError(403, "Missing signature", "BAD_SIGNATURE");
  const content = rawQuery.slice(0, idx);
  const tail = new URLSearchParams(rawQuery.slice(idx + 1));
  const signature = tail.get("signature");
  const keyId = tail.get("key_id");
  if (!signature || !keyId) throw new ApiError(403, "Missing signature or key_id", "BAD_SIGNATURE");

  let pem = keys[keyId];
  if (!pem && Date.now() - fetchedAt > 60 * 1000) { // unknown key: Google may have rotated, refresh (at most 1/min)
    await loadKeys();
    pem = keys[keyId];
  }
  if (!pem) throw new ApiError(403, "Unknown key_id", "BAD_SIGNATURE");

  let ok = false;
  try {
    ok = crypto.createVerify("SHA256").update(content).verify(pem, Buffer.from(signature, "base64url"));
  } catch { /* malformed signature */ }
  if (!ok) throw new ApiError(403, "Invalid signature", "BAD_SIGNATURE");
}
