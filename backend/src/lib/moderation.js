import { moderateText, moderateImage, MODERATED_IMAGE_TYPES } from '../api/geminiModeration.js';
import { PDFDocument } from 'pdf-lib';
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

/** PDF'lerin denetlenen sayfa sayısı (ekip kararı: yalnızca ilk sayfalar). */
export const PDF_PAGE_LIMIT = 3;

/** Geçersiz ya da şifreli PDF: kullanıcıya 400 ile açıklanır. */
export class UnreadablePdfError extends Error {
  constructor(message = 'PDF dosyası okunamadı. Lütfen geçerli ve şifresiz bir PDF yükleyin.') {
    super(message);
    this.name = 'UnreadablePdfError';
    this.status = 400;
    this.expose = true;
  }
}

/** PDF'in ilk `limit` sayfasını yeni bir PDF olarak döndürür; kısa PDF'ler olduğu gibi kalır. */
export const pdfFirstPages = async (buffer, limit = PDF_PAGE_LIMIT) => {
  let doc;
  try {
    doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  } catch {
    throw new UnreadablePdfError();
  }
  if (doc.isEncrypted) throw new UnreadablePdfError('Şifreli PDF dosyaları kabul edilmiyor.');
  const total = doc.getPageCount();
  if (total <= limit) return { buffer: Buffer.from(buffer), pages: total, total };
  const out = await PDFDocument.create();
  const pages = await out.copyPages(doc, [...Array(limit).keys()]);
  pages.forEach((p) => out.addPage(p));
  return { buffer: Buffer.from(await out.save()), pages: limit, total };
};

/**
 * Mesaja eklenen dosyayı denetler: görseller bütünüyle, PDF'ler ilk sayfalarıyla.
 * Dönen değer: { removed, category, kind } (kind: 'görsel' | 'PDF' | null).
 * Denetim yapılamazsa ModerationUnavailableError, PDF okunamazsa UnreadablePdfError fırlatır.
 */
export const reviewFile = async (file) => {
  if (file?.mimetype === 'application/pdf') {
    if (process.env.MODERATION_ENABLED === 'false') return { removed: false, category: null, kind: 'PDF' };
    const { buffer } = await pdfFirstPages(file.buffer);
    const { allowed, category, error } = await moderateImage(buffer, 'application/pdf');
    if (error) throw new ModerationUnavailableError();
    return { removed: !allowed, category: allowed ? null : category, kind: 'PDF' };
  }
  const r = await reviewImage(file);
  return { removed: r.removed, category: r.category, kind: MODERATED_IMAGE_TYPES.includes(file?.mimetype) ? 'görsel' : null };
};

/**
 * Engellenen mesajı filter_logs tablosuna yazar.
 * source: 'mesaj' | 'dosyalı mesaj' | 'görsel' | 'PDF' | 'düzenleme'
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
