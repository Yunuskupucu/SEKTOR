import Message from "../models/message.model.js";
import User from "../models/user.model.js";
import { reviewText, logRemoval, REMOVED_CONTENT } from "./moderation.js";

export const handleSendMessage = async ({ user_id, channel_id, content }) => {
  const review = await reviewText(content);

  const newMessage = await Message.create({
    user_id,
    channel_id,
    content: review.removed ? REMOVED_CONTENT : content,
    status: review.removed ? "removed" : "active",
    removal_reason: review.removed ? "moderation" : null,
  });

  if (review.removed) {
    await logRemoval({ message_id: newMessage.id, user_id, category: review.category, source: "mesaj" });
  }

  return Message.findByPk(newMessage.id, {
    include: [{ model: User, attributes: ["id", "fullname", "profile_picture_url"] }],
  });
};
