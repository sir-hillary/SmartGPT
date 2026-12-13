import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";

// Dummy provider credentials must exist before the provider configs are
// imported; the controllers never call the real services in these tests.
process.env.GEMINI_API_KEY ||= "test-gemini-key";
process.env.IMAGEKIT_PUBLIC_KEY ||= "test-public-key";
process.env.IMAGEKIT_PRIVATE_KEY ||= "test-private-key";
process.env.IMAGEKIT_URL_ENDPOINT ||= "https://ik.example.com";

const { config } = await import("../configs/env.js");
const mongoose = (await import("mongoose")).default;
const { default: Chat } = await import("../models/Chat.js");
const { default: User } = await import("../models/User.js");
const { default: MessageRequest } = await import("../models/MessageRequest.js");
const { textMessageController, imageMessageController } = await import(
  "../controllers/messageController.js"
);
const { default: openai } = await import("../configs/openai.js");
const { default: imagekit } = await import("../configs/imageKit.js");
const { default: axios } = await import("axios");

// --- Mocked external providers (call-counted, reset per test) -------------
const providerCalls = { text: 0, download: 0, upload: 0 };
let textResult = async () => ({
  choices: [{ message: { role: "assistant", content: "Hello from mock AI" } }],
});
let downloadResult = async () => ({ data: Buffer.from("fake-png-bytes") });
let uploadResult = async () => ({ url: "https://ik.example.com/smartgpt/img.png" });

openai.chat.completions.create = async (...args) => {
  providerCalls.text += 1;
  return textResult(...args);
};
axios.get = async (...args) => {
  providerCalls.download += 1;
  return downloadResult(...args);
};
imagekit.upload = async (...args) => {
  providerCalls.upload += 1;
  return uploadResult(...args);
};

const originalFindOneAndUpdate = User.findOneAndUpdate;
const originalChatUpdateOne = Chat.updateOne;

// --- Helpers ---------------------------------------------------------------
const createResponse = () => {
  const response = {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) {
      response.statusCode = code;
      return response;
    },
    json(body) {
      response.body = body;
      return response;
    },
    set(name, value) {
      response.headers[name] = value;
      return response;
    },
  };
  return response;
};

let counter = 0;
const createdUserIds = [];
const createUserAndChat = async ({ credits = 20 } = {}) => {
  counter += 1;
  const email = `stage4-${Date.now()}-${counter}@example.com`;
  const user = await User.create({
    name: "Stage4 Tester",
    email,
    password: "stage4-password",
    credits,
  });
  createdUserIds.push(user._id);
  const chat = await Chat.create({
    userId: String(user._id),
    userName: user.name,
    name: "New Chat",
    messages: [],
  });
  return { user, chat };
};

const requestFor = (user, body, headers = {}) => ({
  user: { _id: user._id, name: user.name, credits: user.credits },
  body,
  headers,
});

const reloadChat = (chatId) => Chat.findById(chatId);
const reloadCredits = async (userId) => (await User.findById(userId)).credits;
const reloadRequest = (userId, key) =>
  MessageRequest.findOne({ userId, idempotencyKey: key });

const isReserve = (update) => update?.$inc?.credits < 0;
const isRefund = (update) => update?.$inc?.credits > 0;
// A failure that proves the operation was never sent to MongoDB
// (server-selection errors happen before dispatch), so a later retry is safe.
const preSendError = () =>
  Object.assign(new Error("server selection failed"), { name: "MongoServerSelectionError" });

before(async () => {
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  await MessageRequest.init();
});

afterEach(async () => {
  providerCalls.text = 0;
  providerCalls.download = 0;
  providerCalls.upload = 0;
  textResult = async () => ({
    choices: [{ message: { role: "assistant", content: "Hello from mock AI" } }],
  });
  downloadResult = async () => ({ data: Buffer.from("fake-png-bytes") });
  uploadResult = async () => ({ url: "https://ik.example.com/smartgpt/img.png" });
  User.findOneAndUpdate = originalFindOneAndUpdate;
  Chat.updateOne = originalChatUpdateOne;
  await MessageRequest.deleteMany({ userId: { $in: createdUserIds } });
  await Chat.deleteMany({ userName: "Stage4 Tester" });
  await User.deleteMany({ name: "Stage4 Tester" });
  createdUserIds.length = 0;
});

after(async () => {
  await mongoose.disconnect();
});

// --- Concurrency -----------------------------------------------------------
describe("concurrent credit accounting", () => {
  it("never overdraws: 10 concurrent texts against 3 credits charge exactly 3", async () => {
    const { user, chat } = await createUserAndChat({ credits: 3 });

    const responses = await Promise.all(
      Array.from({ length: 10 }, async (_, i) => {
        const response = createResponse();
        await textMessageController(
          requestFor(user, { chatId: String(chat._id), prompt: `q${i}` }),
          response
        );
        return response;
      })
    );

    const successes = responses.filter((r) => r.body.success === true);
    const insufficient = responses.filter(
      (r) => r.statusCode === 200 && r.body.success === false
    );
    assert.equal(successes.length, 3);
    assert.equal(insufficient.length, 7);
    for (const r of insufficient) {
      assert.equal(r.body.message, "You don't have enough credits to use this feature.");
    }
    // Losers are refused at reservation time, before any provider spend.
    assert.equal(providerCalls.text, 3);
    assert.equal(await reloadCredits(user._id), 0);
    assert.equal((await reloadChat(chat._id)).messages.length, 6);
  });

  it("never overdraws images: 4 concurrent images against 5 credits charge exactly 2", async () => {
    const { user, chat } = await createUserAndChat({ credits: 5 });

    const responses = await Promise.all(
      Array.from({ length: 4 }, async (_, i) => {
        const response = createResponse();
        await imageMessageController(
          requestFor(user, { chatId: String(chat._id), prompt: `img${i}` }),
          response
        );
        return response;
      })
    );

    assert.equal(responses.filter((r) => r.body.success === true).length, 2);
    assert.equal(providerCalls.download, 2);
    assert.equal(providerCalls.upload, 2);
    assert.equal(await reloadCredits(user._id), 1);
    assert.equal((await reloadChat(chat._id)).messages.length, 4);
  });

  it("uses the live balance, not the stale auth snapshot, for the credit gate", async () => {
    const { user, chat } = await createUserAndChat({ credits: 20 });
    // Another request drains the balance after auth loaded req.user.
    await User.updateOne({ _id: user._id }, { $set: { credits: 0 } });

    const response = createResponse();
    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "hi" }),
      response
    );

    assert.equal(response.body.success, false);
    assert.equal(response.body.message, "You don't have enough credits to use this feature.");
    assert.equal(providerCalls.text, 0);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
  });
});

// --- Idempotency -----------------------------------------------------------
describe("idempotency", () => {
  it("replays a completed text request: one provider call, one pair, one charge", async () => {
    const { user, chat } = await createUserAndChat();
    const body = { chatId: String(chat._id), prompt: "hello", clientRequestId: "req-text-1" };

    const first = createResponse();
    await textMessageController(requestFor(user, body), first);
    const second = createResponse();
    await textMessageController(requestFor(user, body), second);

    assert.equal(first.body.success, true);
    assert.equal(second.body.success, true);
    assert.deepEqual(second.body.reply, first.body.reply);
    assert.equal(second.headers["Idempotency-Replayed"], "true");
    assert.equal(providerCalls.text, 1);
    assert.equal((await reloadChat(chat._id)).messages.length, 2);
    assert.equal(await reloadCredits(user._id), 19);
    assert.equal((await reloadRequest(user._id, "req-text-1")).status, "completed");
  });

  it("replays a completed image request via the Idempotency-Key header", async () => {
    const { user, chat } = await createUserAndChat();
    const body = { chatId: String(chat._id), prompt: "a cat" };
    const headers = { "idempotency-key": "req-image-1" };

    const first = createResponse();
    await imageMessageController(requestFor(user, body, headers), first);
    const second = createResponse();
    await imageMessageController(requestFor(user, body, headers), second);

    assert.equal(second.body.success, true);
    assert.equal(second.body.reply.content, first.body.reply.content);
    assert.equal(providerCalls.download, 1);
    assert.equal(providerCalls.upload, 1);
    assert.equal((await reloadChat(chat._id)).messages.length, 2);
    assert.equal(await reloadCredits(user._id), 18);
  });

  it("concurrent duplicates with one key charge and persist exactly once", async () => {
    const { user, chat } = await createUserAndChat();
    const body = { chatId: String(chat._id), prompt: "hi", clientRequestId: "req-race-1" };

    const responses = await Promise.all(
      Array.from({ length: 5 }, async () => {
        const response = createResponse();
        await textMessageController(requestFor(user, body), response);
        return response;
      })
    );

    // Losers either replay the completed reply or get a 409 while pending;
    // either way there is exactly one charge, pair, and provider call.
    for (const r of responses) {
      assert.ok(r.body.success === true || r.statusCode === 409, JSON.stringify(r.body));
    }
    assert.ok(responses.some((r) => r.body.success === true));
    assert.equal(providerCalls.text, 1);
    assert.equal((await reloadChat(chat._id)).messages.length, 2);
    assert.equal(await reloadCredits(user._id), 19);
  });

  it("rejects reuse of a key with a different payload (409, no charge)", async () => {
    const { user, chat } = await createUserAndChat();

    const first = createResponse();
    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "one", clientRequestId: "req-mismatch" }),
      first
    );
    const second = createResponse();
    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "two", clientRequestId: "req-mismatch" }),
      second
    );

    assert.equal(first.body.success, true);
    assert.equal(second.statusCode, 409);
    assert.equal(second.body.success, false);
    assert.equal(providerCalls.text, 1);
    assert.equal((await reloadChat(chat._id)).messages.length, 2);
    assert.equal(await reloadCredits(user._id), 19);
  });

  it("allows retrying a provider-failed key once the provider recovers", async () => {
    const { user, chat } = await createUserAndChat();
    const body = { chatId: String(chat._id), prompt: "hi", clientRequestId: "req-fail-then-ok" };

    textResult = async () => {
      throw new Error("provider down");
    };
    const first = createResponse();
    await textMessageController(requestFor(user, body), first);
    assert.equal(first.statusCode, 502);
    assert.equal(await reloadCredits(user._id), 20);
    assert.equal((await reloadRequest(user._id, "req-fail-then-ok")).status, "failed");

    textResult = async () => ({
      choices: [{ message: { role: "assistant", content: "recovered" } }],
    });
    const second = createResponse();
    await textMessageController(requestFor(user, body), second);

    assert.equal(second.body.success, true);
    assert.equal(second.body.reply.content, "recovered");
    assert.equal(providerCalls.text, 2);
    assert.equal((await reloadChat(chat._id)).messages.length, 2);
    assert.equal(await reloadCredits(user._id), 19);
  });

  it("rejects malformed idempotency keys with 400 before any charge", async () => {
    const { user, chat } = await createUserAndChat();

    for (const clientRequestId of ["", "   ", 42, "x".repeat(129)]) {
      const response = createResponse();
      await textMessageController(
        requestFor(user, { chatId: String(chat._id), prompt: "hi", clientRequestId }),
        response
      );
      assert.equal(response.statusCode, 400, `key=${String(clientRequestId)}`);
      assert.equal(response.body.success, false);
    }

    assert.equal(providerCalls.text, 0);
    assert.equal(await reloadCredits(user._id), 20);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
  });
});

// --- Failure / recovery ------------------------------------------------------
describe("failure and recovery", () => {
  it("refunds the reservation when persistence fails (no charge, no success)", async () => {
    const { user, chat } = await createUserAndChat();
    Chat.updateOne = async () => {
      throw new Error("disk full");
    };

    const response = createResponse();
    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "hi", clientRequestId: "req-persist-fail" }),
      response
    );

    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.body, { success: false, message: "Unable to save message" });
    assert.equal(providerCalls.text, 1);
    assert.equal(await reloadCredits(user._id), 20);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
    const record = await reloadRequest(user._id, "req-persist-fail");
    assert.equal(record.status, "failed");
    assert.equal(record.refunded, true);
  });

  it("does not call the provider or persist when the deduction itself fails", async () => {
    const { user, chat } = await createUserAndChat();
    User.findOneAndUpdate = async (...args) => {
      if (isReserve(args[1])) throw preSendError();
      return originalFindOneAndUpdate.call(User, ...args);
    };

    const response = createResponse();
    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "hi" }),
      response
    );

    assert.equal(response.statusCode, 500);
    assert.equal(response.body.success, false);
    assert.equal(providerCalls.text, 0);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
    assert.equal(await reloadCredits(user._id), 20);
  });

  it("marks refund_pending when the refund fails, then recovers on retry with the same key", async () => {
    const { user, chat } = await createUserAndChat();
    const body = { chatId: String(chat._id), prompt: "hi", clientRequestId: "req-refund-pending" };

    textResult = async () => {
      throw new Error("provider down");
    };
    User.findOneAndUpdate = async (...args) => {
      if (isRefund(args[1])) throw preSendError();
      return originalFindOneAndUpdate.call(User, ...args);
    };

    const first = createResponse();
    await textMessageController(requestFor(user, body), first);

    assert.equal(first.statusCode, 502);
    // Reservation taken, refund provably never sent: durable recovery state.
    assert.equal(await reloadCredits(user._id), 19);
    const pendingRecord = await reloadRequest(user._id, "req-refund-pending");
    assert.equal(pendingRecord.status, "refund_pending");
    assert.equal(pendingRecord.refundOutcome, "not_applied");

    // DB recovers; retrying the same key completes the refund first, then
    // re-processes exactly once.
    User.findOneAndUpdate = originalFindOneAndUpdate;
    textResult = async () => ({
      choices: [{ message: { role: "assistant", content: "finally" } }],
    });
    const second = createResponse();
    await textMessageController(requestFor(user, body), second);

    assert.equal(second.body.success, true);
    assert.equal(providerCalls.text, 2);
    assert.equal((await reloadChat(chat._id)).messages.length, 2);
    // 20 -1 (first reserve) +1 (recovered refund) -1 (successful retry)
    assert.equal(await reloadCredits(user._id), 19);
    assert.equal((await reloadRequest(user._id, "req-refund-pending")).status, "completed");
  });

  it("blocks a fresh pending key with 409 (attempt genuinely in flight)", async () => {
    const { user, chat } = await createUserAndChat();
    // Forge the record with the exact fingerprint the controller computes
    // for this payload, so the pending branch (not the mismatch branch)
    // is what rejects the duplicate.
    const { createHash } = await import("node:crypto");
    const fingerprint = createHash("sha256")
      .update(`text|${String(chat._id)}|hi|`)
      .digest("hex");
    await MessageRequest.create({
      userId: user._id,
      idempotencyKey: "req-pending-fresh",
      chatId: String(chat._id),
      kind: "text",
      fingerprint,
      cost: 1,
      status: "pending",
      charged: true,
    });
    await User.updateOne({ _id: user._id }, { $inc: { credits: -1 } });

    const response = createResponse();
    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "hi", clientRequestId: "req-pending-fresh" }),
      response
    );

    assert.equal(response.statusCode, 409);
    assert.equal(providerCalls.text, 0);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
    // Only the simulated crashed attempt's reservation is reflected.
    assert.equal(await reloadCredits(user._id), 19);
  });

  it("recovers a stale pending record: refunds the crashed reservation, then processes once", async () => {
    const { user, chat } = await createUserAndChat({ credits: 20 });
    const body = { chatId: String(chat._id), prompt: "hi", clientRequestId: "req-stale" };

    // First attempt crashes after reserving: run it for real, then rewind
    // the record to look like the crashed attempt (pending + charged,
    // balance already deducted, completion never written).
    const first = createResponse();
    await textMessageController(requestFor(user, body), first);
    assert.equal(first.body.success, true);
    assert.equal(await reloadCredits(user._id), 19);
    await Chat.updateOne({ _id: chat._id }, { $set: { messages: [] } });
    await MessageRequest.collection.updateOne(
      { userId: user._id, idempotencyKey: "req-stale" },
      {
        $set: {
          status: "pending",
          charged: true,
          refunded: false,
          updatedAt: new Date(Date.now() - 11 * 60 * 1000),
        },
        $unset: { reply: "" },
      }
    );
    providerCalls.text = 0;

    const second = createResponse();
    await textMessageController(requestFor(user, body), second);

    assert.equal(second.body.success, true);
    assert.equal(providerCalls.text, 1);
    assert.equal((await reloadChat(chat._id)).messages.length, 2);
    // 20 -1 (crashed reserve) +1 (stale recovery refund) -1 (retry) = 19
    assert.equal(await reloadCredits(user._id), 19);
    assert.equal((await reloadRequest(user._id, "req-stale")).status, "completed");
  });

  it("does not blindly retry a refund: one transient failure lands in refund_pending, same-key retry recovers", async () => {
    const { user, chat } = await createUserAndChat();
    const body = { chatId: String(chat._id), prompt: "hi", clientRequestId: "req-refund-once" };

    textResult = async () => {
      throw new Error("provider down");
    };
    let refundCalls = 0;
    User.findOneAndUpdate = async (...args) => {
      if (isRefund(args[1])) {
        refundCalls += 1;
        if (refundCalls === 1) throw preSendError();
      }
      return originalFindOneAndUpdate.call(User, ...args);
    };

    const first = createResponse();
    await textMessageController(requestFor(user, body), first);

    assert.equal(first.statusCode, 502);
    // Exactly one refund attempt was made; no blind retry double-applied it.
    assert.equal(refundCalls, 1);
    assert.equal(await reloadCredits(user._id), 19);
    const onceRecord = await reloadRequest(user._id, "req-refund-once");
    assert.equal(onceRecord.status, "refund_pending");
    assert.equal(onceRecord.refundOutcome, "not_applied");

    User.findOneAndUpdate = originalFindOneAndUpdate;
    textResult = async () => ({
      choices: [{ message: { role: "assistant", content: "finally" } }],
    });
    const second = createResponse();
    await textMessageController(requestFor(user, body), second);

    assert.equal(second.body.success, true);
    assert.equal(await reloadCredits(user._id), 19);
    assert.equal((await reloadChat(chat._id)).messages.length, 2);
    assert.equal((await reloadRequest(user._id, "req-refund-once")).status, "completed");
  });

  it("never refunds twice when the first refund outcome is ambiguous (applied but response lost)", async () => {
    const { user, chat } = await createUserAndChat();
    const body = { chatId: String(chat._id), prompt: "hi", clientRequestId: "req-refund-ambiguous" };

    textResult = async () => {
      throw new Error("provider down");
    };
    let refundCalls = 0;
    let ambiguousOnce = true;
    User.findOneAndUpdate = async (...args) => {
      if (isRefund(args[1])) {
        refundCalls += 1;
        const applied = await originalFindOneAndUpdate.call(User, ...args);
        if (ambiguousOnce) {
          ambiguousOnce = false;
          // The $inc landed, but the caller sees a network failure.
          throw Object.assign(new Error("connection reset"), { name: "MongoNetworkError" });
        }
        return applied;
      }
      return originalFindOneAndUpdate.call(User, ...args);
    };

    const first = createResponse();
    await textMessageController(requestFor(user, body), first);

    assert.equal(first.statusCode, 502);
    assert.equal(refundCalls, 1);
    // The ambiguous refund actually applied exactly once...
    assert.equal(await reloadCredits(user._id), 20);
    const unresolved = await reloadRequest(user._id, "req-refund-ambiguous");
    assert.equal(unresolved.status, "refund_pending");
    assert.equal(unresolved.refundOutcome, "unknown");
    assert.equal(unresolved.refunded, false);

    // ...so a same-key retry must NOT issue another $inc. It stays safely
    // unresolved (409, no provider call, no second charge/refund).
    textResult = async () => ({
      choices: [{ message: { role: "assistant", content: "should not be called" } }],
    });
    const second = createResponse();
    await textMessageController(requestFor(user, body), second);

    assert.equal(second.statusCode, 409);
    assert.equal(refundCalls, 1);
    assert.equal(await reloadCredits(user._id), 20);
    assert.equal(providerCalls.text, 1);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
    const stillUnresolved = await reloadRequest(user._id, "req-refund-ambiguous");
    assert.equal(stillUnresolved.status, "refund_pending");
    assert.equal(stillUnresolved.refundOutcome, "unknown");
  });

  it("resumes a reply_ready record without a second provider call or duplicate pair", async () => {
    const { user, chat } = await createUserAndChat();
    const body = { chatId: String(chat._id), prompt: "hi", clientRequestId: "req-reply-ready" };

    const first = createResponse();
    await textMessageController(requestFor(user, body), first);
    assert.equal(first.body.success, true);
    assert.equal(await reloadCredits(user._id), 19);

    // Simulate a crash after the pair persisted but before completion was
    // recorded: rewind the record to reply_ready (reply/userMessage stored).
    const record = await reloadRequest(user._id, "req-reply-ready");
    await MessageRequest.updateOne({ _id: record._id }, { $set: { status: "reply_ready" } });
    providerCalls.text = 0;

    const second = createResponse();
    await textMessageController(requestFor(user, body), second);

    assert.equal(second.body.success, true);
    assert.equal(second.body.reply.content, first.body.reply.content);
    assert.equal(second.headers["Idempotency-Replayed"], "true");
    assert.equal(providerCalls.text, 0);
    assert.equal((await reloadChat(chat._id)).messages.length, 2);
    assert.equal(await reloadCredits(user._id), 19);
    assert.equal((await reloadRequest(user._id, "req-reply-ready")).status, "completed");
  });

  it("does not charge for a failed image upload and refunds the reservation", async () => {
    const { user, chat } = await createUserAndChat();
    uploadResult = async () => {
      throw new Error("upload failed");
    };

    const response = createResponse();
    await imageMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "a cat" }),
      response
    );

    assert.equal(response.statusCode, 502);
    assert.equal(await reloadCredits(user._id), 20);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
  });

  it("rejects images below the 2-credit price without calling providers", async () => {
    const { user, chat } = await createUserAndChat({ credits: 1 });

    const response = createResponse();
    await imageMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "a cat" }),
      response
    );

    assert.equal(response.body.success, false);
    assert.equal(response.body.message, "You don't have enough credits to use this feature.");
    assert.equal(providerCalls.download, 0);
    assert.equal(providerCalls.upload, 0);
    assert.equal(await reloadCredits(user._id), 1);
  });
});
