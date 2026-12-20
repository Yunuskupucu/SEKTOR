// Ölçüm metrikleri. Pozitif sınıf: "zararlı" (1). Bağımlılık yok.

/** İkili sınıflandırma için hata matrisi. gercek, tahmin: 0/1 dizileri. */
export const hataMatrisi = (gercek, tahmin) => {
  if (gercek.length !== tahmin.length) throw new Error('Dizi uzunlukları farklı');
  const m = { dp: 0, yp: 0, dn: 0, yn: 0 }; // doğru/yanlış pozitif, doğru/yanlış negatif
  gercek.forEach((g, i) => {
    const t = tahmin[i];
    if (g === 1 && t === 1) m.dp++;
    else if (g === 0 && t === 1) m.yp++;
    else if (g === 0 && t === 0) m.dn++;
    else m.yn++;
  });
  return m;
};

const bol = (a, b) => (b ? a / b : 0);

export const metrikler = (gercek, tahmin) => {
  const m = hataMatrisi(gercek, tahmin);
  const n = gercek.length;
  const accuracy = bol(m.dp + m.dn, n);
  const precision = bol(m.dp, m.dp + m.yp);
  const recall = bol(m.dp, m.dp + m.yn);
  const f1 = bol(2 * precision * recall, precision + recall);
  return { n, matris: m, accuracy, precision, recall, f1, accuracyGA95: wilson(m.dp + m.dn, n) };
};

/** Oran için %95 Wilson güven aralığı. */
export const wilson = (basari, n, z = 1.959964) => {
  if (!n) return [0, 0];
  const p = basari / n;
  const payda = 1 + (z * z) / n;
  const merkez = (p + (z * z) / (2 * n)) / payda;
  const yari = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / payda;
  return [Math.max(0, merkez - yari), Math.min(1, merkez + yari)];
};

/** İki etiketleyici arasında Cohen kappa (herhangi sayıda kategori). */
export const cohenKappa = (a, b) => {
  if (a.length !== b.length) throw new Error('Dizi uzunlukları farklı');
  const n = a.length;
  if (!n) return 0;
  const kategoriler = [...new Set([...a, ...b])];
  const uyum = a.filter((x, i) => x === b[i]).length / n;
  let sans = 0;
  for (const k of kategoriler) {
    sans += (a.filter((x) => x === k).length / n) * (b.filter((x) => x === k).length / n);
  }
  return sans === 1 ? 1 : (uyum - sans) / (1 - sans);
};

/** Çok sınıflı sınıflandırma (konu kategorileri): accuracy ve sınıf başına / makro F1. */
export const cokSinifliMetrikler = (gercek, tahmin) => {
  const siniflar = [...new Set([...gercek, ...tahmin])].sort();
  const sinif = {};
  for (const s of siniflar) {
    const g = gercek.map((x) => (x === s ? 1 : 0));
    const t = tahmin.map((x) => (x === s ? 1 : 0));
    const { precision, recall, f1 } = metrikler(g, t);
    sinif[s] = { precision, recall, f1, destek: g.filter(Boolean).length };
  }
  const dogru = gercek.filter((x, i) => x === tahmin[i]).length;
  const makroF1 = siniflar.length ? siniflar.reduce((t, s) => t + sinif[s].f1, 0) / siniflar.length : 0;
  return { n: gercek.length, accuracy: bol(dogru, gercek.length), accuracyGA95: wilson(dogru, gercek.length), makroF1, sinif };
};

/** Çok sınıflı karışıklık matrisi: matris[gercek][tahmin] = adet. siniflar sıralı verilir. */
export const karisiklikMatrisi = (gercek, tahmin, siniflar) => {
  const m = Object.fromEntries(siniflar.map((g) => [g, Object.fromEntries(siniflar.map((t) => [t, 0]))]));
  gercek.forEach((g, i) => { if (g in m && tahmin[i] in m[g]) m[g][tahmin[i]]++; });
  return m;
};

/** Yüzdelik (doğrusal ara değerleme). */
export const yuzdelik = (degerler, p) => {
  if (!degerler.length) return null;
  const s = [...degerler].sort((x, y) => x - y);
  const i = (p / 100) * (s.length - 1);
  const alt = Math.floor(i);
  const ust = Math.ceil(i);
  return s[alt] + (s[ust] - s[alt]) * (i - alt);
};
