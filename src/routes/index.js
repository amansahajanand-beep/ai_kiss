import { Router } from "express";
import { FEATURES } from "../ailab/features.js";
import { uploadFor } from "../middlewares/upload.js";
import { spendTokens } from "../middlewares/spendTokens.js";
import { mockAi, mockAiFree } from "../middlewares/mockAi.js";
import { generate } from "../controllers/generate.controller.js";
import * as catalog from "../controllers/catalog.controller.js";
import * as mytrend from "../controllers/mytrend.controller.js";
import { registerDevice } from "../controllers/device.controller.js";

const router = Router();

// Catalog
router.get("/categories", catalog.listCategories);
router.get("/categories/:id", catalog.getCategory);
router.get("/images", catalog.listImages);
router.get("/images/:id", catalog.getImage);

// Tokens
router.post("/register-device", registerDevice);
router.post("/check-free-limit", registerDevice); // alias, same as the hair API

// MyTrend partner API (kissing videos): the partner key stays on the server.
router.get("/mytrend/templates", mytrend.listTemplates);
router.post("/mytrend/generate", mytrend.upload, mytrend.generate);
router.get("/mytrend/generate/:taskId", mytrend.status);

// Generation: one POST route per AILab feature (multipart/form-data).
// upload -> mockAiFree -> spendTokens -> mockAi -> AILab
for (const feature of FEATURES) {
  router.post(feature.route, uploadFor(feature), mockAiFree, spendTokens(feature), mockAi, generate(feature));
}

export default router;
