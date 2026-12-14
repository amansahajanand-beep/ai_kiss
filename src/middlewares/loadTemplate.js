import { findTemplate } from "../catalog.js";
import { featureById } from "../ailab/features.js";
import { ApiError } from "../errors.js";

const attach = async (req, id) => {
  const template = await findTemplate(id);
  const feature = template && featureById(template.feature);
  if (!feature) throw new ApiError(404, "Template not found", "TEMPLATE_NOT_FOUND");
  req.template = template;
  req.feature = feature;
};

/** /templates/:id/generate -> req.template + req.feature. Hidden or unknown templates are 404. */
export const loadTemplate = async (req, res, next) => {
  try { await attach(req, req.params.id); next(); } catch (e) { next(e); }
};

/** Older per-feature routes (/api/waist-slimming ...): use the template whose id equals the feature id. */
export const loadFeatureTemplate = (feature) => async (req, res, next) => {
  try { await attach(req, feature.id); next(); } catch (e) { next(e); }
};
