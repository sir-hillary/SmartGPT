import React, { useState } from "react";
import { useAppContext } from "../Context/AppContext";
import { getErrorMessage } from "../utils/api";

const LogIn = () => {
  const [state, setState] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const { axios, setToken } = useAppContext();

  const isRegistering = state === "register";

  const switchMode = () => {
    if (isSubmitting) return;
    setState(isRegistering ? "login" : "register");
    setErrorMessage("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;

    setErrorMessage("");
    setIsSubmitting(true);

    try {
      const url = isRegistering ? "/api/user/register" : "/api/user/login";
      const payload = isRegistering
        ? { name, email, password }
        : { email, password };
      const { data } = await axios.post(url, payload);

      if (!data.success) {
        setErrorMessage(data.message || "Unable to authenticate");
        return;
      }

      setToken(data.token);
      localStorage.setItem("token", data.token);
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="w-full max-w-md px-4">
      <form
        onSubmit={handleSubmit}
        className="rounded-3xl border border-sky-200 bg-white p-6 text-slate-600 shadow-2xl shadow-sky-950/20 sm:p-9"
      >
        <div className="mb-8 text-center">
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#0077FF]">
            SmartGPT
          </p>
          <h1 className="mt-3 text-3xl font-semibold text-slate-900">
            {isRegistering ? "Create your account" : "Welcome back"}
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            {isRegistering
              ? "Start exploring intelligent conversations."
              : "Sign in to continue your conversations."}
          </p>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
          >
            {errorMessage}
          </div>
        )}

        <div className="space-y-4">
          {isRegistering && (
            <label className="block text-sm font-medium text-slate-700">
              Name
              <input
                onChange={(event) => {
                  setName(event.target.value);
                  setErrorMessage("");
                }}
                value={name}
                placeholder="Your name"
                className="mt-1.5 w-full rounded-xl border border-sky-200 bg-white px-3.5 py-3 outline-none transition focus:border-[#0077FF] focus:ring-2 focus:ring-sky-200"
                type="text"
                autoComplete="name"
                required
                disabled={isSubmitting}
              />
            </label>
          )}

          <label className="block text-sm font-medium text-slate-700">
            Email
            <input
              onChange={(event) => {
                setEmail(event.target.value);
                setErrorMessage("");
              }}
              value={email}
              placeholder="you@example.com"
              className="mt-1.5 w-full rounded-xl border border-sky-200 bg-white px-3.5 py-3 outline-none transition focus:border-[#0077FF] focus:ring-2 focus:ring-sky-200"
              type="email"
              autoComplete="email"
              required
              disabled={isSubmitting}
            />
          </label>

          <label className="block text-sm font-medium text-slate-700">
            Password
            <span className="relative mt-1.5 block">
              <input
                onChange={(event) => {
                  setPassword(event.target.value);
                  setErrorMessage("");
                }}
                value={password}
                placeholder="At least 8 characters"
                className="w-full rounded-xl border border-sky-200 bg-white px-3.5 py-3 pr-20 outline-none transition focus:border-[#0077FF] focus:ring-2 focus:ring-sky-200"
                type={showPassword ? "text" : "password"}
                autoComplete={isRegistering ? "new-password" : "current-password"}
                minLength={8}
                required
                disabled={isSubmitting}
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-medium text-[#0D9488] hover:bg-emerald-50"
                aria-label={showPassword ? "Hide password" : "Show password"}
                disabled={isSubmitting}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </span>
          </label>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          aria-busy={isSubmitting}
          className="mt-6 w-full rounded-xl bg-[#0077FF] py-3 font-medium text-white transition hover:bg-[#005fcc] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting
            ? isRegistering
              ? "Creating account..."
              : "Signing in..."
            : isRegistering
              ? "Create account"
              : "Sign in"}
        </button>

        <p className="mt-6 text-center text-sm text-slate-500">
          {isRegistering ? "Already have an account?" : "New to SmartGPT?"}{" "}
          <button
            type="button"
            onClick={switchMode}
            className="font-semibold text-[#0D9488] hover:text-[#087f75]"
            disabled={isSubmitting}
          >
            {isRegistering ? "Sign in" : "Create one"}
          </button>
        </p>
      </form>
    </main>
  );
};

export default LogIn;
