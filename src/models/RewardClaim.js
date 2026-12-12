import mongoose from "mongoose";

// One row per rewarded ad. The unique transaction_id makes the AdMob callback idempotent (retries/replays).
const schema = new mongoose.Schema(
  {
    transaction_id: { type: String, required: true, unique: true },
    device_id: { type: String, required: true, index: true },
    day: String,
    tokens: Number,
    source: String, // admob_ssv | client
    createdAt: { type: Date, default: Date.now, index: { expireAfterSeconds: 60 * 60 * 24 * 60 } },
  },
  { versionKey: false }
);

export default mongoose.models.RewardClaim || mongoose.model("RewardClaim", schema);
