import mongoose from "mongoose";
import { config } from "./env.js";

mongoose.connection.on("connected", () => console.log("Database connected"));
mongoose.connection.on("disconnected", () => console.warn("Database disconnected"));
mongoose.connection.on("error", (error) =>
  console.error("Database error:", error.message)
);

const connectDB = async () => {
  try {
    await mongoose.connect(config.mongoUri, {
      serverSelectionTimeoutMS: 5000,
    });
    return mongoose.connection;
  } catch (error) {
    console.error("Database connection failed:", error.message);
    throw error;
  }
};

export const isDatabaseReady = () => mongoose.connection.readyState === 1;

export const closeDatabase = async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
};

export default connectDB;