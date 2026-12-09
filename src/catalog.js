import fs from "node:fs";
import { config } from "./config.js";
import { FEATURES } from "./ailab/features.js";

/**
 * The catalog (categories + templates) is read from the JSON file once at startup;
 * there is nothing to seed, and no database is involved.
 */
let cache;

function load() {
  const json = JSON.parse(fs.readFileSync(config.seedFile, "utf8"));
  const templates = [];
  const categories = (json.categories || []).map((c) => {
    for (const t of c.templates || []) templates.push({ ...t, category: c.id });
    return { id: c.id, name: c.name, subTitle: c.subTitle, imageCount: (c.templates || []).length };
  });

  // The JSON and the code must describe the same features, otherwise fail loudly at boot.
  const known = new Set(FEATURES.map((f) => f.id));
  const listed = new Set(templates.map((t) => t.id));
  for (const id of known) if (!listed.has(id)) throw new Error(`Feature "${id}" is missing from ${config.seedFile}`);
  for (const id of listed) if (!known.has(id)) throw new Error(`Template "${id}" has no feature implementation`);

  return { categories, templates };
}

export const catalog = () => (cache ??= load());

/** Only preview_url is rewritten (placeholder host -> CDN_BASE_URL or this server). */
export function toDto(template, req) {
  const { provider_path, ...rest } = template; // internal detail, not for clients
  let preview = rest.preview_url || "";
  const pathOnly = preview.replace(/^https?:\/\/[^/]+/i, "");
  const base = config.cdnBase || (req ? `${(req.get("x-forwarded-proto") || req.protocol).split(",")[0]}://${req.get("host")}` : "");
  return { ...rest, preview_url: pathOnly ? `${base}${pathOnly}` : preview };
}
