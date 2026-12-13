export const authConfig = (token, config = {}) => ({
  ...config,
  headers: {
    ...(config.headers || {}),
    Authorization: token,
  },
});

export const getErrorMessage = (error, fallback = "Something went wrong") => {
  const responseData = error?.response?.data;
  const candidates = [
    responseData?.message,
    responseData?.error?.message,
    typeof responseData?.error === "string" ? responseData.error : null,
    error?.message,
    fallback,
  ];

  return candidates.find(
    (message) => typeof message === "string" && message.trim()
  );
};

export const isUnauthorizedError = (error) =>
  error?.response?.status === 401;
