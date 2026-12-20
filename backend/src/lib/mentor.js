// E-mentorluk yardımcıları.
export const MAX_EXPERTISE_ITEMS = 8;
export const MAX_EXPERTISE_LENGTH = 40;

/**
 * Uzmanlık alanlarını tek biçime getirir: virgülle ayrılmış, kırpılmış, tekrarsız,
 * en fazla 8 alan, her biri en fazla 40 karakter. Boşsa null.
 */
export const normalizeExpertise = (input) => {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(',');
  const seen = new Set();
  const items = [];
  for (const part of raw) {
    const item = String(part).replace(/\s+/g, ' ').trim().slice(0, MAX_EXPERTISE_LENGTH).trim();
    const key = item.toLocaleLowerCase('tr');
    if (!item || seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length === MAX_EXPERTISE_ITEMS) break;
  }
  return items.length ? items.join(', ') : null;
};

/** Profilde herkese görünen serbest metin: tanıtım ve uzmanlık alanları birlikte denetlenir. */
export const publicProfileText = ({ bio, mentor_expertise }) =>
  [bio && `Hakkımda: ${bio}`, mentor_expertise && `Uzmanlık alanları: ${mentor_expertise}`].filter(Boolean).join('\n');
