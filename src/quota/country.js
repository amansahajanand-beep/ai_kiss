import geoip from "geoip-lite";

const HEADERS = ["cf-ipcountry", "cloudfront-viewer-country", "x-vercel-ip-country", "x-country-code"];
const valid = (v) => {
  const c = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z]{2}$/.test(c) && c !== "XX" && c !== "T1" ? c : null; // XX = unknown, T1 = Tor (Cloudflare)
};

/** Country of the caller, decided on the server: CDN header, then the IP (offline GeoIP), then body.country, else null. */
export function detectCountry(req) {
  for (const h of HEADERS) {
    const c = valid(req.get?.(h) ?? req.headers?.[h]);
    if (c) return c;
  }
  const ip = String(req.ip || req.socket?.remoteAddress || "").replace(/^::ffff:/i, "");
  if (ip) {
    const c = valid(geoip.lookup(ip)?.country);
    if (c) return c;
  }
  return valid(req.body?.country);
}
