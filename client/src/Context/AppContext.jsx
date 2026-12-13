/* eslint-disable no-unused-vars */
/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import { dummyChats } from "../assets/assets";
import axios from "axios";
import toast from "react-hot-toast";
import {
  authConfig,
  getErrorMessage,
  isUnauthorizedError,
} from "../utils/api";

const configuredServerUrl = import.meta.env.VITE_SERVER_URL?.trim();
axios.defaults.baseURL = configuredServerUrl
  ? configuredServerUrl.replace(/\/+$/, "")
  : undefined;

const AppContext = createContext();

export const AppContextProvider = ({ children }) => {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [chats, setChats] = useState([]);
  const [selectedChat, setSelectedChat] = useState(null);
  const [theme, setTheme] = useState(localStorage.getItem("theme") || "light");
  const [token, setToken] = useState(localStorage.getItem("token") || null);
  const [loadingUser, setLoadingUser] = useState(true);

  const clearSession = useCallback(() => {
    localStorage.removeItem("token");
    setToken(null);
    setUser(null);
    setChats([]);
    setSelectedChat(null);
  }, []);

  useEffect(() => {
    const interceptorId = axios.interceptors.response.use(
      (response) => response,
      (error) => {
        if (isUnauthorizedError(error)) {
          clearSession();
        }
        return Promise.reject(error);
      }
    );

    return () => axios.interceptors.response.eject(interceptorId);
  }, [clearSession]);

  const fetchUser = useCallback(async ({ notify = true } = {}) => {
    try {
      const { data } = await axios.get("/api/user/data", authConfig(token));

      if (data.success) {
        setUser(data.user);
        return true;
      } else {
        if (notify) toast.error(data.message);
      }
    } catch (error) {
      if (notify && !isUnauthorizedError(error)) {
        toast.error(getErrorMessage(error));
      }
    } finally {
      setLoadingUser(false);
    }

    return false;
  }, [token]);

  const fetchUserChats = useCallback(async () => {
    try {
      const { data } = await axios.get("/api/chat/get", authConfig(token));
      if (data.success) {
        setChats(data.chats);
        if (data.chats.length === 0) {
          await axios.get("/api/chat/create", authConfig(token));
          return fetchUserChats();
        }
        setSelectedChat(data.chats[0]);
      } else {
        toast.error(data.message);
      }
    } catch (error) {
      if (!isUnauthorizedError(error)) {
        toast.error(getErrorMessage(error));
      }
    }
  }, [token]);

  const createNewChat = useCallback(async () => {
    try {
      if (!user) return toast("Login to create a new chat");
      navigate("/");
      await axios.get("/api/chat/create", authConfig(token));
      await fetchUserChats();
    } catch (error) {
      if (!isUnauthorizedError(error)) {
        toast.error(getErrorMessage(error));
      }
    }
  }, [fetchUserChats, navigate, token, user]);

  useEffect(() => {
    if (theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
    localStorage.setItem("theme", theme);
  }, [theme]);

  useEffect(() => {
    if (user) {
      fetchUserChats();
    } else {
      setChats([]);
      setSelectedChat(null);
    }
  }, [fetchUserChats, user]);

  useEffect(() => {
    if(token){
      fetchUser();
    }else{
      setUser(null)
      setChats([]);
      setSelectedChat(null);
      setLoadingUser(false)
    } 
  }, [fetchUser, token]);

  const value = {
    navigate,
    user,
    setUser,
    fetchUser,
    chats,
    setChats,
    selectedChat,
    setSelectedChat,
    theme,
    setTheme,
    createNewChat,
    loadingUser,
    fetchUserChats,
    token,
    setToken,
    axios,
    authConfig
  };
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useAppContext = () => useContext(AppContext);
