import jwt from 'jsonwebtoken';

/** Cookie başlığından tek bir çerezi okur. */
export const getCookie = (cookieHeader, name) => {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  for (const part of cookieHeader.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return part.slice(i + 1).trim();
      }
    }
  }
  return null;
};

/** JWT geçerliyse kullanıcı kimliğini, değilse null döndürür. */
export const getUserIdFromToken = (token) => {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const id = Number(decoded?.id ?? decoded?.uid);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
};
