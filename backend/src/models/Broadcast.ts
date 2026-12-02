import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/** An SMS message the admin sent to customers, with delivery progress. */
const broadcastSchema = new Schema(
  {
    message: { type: String, required: true, trim: true },
    audience: { type: String, enum: ["all", "vip", "recent"], default: "all" },
    status: { type: String, enum: ["sending", "done"], default: "sending", index: true },
    total: { type: Number, default: 0 },
    sent: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    skippedNigeria: { type: Number, default: 0 },
    createdBy: { type: String, trim: true, default: "" },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export type BroadcastDoc = InferSchemaType<typeof broadcastSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const Broadcast: Model<BroadcastDoc> =
  mongoose.models.Broadcast ?? mongoose.model<BroadcastDoc>("Broadcast", broadcastSchema);
