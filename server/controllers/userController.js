import User from "../models/User.js";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import Chat from "../models/Chat.js";

//generate jwt token
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: "30d" });
};

const getSafeUser = (user) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  credits: user.credits,
});

//API to register a new user

export const registerUser = async (req, res) => {
  const { name, email, password } = req.body;

  if (
    typeof name !== "string" ||
    typeof email !== "string" ||
    typeof password !== "string" ||
    !name.trim() ||
    !email.trim() ||
    !password
  ) {
    return res.status(400).json({
      success: false,
      message: "Name, email, and password are required",
    });
  }

  try {
    const userExists = await User.findOne({ email });

    if (userExists) {
      return res.status(409).json({
        success: false,
        message: "User already exists",
      });
    }

    const user = await User.create({ name, email, password });
    const token = generateToken(user._id);

    return res.json({ success: true, token });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "User already exists",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to register user",
    });
  }
};

//API to loginUser
export const loginUser = async (req, res) => {
  const { email, password } = req.body;

  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !email.trim() ||
    !password
  ) {
    return res.status(400).json({
      success: false,
      message: "Email and password are required",
    });
  }

  try {
    const user = await User.findOne({ email }).select("+password");
    if (user) {
      const isMatch = await bcrypt.compare(password, user.password);

      if (isMatch) {
        const token = generateToken(user._id);
        return res.status(200).json({
          success: true,
          token,
        });
      }
    }

    return res.status(401).json({
        success: false,
        message: "Invalid email or password. Please try again"
    })
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Unable to login",
    });
  }
};

//API to get the user

export const getUser = async (req, res) => {
  return res.json({
    success: true,
    user: getSafeUser(req.user),
  });
}

//api to get published images

export const getPublishedImages = async (req, res) => {
  try {
    const publishedImageMessage = await Chat.aggregate([
      {$unwind : "$messages"},
      {
        $match: {
          "messages.isImage": true,
          "messages.isPublished": true
        }
      },
      {
        $project: {
          _id: 0,
          imageUrl: "$messages.content",
          userName: "$userName"
        }
      }
    ])

    res.json({
      success: true,
      images: publishedImageMessage.reverse()
    })
  } catch (error) {
    return res.json({
      success: false,
      message: error.message
    })
  }
}