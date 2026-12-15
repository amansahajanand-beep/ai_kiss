import fs from "node:fs";
import { Router } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import mongoose from "mongoose";
import { config } from "../config.js";
import { ApiError } from "../errors.js";
import { FEATURES, featureById, numInputs } from "../ailab/features.js";
import { detectImageType } from "../ailab/client.js";
import { allCategories, allTemplates, tplOut } from "../catalog.js";
import { savePreview, deletePreview, storageKind } from "../storage.js";
import Category from "../models/Category.js";
import Template from "../models/Template.js";
import { login, requireAdmin } from "./auth.js";
import quotaRoutes from "./quota.routes.js";

const router = Router();
const SLUG = /^[a-z0-9_]{2,40}$/;
const str = (v) => (typeof v === "string" ? v.trim() : "");
const bool = (v) => v === true || v === "true";

router.post("/login", rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false }),
  (req, res) => res.json({ token: login(req.body?.password, req.body?.username) }));

router.use(requireAdmin);
router.use((req, res, next) => {
  if (!config.mongoUri || mongoose.connection.readyState !== 1) {
    return next(new ApiError(503, "The admin panel needs MongoDB (MONGODB_URI)", "DB_REQUIRED"));
  }
  return next();
});

router.use(quotaRoutes); // country / day-wise limits, users, overview

router.get("/features", (req, res) => {
  res.json({
    storage: storageKind(),
    data: FEATURES.map((f) => ({ id: f.id, name: f.name, description: f.description, params: f.params, num_inputs: numInputs(f) })),
  });
});

// ---------- categories ----------
const categoryBody = (b, partial) => {
  const out = {};
  if (!partial || b.name !== undefined) { out.name = str(b.name); if (!out.name) throw new ApiError(400, "name is required"); }
  if (b.subTitle !== undefined) out.subTitle = str(b.subTitle);
  if (b.order !== undefined) out.order = Number(b.order) || 0;
  if (b.active !== undefined) out.active = bool(b.active);
  return out;
};

router.get("/categories", async (req, res) => res.json({ data: await allCategories() }));

router.post("/categories", async (req, res) => {
  const slug = str(req.body?.id);
  if (!SLUG.test(slug)) throw new ApiError(400, "id must be 2-40 chars of a-z, 0-9, _");
  if (await Category.exists({ slug })) throw new ApiError(409, "A category with this id exists");
  await Category.create({ slug, ...categoryBody(req.body || {}) });
  res.status(201).json({ success: true });
});

router.put("/categories/:id", async (req, res) => {
  const r = await Category.updateOne({ slug: req.params.id }, categoryBody(req.body || {}, true));
  if (!r.matchedCount) throw new ApiError(404, "Category not found");
  res.json({ success: true });
});

router.delete("/categories/:id", async (req, res) => {
  if (await Template.exists({ category: req.params.id })) throw new ApiError(409, "Move or delete the templates in this category first");
  const r = await Category.deleteOne({ slug: req.params.id });
  if (!r.deletedCount) throw new ApiError(404, "Category not found");
  res.json({ success: true });
});

// ---------- templates ----------
/** Validates the preset values (incl. the prompt fields) against what the chosen AILab API accepts. */
function checkOptions(feature, options) {
  if (options === undefined || options === null || options === "") return {};
  if (typeof options !== "object" || Array.isArray(options)) throw new ApiError(400, "options must be an object");
  const clean = {};
  for (const [key, raw] of Object.entries(options)) {
    const param = feature.params.find((p) => p.name === key);
    if (!param) throw new ApiError(400, `"${key}" is not an option of ${feature.name}`);
    if (raw === "" || raw === null || raw === undefined) continue; // empty = not preset, the app sends it
    const value = String(raw).trim();
    if (!value) continue;
    if (param.type === "select" && !param.options.includes(value)) {
      throw new ApiError(400, `${key} must be one of: ${param.options.join(", ")}`);
    }
    if (param.type === "number") {
      const n = Number(value);
      if (!Number.isFinite(n) || n < (param.min ?? -Infinity) || n > (param.max ?? Infinity)) throw new ApiError(400, `${key} is out of range`);
      clean[key] = n;
      continue;
    }
    if ((param.type === "text" || param.type === "textarea") && param.max && value.length > param.max) {
      throw new ApiError(400, `${key} is too long (max ${param.max} characters)`);
    }
    clean[key] = value;
  }
  return clean;
}

async function templateBody(b, partial, current) {
  const out = {};
  if (!partial || b.name !== undefined) { out.name = str(b.name); if (!out.name) throw new ApiError(400, "name is required"); }
  for (const k of ["tagline", "gender", "aspect_ratio"]) if (b[k] !== undefined) out[k] = str(b[k]);
  if (b.category !== undefined || !partial) {
    out.category = str(b.category);
    if (!(await Category.exists({ slug: out.category }))) throw new ApiError(400, "Unknown category");
  }
  const featureId = b.feature !== undefined || !partial ? str(b.feature) : current.feature;
  const feature = featureById(featureId);
  if (!feature) throw new ApiError(400, `feature must be one of: ${FEATURES.map((f) => f.id).join(", ")}`);
  if (b.feature !== undefined || !partial) out.feature = featureId;
  if (b.options !== undefined || b.feature !== undefined || !partial) out.options = checkOptions(feature, b.options);
  for (const k of ["order", "min_people"]) if (b[k] !== undefined && b[k] !== "") out[k] = Number(b[k]) || 0;
  if (b.active !== undefined) out.active = bool(b.active);
  if (b.is_paid !== undefined) out.is_paid = bool(b.is_paid);
  return out;
}

router.get("/templates", async (req, res) => res.json({ data: await allTemplates() }));

router.post("/templates", async (req, res) => {
  const slug = str(req.body?.id);
  if (!SLUG.test(slug)) throw new ApiError(400, "id must be 2-40 chars of a-z, 0-9, _");
  if (await Template.exists({ slug })) throw new ApiError(409, "A template with this id exists");
  const doc = await Template.create({ slug, ...(await templateBody(req.body || {}, false)) });
  res.status(201).json({ success: true, data: tplOut(doc.toObject()) });
});

router.put("/templates/:id", async (req, res) => {
  const current = await Template.findOne({ slug: req.params.id }).lean();
  if (!current) throw new ApiError(404, "Template not found");
  await Template.updateOne({ slug: req.params.id }, await templateBody(req.body || {}, true, current));
  res.json({ success: true });
});

router.delete("/templates/:id", async (req, res) => {
  const t = await Template.findOneAndDelete({ slug: req.params.id }).lean();
  if (!t) throw new ApiError(404, "Template not found");
  await deletePreview(t.preview_key);
  res.json({ success: true });
});

// ---------- preview image -> DigitalOcean Spaces (or public/templates without DO_SPACES_*) ----------
const EXT = { jpeg: "jpg", png: "png", webp: "webp" };
const MIME = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const previewUpload = multer({ dest: config.uploadsDir, limits: { fileSize: 3 * 1024 * 1024, files: 1 } }).single("image");

router.post("/templates/:id/preview", (req, res, next) => previewUpload(req, res, async (err) => {
  const file = req.file;
  try {
    if (err) throw err.code === "LIMIT_FILE_SIZE" ? new ApiError(413, "Preview is too large (max 3 MB)") : err;
    if (!file) throw new ApiError(400, 'Send the image as multipart field "image"');
    const type = detectImageType(file.path);
    if (!type) throw new ApiError(415, "Preview must be a JPEG, PNG or WebP image");
    const t = await Template.findOne({ slug: req.params.id });
    if (!t) throw new ApiError(404, "Template not found");

    const saved = await savePreview(t.slug, await fs.promises.readFile(file.path), EXT[type], MIME[type]);
    const oldKey = t.preview_key;
    t.preview_url = saved.url;
    t.preview_key = saved.key;
    await t.save();
    await deletePreview(oldKey);
    res.json({ success: true, preview_url: t.preview_url });
  } catch (e) {
    if (e.name && /S3|NoSuchBucket|Access|Forbidden|Credentials/i.test(e.name + e.message) && !e.status) {
      e = new ApiError(502, `Could not upload to DigitalOcean Spaces: ${e.message}`, "SPACES_ERROR");
    }
    next(e);
  } finally {
    if (file) fs.unlink(file.path, () => {});
  }
}));

export default router;
