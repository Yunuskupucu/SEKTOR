import { getCookie, getUserIdFromToken } from './authToken.js';
import { handleSendMessage as defaultSend } from './handleSendMessage.js';
import { handleAiReply as defaultAiReply } from './handleAiReply.js';

/**
 * Bağlantı kurulurken JWT çerezini okur. Kimlik doğrulanamazsa bağlantı açık kalır
 * ama mesaj gönderemez ve kanala katılamaz.
 */
export const socketAuth = (socket, next) => {
  const token = getCookie(socket.handshake?.headers?.cookie, 'jwt');
  socket.data.userId = getUserIdFromToken(token);
  next();
};

export const registerSocketHandlers = (io, deps = {}) => {
  const handleSendMessage = deps.handleSendMessage || defaultSend;
  const handleAiReply = deps.handleAiReply || defaultAiReply;

  io.on('connection', (socket) => {
    const fail = (optimisticId, message) => socket.emit('messageError', { optimisticId, message });

    socket.on('joinChannel', (channel_id) => {
      if (!socket.data.userId) return fail(null, 'Oturum bulunamadı. Lütfen yeniden giriş yapın.');
      socket.join(String(channel_id));
    });

    socket.on('leaveChannel', (channel_id) => {
      socket.leave(String(channel_id));
    });

    socket.on('sendMessage', async (data = {}) => {
      const { channel_id, content, optimisticId } = data;
      // Gönderen her zaman JWT'den belirlenir; istemcinin yolladığı user_id kullanılmaz.
      const user_id = socket.data.userId;
      if (!user_id) return fail(optimisticId, 'Oturum bulunamadı. Lütfen yeniden giriş yapın.');
      if (!channel_id || typeof content !== 'string' || !content.trim()) {
        return fail(optimisticId, 'Mesaj boş olamaz.');
      }

      try {
        const fullMessage = await handleSendMessage({ user_id, channel_id, content });
        io.to(String(channel_id)).emit('newMessage', fullMessage);

        if (/@ai\b/i.test(content) && fullMessage.status !== 'removed') {
          try {
            await handleAiReply({ channel_id, question: content, io, req: null, historySize: 10 });
          } catch (aiErr) {
            console.error(' handleAiReply hatası:', aiErr.message);
          }
        }
      } catch (error) {
        if (error.expose) return fail(optimisticId, error.message);
        console.error(' Socket mesaj hatası:', error.message);
        fail(optimisticId, 'Mesaj gönderilemedi. Lütfen tekrar deneyin.');
      }
    });
  });
};
