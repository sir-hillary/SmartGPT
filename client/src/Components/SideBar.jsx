import React, { useState } from "react";
import { useAppContext } from "../Context/AppContext";
import { assets } from "../assets/assets";
import moment from "moment";
import toast from "react-hot-toast";

const SideBar = ({ menuOpen, setMenuOpen }) => {
  const {
    chats,
    setSelectedChat,
    theme,
    setTheme,
    user,
    navigate,
    createNewChat,
    axios,
    token,
    setChats,
    fetchUserChats,
    setToken,
  } = useAppContext();
  const [search, setSearch] = useState("");

  const logout = () => {
    localStorage.removeItem("token");
    setToken(null);
    toast.success("Logged out successfully!");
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
        { headers: { Authorization: token } }
      );

      if (data.success) {
        setChats(prev => prev.filter(chat => chat._id !== chatId));
        await fetchUserChats();
        toast.success(data.message);
      }
    } catch (error) {
      toast.error(error.message);
    }
  };

  return (
    <div
      className={`flex flex-col  h-screen min-w-72 p-3 dark:bg-gradient-to-b from-[#242124]/30 to-[#000000]/30 border-r border-[#80609F]/30 backdrop-blur-3xl transtion-all duration-500 max-md:absolute left-0 z-1 ${
        !menuOpen && "max-md:-translate-x-full"
      }`}
    >
      {/* the logo */}
      <img
        src={theme === "dark" ? assets.logo_full : assets.logo_full_dark}
        alt="smartGPT logo"
        className="max-w-[120px] w-full h-auto object-contain"
      />

      {/* New Chat button */}
      <button
        className="flex justify-center items-center w-full py-2 mt-1 text-white bg-gradient-to-r from-[#A456F7] to-[#3D81F6] text-sm rounded-md cursor-pointer"
        onClick={createNewChat}
      >
        <span className="mr-2 text-xl">+</span> New Chat
      </button>

      {/* Search Conversations */}
      <div className="flex items-center gap-2 p-3 mt-4 border border-gray-400 dark:border-white/20 rounded-md">
        <img
          src={assets.search_icon}
          className="w-4 not-dark:invert"
          alt="search-icon"
        />
        <input
          onChange={(e) => setSearch(e.target.value)}
          type="text"
          placeholder="Search Conversations"
          className="text-xs placeholder:text-gray-400 outline-none"
        />
      </div>

      {/* Recent Chats */}
      {chats.length > 0 && <p className="mt-4 text-sm">Recent Chats</p>}
      <div className="flex-1 overflow-y-scroll mt-3 text-sm space-y-3">
        {chats
          .filter((chat) =>
            chat.messages[0]
              ? chat.messages[0]?.content
                  .toLowerCase()
                  .includes(search.toLowerCase())
              : chat.name.toLowerCase().includes(search.toLowerCase())
          )
          .map((chat) => (
            <div
              key={chat._id}
              onClick={() => {
                navigate("/");
                setSelectedChat(chat);
                setMenuOpen(false);
              }}
              className="p-2 px-4 dark:bg-[#57317c]/10 border border-gray-300 dark:border-[#80609f]/15 rounded-md cursor-pointer flex justify-between group"
            >
              <div>
                <p className="truncate w-full">
                  {chat.messages.length > 0
                    ? chat.messages[0].content.slice(0, 32)
                    : chat.name}
                </p>
                <p className="text-xs text-gray-500 dark:text-[#b1a6c0]">
                  {moment(chat.updatedAt).fromNow()}
                </p>
              </div>
              <img
                src={assets.bin_icon}
                className="hidden group-hover:block w-4 cursor-pointer not-dark:invert"
                alt="bin-icon"
                onClick={e => toast.promise(deleteChat(e, chat._id), {loading: 'deleting...'})}
              />
            </div>
          ))}
      </div>

      {/* Community images */}

      <div
        onClick={() => {
          navigate("/community");
          setMenuOpen(false);
        }}
        className="flex items-center gap-2 p-3 mt-4 border border-gray-300 dark:border-white/20 rounded-md cursor-pointer hover:scale-103 transition-all "
      >
        <img
          src={assets.gallery_icon}
          alt="gallery-icon"
          className="w-4.5 not-dark:invert"
        />
        <div className="flex flex-col  text-sm">
          <p>Community Images</p>
        </div>
      </div>

      {/* Credit purchase options */}

      <div
        onClick={() => {
          navigate("/credits");
          setMenuOpen(false);
        }}
        className="flex items-center gap-2 p-3 mt-4 border border-gray-300 dark:border-white/20 rounded-md cursor-pointer hover:scale-103 transition-all "
      >
        <img
          src={assets.diamond_icon}
          alt="diamond-icon"
          className="w-4.5 dark:invert"
        />
        <div className="flex flex-col  text-sm">
          <p>Credits : {user?.credits}</p>
          <p className="text-xs text-gray-400">
            Purchase credits to continue using smartGPT
          </p>
        </div>
      </div>

      {/* theme toggler */}
      <div className="flex items-center justify-between gap-2 p-3 mt-4 border border-gray-300 dark:border-white/15 rounded-md">
        <div className="flex items-center gap-2 text-sm">
          <img
            src={assets.theme_icon}
            alt="theme-icon"
            className="w-4 not-dark:invert"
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
          <div className="w-9 h-5 bg-gray-400 rounded-full peer-checked:bg-purple-600 transition-all"></div>
          <span className="absolute left-1 top-1 w-3 h-3 bg-white rounded-full transition-transform peer-checked:translate-x-4"></span>
        </label>
      </div>

      {/* User Account  */}
      <div className="flex items-center gap-3 p-3 mt0-4 border border-gray-300 dark:border-white/15 rounded-md cursor-pointer group">
        <img
          src={assets.user_icon}
          alt="user-icon"
          className="w-7 rounded-full"
        />
        <p>{user ? user.name : "Login with your account."}</p>
        {user && (
          <img
            src={assets.logout_icon}
            alt="logout-icon"
            className="h-5 cursor-pointer hidden not-dark:invert group-hover:block"
            onClick={logout}
          />
        )}
      </div>
      <img
        onClick={() => setMenuOpen(!menuOpen)}
        src={assets.close_icon}
        alt="close-icon"
        className="absolute top-3 right-3 w-5 h-5 cursor-pointer md:hidden not-dark:invert"
      />
    </div>
  );
};

export default SideBar;
