/** Tanımsız API yolları için JSON 404. */
export const notFound = (req, res, next) => {
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(404).json({ success: false, message: 'İstenen adres bulunamadı' });
  }
  return next();
};

/**
 * Merkezi hata yönetimi: tüm route'lardan next(err) ile gelen hatalar burada yanıtlanır.
 * Üretimde iç hata ayrıntısı istemciye gönderilmez.
 */
// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, next) => {
  let status = Number(err.status || err.statusCode) || 500;
  let message = err.expose && err.message ? err.message : 'Sunucu hatası';

  if (err.type === 'entity.parse.failed') {
    status = 400;
    message = 'Geçersiz JSON gövdesi';
  } else if (err.name === 'MulterError') {
    status = 400;
    message = err.code === 'LIMIT_FILE_SIZE' ? 'Dosya boyutu sınırı aşıldı' : err.message;
  } else if (err.name === 'SequelizeValidationError' || err.name === 'SequelizeUniqueConstraintError') {
    status = 400;
    message = err.errors?.[0]?.message || 'Geçersiz veri';
  } else if (status < 500 && err.message) {
    message = err.message;
  }

  if (status >= 500 && !err.expose) {
    console.error(`[HATA] ${req.method} ${req.originalUrl}:`, err);
  }

  if (res.headersSent) return next(err);

  const body = { success: false, message };
  if (process.env.NODE_ENV !== 'production' && status >= 500) body.error = err.message;
  return res.status(status).json(body);
};
