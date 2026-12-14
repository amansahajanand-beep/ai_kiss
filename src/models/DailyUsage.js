import mongoose from "mongoose";

// Generations reserved by one device on one day. The unique (device_id, date) index is what makes the daily limit race-safe.
const schema = new mongoose.Schema({
  device_id: { type: String, required: true },
  date: { type: String, required: true }, // YYYY-MM-DD in QUOTA_TZ
  count: { type: Number, default: 0 },
  expireAt: { type: Date, index: { expireAfterSeconds: 0 } }, // ~35 days
});
schema.index({ device_id: 1, date: 1 }, { unique: true });
schema.index({ date: 1 });

export default mongoose.models.DailyUsage || mongoose.model("DailyUsage", schema);
