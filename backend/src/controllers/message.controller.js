import { Op } from "sequelize";
import Message from "../models/message.model.js";
import User from "../models/user.model.js";
import Channel from "../models/channel.model.js";
import { validationResult } from "express-validator";
import { handleSendMessage } from "../lib/handleSendMessage.js";
import { uploadBufferToCloudinary } from "../lib/uploadToCloudinary.js";
import { handleAiReply } from '../lib/handleAiReply.js';
import { reviewText, reviewFile, logRemoval, REMOVED_CONTENT } from "../lib/moderation.js";

const withAttachmentUrl = (req, msg) => {
  const j = typeof msg.toJSON === "function" ? msg.toJSON() : msg;
  const a = j.attachment;

  // Cloudinary tam URL ise aynen dön
  if (a && /^https?:\/\//i.test(a)) {
    return { ...j, attachment_url: a };
  }


  if (a && a.startsWith("/")) {
    const baseUrl = `${req.protocol}://${req.get("host")}`;
    return { ...j, attachment_url: `${baseUrl}${a}` };
  }

  return { ...j, attachment_url: null };
};

// --- LAZY LOADING + LOG
export const getMessagesByChannel = async (req, res, next) => {
  const { channel_id } = req.params;


  const rid = Math.random().toString(36).slice(2, 8).toUpperCase();

  const limitRaw = parseInt(req.query.limit, 10);
  const limit = Math.min(Number.isFinite(limitRaw) ? limitRaw : 15, 100);

  // cursorlar
  const beforeTsMs = req.query.beforeTs ? Number(req.query.beforeTs) : null;
  const beforeId = req.query.beforeId ? Number(req.query.beforeId) : null;
  const beforeTs = Number.isFinite(beforeTsMs) ? new Date(beforeTsMs) : null;

  // Parametre logları
  console.log(
    `[${rid}] GET /messages/${channel_id} | limit=${limit} | beforeTs=${beforeTsMs} | beforeId=${beforeId}`
  );


  if (req.query.beforeTs && !Number.isFinite(beforeTsMs)) {
    console.warn(`[${rid}] beforeTs geçersiz:`, req.query.beforeTs);
  }

  try {
    const where = { channel_id };

    // Cursor koşulu
    if (beforeTs) {
      where[Op.or] = [
        { timestamp: { [Op.lt]: beforeTs } },
        ...(Number.isFinite(beforeId)
          ? [
              {
                [Op.and]: [{ timestamp: beforeTs }, { id: { [Op.lt]: beforeId } }],
              },
            ]
          : []),
      ];
    }

  
    console.log(
      `[${rid}] WHERE özet:`,
      JSON.stringify(
        {
          channel_id,
          hasCursor: !!beforeTs,
          orBranches: beforeTs ? (Number.isFinite(beforeId) ? 2 : 1) : 0,
        },
        null,
        0
      )
    );

    console.time(`[${rid}] Message.findAll`);
    const rows = await Message.findAll({
      where,
      include: [{ model: User, attributes: ["id", "fullname","profile_picture_url"] }],
      order: [
        ["timestamp", "DESC"], 
        ["id", "DESC"],        
      ],
      limit,
      
    });
    console.timeEnd(`[${rid}] Message.findAll`);

   
    const items = rows.reverse().map((m) => withAttachmentUrl(req, m));

    // Cursor üretimi
    const oldest = rows.length ? rows[rows.length - 1] : null;
    const next =
      oldest
        ? {
            beforeTs: new Date(oldest.timestamp).getTime(),
            beforeId: oldest.id,
          }
        : null;

    const hasMore = rows.length === limit;

    console.log(
      ` [${rid}] Sonuç: count=${rows.length} | hasMore=${hasMore} | next=${next ? `${next.beforeTs}/${next.beforeId}` : "null"}`
    );

    // Çok küçük performans / index uyarısı 
    if (rows.length === 0 && beforeTs && !beforeId) {
      console.log(
        ` [${rid}] Performans: (channel_id, timestamp) üzerine index önerilir. (örn: CREATE INDEX idx_msg_ch_ts ON messages(channel_id, timestamp DESC);)`
      );
    }

    res.status(200).json({ items, next, hasMore });
  } catch (error) {
    return next(error);
  }
};


export const sendMessage = async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { channel_id, content } = req.body;
  // Gönderen her zaman oturumdaki kullanıcıdır (protectRoute); gövdedeki user_id dikkate alınmaz.
  const user_id = req.user.id;

  try {
    const channel = await Channel.findByPk(channel_id);
    if (!channel) {
      return res.status(404).json({ message: 'Kanal bulunamadı' });
    }


    const fullMessage = await handleSendMessage({ user_id, channel_id, content });
    const payload = withAttachmentUrl(req, fullMessage);

    const io = req.app.get('io');
io.to(String(channel_id)).emit("newMessage", payload);

    res.status(201).json(payload);


    const AI_TRIGGER = /@ai\b/i;
    if (AI_TRIGGER.test(content) && fullMessage.status !== 'removed') {

      handleAiReply({
        channel_id,
        question: content,
        io,
        req,
        historySize: 10,
      }).catch((err) => console.error('❌ handleAiReply hata:', err));
    }
  } catch (error) {
    return next(error);
  }
};


export const sendMessageWithAttachment = async (req, res, next) => {
  const { channel_id, content } = req.body;
  const user_id = req.user.id;

  try {
    if (!content && !req.file) {
      return res.status(400).json({ message: "Mesaj veya dosya boş olamaz" });
    }

    const channel = await Channel.findByPk(channel_id);
    if (!channel) {
      return res.status(404).json({ message: "Kanal bulunamadı" });
    }

    // Dosyanın yanındaki metin ve dosyanın kendisi (görsel ya da PDF'in ilk sayfaları) denetlenir;
    // biri engellenirse dosya hiç yüklenmez.
    const [textReview, fileReview] = await Promise.all([reviewText(content), reviewFile(req.file)]);
    const review = textReview.removed
      ? { ...textReview, source: "dosyalı mesaj" }
      : { ...fileReview, source: fileReview.kind || "dosyalı mesaj" };

    let attachment = null;
    if (req.file && !review.removed) {
      const result = await uploadBufferToCloudinary(
        req.file.buffer,
        req.file.originalname,
        { folder: `sektor/channels/${channel_id}` }
      );
      attachment = result.secure_url;
    }

    const newMessage = await Message.create({
      user_id,
      channel_id,
      content: review.removed ? REMOVED_CONTENT : (content || ""),
      attachment,
      status: review.removed ? "removed" : "active",
      removal_reason: review.removed ? "moderation" : null,
    });

    if (review.removed) {
      await logRemoval({ message_id: newMessage.id, user_id, category: review.category, source: review.source });
    }

    const fullMessage = await Message.findByPk(newMessage.id, {
      include: [{ model: User, attributes: ["id", "fullname","profile_picture_url"] }],
    });

    const payload = withAttachmentUrl(req, fullMessage);

    const io = req.app.get("io");
    io.to(String(channel_id)).emit("newMessage", payload);

    res.status(201).json(payload);
  } catch (error) {
    return next(error);
  }
};
//  MESAJ DÜZENLEME
export const editMessage = async (req, res, next) => {
  const { id } = req.params;
  const { content } = req.body;
  const user_id = req.user?.id;

  try {
    if (!content || !content.trim()) {
      return res.status(400).json({ message: "content boş olamaz" });
    }

    const msg = await Message.findByPk(id);
    if (!msg) return res.status(404).json({ message: "Mesaj bulunamadı" });

    if (msg.user_id !== user_id) {
      return res.status(403).json({ message: "Bu mesajı düzenleme yetkin yok" });
    }

    if (msg.status === "removed") {
      return res.status(400).json({ message: "Kaldırılmış mesaj düzenlenemez" });
    }

    // Düzenlenen metin de denetlenir; engellenirse mesaj kaldırılır.
    const review = await reviewText(content.trim());
    if (review.removed) {
      await msg.update({
        content: REMOVED_CONTENT,
        attachment: null,
        status: "removed",
        removal_reason: "moderation",
        edited_at: new Date(),
      });
      await logRemoval({ message_id: msg.id, user_id, category: review.category, source: "düzenleme" });
    } else {
      await msg.update({
        content: content.trim(),
        edited_at: new Date()
      });
    }

    const fullMessage = await Message.findByPk(msg.id, {
      include: [{ model: User, attributes: ["id", "fullname","profile_picture_url"] }],
    });

    const payload = withAttachmentUrl(req, fullMessage);

    
    const io = req.app.get("io");
    io.to(String(msg.channel_id)).emit("messageUpdated", payload);

    return res.status(200).json(payload);
  } catch (error) {
    return next(error);
  }
};

export const deleteMessageOrAttachment = async (req, res, next) => {
  const { id } = req.params;
  const mode = (req.query.mode || "").toLowerCase(); 
  const user_id = req.user?.id;

  try {
    const msg = await Message.findByPk(id);
    if (!msg) return res.status(404).json({ message: "Mesaj bulunamadı" });

    if (msg.user_id !== user_id) {
      return res.status(403).json({ message: "Bu işlem için yetkin yok" });
    }

    if (msg.status === "removed") {
      return res.status(200).json({ success: true, message: "Mesaj zaten kaldırılmış" });
    }

    // 
    if (mode === "attachment") {
      await msg.update({ attachment: null });

      const fullMessage = await Message.findByPk(msg.id, {
        include: [{ model: User, attributes: ["id", "fullname"] }],
      });

      const payload = withAttachmentUrl(req, fullMessage);

      const io = req.app.get("io");
      io.to(String(msg.channel_id)).emit("messageUpdated", payload); 

      return res.status(200).json({ success: true, data: payload });
    }


    await msg.update({
      status: "removed",
      content: "Mesaj kaldırıldı.",
      attachment: null,
      removal_reason: "user",
    });

    const io = req.app.get("io");
    io.to(String(msg.channel_id)).emit("messageDeleted", {
      id: msg.id,
      channel_id: msg.channel_id,
      removal_reason: "user",
    });

    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};
