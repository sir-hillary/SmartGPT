import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppContext } from "../Context/AppContext";
import { getErrorMessage } from "../utils/api";

const MAX_REFRESH_ATTEMPTS = 10;
const REFRESH_INTERVAL_MS = 1000;

const Loading = () => {
  const navigate = useNavigate();
  const { fetchUser, token } = useAppContext();
  const fetchUserRef = useRef(fetchUser);
  const [attempt, setAttempt] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    fetchUserRef.current = fetchUser;
  }, [fetchUser]);

  useEffect(() => {
    let cancelled = false;
    let timeoutId;
    let currentAttempt = 0;

    const refreshUser = async () => {
      if (!token) {
        navigate("/", { replace: true });
        return;
      }

      currentAttempt += 1;
      setAttempt(currentAttempt);
      const refreshed = await fetchUserRef.current({ notify: false });

      if (cancelled) return;
      if (refreshed) {
        navigate("/", { replace: true });
        return;
      }

      if (currentAttempt >= MAX_REFRESH_ATTEMPTS) {
        setErrorMessage("We could not confirm the latest account balance yet.");
        return;
      }

      timeoutId = window.setTimeout(refreshUser, REFRESH_INTERVAL_MS);
    };

    refreshUser().catch((error) => {
      if (!cancelled) {
        setErrorMessage(getErrorMessage(error, "Unable to refresh your account."));
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [navigate, token]);

  return (
    <main className="flex h-screen w-screen items-center justify-center bg-[#071a2b] px-6 text-white">
      <div className="w-full max-w-md rounded-3xl border border-sky-800 bg-[#0b2238] p-8 text-center shadow-2xl">
        {!errorMessage ? (
          <>
            <div
              className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-white/30 border-t-white"
              aria-label="Refreshing account"
            />
            <h1 className="mt-6 text-xl font-semibold">
              Confirming your account
            </h1>
            <p className="mt-2 text-sm text-white/70">
              Refreshing your user and credit balance...
            </p>
            <p className="mt-4 text-xs text-white/50">
              Attempt {attempt} of {MAX_REFRESH_ATTEMPTS}
            </p>
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold">Refresh is taking longer</h1>
            <p className="mt-3 text-sm text-white/75">{errorMessage}</p>
            <button
              type="button"
              onClick={() => navigate("/", { replace: true })}
              className="mt-6 rounded-xl bg-[#38BDF8] px-5 py-2.5 text-sm font-semibold text-[#071a2b] hover:bg-[#4ADE80]"
            >
              Continue to SmartGPT
            </button>
          </>
        )}
      </div>
    </main>
  );
};

export default Loading;
