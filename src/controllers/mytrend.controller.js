import fs from "node:fs";
import multer from "multer";
import { config } from "../config.js";
import { ApiError } from "../errors.js";
import { detectImageType } from "../ailab/client.js";
import { removeUploads } from "../middlewares/upload.js";
import * as mytrend from "../mytrend/client.js";

const FIELDS = ["image", "image_2"];
const MAX_MB = 10;

const uploader = multer({
  dest: config.uploadsDir,
  limits: { fileSize: MAX_MB * 1024 * 1024, files: FIELDS.length },
}).fields(FIELDS.map((name) => ({ name, maxCount: 1 })));

export const upload = (req, res, next) => {
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  uploader(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return next(new ApiError(413, `Image is too large (max ${MAX_MB} MB)`));
    if (err instanceof multer.MulterError) return next(new ApiError(400, `Unexpected file field "${err.field}"`));
    return next(err);
  });
};

const isTrue = (v) => /^(true|1|yes)$/i.test(String(v ?? "").trim());

function fail(res, error) {
  const status = error.status || 500;
  if (status === 500) console.error("[mytrend]", error);
  res.status(status).json({ success: false, error: status === 500 ? "Internal server error" : error.message });
}

export async function listTemplates(req, res) {
  try {
    res.json({ success: true, templates: await mytrend.listTemplates() });
  } catch (error) {
    fail(res, error);
  }
}

export async function generate(req, res) {
  try {
    const files = [];
    for (const field of FIELDS) {
      const file = req.files?.[field]?.[0];
      if (!file) {
        if (field === "image") throw new ApiError(400, 'Image is required (multipart field "image")', "IMAGE_REQUIRED");
        continue;
      }
      if (!detectImageType(file.path)) throw new ApiError(415, `"${field}": unsupported image format. Allowed: jpeg, png, webp`);
      files.push({ field, path: file.path, filename: file.originalname, mimetype: file.mimetype });
    }

    const body = req.body || {};
    const second = files.some((f) => f.field === "image_2");
    // Consent flags are required for every person in the photos.
    if (!isTrue(body.age_confirmed) || !isTrue(body.rights_confirmed)) {
      throw new ApiError(400, "age_confirmed and rights_confirmed must be true", "CONSENT_REQUIRED");
    }
    if (second && (!isTrue(body.age_confirmed_2) || !isTrue(body.rights_confirmed_2))) {
      throw new ApiError(400, "age_confirmed_2 and rights_confirmed_2 must be true", "CONSENT_REQUIRED");
    }

    const fields = {
      age_confirmed: true,
      rights_confirmed: true,
      ...(second ? { age_confirmed_2: true, rights_confirmed_2: true } : {}),
      template_id: typeof body.template_id === "string" && body.template_id.trim() ? body.template_id.trim() : undefined,
    };

    const data = await mytrend.startGeneration(files, fields);
    if (!data?.task_id) throw new ApiError(502, "MyTrend did not return a task_id");
    res.json({ success: true, task_id: data.task_id });
  } catch (error) {
    fail(res, error);
  } finally {
    removeUploads(req);
  }
}

export async function status(req, res) {
  try {
    res.json({ success: true, ...(await mytrend.getStatus(req.params.taskId)) });
  } catch (error) {
    fail(res, error);
  }
}
