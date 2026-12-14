import mongoose from "mongoose";

const usageSchema = new mongoose.Schema(
  {
    device_id: { type: String, required: true, unique: true },
    tokens: { type: Number, required: true, min: 0 },
    welcome_tokens_granted: Number,
    welcome_granted_at: Date,
    last_used_at: Date,
    platform: { type: String, enum: ["android", "ios"] },
    app_version: String,
    // Quota (country / day-wise limits). Set once, the first time the quota system sees the device.
    country: { type: String, match: /^[A-Z]{2}$/ },
    first_seen_date: String, // YYYY-MM-DD in QUOTA_TZ: "day 1" of the onboarding schedule
    legacy: Boolean, // used the service before the quota system shipped: keeps the flat limit, no schedule
  },
  { timestamps: true }
);

export default mongoose.models.Usage || mongoose.model("Usage", usageSchema);
