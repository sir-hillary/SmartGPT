import "dotenv/config";

const requiredEnvironmentVariables = [
  "MONGO_URI",
  "JWT_SECRET",
  "GEMINI_API_KEY",
  "IMAGEKIT_PUBLIC_KEY",
  "IMAGEKIT_PRIVATE_KEY",
  "IMAGEKIT_URL_ENDPOINT",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
];

const missingEnvironmentVariables = requiredEnvironmentVariables.filter(
  (name) => !process.env[name]?.trim()
);

if (missingEnvironmentVariables.length > 0) {
  throw new Error(
    `Missing required environment variables: ${missingEnvironmentVariables.join(", ")}`
  );
}

const withDefaultDatabase = (uri) => {
  const [baseUri, query] = uri.split("?");
  const authorityAndPath = baseUri.split("://")[1] || "";
  const databasePath = authorityAndPath.split("/").slice(1).join("/");

  if (databasePath) {
    return uri;
  }

  return `${baseUri}/smartgpt${query ? `?${query}` : ""}`;
};

export const config = {
  nodeEnv: process.env.NODE_ENV || "development",
  port: Number.parseInt(process.env.PORT || "3000", 10),
  mongoUri: withDefaultDatabase(process.env.MONGO_URI),
};
