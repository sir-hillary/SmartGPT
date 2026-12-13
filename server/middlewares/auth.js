import jwt from "jsonwebtoken";
import User from "../models/User.js";

export const protect = async (req, res, next) => {
  const authorization = req.headers.authorization;

  if (typeof authorization !== "string" || authorization.trim() === "") {
    return res.status(401).json({
      success: false,
      message: "Not authorized",
    });
  }

  const parts = authorization.trim().split(/\s+/);
  const token =
    parts.length === 1
      ? parts[0]
      : parts.length === 2 && parts[0].toLowerCase() === "bearer"
        ? parts[1]
        : null;

  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Not authorized",
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (
      typeof decoded !== "object" ||
      decoded === null ||
      typeof decoded.id !== "string"
    ) {
      throw new Error("Invalid token payload");
    }

    const user = await User.findById(decoded.id);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Not authorized",
      });
    }

    req.user = user;
    return next();
  } catch {
    return res.status(401).json({
      success: false,
      message: "Not authorized",
    });
  }
};