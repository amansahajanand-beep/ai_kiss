import mongoose from "mongoose";

// Ads rewarded to one device on one day. Unique (device_id, day): the daily limit is enforced atomically on it.
const schema = new mongoose.Schema({
  device_id: { type: String, required: true },
  day: { type: String, required: true }, // YYYY-MM-DD in REWARD_TZ
  count: { type: Number, default: 0 },
  expireAt: { type: Date, index: { expireAfterSeconds: 0 } }, // housekeeping
});
schema.index({ device_id: 1, day: 1 }, { unique: true });

export default mongoose.models.RewardDay || mongoose.model("RewardDay", schema);
