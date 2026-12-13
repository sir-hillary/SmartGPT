import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppContext } from "../Context/AppContext";
import { assets } from "../assets/assets";
import moment from "moment";
import toast from "react-hot-toast";
import { useLocation } from "react-router-dom";
import { authConfig, getErrorMessage } from "../utils/api";

const SideBar = ({ menuOpen, setMenuOpen, menuButtonRef }) => {
  const {
    chats,
    setSelectedChat,
    theme,
    setTheme,
    user,
    selectedChat,
    navigate,
    createNewChat,
    axios,
    token,
    setChats,
    fetchUserChats,
    setToken,
  } = useAppContext();
  const { pathname } = useLocation();
  const [search, setSearch] = useState("");
  const drawerRef = useRef(null);
  const closeButtonRef = useRef(null);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    requestAnimationFrame(() => menuButtonRef?.current?.focus());
  }, [menuButtonRef, setMenuOpen]);

  useEffect(() => {
    if (!menuOpen) return undefined;

    closeButtonRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [closeMenu, menuOpen]);

  const logout = () => {
    localStorage.removeItem("token");
    setToken(null);
    closeMenu();
    toast.success("Logged out successfully!");
  };

  const showNewChat =
    pathname !== "/" || Boolean(selectedChat?.messages?.length);

  const notifyComingSoon = (feature) => {
    toast(`${feature} is coming soon.`);
    closeMenu();
  };

  const deleteChat = async (e, chatId) => {
    try {
      e.stopPropagation()
      const isConfirmed = window.confirm(
        "Are you sure you want to delete this chat?"
      );
      if (!isConfirmed) return

      const { data } = await axios.post(
        "/api/chat/delete",
        { chatId },
        authConfig(token)
      );

      if (data.success) {
        setChats(prev => prev.filter(chat => chat._id !== chatId));
        await fetchUserChats();
        toast.success(data.message);
      }
    } catch (error) {
      toast.error(getErrorMessage(error));
    }
  };

  const filteredChats = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return chats;

    return chats.filter((chat) => {
      const searchableContent = [
        chat.name,
        ...(chat.messages || []).map((message) => message.content),
      ];

      return searchableContent.some(
        (value) =>
          typeof value === "string" &&
          value.toLowerCase().includes(query)
      );
    });
  }, [chats, search]);

  return (
    <>
      {menuOpen && (
        <button
          type="button"
          aria-label="Close navigation menu"
          className="fixed inset-0 z-30 bg-slate-950/45 backdrop-blur-[2px] md:hidden"
          onClick={closeMenu}
        />
      )}
      <aside
        ref={drawerRef}
        aria-label="Primary navigation"
        className={`shell-sidebar fixed left-0 top-0 z-40 flex h-screen min-w-72 flex-col border-r border-sky-200 p-3 transition-transform duration-300 dark:border-sky-900 md:static md:z-auto ${
          !menuOpen && "max-md:-translate-x-full"
        }`}
      >
      {/* Brand header */}
      <button
        type="button"
        onClick={() => {
          navigate("/");
          if (menuOpen) closeMenu();
        }}
        className="flex h-16 w-full items-center gap-3 rounded-xl px-2 text-left transition-colors hover:bg-sky-50 focus-visible:outline-sky-500 dark:hover:bg-sky-950/50"
        aria-label="Go to SmartGPT home"
      >
        <img
          src={assets.logo}
          alt=""
          className="h-10 w-10 shrink-0 object-contain"
        />
        <span className="flex items-center gap-1.5 text-xl font-bold tracking-tight text-[#0077FF] dark:text-[#38BDF8]">
          SmartGPT
          <span
            className="h-2 w-2 rounded-full bg-[#4ADE80]"
            aria-hidden="true"
          />
        </span>
      </button>
      <div className="absolute right-3 top-3">
        <button
          ref={closeButtonRef}
          type="button"
          aria-label="Close navigation menu"
          className="shell-icon-button md:hidden"
          onClick={closeMenu}
        >
          <img src={assets.close_icon} alt="" className="h-5 w-5 not-dark:invert" />
        </button>
      </div>

      {/* New Chat button */}
      {showNewChat && (
        <button
          type="button"
          className="shell-primary-button mt-2 flex w-full items-center justify-center gap-2 py-2.5 text-sm text-white"
          onClick={createNewChat}
        >
          <span className="text-xl leading-none" aria-hidden="true">+</span> New Chat
        </button>
      )}

      {/* Search Conversations */}
      <label className="shell-input mt-4 flex items-center gap-2 px-3 py-2.5">
        <img
          src={assets.search_icon}
          className="h-4 w-4 not-dark:invert"
          alt=""
        />
        <input
          onChange={(e) => setSearch(e.target.value)}
          value={search}
          type="text"
          placeholder="Search conversations"
          aria-label="Search conversations"
          className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-gray-400"
        />
      </label>

      {/* Recent Chats */}
      <div className="mt-5 flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500 dark:text-[#b1a6c0]">
          Recent chats
        </p>
        {search && (
          <span className="text-xs text-slate-400" aria-live="polite">
            {filteredChats.length}
          </span>
        )}
      </div>
      <div className="mt-3 flex-1 space-y-2 overflow-y-auto text-sm">
        {filteredChats.length > 0 ? filteredChats.map((chat) => (
            <div
              key={chat._id}
              className={`group flex items-center gap-1 rounded-xl border p-1 transition-colors ${
                selectedChat?._id === chat._id
                ? "border-[#0077FF]/60 bg-sky-50 dark:bg-sky-950/60"
                : "border-transparent hover:border-sky-200 hover:bg-emerald-50 dark:hover:border-sky-900 dark:hover:bg-teal-950/40"
              }`}
            >
              <button
                type="button"
                aria-current={selectedChat?._id === chat._id ? "page" : undefined}
                onClick={() => {
                navigate("/");
                setSelectedChat(chat);
                closeMenu();
                }}
                className="min-w-0 flex-1 rounded-lg px-3 py-2 text-left outline-none"
              >
                <p className="truncate font-medium">
                {chat.name || chat.messages?.[0]?.content || "New chat"}
                </p>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-[#b1a6c0]">
                {moment(chat.updatedAt).fromNow()}
                </p>
              </button>
              <button
                type="button"
                aria-label={`Delete ${chat.name || "chat"}`}
                className="shell-icon-button opacity-60 hover:opacity-100"
                onClick={(event) =>
                toast.promise(deleteChat(event, chat._id), {
                  loading: "Deleting...",
                })
                }
              >
                <img
                src={assets.bin_icon}
                className="h-4 w-4 not-dark:invert"
                alt=""
                />
              </button>
            </div>
          )) : (
            <p className="rounded-xl border border-dashed border-slate-300/70 px-3 py-4 text-xs text-slate-500 dark:border-white/10 dark:text-[#b1a6c0]">
              {search
                ? "No matching conversations. Try another search."
                : "No conversations yet. Select New Chat to begin."}
            </p>
          )}
      </div>

      {/* Workspace */}
      <div className="mt-4">
        <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500 dark:text-sky-200">
          Workspace
        </p>
        <div className="space-y-2">
          {["Prompt Templates", "Pinned Chats", "Export Chat"].map((feature) => (
            <button
              key={feature}
              type="button"
              onClick={() => notifyComingSoon(feature)}
              className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-sm text-slate-700 transition-colors hover:border-emerald-300 hover:bg-emerald-50 focus-visible:outline-emerald-600 dark:border-sky-900 dark:bg-slate-900/40 dark:text-sky-100 dark:hover:border-teal-700 dark:hover:bg-teal-950/40"
            >
              <span>{feature}</span>
              <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 dark:border-teal-700 dark:bg-teal-950/60 dark:text-emerald-300">
                Coming soon
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Community images */}

      <button
        type="button"
        onClick={() => {
          navigate("/community");
          closeMenu();
        }}
        className="shell-secondary-button mt-4 flex w-full items-center gap-2 p-3 text-left text-sm"
      >
        <img
          src={assets.gallery_icon}
          alt=""
          className="h-4 w-4 not-dark:invert"
        />
        <span>Community Images</span>
      </button>

      {/* Credit purchase options */}

      <button
        type="button"
        onClick={() => {
          navigate("/credits");
          closeMenu();
        }}
        className="shell-secondary-button mt-3 flex w-full items-center gap-2 p-3 text-left text-sm"
      >
        <img
          src={assets.diamond_icon}
          alt=""
          className="h-4 w-4 dark:invert"
        />
        <span className="flex flex-col">
          <span>Credits: {user?.credits ?? 0}</span>
          <span className="text-xs text-gray-400">
            Purchase credits to continue using SmartGPT
          </span>
        </span>
      </button>

      {/* theme toggler */}
      <div className="shell-secondary-button mt-3 flex items-center justify-between gap-2 p-3">
        <div className="flex items-center gap-2 text-sm">
          <img
            src={assets.theme_icon}
            className="h-4 w-4 not-dark:invert"
            alt=""
        />
          <p>Dark Mode</p>
        </div>
        <label className="relative inline-flex cursor-pointer">
          <input
            onChange={() => setTheme(theme === "dark" ? "light" : "dark")}
            type="checkbox"
            className="sr-only peer"
            checked={theme === "dark"}
          />
          <div className="h-5 w-9 rounded-full bg-slate-400 transition-all peer-checked:bg-[#0D9488]"></div>
          <span className="absolute left-1 top-1 w-3 h-3 bg-white rounded-full transition-transform peer-checked:translate-x-4"></span>
        </label>
      </div>

      {/* User Account  */}
      <div className="shell-secondary-button mt-3 flex items-center gap-3 p-3">
        <img
          src={assets.user_icon}
          alt="user-icon"
          className="h-7 w-7 rounded-full"
        />
        <p>{user ? user.name : "Login with your account."}</p>
        {user && (
          <button
            type="button"
            aria-label="Log out"
            className="shell-icon-button ml-auto"
            onClick={logout}
          >
            <img src={assets.logout_icon} alt="" className="h-5 w-5 not-dark:invert" />
          </button>
        )}
      </div>
      </aside>
    </>
  );
};

export default SideBar;
