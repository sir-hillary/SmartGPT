import React, { useEffect, useRef, useState } from "react";
import { useAppContext } from "../Context/AppContext";
import { assets } from "../assets/assets";
import Message from "./Message";
import toast from "react-hot-toast";
import { authConfig, getErrorMessage } from "../utils/api";

const ChatBox = () => {
  const containerRef = useRef(null);
  const selectedChatRef = useRef(null);
  const requestSequenceRef = useRef(0);

  const {
    selectedChat,
    theme,
    user,
    axios,
    token,
    setChats,
    setSelectedChat,
    fetchUser,
  } = useAppContext();

  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState("text");
  const [isPublished, setIsPublished] = useState(false);

  useEffect(() => {
    selectedChatRef.current = selectedChat;
    setMessages(selectedChat?.messages || []);
  }, [selectedChat]);

  const updateChatMessages = (chatId, updater) => {
    setChats((currentChats) =>
      currentChats.map((chat) =>
        chat._id === chatId
          ? {
              ...chat,
              messages: updater(chat.messages || []),
              updatedAt: new Date().toISOString(),
            }
          : chat
      )
    );

    setSelectedChat((currentChat) =>
      currentChat?._id === chatId
        ? {
            ...currentChat,
            messages: updater(currentChat.messages || []),
            updatedAt: new Date().toISOString(),
          }
        : currentChat
    );
  };

  const isCurrentChat = (chatId) =>
    selectedChatRef.current?._id === chatId;

  const onSubmit = async (event) => {
    event.preventDefault();
    if (loading) return;

    const chatId = selectedChat?._id;
    const promptCopy = prompt;

    if (!user) {
      toast("Login to send a message");
      return;
    }

    if (!chatId) {
      toast.error("Select or create a chat before sending a message");
      return;
    }

    if (!promptCopy.trim()) return;

    const requestId = ++requestSequenceRef.current;
    const optimisticMessage = {
      role: "user",
      content: promptCopy,
      timestamp: Date.now(),
      isImage: false,
      isPublished: false,
    };

    setLoading(true);
    setPrompt("");
    setMessages((currentMessages) => [
      ...currentMessages,
      optimisticMessage,
    ]);

    try {
      const { data } = await axios.post(
        `/api/message/${mode}`,
        { chatId, prompt: promptCopy, isPublished },
        authConfig(token)
      );

      if (!data.success || !data.reply) {
        throw new Error(data.message || "Unable to send message");
      }

      const reply = {
        role: data.reply.role,
        content: data.reply.content,
        timestamp: data.reply.timestamp,
        isImage: Boolean(data.reply.isImage),
        isPublished: Boolean(data.reply.isPublished),
      };

      updateChatMessages(chatId, (currentMessages) => [
        ...currentMessages,
        optimisticMessage,
        reply,
      ]);

      if (isCurrentChat(chatId) && requestSequenceRef.current === requestId) {
        setMessages((currentMessages) => [
          ...currentMessages.filter((message) => message !== optimisticMessage),
          reply,
        ]);
      }

      // The message response has no credit balance. Refresh the authoritative
      // user record after the successful operation.
      void fetchUser();
    } catch (error) {
      updateChatMessages(chatId, (currentMessages) =>
        currentMessages.filter((message) => message !== optimisticMessage)
      );

      if (isCurrentChat(chatId) && requestSequenceRef.current === requestId) {
        setMessages((currentMessages) =>
          currentMessages.filter((message) => message !== optimisticMessage)
        );
        setPrompt(promptCopy);
      }

      toast.error(getErrorMessage(error));
    } finally {
      if (requestSequenceRef.current === requestId) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!containerRef.current) return;

    containerRef.current.scrollTo({
      top: containerRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages]);

  const creditCost = mode === "image" ? 2 : 1;

  return (
    <main className="flex min-w-0 flex-1 flex-col justify-between px-4 pb-5 pt-16 sm:px-6 md:p-8 xl:px-20 2xl:pr-40">
      <div
        ref={containerRef}
        className="flex-1 overflow-y-auto pb-5"
        aria-live="polite"
      >
        {messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-[#0077FF]">
            <img
              src={theme === "dark" ? assets.logo_full : assets.logo_full_dark}
              alt="SmartGPT"
              className="w-full max-w-56 sm:max-w-68"
            />
            <p className="mt-5 text-center text-4xl text-gray-400 sm:text-6xl dark:text-white">
              Ask me anything
            </p>
            {!selectedChat && (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Create a chat to get started.
              </p>
            )}
          </div>
        )}

        {messages.map((message, index) => (
          <Message
            key={message._id || `${message.timestamp}-${index}`}
            message={message}
            imagePrompt={
              message.isImage ? messages[index - 1]?.content : undefined
            }
          />
        ))}

        {loading && (
          <div
            className="loader flex items-center gap-1.5 px-4 py-3"
            aria-label="Assistant is generating a response"
          >
            <div className="h-1.5 w-1.5 animate-bounce rounded-full bg-gray-500 dark:bg-white" />
            <div className="h-1.5 w-1.5 animate-bounce rounded-full bg-gray-500 dark:bg-white" />
            <div className="h-1.5 w-1.5 animate-bounce rounded-full bg-gray-500 dark:bg-white" />
          </div>
        )}
      </div>

      {mode === "image" && (
        <label className="mx-auto mb-3 inline-flex items-center gap-2 text-sm">
          <input
            className="cursor-pointer"
            type="checkbox"
            checked={isPublished}
            onChange={(event) => setIsPublished(event.target.checked)}
            disabled={loading}
          />
          <span className="text-xs">
            Publish generated image to the community
          </span>
        </label>
      )}

      <form
        onSubmit={onSubmit}
        className="mx-auto flex w-full max-w-3xl items-center gap-3 rounded-2xl border border-sky-300 bg-sky-50 p-2.5 pl-3 shadow-sm dark:border-sky-900 dark:bg-[#0b2a3b]"
      >
        <label className="sr-only" htmlFor="message-mode">
          Response type
        </label>
        <select
          id="message-mode"
          onChange={(event) => setMode(event.target.value)}
          value={mode}
          disabled={loading}
          className="rounded-lg bg-transparent px-2 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[#0D9488]"
        >
          <option value="text">Text · 1 credit</option>
          <option value="image">Image · 2 credits</option>
        </select>
        <label className="sr-only" htmlFor="chat-prompt">
          Message
        </label>
        <input
          id="chat-prompt"
          onChange={(event) => setPrompt(event.target.value)}
          value={prompt}
          type="text"
          placeholder={
            selectedChat ? "Ask SmartGPT anything..." : "Create a chat first"
          }
          disabled={loading || !selectedChat}
          className="min-w-0 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-gray-400 focus-visible:ring-0"
          required
        />
        <span className="hidden text-xs text-gray-500 sm:inline dark:text-gray-400">
          {creditCost} credit{creditCost === 1 ? "" : "s"}
        </span>
        <button
          type="submit"
          disabled={loading || !selectedChat || !prompt.trim()}
          aria-label={loading ? "Sending message" : "Send message"}
          className="rounded-xl p-1 transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
        >
          <img
            src={loading ? assets.stop_icon : assets.send_icon}
            alt=""
            className="h-8 w-8"
          />
        </button>
      </form>
    </main>
  );
};

export default ChatBox;
