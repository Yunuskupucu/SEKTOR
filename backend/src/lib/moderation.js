import { moderateText, moderateImage, MODERATED_IMAGE_TYPES } from '../api/geminiModeration.js';
import FilterLog from '../models/filter_log.model.js';

export const REMOVED_CONTENT = 'Mesaj kaldırıldı.';
export const MODERATION_UNAVAILABLE_MESSAGE = 'İçerik şu anda denetlenemedi. Lütfen daha sonra tekrar deneyin.';

/**
 * Yapay zekâ denetimi yapılamadığında (kota, ağ, anlaşılmayan yanıt) fırlatılır.
 * İçerik yayınlanmaz; kullanıcıya daha sonra tekrar denemesi söylenir (HTTP 503).
 */
export class ModerationUnavailableError extends Error {
  constructor() {
    super(MODERATION_UNAVAILABLE_MESSAGE);
    this.name = 'ModerationUnavailableError';
    this.status = 503;
    this.expose = true;
  }
}

/**
 * Metni denetler. Boş metin denetlenmez.
 * Dönen değer: { removed, category }. Denetim yapılamazsa ModerationUnavailableError fırlatır.
 */
export const reviewText = async (text) => {
  // Yalnızca ölçüm/test ortamı için: MODERATION_ENABLED=false moderasyonu atlar. Varsayılan açık.
  if (process.env.MODERATION_ENABLED === 'false') {
    return { removed: false, category: null, error: false };
  }
  if (typeof text !== 'string' || !text.trim()) {
    return { removed: false, category: null, error: false };
  }
  const { allowed, category, error } = await moderateText(text);
  if (error) throw new ModerationUnavailableError();
  return { removed: !allowed, category: allowed ? null : category, error: false };
};

/**
 * Görseli denetler. Görsel olmayan dosyalar (ör. PDF) denetlenmez.
 * Dönen değer: { removed, category }. Denetim yapılamazsa ModerationUnavailableError fırlatır.
 */
export const reviewImage = async (file) => {
  const skip = { removed: false, category: null, error: false };
  if (process.env.MODERATION_ENABLED === 'false') return skip;
  if (!file?.buffer?.length || !MODERATED_IMAGE_TYPES.includes(file.mimetype)) return skip;
  const { allowed, category, error } = await moderateImage(file.buffer, file.mimetype);
  if (error) throw new ModerationUnavailableError();
  return { removed: !allowed, category: allowed ? null : category, error: false };
};

/**
 * Engellenen mesajı filter_logs tablosuna yazar.
 * source: 'mesaj' | 'dosyalı mesaj' | 'görsel' | 'düzenleme'
 */
export const logRemoval = async ({ message_id, user_id, category, source = 'mesaj' }) => {
  const reason = `AI moderasyon: ${category || 'uygunsuz içerik'} (${source})`.slice(0, 100);
  try {
    return await FilterLog.create({ message_id, user_id, flagged_reason: reason });
  } catch (err) {
    console.error('FILTER LOG HATASI:', err);
    return null;
  }
};
