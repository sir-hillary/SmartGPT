import axios from 'axios'
import crypto from 'node:crypto'
import mongoose from 'mongoose'
import Chat from "../models/Chat.js";
import MessageRequest from "../models/MessageRequest.js";
import imagekit from '../configs/imageKit.js';
import openai from '../configs/openai.js';
import { refundCreditsWithOutcome, reserveCredits } from '../services/creditService.js';

// MVP credit + messaging flow (standalone MongoDB, no transactions):
//   1. Atomically reserve credits BEFORE calling the provider. The
//      conditional decrement either fully deducts or fully refuses, so
//      concurrent requests can never overdraw the balance.
//   2. Call the provider. On failure the reservation is refunded exactly
//      once (single attempt — a thrown Mongo error is ambiguous and is
//      never blindly retried) and marked failed / refund_pending.
//   3. Store the reply and both deterministic message subdocuments on the
//      idempotency record (reply_ready), then persist the pair with one
//      conditional atomic $push. A same-key retry resumes from
//      reply_ready / the chat contents instead of pushing a duplicate.
//   4. Mark completed, then report success.
//
// Idempotency (optional, backward compatible): a client may send an
// `Idempotency-Key` header or a `clientRequestId` / `idempotencyKey` body
// field. Retrying the same key with the same payload replays the stored
// reply without a second provider call, message pair, or charge. Reusing a
// key with a different payload, or while the first attempt is still
// processing, returns 409. Requests without a key behave as before, except
// that a failed compensating refund then has no record to recover from
// (logged loudly; see limitations in services/creditService.js).
//
// Known crash windows (documented MVP limitations): a process crash
// between the atomic reservation and the charged-mark, or between an
// ambiguous MongoDB write and its response, can still strand a charge or
// lose a reply. Recovery via same-key retry covers the refund_pending /
// reply_ready / stale-pending states; it is not exactly-once recovery.

const insufficientCredits = (res) =>
  res.json({
    success: false,
    message: "You don't have enough credits to use this feature.",
  });

const isValidChatId = (chatId) =>
  typeof chatId === "string" && mongoose.Types.ObjectId.isValid(chatId);

const isValidPrompt = (prompt) =>
  typeof prompt === "string" && prompt.trim().length > 0;

const findOwnedChat = (chatId, userId) =>
  Chat.findOne({ userId: String(userId), _id: chatId });

const chatNotFound = (res) =>
  res.status(404).json({ success: false, message: "Chat not found" });

const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
const STALE_PENDING_MS = 10 * 60 * 1000;

const extractIdempotencyKey = (req) => {
  const headerKey = req.headers?.["idempotency-key"];
  const raw =
    headerKey ??
    req.body?.clientRequestId ??
    req.body?.idempotencyKey ??
    null;
  if (raw === null) {
    return { key: null, invalid: false };
  }
  if (
    typeof raw !== "string" ||
    raw.trim() === "" ||
    raw.trim().length > MAX_IDEMPOTENCY_KEY_LENGTH
  ) {
    return { key: null, invalid: true };
  }
  return { key: raw.trim(), invalid: false };
};

const fingerprintFor = (kind, chatId, prompt, isPublished) =>
  crypto
    .createHash("sha256")
    .update(`${kind}|${chatId}|${prompt}|${kind === "image" ? Boolean(isPublished) : ""}`)
    .digest("hex");

// Gemini via its OpenAI-compatible endpoint (configs/openai.js). Note:
// gemini-2.0-flash was retired upstream — it returns 404 and is absent
// from the models list for this API key; gemini-2.5-flash is verified
// working with the same key, endpoint, and payload shape.
const TEXT_MODEL = "gemini-2.5-flash";

// Log a provider failure without ever leaking the API key, auth material,
// or user prompt content. The client still receives the generic contract
// message ("AI provider failed"); this log is the diagnostic record.
const logTextProviderFailure = (error, phase) => {
  const apiKey = process.env.GEMINI_API_KEY || "";
  let safeMessage = String(error?.message || error || "unknown error");
  if (apiKey) safeMessage = safeMessage.split(apiKey).join("[redacted]");
  safeMessage = safeMessage
    .replace(/AIza[^\s"']+/g, "[redacted]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .slice(0, 500);
  console.error(
    `[text-provider] provider=gemini-compat model=${TEXT_MODEL} phase=${phase} ` +
    `status=${error?.status ?? "n/a"} code=${error?.code ?? "n/a"} type=${error?.type ?? "n/a"} ` +
    `errorName=${error?.name ?? "Error"} message=${JSON.stringify(safeMessage)}`
  );
};

class ProviderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const conflict = (res, message) =>
  res.status(409).json({ success: false, message });

// Compare-and-set a MessageRequest status transition and CHECK the result.
// `record` is a Mongoose document; its local status is kept in sync.
// Returns true only when this call performed the transition.
const transitionRecord = async (record, fromStatus, set) => {
  if (!record) return false;
  try {
    const updated = await MessageRequest.findOneAndUpdate(
      { _id: record._id, status: fromStatus },
      { $set: set },
      { new: true }
    );
    if (!updated) return false;
    record.status = updated.status;
    return true;
  } catch (error) {
    console.error(`Failed to transition message request ${record._id} from ${fromStatus}:`, error.message);
    return false;
  }
};

const processMessage = async ({ req, res, kind, cost, chatId, prompt, isPublished, produceReply }) => {
  const userId = req.user._id;
  const { key, invalid } = extractIdempotencyKey(req);

  if (invalid) {
    return res
      .status(400)
      .json({ success: false, message: "Invalid idempotency key" });
  }

  const chat = await findOwnedChat(chatId, userId);
  if (!chat) {
    return chatNotFound(res);
  }

  const fingerprint = fingerprintFor(kind, chatId, prompt, isPublished);
  const newObjectId = () => new mongoose.Types.ObjectId();
  let userMessageId = newObjectId();
  let assistantMessageId = newObjectId();

  // Presence of the deterministic pair in the chat (fresh read).
  const pairPresence = async () => {
    const doc = await Chat.findById(chatId).select("messages");
    if (!doc) return { chatMissing: true, userPresent: false, assistantPresent: false };
    const ids = new Set((doc.messages || []).map((m) => String(m._id)));
    return {
      chatMissing: false,
      userPresent: ids.has(String(userMessageId)),
      assistantPresent: ids.has(String(assistantMessageId)),
    };
  };

  // Conditional atomic push of both subdocuments: matches only when
  // neither deterministic id is already in the chat.
  const tryPushPair = async (userMessage, assistantMessage) => {
    try {
      const result = await Chat.updateOne(
        {
          _id: chatId,
          userId: String(userId),
          "messages._id": { $nin: [userMessage._id, assistantMessage._id] },
        },
        { $push: { messages: { $each: [userMessage, assistantMessage] } } },
        { runValidators: true }
      );
      return result.matchedCount === 1 && result.modifiedCount === 1;
    } catch {
      return false;
    }
  };

  const pullMessage = async (messageId) => {
    try {
      await Chat.updateOne(
        { _id: chatId, userId: String(userId) },
        { $pull: { messages: { _id: messageId } } }
      );
    } catch (error) {
      console.error("Failed to remove orphan message:", error.message);
    }
  };

  // --- Idempotency claim / duplicate handling ------------------------------
  let record = null;

  const replay = (rec) => {
    if (typeof res.set === "function") {
      res.set("Idempotency-Replayed", "true");
    }
    return res.json({ success: true, reply: rec.reply });
  };

  // A reply_ready record already paid for and has its reply stored: finish
  // persistence from the chat contents instead of re-processing.
  const resumeReplyReady = async (existing) => {
    userMessageId = existing.userMessageId || userMessageId;
    assistantMessageId = existing.assistantMessageId || assistantMessageId;
    let presence = await pairPresence();
    if (presence.chatMissing) {
      return chatNotFound(res);
    }
    if (!presence.userPresent || !presence.assistantPresent) {
      if (presence.userPresent !== presence.assistantPresent) {
        // Partial pair (should not happen from the atomic push): remove
        // the orphan, then push the stored pair below.
        await pullMessage(presence.userPresent ? userMessageId : assistantMessageId);
        presence = await pairPresence();
        if (presence.userPresent || presence.assistantPresent) {
          return res.status(500).json({ success: false, message: "Unable to save message" });
        }
      }
      const userMessage = existing.userMessage || {
        _id: userMessageId, role: "user", content: prompt, timestamp: Date.now(), isImage: false,
      };
      const assistantMessage = { ...existing.reply, _id: assistantMessageId };
      const pushed = await tryPushPair(userMessage, assistantMessage);
      if (!pushed) {
        presence = await pairPresence();
        if (!(presence.userPresent && presence.assistantPresent)) {
          return res.status(500).json({ success: false, message: "Unable to save message" });
        }
      }
    }
    const completed = await transitionRecord(existing, "reply_ready", { status: "completed" });
    if (completed) {
      return replay(existing);
    }
    const fresh = await MessageRequest.findById(existing._id);
    if (fresh?.status === "completed") {
      return replay(fresh);
    }
    return conflict(res, "A request with this idempotency key is already in progress");
  };

  // Claim a refund_pending / stale-pending record for recovery with ONE
  // compare-and-set, so concurrent retries cannot both refund. Returns the
  // record in `failed` state, or null when another attempt owns it / the
  // refund still cannot be completed (record returned to refund_pending).
  const recoverExisting = async (existing) => {
    let claimed = null;
    try {
      if (existing.status === "refund_pending") {
        claimed = await MessageRequest.findOneAndUpdate(
          { _id: existing._id, status: "refund_pending" },
          { $set: { status: "recovering" } },
          { new: true }
        );
      } else if (existing.status === "pending") {
        const cutoff = new Date(Date.now() - STALE_PENDING_MS);
        if (!existing.updatedAt || new Date(existing.updatedAt) > cutoff) {
          return null;
        }
        claimed = await MessageRequest.findOneAndUpdate(
          { _id: existing._id, status: "pending", updatedAt: { $lte: cutoff } },
          { $set: { status: "recovering" } },
          { new: true }
        );
      }
    } catch (error) {
      console.error("Failed to claim message request recovery:", error.message);
      return null;
    }
    if (!claimed) return null;

    if (claimed.charged && !claimed.refunded) {
      // Never blindly re-$inc: a previous refund attempt may have applied
      // while its response was lost ('attempting'/'unknown' below). Only
      // 'none' (never attempted) and 'not_applied' (provably never sent)
      // may be re-attempted. Anything else stays refund_pending for manual
      // reconciliation and blocks the key with 409.
      const priorOutcome = claimed.refundOutcome || "none";
      if (priorOutcome === "attempting" || priorOutcome === "unknown") {
        console.error(
          `Unresolved ambiguous credit refund for message request ${claimed._id} user ${userId} cost ${claimed.cost} ` +
          `attemptedAt ${claimed.refundAttemptedAt?.toISOString?.() || "unknown"} outcome ${priorOutcome}; ` +
          `leaving refund_pending for manual reconciliation (no further $inc issued)`
        );
        await transitionRecord(claimed, "recovering", {
          status: "refund_pending", refunded: false,
          refundOutcome: "unknown", failureReason: "refund_outcome_unknown",
        });
        return null;
      }
      if (priorOutcome !== "applied") {
        const marked = await transitionRecord(claimed, "recovering", {
          refundOutcome: "attempting", refundAttemptedAt: new Date(),
        });
        if (!marked) {
          await transitionRecord(claimed, "recovering", {
            status: "refund_pending", refunded: false, failureReason: "recovered_refund_failed",
          });
          return null;
        }
        const { outcome, errorName } = await refundCreditsWithOutcome(userId, claimed.cost);
        claimed.refundOutcome = outcome;
        if (outcome !== "applied") {
          console.error(
            `Credit refund ${outcome} for message request ${claimed._id} user ${userId} cost ${claimed.cost}` +
            `${errorName ? ` (${errorName})` : ""}; leaving refund_pending`
          );
          await transitionRecord(claimed, "recovering", {
            status: "refund_pending", refunded: false,
            refundOutcome: outcome, failureReason: "recovered_refund_failed",
          });
          return null;
        }
      }
    }
    const failed = await transitionRecord(claimed, "recovering", {
      status: "failed",
      ...(claimed.charged ? { refunded: true, refundOutcome: "applied" } : {}),
      failureReason: "recovered",
    });
    return failed ? claimed : null;
  };

  if (key) {
    try {
      record = await MessageRequest.create({
        userId,
        idempotencyKey: key,
        chatId: String(chatId),
        kind,
        fingerprint,
        cost,
        status: "pending",
        userMessageId,
        assistantMessageId,
      });
    } catch (error) {
      if (error?.code !== 11000) {
        return res
          .status(500)
          .json({ success: false, message: "Unable to process request" });
      }
      const existing = await MessageRequest.findOne({ userId, idempotencyKey: key });
      if (!existing || existing.fingerprint !== fingerprint) {
        return conflict(res, "Idempotency key already used for a different request");
      }
      if (existing.status === "completed") {
        return replay(existing);
      }
      if (existing.status === "reply_ready") {
        return resumeReplyReady(existing);
      }
      if (existing.status === "refund_pending" || existing.status === "pending") {
        const recovered = await recoverExisting(existing);
        if (!recovered) {
          return conflict(res, "A request with this idempotency key is already being recovered or in progress");
        }
        existing.status = "failed";
      }
      if (existing.status === "failed") {
        const reclaimed = await MessageRequest.findOneAndUpdate(
          { _id: existing._id, status: "failed" },
          {
            $set: { status: "pending", charged: false, refunded: false, failureReason: null, refundOutcome: "none", refundAttemptedAt: null },
            $inc: { attempts: 1 },
          },
          { new: true }
        ).catch(() => null);
        if (!reclaimed) {
          return conflict(res, "A request with this idempotency key is already in progress");
        }
        record = reclaimed;
        userMessageId = record.userMessageId || userMessageId;
        assistantMessageId = record.assistantMessageId || assistantMessageId;
      } else {
        return conflict(res, "A request with this idempotency key is already in progress");
      }
    }
  }

  // Refund (once) then CAS the record to failed/refund_pending. When a
  // record exists, 'attempting' is persisted BEFORE the $inc so that an
  // ambiguous outcome (applied but response lost) is distinguishable later
  // and never triggers a second $inc: recovery only re-attempts from
  // 'not_applied'. The status transition is checked; on failure it is
  // logged, never blindly repeated.
  const failRecord = async (reason, { refundCost = null } = {}) => {
    if (refundCost === null) {
      if (!record) return true;
      const ok = await transitionRecord(record, record.status, {
        status: "failed", failureReason: reason,
      });
      if (!ok) console.error(`Could not mark message request ${record._id} after ${reason}`);
      return true;
    }

    let outcome;
    if (record) {
      const marked = await transitionRecord(record, record.status, {
        refundOutcome: "attempting", refundAttemptedAt: new Date(), refunded: false,
      });
      if (!marked) {
        // Could not durably record the attempt (e.g. DB down): do not
        // issue a $inc whose outcome could not be tracked. Leave the
        // record untouched for a later retry/recovery to resolve.
        console.error(
          `Credit refund not attempted for user ${userId} message request ${record._id} (${reason}); ` +
          `could not persist refundOutcome=attempting`
        );
        return false;
      }
      outcome = (await refundCreditsWithOutcome(userId, refundCost)).outcome;
    } else {
      outcome = (await refundCreditsWithOutcome(userId, refundCost)).outcome;
    }

    const refunded = outcome === "applied";
    if (!refunded) {
      console.error(
        `Credit refund ${outcome} for user ${userId} (${reason}) cost ${refundCost}` +
        `${record ? ` message request ${record._id}` : " (no idempotency record to recover from)"}; ` +
        (outcome === "unknown"
          ? "outcome is ambiguous — may have applied; left unresolved for manual reconciliation, no further $inc"
          : "left for same-key retry recovery")
      );
    }
    if (!record) return refunded;
    const ok = await transitionRecord(record, record.status, {
      status: refunded ? "failed" : "refund_pending",
      refunded,
      refundOutcome: outcome,
      failureReason: reason,
    });
    if (!ok) {
      console.error(`Could not mark message request ${record._id} after ${reason} (refundOutcome=${outcome})`);
    }
    return refunded;
  };

  // --- Atomic credit reservation (before any provider spend) ---------------
  let reserved;
  try {
    reserved = await reserveCredits(userId, cost);
  } catch (error) {
    await failRecord("reserve_failed");
    return res
      .status(500)
      .json({ success: false, message: "Unable to process request" });
  }

  if (!reserved) {
    await failRecord("insufficient_credits");
    return insufficientCredits(res);
  }

  // Persist charged=true BEFORE the provider call, and check it: if the
  // mark fails we refund the live reservation instead of proceeding.
  if (record) {
    const marked = await transitionRecord(record, "pending", { charged: true, refunded: false });
    if (!marked) {
      await failRecord("charge_mark_failed", { refundCost: cost });
      return res
        .status(500)
        .json({ success: false, message: "Unable to process request" });
    }
  }

  // --- Provider call ---------------------------------------------------------
  let reply;
  try {
    reply = await produceReply();
  } catch (error) {
    await failRecord(
      error instanceof ProviderError ? error.message : "provider_failed",
      { refundCost: cost }
    );
    const status = error instanceof ProviderError ? error.status : 502;
    const message =
      error instanceof ProviderError ? error.message : "AI provider failed";
    return res.status(status).json({ success: false, message });
  }

  const userMessage = {
    _id: userMessageId,
    role: "user",
    content: prompt,
    timestamp: Date.now(),
    isImage: false,
  };
  const assistantMessage = { ...reply, _id: assistantMessageId };

  // --- Store reply before touching the chat (reply_ready) --------------------
  if (record) {
    let stored = false;
    for (let attempt = 1; attempt <= 3 && !stored; attempt += 1) {
      const done = await transitionRecord(record, "pending", {
        status: "reply_ready", reply: assistantMessage, userMessage, charged: true,
      });
      if (done) {
        stored = true;
      } else {
        // Ambiguous or lost race: re-read to see whether it actually landed.
        const fresh = await MessageRequest.findById(record._id).catch(() => null);
        if (fresh?.status === "reply_ready") {
          record.status = "reply_ready";
          stored = true;
        } else if (fresh && fresh.status !== "pending") {
          record.status = fresh.status;
          break;
        }
      }
    }
    if (!stored) {
      await failRecord("reply_record_failed", { refundCost: cost });
      return res
        .status(500)
        .json({ success: false, message: "Unable to save message" });
    }
  }

  // --- Atomic conditional persistence of the pair ----------------------------
  let persisted = await tryPushPair(userMessage, assistantMessage);
  if (!persisted) {
    const presence = await pairPresence();
    if (presence.userPresent && presence.assistantPresent) {
      persisted = true; // ambiguous outcome resolved by dedup ids
    } else {
      if (presence.userPresent !== presence.assistantPresent) {
        await pullMessage(presence.userPresent ? userMessageId : assistantMessageId);
      }
      await failRecord("persistence_failed", { refundCost: cost });
      return res
        .status(500)
        .json({ success: false, message: "Unable to save message" });
    }
  }

  // --- Completion ------------------------------------------------------------
  // Pair persisted and credits deducted. If this bookkeeping write fails,
  // a same-key retry resumes from reply_ready; the client still gets truth.
  if (record) {
    const completed = await transitionRecord(record, "reply_ready", {
      status: "completed", reply: assistantMessage,
    });
    if (!completed) {
      console.error(
        `Message request ${record._id} persisted and charged but completion record could not be written; same-key retry will resume from reply_ready`
      );
    }
  }

  return res.json({
    success: true,
    reply: assistantMessage,
  });
};

//Text-based AI chat message Controller

export const textMessageController = async (req, res) => {
  const { chatId, prompt } = req.body || {};

  if (!isValidChatId(chatId)) {
    return res
      .status(400)
      .json({ success: false, message: "Invalid chat id" });
  }

  if (!isValidPrompt(prompt)) {
    return res
      .status(400)
      .json({ success: false, message: "Prompt is required" });
  }

  try {
    return await processMessage({
      req,
      res,
      kind: "text",
      cost: 1,
      chatId,
      prompt,
      isPublished: false,
      produceReply: async () => {
        let message;
        try {
          const { choices } = await openai.chat.completions.create({
            model: TEXT_MODEL,
            messages: [
              {
                role: "user",
                content: prompt,
              },
            ],
          });
          message = choices?.[0]?.message;
        } catch (error) {
          logTextProviderFailure(error, "dispatch");
          throw new ProviderError(502, "AI provider failed");
        }

        if (typeof message?.content !== "string" || !message.content.trim()) {
          console.error(
            `[text-provider] provider=gemini-compat model=${TEXT_MODEL} phase=response-parse reason=empty-response`
          );
          throw new ProviderError(502, "AI provider returned an empty response");
        }

        return {
          role: message.role || "assistant",
          content: message.content,
          timestamp: Date.now(),
          isImage: false,
        };
      },
    });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: "Unable to save message" });
  }
};


//Image generation message controller

export const imageMessageController = async (req, res) => {
  const { prompt, chatId, isPublished } = req.body || {};

  if (!isValidChatId(chatId)) {
    return res
      .status(400)
      .json({ success: false, message: "Invalid chat id" });
  }

  if (!isValidPrompt(prompt)) {
    return res
      .status(400)
      .json({ success: false, message: "Prompt is required" });
  }

  try {
    return await processMessage({
      req,
      res,
      kind: "image",
      cost: 2,
      chatId,
      prompt,
      isPublished: Boolean(isPublished),
      produceReply: async () => {
        const encodedPrompt = encodeURIComponent(prompt);
        const generatedImageUrl = `${process.env.IMAGEKIT_URL_ENDPOINT}/ik-genimg-prompt-${encodedPrompt}/smartgpt/${Date.now()}.png?tr=w-800,h-800`;

        let base64Image;
        try {
          const aiImageResponse = await axios.get(generatedImageUrl, { responseType: "arraybuffer" });
          if (!aiImageResponse?.data || Buffer.byteLength(aiImageResponse.data) === 0) {
            throw new ProviderError(502, "Image generation failed");
          }
          base64Image = `data:image/png;base64,${Buffer.from(aiImageResponse.data, "binary").toString('base64')}`;
        } catch (error) {
          if (error instanceof ProviderError) throw error;
          throw new ProviderError(502, "Image generation failed");
        }

        let uploadResponse;
        try {
          uploadResponse = await imagekit.upload({
            file: base64Image,
            fileName: `${Date.now()}.png`,
            folder: 'smartgpt'
          });
        } catch {
          throw new ProviderError(502, "Image upload failed");
        }

        if (typeof uploadResponse?.url !== "string" || !uploadResponse.url) {
          throw new ProviderError(502, "Image upload failed");
        }

        return {
          role: 'assistant',
          content: uploadResponse.url,
          timestamp: Date.now(),
          isImage: true,
          isPublished: Boolean(isPublished)
        };
      },
    });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: "Unable to save message" });
  }
}
