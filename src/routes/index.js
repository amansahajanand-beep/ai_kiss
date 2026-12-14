import { Router } from "express";
import { FEATURES } from "../ailab/features.js";
import { uploadForRequest } from "../middlewares/upload.js";
import { loadTemplate, loadFeatureTemplate } from "../middlewares/loadTemplate.js";
import { reserveQuota } from "../middlewares/reserveQuota.js";
import { spendTokens, priceAs } from "../middlewares/spendTokens.js";
import { mockAi, mockAiFree } from "../middlewares/mockAi.js";
import { generate } from "../controllers/generate.controller.js";
import * as catalog from "../controllers/catalog.controller.js";
import * as mytrend from "../controllers/mytrend.controller.js";
import * as rewards from "../controllers/rewards.controller.js";
import { registerDevice, quotaStatus } from "../controllers/device.controller.js";

import { config } from "../config.js";

const router = Router();

// Catalog
router.get("/categories", catalog.listCategories);
router.get("/categories/:id", catalog.getCategory);
router.get("/images", catalog.listImages);
router.get("/images/:id", catalog.getImage);

// Tokens
router.post("/register-device", registerDevice);
router.get("/quota/status", quotaStatus); // read-only: never consumes quota
router.post("/check-free-limit", registerDevice); // alias, same as the hair API

// Rewarded video ads: 10 tokens per ad, 25 ads per device per day (see src/rewards.js)
router.get("/rewards/status", rewards.getStatus);
router.get("/rewards/admob-ssv", rewards.admobSsv); // called by Google, signature verified
router.post("/rewards/claim", rewards.clientClaim); // REWARD_MODE=client (default)

// MyTrend partner API (kissing videos): the partner key stays on the server.
router.get("/mytrend/templates", mytrend.listTemplates);
// Video: VIDEO_TOKEN_COST (60) tokens, refunded if the generation cannot be started.
router.post("/mytrend/generate", mytrend.upload, priceAs(() => config.pricing.videoTokens), reserveQuota, spendTokens, mytrend.generate);
router.get("/mytrend/generate/:taskId", mytrend.status);

// Generation (multipart/form-data): the template decides the AILab API, preset prompt and price.
// loadTemplate -> upload -> mockAiFree -> spendTokens -> mockAi -> AILab
router.post("/templates/:id/generate", loadTemplate, uploadForRequest, mockAiFree, reserveQuota, spendTokens, mockAi, generate);

// Older per-feature routes, kept so existing apps keep working (/api/waist-slimming ...).
for (const feature of FEATURES) {
  router.post(feature.route, loadFeatureTemplate(feature), uploadForRequest, mockAiFree, reserveQuota, spendTokens, mockAi, generate);
}

export default router;
