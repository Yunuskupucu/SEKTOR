// Ölçüm tahminlerini diske yazan, günlük kotaya uyan ve kaldığı yerden devam eden yardımcı.
// Ücretsiz Gemini kotası: gemini-2.5-flash-lite için günde 20, dakikada 10 istek; gün Pasifik saatiyle döner.
import fs from 'node:fs';
import path from 'node:path';

export const VARSAYILAN_GUNLUK = 20;
export const VARSAYILAN_BEKLEME_MS = 6500; // dakikada en fazla ~9 istek

/** Kotanın sayıldığı gün (Pasifik saati), YYYY-MM-DD. */
export const pasifikGunu = (tarih = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(tarih);

/**
 * Defteri açar ya da yenisini başlatır. Model ya da istem değiştiyse eski tahminlerle karışmasın diye hata verir.
 * meta: { model, istemSurumu, kaynak }
 */
export const defterAc = (dosya, meta) => {
  if (!fs.existsSync(dosya)) return { ...meta, baslangic: new Date().toISOString(), istekler: {}, tahminler: {} };
  const d = JSON.parse(fs.readFileSync(dosya, 'utf8'));
  for (const alan of ['model', 'istemSurumu']) {
    if (d[alan] && meta[alan] && d[alan] !== meta[alan]) {
      throw new Error(`${path.basename(dosya)} başka bir ${alan} ile başlatılmış (${d[alan]} ≠ ${meta[alan]}). Yeni ölçüm için başka bir çıktı klasörü verin.`);
    }
  }
  return { istekler: {}, tahminler: {}, ...d };
};

/** Yarım kalmış yazım defteri bozmasın diye önce geçici dosyaya yazar. */
export const defterYaz = (dosya, defter) => {
  fs.mkdirSync(path.dirname(dosya), { recursive: true });
  const gecici = `${dosya}.yaziliyor`;
  fs.writeFileSync(gecici, JSON.stringify(defter, null, 2));
  fs.renameSync(gecici, dosya);
};

export const bugunkuIstek = (defter, simdi = new Date()) => defter.istekler[pasifikGunu(simdi)] || 0;

/**
 * Tahmini olmayan kimlikleri grup grup modele gönderir.
 * calistir(grup) → { hata: true } ya da { sonuclar: { [id]: tahmin } }.
 * Hatalı istekteki kimlikler yazılmaz, bir sonraki çalıştırmada yeniden denenir.
 * Dönüş: { durum: 'tamam' | 'gunluk_sinir' | 'ardisik_hata', istek, kalan }
 */
export const tahminleriTopla = async ({
  defter, dosya, ogeler, calistir,
  grup = 1, gunluk = VARSAYILAN_GUNLUK, bekleMs = VARSAYILAN_BEKLEME_MS,
  ardisikHataSiniri = 2, simdi = () => new Date(), uyu = (ms) => new Promise((r) => setTimeout(r, ms)),
  ilerleme = () => {},
}) => {
  const kalanlar = () => ogeler.filter((o) => !(o.id in defter.tahminler));
  let istek = 0;
  let ardisikHata = 0;
  let durum = 'tamam';
  while (kalanlar().length) {
    if (bugunkuIstek(defter, simdi()) >= gunluk) { durum = 'gunluk_sinir'; break; }
    if (istek > 0) await uyu(bekleMs);
    const parca = kalanlar().slice(0, grup);
    const gun = pasifikGunu(simdi());
    defter.istekler[gun] = (defter.istekler[gun] || 0) + 1; // hatalı istek de kotadan sayılır kabul edilir
    istek++;
    const sonuc = await calistir(parca);
    if (sonuc.hata) {
      defterYaz(dosya, defter);
      if (++ardisikHata >= ardisikHataSiniri) { durum = 'ardisik_hata'; break; }
      continue;
    }
    ardisikHata = 0;
    for (const o of parca) if (o.id in sonuc.sonuclar) defter.tahminler[o.id] = sonuc.sonuclar[o.id];
    defterYaz(dosya, defter);
    ilerleme(ogeler.length - kalanlar().length, ogeler.length);
  }
  return { durum, istek, kalan: kalanlar().length };
};

export const durumAciklamasi = ({ durum, kalan }) => {
  if (durum === 'tamam') return null;
  const neden = durum === 'gunluk_sinir'
    ? 'Bugünkü istek sınırına gelindi.'
    : 'Model üst üste yanıt vermedi (kota dolmuş ya da bağlantı sorunu olabilir).';
  return `${neden} ${kalan} öğe kaldı. Aynı komutu yarın Türkiye saatiyle 11:00'den sonra yeniden çalıştırın; kaldığı yerden devam eder.`;
};

/** Ölçüm anahtarı: varsa OLCUM_GEMINI_API_KEY kullanılır; yoksa ana anahtar yalnızca açıkça istenirse. */
export const olcumAnahtariniSec = (argv, env = process.env) => {
  if (env.OLCUM_GEMINI_API_KEY) { env.GEMINI_API_KEY = env.OLCUM_GEMINI_API_KEY; return 'olcum'; }
  if (argv.includes('--ana-anahtar')) return 'ana';
  return null;
};

export const ANAHTAR_UYARISI = `Ölçüm için OLCUM_GEMINI_API_KEY tanımlı değil.
Ücretsiz kota (günde 20 istek) Google projesi başına sayılır. Ölçüm canlı sitenin anahtarıyla yapılırsa
sitedeki moderasyon o gün kotasız kalır ve mesajlar "daha sonra tekrar deneyin" hatası alır.
Ayrı bir Google projesinde anahtar oluşturup .env dosyasına OLCUM_GEMINI_API_KEY olarak ekleyin.
Yine de ana anahtarla çalıştırmak için --ana-anahtar ekleyin.`;
