import React, { useRef, useState } from "react";
import SideBar from "./Components/SideBar";
import { Route, Routes, useLocation } from "react-router-dom";
import ChatBox from "./Components/ChatBox";
import Credits from "./Pages/Credits";
import Community from "./Pages/Community";
import {assets} from './assets/assets'
import './assets/prism.css'
import Loading from "./Pages/Loading";
import { useAppContext } from "./Context/AppContext";
import LogIn from "./Pages/LogIn";
import {Toaster} from 'react-hot-toast';

const App = () => {

  const { user,loadingUser } = useAppContext();

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuButtonRef = useRef(null);
  const { pathname } = useLocation();

  if(pathname === '/loading' || loadingUser){
    return <Loading />
  }

  return (
    <>
    <Toaster />
    {!isMenuOpen && (
      <button
        ref={menuButtonRef}
        type="button"
        aria-label="Open navigation menu"
        className="shell-menu-button absolute left-3 top-3 z-20 rounded-lg p-2 md:hidden"
        onClick={() => setIsMenuOpen(true)}
      >
        <img src={assets.menu_icon} className="h-6 w-6 not-dark:invert" alt="" />
      </button>
    )}

    {user ? (
      <div className="app-shell dark:text-white">
        <div className="flex h-screen w-screen overflow-hidden">
          <SideBar
            setMenuOpen={setIsMenuOpen}
            menuOpen={isMenuOpen}
            menuButtonRef={menuButtonRef}
          />
          <Routes>
            <Route path="/" element={<ChatBox />} />
            <Route path="/credits" element={<Credits />} />
            <Route path="/community" element={<Community />} />
          </Routes>
        </div>
      </div>
    ) : (
      <div className="flex h-screen w-screen items-center justify-center bg-[#071a2b]">
          <LogIn />
      </div>
    )}
    </>
  );
};

export default App;
