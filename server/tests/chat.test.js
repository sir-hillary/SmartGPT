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
const { createChat, getChats, deleteChat } = await import(
  "../controllers/chatController.js"
);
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
let downloadResult = async () => ({
  data: Buffer.from("fake-png-bytes"),
});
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

const originalSave = Chat.prototype.save;
const originalUpdateOne = Chat.updateOne;

// --- Helpers ---------------------------------------------------------------
const createResponse = () => {
  const response = {
    statusCode: 200,
    body: undefined,
    status(code) {
      response.statusCode = code;
      return response;
    },
    json(body) {
      response.body = body;
      return response;
    },
  };
  return response;
};

let counter = 0;
const createUserAndChat = async ({ credits = 20 } = {}) => {
  counter += 1;
  const email = `stage3-${Date.now()}-${counter}@example.com`;
  const user = await User.create({
    name: "Stage3 Tester",
    email,
    password: "stage3-password",
    credits,
  });
  const chat = await Chat.create({
    userId: String(user._id),
    userName: user.name,
    name: "New Chat",
    messages: [],
  });
  return { user, chat };
};

const requestFor = (user, body) => ({
  user: { _id: user._id, name: user.name, credits: user.credits },
  body,
});

const reloadChat = (chatId) => Chat.findById(chatId);
const reloadCredits = async (userId) =>
  (await User.findById(userId)).credits;

before(async () => {
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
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
  Chat.prototype.save = originalSave;
  Chat.updateOne = originalUpdateOne;
  await Chat.deleteMany({ userName: "Stage3 Tester" });
  await User.deleteMany({ name: "Stage3 Tester" });
});

after(async () => {
  await mongoose.disconnect();
});

// --- Chat retrieval / deletion ---------------------------------------------
describe("chat retrieval and deletion", () => {
  it("retrieves only the authenticated user's chats (incl. history)", async () => {
    const { user, chat } = await createUserAndChat();
    await chat.updateOne({
      messages: [
        { role: "user", content: "earlier question", timestamp: Date.now(), isImage: false },
        { role: "assistant", content: "earlier answer", timestamp: Date.now(), isImage: false },
      ],
    });
    const other = await createUserAndChat();

    const response = createResponse();
    await getChats(requestFor(user, {}), response);

    assert.equal(response.body.success, true);
    assert.equal(response.body.chats.length, 1);
    assert.equal(String(response.body.chats[0]._id), String(chat._id));
    assert.notEqual(String(response.body.chats[0]._id), String(other.chat._id));
    assert.equal(response.body.chats[0].messages.length, 2);
    assert.equal(response.body.chats[0].messages[1].content, "earlier answer");
  });

  it("returns a controlled 404 when deleting a missing chat", async () => {
    const { user } = await createUserAndChat();
    const response = createResponse();

    await deleteChat(
      requestFor(user, { chatId: new mongoose.Types.ObjectId().toString() }),
      response
    );

    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.body, { success: false, message: "Chat not found" });
  });

  it("rejects an invalid chat id on delete", async () => {
    const { user } = await createUserAndChat();
    const response = createResponse();

    await deleteChat(requestFor(user, { chatId: "not-a-real-id" }), response);

    assert.equal(response.statusCode, 400);
    assert.equal(response.body.success, false);
  });

  it("does not delete another user's chat (404, chat intact)", async () => {
    const owner = await createUserAndChat();
    const intruder = await createUserAndChat();
    const response = createResponse();

    await deleteChat(
      requestFor(intruder.user, { chatId: String(owner.chat._id) }),
      response
    );

    assert.equal(response.statusCode, 404);
    assert.ok(await reloadChat(owner.chat._id));
  });

  it("deletes the owner's chat", async () => {
    const { user, chat } = await createUserAndChat();
    const response = createResponse();

    await deleteChat(requestFor(user, { chatId: String(chat._id) }), response);

    assert.equal(response.body.success, true);
    assert.equal(await reloadChat(chat._id), null);
  });

  it("creates a chat with an empty messages array", async () => {
    const { user } = await createUserAndChat();
    const beforeIds = (await Chat.find({ userId: String(user._id) })).map(String);
    const response = createResponse();

    await createChat(requestFor(user, {}), response);

    assert.equal(response.body.success, true);
    const chats = await Chat.find({ userId: String(user._id) });
    assert.equal(chats.length, beforeIds.length + 1);
    assert.deepEqual(chats[chats.length - 1].messages.toObject(), []);
  });
});

// --- Text messaging --------------------------------------------------------
describe("text messaging", () => {
  it("persists user + assistant messages, deducts 1 credit, then responds", async () => {
    const { user, chat } = await createUserAndChat();
    const response = createResponse();

    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "Say hello" }),
      response
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.reply.role, "assistant");
    assert.equal(response.body.reply.content, "Hello from mock AI");
    assert.equal(response.body.reply.isImage, false);
    assert.equal(providerCalls.text, 1);

    const saved = await reloadChat(chat._id);
    assert.equal(saved.messages.length, 2);
    assert.equal(saved.messages[0].role, "user");
    assert.equal(saved.messages[0].content, "Say hello");
    assert.equal(saved.messages[0].isImage, false);
    assert.equal(typeof saved.messages[0].timestamp, "number");
    assert.equal(saved.messages[1].role, "assistant");
    assert.equal(saved.messages[1].content, "Hello from mock AI");

    assert.equal(await reloadCredits(user._id), 19);
  });

  it("calls the currently available text model (regression: gemini-2.0-flash returns 404)", async () => {
    const { user, chat } = await createUserAndChat();
    const originalCreate = openai.chat.completions.create;
    let seenModel;
    openai.chat.completions.create = async (args) => {
      seenModel = args?.model;
      return { choices: [{ message: { role: "assistant", content: "hi" } }] };
    };
    try {
      const response = createResponse();
      await textMessageController(
        requestFor(user, { chatId: String(chat._id), prompt: "Say hello" }),
        response
      );
      assert.equal(response.body.success, true);
      assert.equal(seenModel, "gemini-2.5-flash");
      assert.equal(await reloadCredits(user._id), 19);
    } finally {
      openai.chat.completions.create = originalCreate;
    }
  });

  it("logs provider failures with status/model but redacts the API key", async () => {
    const { user, chat } = await createUserAndChat();
    textResult = async () => {
      const error = new Error(`upstream exploded ${process.env.GEMINI_API_KEY}`);
      error.status = 503;
      error.code = "upstream_unavailable";
      throw error;
    };
    const logLines = [];
    const originalConsoleError = console.error;
    console.error = (...args) => logLines.push(args.join(" "));
    try {
      const response = createResponse();
      await textMessageController(
        requestFor(user, { chatId: String(chat._id), prompt: "hi" }),
        response
      );
      assert.equal(response.statusCode, 502);
      assert.deepEqual(response.body, { success: false, message: "AI provider failed" });
    } finally {
      console.error = originalConsoleError;
    }
    const logged = logLines.join("\n");
    assert.match(logged, /provider=gemini-compat/);
    assert.match(logged, /model=gemini-2\.5-flash/);
    assert.match(logged, /phase=dispatch/);
    assert.match(logged, /status=503/);
    assert.ok(!logged.includes(process.env.GEMINI_API_KEY), "API key must never appear in logs");
    assert.equal(await reloadCredits(user._id), 20);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
  });

  it("does not persist or deduct when the AI request fails", async () => {
    const { user, chat } = await createUserAndChat();
    textResult = async () => {
      throw new Error("provider down");
    };
    const response = createResponse();

    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "hi" }),
      response
    );

    assert.equal(response.statusCode, 502);
    assert.equal(response.body.success, false);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
    assert.equal(await reloadCredits(user._id), 20);
  });

  it("rejects an empty provider response without persisting", async () => {
    const { user, chat } = await createUserAndChat();
    textResult = async () => ({ choices: [] });
    const response = createResponse();

    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "hi" }),
      response
    );

    assert.equal(response.statusCode, 502);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
    assert.equal(await reloadCredits(user._id), 20);
  });

  it("does not report success when database persistence fails", async () => {
    const { user, chat } = await createUserAndChat();
    // Stage 4 persists via an atomic $push (Chat.updateOne), not save().
    Chat.updateOne = async () => {
      throw new Error("disk full");
    };
    const response = createResponse();

    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "hi" }),
      response
    );

    assert.equal(response.statusCode, 500);
    assert.equal(response.body.success, false);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
    assert.equal(await reloadCredits(user._id), 20);
  });

  it("returns 404 for a missing chat and never calls the provider", async () => {
    const { user } = await createUserAndChat();
    const response = createResponse();

    await textMessageController(
      requestFor(user, {
        chatId: new mongoose.Types.ObjectId().toString(),
        prompt: "hi",
      }),
      response
    );

    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.body, { success: false, message: "Chat not found" });
    assert.equal(providerCalls.text, 0);
  });

  it("returns 404 for another user's chat without leaking or persisting", async () => {
    const owner = await createUserAndChat();
    const intruder = await createUserAndChat();
    const response = createResponse();

    await textMessageController(
      requestFor(intruder.user, {
        chatId: String(owner.chat._id),
        prompt: "hi",
      }),
      response
    );

    assert.equal(response.statusCode, 404);
    assert.equal(providerCalls.text, 0);
    assert.equal((await reloadChat(owner.chat._id)).messages.length, 0);
  });

  it("rejects an invalid chat id with 400", async () => {
    const { user } = await createUserAndChat();
    const response = createResponse();

    await textMessageController(
      requestFor(user, { chatId: "bogus-id", prompt: "hi" }),
      response
    );

    assert.equal(response.statusCode, 400);
    assert.equal(providerCalls.text, 0);
  });

  it("rejects missing or malformed prompts with 400", async () => {
    const { user, chat } = await createUserAndChat();

    for (const prompt of [undefined, "", "   ", 42, null]) {
      const response = createResponse();
      await textMessageController(
        requestFor(user, { chatId: String(chat._id), prompt }),
        response
      );
      assert.equal(response.statusCode, 400, `prompt=${String(prompt)}`);
      assert.equal(response.body.success, false);
    }

    assert.equal(providerCalls.text, 0);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
  });

  it("allows a text message with exactly 1 credit (price = 1)", async () => {
    const { user, chat } = await createUserAndChat({ credits: 1 });
    const response = createResponse();

    await textMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "hi" }),
      response
    );

    assert.equal(response.body.success, true);
    assert.equal(await reloadCredits(user._id), 0);
  });
});

// --- Image generation ------------------------------------------------------
describe("image generation", () => {
  it("persists the user prompt and uploaded image URL, deducts 2 credits", async () => {
    const { user, chat } = await createUserAndChat();
    const response = createResponse();

    await imageMessageController(
      requestFor(user, {
        chatId: String(chat._id),
        prompt: "a cat",
        isPublished: true,
      }),
      response
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.reply.role, "assistant");
    assert.equal(response.body.reply.isImage, true);
    assert.equal(response.body.reply.isPublished, true);
    assert.equal(response.body.reply.content, "https://ik.example.com/smartgpt/img.png");
    assert.equal(providerCalls.download, 1);
    assert.equal(providerCalls.upload, 1);

    const saved = await reloadChat(chat._id);
    assert.equal(saved.messages.length, 2);
    assert.equal(saved.messages[0].role, "user");
    assert.equal(saved.messages[0].content, "a cat");
    assert.equal(saved.messages[1].content, "https://ik.example.com/smartgpt/img.png");
    assert.equal(saved.messages[1].isImage, true);
    assert.equal(saved.messages[1].isPublished, true);

    assert.equal(await reloadCredits(user._id), 18);
  });

  it("does not persist or deduct when the ImageKit upload fails", async () => {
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
    assert.equal(response.body.success, false);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
    assert.equal(await reloadCredits(user._id), 20);
  });

  it("does not persist or deduct when image generation download fails", async () => {
    const { user, chat } = await createUserAndChat();
    downloadResult = async () => {
      throw new Error("generation failed");
    };
    const response = createResponse();

    await imageMessageController(
      requestFor(user, { chatId: String(chat._id), prompt: "a cat" }),
      response
    );

    assert.equal(response.statusCode, 502);
    assert.equal(providerCalls.upload, 0);
    assert.equal((await reloadChat(chat._id)).messages.length, 0);
    assert.equal(await reloadCredits(user._id), 20);
  });

  it("validates chat ownership, chat id, and prompt for images", async () => {
    const owner = await createUserAndChat();
    const intruder = await createUserAndChat();

    const otherUserResponse = createResponse();
    await imageMessageController(
      requestFor(intruder.user, { chatId: String(owner.chat._id), prompt: "a cat" }),
      otherUserResponse
    );
    assert.equal(otherUserResponse.statusCode, 404);

    const badIdResponse = createResponse();
    await imageMessageController(
      requestFor(owner.user, { chatId: "nope", prompt: "a cat" }),
      badIdResponse
    );
    assert.equal(badIdResponse.statusCode, 400);

    const badPromptResponse = createResponse();
    await imageMessageController(
      requestFor(owner.user, { chatId: String(owner.chat._id), prompt: "  " }),
      badPromptResponse
    );
    assert.equal(badPromptResponse.statusCode, 400);

    assert.equal(providerCalls.download, 0);
    assert.equal(providerCalls.upload, 0);
    assert.equal((await reloadChat(owner.chat._id)).messages.length, 0);
  });
});
