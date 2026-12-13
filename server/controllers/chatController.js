import mongoose from "mongoose";
import Chat from "../models/Chat.js";

//API controller for creating a new chat

export const createChat = async (req, res) => {
  try {
    const userId = req.user._id;

    const chatData = {
      userId,
      messages: [],
      name: "New Chat",
      userName: req.user.name,
    };

    await Chat.create(chatData);

    res.json({
      success: true,
      message: "Chat created!",
    });
  } catch (error) {
    res.json({
      success: false,
      message: error.message,
    });
  }
};
 
//API controller for getting all chats.

export const getChats = async (req, res) => {
    try {
        const userId = req.user._id;
        const chats = await Chat.find({userId}).sort({updatedAt: -1})
        
        res.json({
            success: true,
            chats
        })
    } catch (error) {
        res.json({
            success: false,
            message: error.message
        })
    }
}


//API controller to delete a chat

export const deleteChat = async (req,res) => {
    const { chatId } = req.body || {}

    if (typeof chatId !== "string" || !mongoose.Types.ObjectId.isValid(chatId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid chat id"
        })
    }

    try {
        const userId = req.user._id;

        const result = await Chat.deleteOne({ _id: chatId, userId: String(userId) })

        if (result.deletedCount === 0) {
            return res.status(404).json({
                success: false,
                message: "Chat not found"
            })
        }

        return res.json({
            success: true,
            message: 'Chat deleted!'
        })
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: "Unable to delete chat"
        })
    }
}
