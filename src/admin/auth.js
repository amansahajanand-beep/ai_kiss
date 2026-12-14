import crypto from "node:crypto";
import { config } from "../config.js";
import { ApiError } from "../errors.js";

const sign = (payload) => crypto.createHmac("sha256", config.admin.secret).update(payload).digest("base64url");
// Hash both sides first so the comparison is constant-time and does not leak the length.
const hash = (v) => crypto.createHash("sha256").update(String(v)).digest();
const same = (a, b) => crypto.timingSafeEqual(hash(a), hash(b));

/** Password (and the username, when ADMIN_USERNAME is set) -> signed, expiring bearer token. */
export function login(password, username) {
  if (!config.admin.password) throw new ApiError(503, "Admin panel is disabled (set ADMIN_PASSWORD)", "ADMIN_DISABLED");
  const userOk = !config.admin.username || (typeof username === "string" && same(username, config.admin.username));
  const passOk = typeof password === "string" && same(password, config.admin.password);
  if (!userOk || !passOk) throw new ApiError(401, "Wrong username or password", "BAD_PASSWORD");
  const exp = String(Date.now() + config.admin.sessionHours * 3600 * 1000);
  return `${exp}.${sign(exp)}`;
}

export function requireAdmin(req, res, next) {
  if (!config.admin.password) return next(new ApiError(503, "Admin panel is disabled (set ADMIN_PASSWORD)", "ADMIN_DISABLED"));
  const [exp, sig] = (req.get("authorization") || "").replace(/^Bearer /i, "").split(".");
  if (!exp || !sig || !same(sig, sign(exp)) || !(Number(exp) > Date.now())) {
    return next(new ApiError(401, "Login required", "UNAUTHORIZED"));
  }
  return next();
}
