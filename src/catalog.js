import fs from "node:fs";
import { config } from "./config.js";
import { featureById, numInputs } from "./ailab/features.js";
import Category from "./models/Category.js";
import Template from "./models/Template.js";

/**
 * Catalog source:
 *  - MongoDB configured -> categories/templates live in the database and are managed from /admin.
 *    On first start (empty database) they are seeded from data/ai_body_beauty_templates.json.
 *  - no MongoDB -> the JSON file is served read-only (the admin panel is off).
 */
const useDb = () => Boolean(config.mongoUri);

let jsonCache;
function fromJson() {
  if (jsonCache) return jsonCache;
  const json = JSON.parse(fs.readFileSync(config.seedFile, "utf8"));
  const categories = [];
  const templates = [];
  (json.categories || []).forEach((c, ci) => {
    categories.push({ id: c.id, name: c.name, subTitle: c.subTitle || "", order: ci, active: true });
    (c.templates || []).forEach((t, ti) => {
      if (!featureById(t.feature)) throw new Error(`Template "${t.id}" uses unknown feature "${t.feature}"`);
      templates.push({ ...t, category: c.id, options: t.options || {}, order: ti, active: true });
    });
  });
  return (jsonCache = { categories, templates });
}

const catOut = (c) => ({ id: c.slug, name: c.name, subTitle: c.subTitle || "", order: c.order ?? 0, active: c.active !== false });
export const tplOut = (t) => ({
  id: t.slug, name: t.name, tagline: t.tagline || "", category: t.category, feature: t.feature,
  options: t.options || {}, preview_url: t.preview_url || "",
  gender: t.gender || "all", min_people: t.min_people ?? 1, aspect_ratio: t.aspect_ratio || "9:16",
  order: t.order ?? 0, active: t.active !== false, is_paid: t.is_paid === true,
});

const byOrder = (a, b) => (a.order - b.order) || String(a.name).localeCompare(b.name);

/** Everything, including inactive ones (admin). */
export async function allCategories() {
  if (!useDb()) return fromJson().categories;
  return (await Category.find().lean()).map(catOut).sort(byOrder);
}
export async function allTemplates() {
  if (!useDb()) return fromJson().templates.map(tplOut);
  return (await Template.find().lean()).map(tplOut).sort(byOrder);
}

/** What the app sees: active only. */
export async function listCategories() {
  const [cats, tpls] = await Promise.all([allCategories(), allTemplates()]);
  return cats.filter((c) => c.active).map((c) => ({
    id: c.id, name: c.name, subTitle: c.subTitle,
    imageCount: tpls.filter((t) => t.active && t.category === c.id).length,
  }));
}
export async function listTemplates(category) {
  return (await allTemplates()).filter((t) => t.active && (!category || t.category === category));
}
export async function findTemplate(id) {
  return (await listTemplates()).find((t) => t.id === id) || null;
}

/** Public shape: no preset options; tells the app where to POST, how many photos and which fields it still sends. */
export function toDto(template, req) {
  const { options, active, order, ...rest } = template; // eslint-disable-line no-unused-vars
  const feature = featureById(template.feature);
  let preview = rest.preview_url || "";
  // Absolute URLs (DigitalOcean Spaces / CDN) are kept. Only the "https://YOUR-CDN/..." placeholder
  // and plain paths are pointed at CDN_BASE_URL or this server.
  if (!/^https?:\/\//i.test(preview) || /^https?:\/\/YOUR-CDN\//i.test(preview)) {
    const pathOnly = preview.replace(/^https?:\/\/[^/]+/i, "");
    const base = config.cdnBase || (req ? `${(req.get("x-forwarded-proto") || req.protocol).split(",")[0]}://${req.get("host")}` : "");
    preview = pathOnly ? `${base}${pathOnly}` : preview;
  }
  const fields = (feature?.params || []).filter((p) => !(p.name in (options || {}))).map((p) => p.name);
  return {
    ...rest,
    cost_coins: config.pricing.imageTokens, // one image price for every template (IMAGE_TOKEN_COST)
    preview_url: preview,
    endpoint: `/api/templates/${template.id}/generate`,
    num_inputs: feature ? numInputs(feature) : 1,
    fields, // extra form fields the app must still send (anything preset in the admin is not listed)
  };
}

/** First start with an empty database: load the JSON file. Never overwrites existing data. */
export async function seedCatalog() {
  if (!useDb()) { fromJson(); return; }
  if ((await Category.estimatedDocumentCount()) > 0 || (await Template.estimatedDocumentCount()) > 0) return;
  const { categories, templates } = fromJson();
  await Category.insertMany(categories.map((c) => ({ slug: c.id, name: c.name, subTitle: c.subTitle, order: c.order })));
  await Template.insertMany(templates.map((t) => ({
    slug: t.id, name: t.name, tagline: t.tagline, category: t.category, feature: t.feature, options: t.options,
    preview_url: (t.preview_url || "").replace(/^https?:\/\/[^/]+/i, ""), gender: t.gender, // placeholder host dropped
    min_people: t.min_people, aspect_ratio: t.aspect_ratio, order: t.order, is_paid: t.is_paid === true,
  })));
  console.log(`Catalog seeded from ${config.seedFile}: ${categories.length} categories, ${templates.length} templates`);
}
