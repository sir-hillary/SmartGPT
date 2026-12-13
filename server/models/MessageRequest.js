import mongoose from "mongoose";

// Durable record of a single message/image request that was sent with an
// idempotency key. It is the recovery anchor for Stage 4: because the
// deployed MongoDB topology is a standalone node (no replica set), credits
// cannot be deducted and messages persisted inside one multi-document
// transaction. Instead this record tracks the request lifecycle so a retry
// with the same key can safely replay, resume, or recover the earlier
// attempt instead of charging twice.
//
// State machine (MVP):
//   pending        -> claimed (or re-claimed from failed), not yet finished
//   reply_ready    -> provider reply + both message subdocuments are stored
//                     on this record, but the pair may not be in the chat yet;
//                     a same-key retry resumes persistence instead of
//                     re-calling the provider or pushing a duplicate pair
//   completed      -> messages persisted and credits deducted; reply stored
//                     for exact replay on a duplicate submission
//   failed         -> provider/persistence failed and the reservation was
//                     refunded (or never taken); the same key may be retried
//   refund_pending -> the reservation was taken but the compensating refund
//                     could not be completed yet; a retry claims the record
//                     (see recovering) and finishes the refund first
//   recovering     -> a single retry/sweeper is reconciling this record;
//                     claimed by compare-and-set so concurrent retries
//                     cannot both refund
const messageRequestSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    // Only present when the client supplied an idempotency key. The sparse
    // unique index below enforces one record per (user, key) while allowing
    // any number of records without a key.
    idempotencyKey: { type: String },
    chatId: { type: String, required: true },
    kind: { type: String, enum: ["text", "image"], required: true },
    // Hash of kind|chatId|prompt|isPublished. Reusing a key with a different
    // fingerprint is a client error (409), never a silent replay.
    fingerprint: { type: String, required: true },
    cost: { type: Number, required: true },
    status: {
      type: String,
      enum: ["pending", "reply_ready", "completed", "failed", "refund_pending", "recovering"],
      default: "pending",
      index: true,
    },
    // Deterministic ids for the user/assistant message pair, generated once
    // per request (stable across retries) so a retry can detect whether the
    // pair already reached the chat instead of pushing a duplicate.
    userMessageId: { type: mongoose.Schema.Types.ObjectId },
    assistantMessageId: { type: mongoose.Schema.Types.ObjectId },
    // The assistant reply exactly as persisted, stored at reply_ready and on
    // completion so a duplicate submission can be answered without calling
    // the provider or deducting credits again.
    reply: { type: mongoose.Schema.Types.Mixed },
    // The user subdocument stored alongside reply at reply_ready.
    userMessage: { type: mongoose.Schema.Types.Mixed },
    charged: { type: Boolean, default: false },
    refunded: { type: Boolean, default: false },
    // Outcome of the (single) compensating refund for this attempt.
    // 'attempting' is persisted BEFORE the refund $inc is issued, so after
    // an ambiguous error or crash the record shows a refund may be in
    // flight: recovery must never issue another $inc from 'attempting' or
    // 'unknown'. Only 'none' (never attempted) and 'not_applied' (provably
    // never sent — see services/creditService.js) may be re-attempted.
    refundOutcome: {
      type: String,
      enum: ["none", "attempting", "applied", "not_applied", "unknown"],
      default: "none",
    },
    refundAttemptedAt: { type: Date },
    attempts: { type: Number, default: 1 },
    failureReason: { type: String },
  },
  { timestamps: true }
);

messageRequestSchema.index(
  { userId: 1, idempotencyKey: 1 },
  { unique: true, sparse: true }
);

const MessageRequest = mongoose.model("MessageRequest", messageRequestSchema);

export default MessageRequest;
