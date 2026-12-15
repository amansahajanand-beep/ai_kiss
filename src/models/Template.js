import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    slug: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    tagline: { type: String, default: "" },
    category: { type: String, required: true, index: true }, // Category.slug
    feature: { type: String, required: true }, // id of an AILab feature in src/ailab/features.js
    options: { type: mongoose.Schema.Types.Mixed, default: {} }, // preset form fields / prompt sent to AILab
    preview_url: { type: String, default: "" }, // https URL (Spaces/CDN) or /templates/<file> when stored locally
    preview_key: { type: String, default: "" }, // storage key, to delete the file
    gender: { type: String, default: "all" },
    min_people: { type: Number, default: 1 },
    aspect_ratio: { type: String, default: "9:16" },
    order: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
    is_paid: { type: Boolean, default: false }, // paid content: listed under "paid" in GET /api/images
  },
  { timestamps: true, minimize: false }
);

export default mongoose.models.Template || mongoose.model("Template", schema);
