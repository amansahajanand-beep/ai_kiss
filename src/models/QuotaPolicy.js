import mongoose from "mongoose";

const limit = (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 1000); // null = unlimited

// One rule per country (ISO alpha-2) plus the special "DEFAULT" rule for all other countries.
const schema = new mongoose.Schema(
  {
    country: { type: String, required: true, unique: true, match: /^([A-Z]{2}|DEFAULT)$/ },
    enabled: { type: Boolean, default: true },
    // Day 1..N limits for a NEW user. Each: whole number 0..1000, or null = unlimited.
    day_limits: {
      type: [{ type: Number, default: null }],
      validate: [{ validator: (a) => Array.isArray(a) && a.length >= 1 && a.length <= 90, message: "1 to 90 days" },
        { validator: (a) => a.every(limit), message: "each day must be a whole number 0-1000 or null (unlimited)" }],
    },
    // After the last day: a number, null = unlimited. Unset (older rules) = the last day's value keeps applying.
    after_limit: { type: Number, default: undefined, validate: [limit, "after_limit must be a whole number 0-1000 or null"] },
    updated_by: String,
  },
  { timestamps: true, minimize: false }
);

export default mongoose.models.QuotaPolicy || mongoose.model("QuotaPolicy", schema);
