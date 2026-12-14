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
 *  name/description/params - shown in the admin dashboard. params = the fields a template may preset
 *            (select/number/text/textarea); "text" and "textarea" are prompts. Not preset = the app sends them.
 * Templates (name, category, price, preset prompt, preview image) live in the database, see /admin.
 *  maxCount - (files) how many photos the field accepts (default 1).
 * All AILab endpoints here are asynchronous (task_id + polling); a direct result is handled too.
 */
export const FEATURES = [
  {
    id: "butt_enhancement",
    name: "AI Butt Enhancement",
    description: "Enhances the butt area of a body photo.",
    // Form fields the admin can preset for a template (shown only for the APIs that take them).
    params: [],
    route: "/butt-enhancement",
    providerPath: "/api/portrait/editing/ai-butt-enhancement",
    files: [{ field: "image", upstream: "image", required: true, ...photo(5) }],
    options: () => ({}),
  },
  {
    id: "try_on_clothes_pro",
    name: "Try on Clothes Pro",
    description: "Puts a top (and optional bottom) garment on the person.",
    // Form fields the admin can preset for a template (shown only for the APIs that take them).
    params: [
      { name: "resolution", label: "Resolution", type: "select", options: ["-1", "1024", "1280"], hint: "-1 = original" },
      { name: "restore_face", label: "Restore face", type: "select", options: ["true", "false"] },
    ],
    route: "/try-on-clothes-pro",
    providerPath: "/api/portrait/editing/try-on-clothes-pro",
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
    name: "AI Breast Expansion",
    description: "Enlarges the chest area of a body photo.",
    // Form fields the admin can preset for a template (shown only for the APIs that take them).
    params: [],
    route: "/breast-expansion",
    providerPath: "/api/portrait/editing/ai-big-tits",
    // Clients send "image" like everywhere else; AILab calls the field person_image.
    files: [{ field: "image", upstream: "person_image", required: true, ...photo(3) }],
    options: () => ({ task_type: "async" }),
  },
  {
    id: "lip_bite_expressions",
    name: "AI Lip Bite Expressions",
    description: "Lip-bite expression grid from a face photo.",
    // Form fields the admin can preset for a template (shown only for the APIs that take them).
    params: [
      { name: "grid_count", label: "Grid count", type: "select", options: ["1", "4", "6", "9"] },
      { name: "aspect_ratio", label: "Aspect ratio", type: "select", options: ["auto", "1:1", "3:4", "4:3", "9:16", "16:9"] },
    ],
    route: "/lip-bite-expressions",
    providerPath: "/api/portrait/effects/ai-lip-bite-expressions",
    files: [{ field: "image", upstream: "image", required: true, ...photo(10, ["jpeg", "png", "webp"]) }],
    options: (body) => ({
      grid_count: oneOf(body.grid_count, "grid_count", [1, 4, 6, 9], undefined, Number),
      aspect_ratio: oneOf(body.aspect_ratio, "aspect_ratio", ["auto", "1:1", "3:4", "4:3", "9:16", "16:9"], undefined),
    }),
  },
  {
    id: "red_lip_gloss",
    name: "AI Red Lip Gloss",
    description: "Adds red lip gloss to a face photo.",
    // Form fields the admin can preset for a template (shown only for the APIs that take them).
    params: [],
    route: "/red-lip-gloss",
    providerPath: "/api/portrait/effects/ai-red-lip-gloss",
    files: [{ field: "image", upstream: "image", required: true, ...photo(5) }],
    options: () => ({}),
  },
  {
    id: "waist_slimming",
    name: "AI Waist Slimming",
    description: "Slims the waist in a body photo.",
    // Form fields the admin can preset for a template (shown only for the APIs that take them).
    params: [],
    route: "/waist-slimming",
    providerPath: "/api/portrait/editing/ai-waist-slimming",
    files: [{ field: "image", upstream: "image", required: true, ...photo(5) }],
    options: () => ({}),
  },
  {
    // AI Photography (prime): 1-2 photos restyled as a photoshoot; the style is free English text.
    id: "ai_photography_prime",
    name: "AI Photography (prompt)",
    description: "Restyles 1-2 photos as a photoshoot. Driven by a style prompt: set it per template, or leave it empty so the user types it in the app.",
    // Form fields the admin can preset for a template (shown only for the APIs that take them).
    params: [
      { name: "style_title", label: "Style title (prompt, English)", type: "text", max: 500 },
      { name: "style_desc", label: "Style description (prompt, English)", type: "textarea", max: 1000 },
    ],
    route: "/ai-photography-prime",
    providerPath: "/api/image/effects/ai-photography-prime",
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

export const featureById = (id) => FEATURES.find((f) => f.id === id);
/** Photos the app has to collect for this feature. */
export const numInputs = (f) => f.files.reduce((n, x) => n + (x.maxCount || 1), 0);
