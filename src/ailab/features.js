import { ApiError } from "../errors.js";

const text = (value) => (typeof value === "string" ? value.trim() : "");

const oneOf = (raw, name, allowed, fallback, parse = (v) => v) => {
  const value = text(raw);
  if (value === "") return fallback;
  const parsed = parse(value);
  if (!allowed.includes(parsed)) throw new ApiError(400, `${name} must be one of: ${allowed.join(", ")}`);
  return parsed;
};

const bool = (raw, name, fallback) => {
  const value = text(raw).toLowerCase();
  if (value === "") return fallback;
  if (["true", "1", "yes"].includes(value)) return true;
  if (["false", "0", "no"].includes(value)) return false;
  throw new ApiError(400, `${name} must be true or false`);
};

const photo = (maxMB, formats = ["jpeg", "png"]) => ({ maxMB, formats });

/**
 * One entry per AILab feature. `id` is the template id in data/*.json.
 *  files   - multipart fields the client sends. `upstream` is the AILab field name.
 *  options - validates the extra form fields and returns what is forwarded to AILab.
 *  tokenEnv - env var overriding the token price (default: the catalog's cost_coins).
 *  maxCount - (files) how many photos the field accepts (default 1).
 * All AILab endpoints here are asynchronous (task_id + polling); a direct result is handled too.
 */
export const FEATURES = [
  {
    id: "butt_enhancement",
    route: "/butt-enhancement",
    providerPath: "/api/portrait/editing/ai-butt-enhancement",
    tokenEnv: "TOKEN_COST_BUTT_ENHANCEMENT",
    files: [{ field: "image", upstream: "image", required: true, ...photo(5) }],
    options: () => ({}),
  },
  {
    id: "try_on_clothes_pro",
    route: "/try-on-clothes-pro",
    providerPath: "/api/portrait/editing/try-on-clothes-pro",
    tokenEnv: "TOKEN_COST_TRY_ON_CLOTHES_PRO",
    files: [
      { field: "person_image", upstream: "person_image", required: true, ...photo(5) },
      { field: "top_garment", upstream: "top_garment", required: true, ...photo(5) },
      // Optional: leave out for a dress, otherwise the lower garment is generated.
      { field: "bottom_garment", upstream: "bottom_garment", required: false, ...photo(5) },
    ],
    options: (body) => ({
      task_type: "async",
      resolution: oneOf(body.resolution, "resolution", [-1, 1024, 1280], undefined, Number),
      restore_face: bool(body.restore_face, "restore_face", undefined),
    }),
  },
  {
    id: "breast_expansion",
    route: "/breast-expansion",
    providerPath: "/api/portrait/editing/ai-big-tits",
    tokenEnv: "TOKEN_COST_BREAST_EXPANSION",
    // Clients send "image" like everywhere else; AILab calls the field person_image.
    files: [{ field: "image", upstream: "person_image", required: true, ...photo(3) }],
    options: () => ({ task_type: "async" }),
  },
  {
    id: "lip_bite_expressions",
    route: "/lip-bite-expressions",
    providerPath: "/api/portrait/effects/ai-lip-bite-expressions",
    tokenEnv: "TOKEN_COST_LIP_BITE_EXPRESSIONS",
    files: [{ field: "image", upstream: "image", required: true, ...photo(10, ["jpeg", "png", "webp"]) }],
    options: (body) => ({
      grid_count: oneOf(body.grid_count, "grid_count", [1, 4, 6, 9], undefined, Number),
      aspect_ratio: oneOf(body.aspect_ratio, "aspect_ratio", ["auto", "1:1", "3:4", "4:3", "9:16", "16:9"], undefined),
    }),
  },
  {
    id: "red_lip_gloss",
    route: "/red-lip-gloss",
    providerPath: "/api/portrait/effects/ai-red-lip-gloss",
    tokenEnv: "TOKEN_COST_RED_LIP_GLOSS",
    files: [{ field: "image", upstream: "image", required: true, ...photo(5) }],
    options: () => ({}),
  },
  {
    id: "waist_slimming",
    route: "/waist-slimming",
    providerPath: "/api/portrait/editing/ai-waist-slimming",
    tokenEnv: "TOKEN_COST_WAIST_SLIMMING",
    files: [{ field: "image", upstream: "image", required: true, ...photo(5) }],
    options: () => ({}),
  },
  {
    // AI Photography (prime): 1-2 photos restyled as a photoshoot; the style is free English text.
    id: "ai_photography_prime",
    route: "/ai-photography-prime",
    providerPath: "/api/image/effects/ai-photography-prime",
    tokenEnv: "TOKEN_COST_AI_PHOTOGRAPHY_PRIME",
    // AILab: image x1-2, JPEG/JPG/PNG, <= 5 MB, < 4096x4096
    files: [{ field: "image", upstream: "image", required: true, maxCount: 2, ...photo(5) }],
    options: (body) => {
      const need = (name, max) => {
        const value = text(body[name]);
        if (!value) throw new ApiError(400, `${name} is required`);
        return value.slice(0, max); // AILab truncates too; do it here so nothing is silently ignored
      };
      return { style_title: need("style_title", 500), style_desc: need("style_desc", 1000) };
    },
  },
];
