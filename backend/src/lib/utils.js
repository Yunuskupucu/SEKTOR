import jwt from 'jsonwebtoken';

const toOrigin = (value) => {
  if (!value || typeof value !== 'string' || !value.trim()) return null;
  try {
    const t = value.trim();
    return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).origin;
  } catch {
    return null;
  }
};

/** Giriş sonrası yönlendirilecek ön yüz adresi: FRONTEND_URL, yoksa CORS_ORIGINS'in ilki, yoksa yerel geliştirme adresi. */
export const getFrontendUrl = () =>
  toOrigin(process.env.FRONTEND_URL) ||
  toOrigin((process.env.CORS_ORIGINS || '').split(',')[0]) ||
  'http://localhost:5173';

export const generateToken = (id, res) => {
  const token = jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '7d' });
  const isProd = process.env.NODE_ENV === 'production';

  res.cookie('jwt', token, {
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',                        
    secure: isProd,                    
    sameSite: isProd ? 'none' : 'lax', // farklı origin’li prod’da 'none' zorunlu
   
  });

  return token;
};
