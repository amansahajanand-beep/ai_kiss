import mongoose from "mongoose";

// Small key/value store for admin-editable settings (e.g. the "other countries" daily limit).
const schema = new mongoose.Schema({ key: { type: String, required: true, unique: true }, value: mongoose.Schema.Types.Mixed }, { timestamps: true });

export default mongoose.models.AppSetting || mongoose.model("AppSetting", schema);
