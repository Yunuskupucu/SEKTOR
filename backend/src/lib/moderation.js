import { moderateText } from '../api/geminiModeration.js';
import FilterLog from '../models/filter_log.model.js';

export const REMOVED_CONTENT = 'Mesaj kaldırıldı.';

/**
 * Metni denetler. Boş metin denetlenmez.
 * Dönen değer: { removed, category, error }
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
  return { removed: !allowed, category: allowed ? null : category, error };
};

/**
 * Engellenen mesajı filter_logs tablosuna yazar.
 * source: 'mesaj' | 'dosyalı mesaj' | 'düzenleme'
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
