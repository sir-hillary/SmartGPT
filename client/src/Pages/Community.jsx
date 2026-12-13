import React, { useCallback, useEffect, useState } from "react";
import { useAppContext } from "../Context/AppContext";
import { getErrorMessage } from "../utils/api";

const Community = () => {
  const [images, setImages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const { axios } = useAppContext();

  const fetchImages = useCallback(async () => {
    setLoading(true);
    setErrorMessage("");

    try {
      const { data } = await axios.get("/api/user/published-images");
      if (data.success) {
        setImages(
          Array.isArray(data.images)
            ? data.images.filter(
                (image) =>
                  typeof image?.imageUrl === "string" &&
                  image.imageUrl.trim()
              )
            : []
        );
      } else {
        setErrorMessage(data.message || "Unable to load community images.");
      }
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Unable to load community images."));
    } finally {
      setLoading(false);
    }
  }, [axios]);

  useEffect(() => {
    fetchImages();
  }, [fetchImages]);

  return (
    <main className="h-full w-full overflow-y-auto px-5 py-10 sm:px-8 xl:px-12">
      <div className="mx-auto max-w-7xl">
        <div className="mb-8">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[#0077FF] dark:text-[#38BDF8]">
            Community
          </p>
          <h1 className="mt-2 text-3xl font-semibold text-slate-900 dark:text-white">
            Images from SmartGPT creators
          </h1>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={fetchImages}
              className="shrink-0 font-semibold underline"
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex min-h-64 items-center justify-center" aria-label="Loading community images">
            <div className="h-10 w-10 animate-spin rounded-full border-4 border-sky-200 border-t-[#0077FF]" />
          </div>
        ) : images.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-sky-300 px-6 py-16 text-center dark:border-sky-900">
            <h2 className="text-lg font-semibold text-slate-800 dark:text-white">
              No published images yet
            </h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-sky-200">
              Generated images shared with the community will appear here.
            </p>
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {images.map((item, index) => {
              const creator = item.userName || "SmartGPT creator";
              return (
                <a
                  key={`${item.imageUrl}-${index}`}
                  href={item.imageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group overflow-hidden rounded-2xl border border-sky-200 bg-white shadow-sm transition hover:-translate-y-1 hover:shadow-lg dark:border-sky-900 dark:bg-[#0b2a3b]"
                >
                  <img
                    src={item.imageUrl}
                    alt={`Generated image shared by ${creator}`}
                    className="aspect-square w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                  <div className="flex items-center justify-between gap-3 px-4 py-3">
                    <p className="truncate text-sm font-medium text-slate-700 dark:text-sky-100">
                      {creator}
                    </p>
                    <span className="text-xs text-slate-400">Open</span>
                  </div>
                </a>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
};

export default Community;
