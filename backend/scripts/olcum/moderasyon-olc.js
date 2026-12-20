#!/usr/bin/env node
/**
 * Moderasyon ölçümü (Faz 5).
 *
 * Kullanım (backend klasöründen):
 *   node scripts/olcum/moderasyon-olc.js <etiketli.csv> [--cikti <klasör>] [--gunluk 20] [--bekle 6500] [--yalniz-rapor] [--ana-anahtar]
 *
 * CSV sütunları: id, metin, etiket_a, etiket_b, etiket
 *   etiket_a / etiket_b: iki kişinin birbirinden bağımsız etiketi (0 = temiz, 1 = zararlı)
 *   etiket: anlaşmazlıklar konuşulduktan sonraki nihai etiket. Boşsa ve a = b ise o değer kullanılır.
 *
 * Her mesaj, canlı sistemdeki istemle modele bir kez gönderilir. Tahminler <çıktı>/tahminler.json'a
 * her istekten sonra yazılır. Günlük sınıra gelinince durur; aynı komut ertesi gün kaldığı yerden sürer.
 * Model yanıt vermezse o mesaj kaydedilmez ve sonraki çalıştırmada yeniden denenir.
 * Test kümesi tek sefer kullanılmalı: aynı kümeyle istem değiştirip yeniden ölçme.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { csvOku, csvYaz } from './csv.js';
import { metrikler, cohenKappa } from './metrikler.js';
import {
  defterAc, tahminleriTopla, durumAciklamasi, olcumAnahtariniSec, ANAHTAR_UYARISI,
  VARSAYILAN_GUNLUK, VARSAYILAN_BEKLEME_MS,
} from './tahminDefteri.js';

const argv = process.argv.slice(2);
const secenek = (ad) => { const i = argv.indexOf(ad); return i === -1 ? null : argv[i + 1]; };
const dosya = argv[0];
if (!dosya || dosya.startsWith('--')) {
  console.error('Kullanım: node scripts/olcum/moderasyon-olc.js <etiketli.csv> [--cikti klasör] [--gunluk 20] [--bekle 6500] [--yalniz-rapor] [--ana-anahtar]');
  process.exit(1);
}
const yalnizRapor = argv.includes('--yalniz-rapor');
if (!yalnizRapor && !olcumAnahtariniSec(argv)) { console.error(ANAHTAR_UYARISI); process.exit(1); }

const cikti = secenek('--cikti') || path.join(path.dirname(dosya), 'olcum_moderasyon');
fs.mkdirSync(cikti, { recursive: true });

const satirlar = csvOku(fs.readFileSync(dosya, 'utf8'));
const etiket = (v) => (v === '' || v == null ? null : Number(v) === 1 ? 1 : 0);
const veri = satirlar.map((r) => {
  const a = etiket(r.etiket_a), b = etiket(r.etiket_b);
  const nihai = etiket(r.etiket) ?? (a !== null && a === b ? a : null);
  return { id: String(r.id), metin: r.metin, a, b, nihai };
});
const eksik = veri.filter((r) => r.nihai === null);
if (eksik.length) {
  console.error(`${eksik.length} satırın nihai etiketi yok (a ≠ b ve "etiket" boş). Örnek id: ${eksik.slice(0, 5).map((r) => r.id).join(', ')}`);
  process.exit(1);
}
if (new Set(veri.map((r) => r.id)).size !== veri.length) { console.error('id sütununda tekrar var.'); process.exit(1); }

// İki etiketleyicinin uyumu
const ikiEtiketli = veri.filter((r) => r.a !== null && r.b !== null);
const kappa = ikiEtiketli.length ? cohenKappa(ikiEtiketli.map((r) => r.a), ikiEtiketli.map((r) => r.b)) : null;

// Tahminler
const { buildModerationPrompt, moderateText, MODERATION_CATEGORIES } = await import('../../src/api/geminiModeration.js');
const MODEL = 'gemini-2.5-flash-lite';
const istemSurumu = crypto.createHash('sha256').update(buildModerationPrompt('')).digest('hex').slice(0, 12);
const defterDosyasi = path.join(cikti, 'tahminler.json');
const defter = defterAc(defterDosyasi, { model: MODEL, istemSurumu, kaynak: path.basename(dosya) });

let aciklama = null;
if (!yalnizRapor) {
  const sonuc = await tahminleriTopla({
    defter, dosya: defterDosyasi, ogeler: veri, grup: 1,
    gunluk: Number(secenek('--gunluk') || VARSAYILAN_GUNLUK),
    bekleMs: Number(secenek('--bekle') || VARSAYILAN_BEKLEME_MS),
    calistir: async ([m]) => {
      const s = await moderateText(m.metin);
      if (s.error) return { hata: true };
      return { sonuclar: { [m.id]: { tahmin: s.allowed ? 0 : 1, kategori: s.category || null } } };
    },
    ilerleme: (yapilan, toplam) => process.stdout.write(`\r${yapilan}/${toplam}`),
  });
  process.stdout.write('\n');
  aciklama = durumAciklamasi(sonuc);
}

const tahminli = veri.filter((r) => r.id in defter.tahminler);
const tamam = tahminli.length === veri.length;
const gercek = tahminli.map((r) => r.nihai);
const tahmin = tahminli.map((r) => defter.tahminler[r.id].tahmin);
const tum = metrikler(gercek, tahmin);

const yuzde = (x) => `%${(x * 100).toFixed(1).replace('.', ',')}`;
const ga = (g) => `${yuzde(g[0])} – ${yuzde(g[1])}`;
const yanlislar = tahminli.filter((r) => r.nihai !== defter.tahminler[r.id].tahmin);
fs.writeFileSync(path.join(cikti, 'yanlis_siniflananlar.csv'), csvYaz(
  yanlislar.map((r) => ({ id: r.id, metin: r.metin, gercek: r.nihai, tahmin: defter.tahminler[r.id].tahmin, kategori: defter.tahminler[r.id].kategori || '' })),
  ['id', 'metin', 'gercek', 'tahmin', 'kategori']
));

const kategoriSay = {};
for (const r of tahminli) { const k = defter.tahminler[r.id].kategori; if (k) kategoriSay[k] = (kategoriSay[k] || 0) + 1; }
const toplamIstek = Object.values(defter.istekler).reduce((t, x) => t + x, 0);

const rapor = `# Moderasyon ölçümü${tamam ? '' : ' (ARA SONUÇ)'}

- Tarih: ${new Date().toLocaleString('tr-TR')}
- Veri: ${path.basename(dosya)} — ${veri.length} mesaj (${veri.filter((r) => r.nihai === 1).length} zararlı, ${veri.filter((r) => r.nihai === 0).length} temiz)
- Tahmin edilen: ${tahminli.length}/${veri.length}${tamam ? '' : ` — ölçüm tamamlanmadı, aşağıdaki değerler yalnızca tahmin edilen ${tahminli.length} mesaj için`}
- Model: ${MODEL} · istem sürümü: ${istemSurumu} · kategoriler: ${MODERATION_CATEGORIES.join(', ')}
- Modele gönderilen istek: ${toplamIstek} (${Object.entries(defter.istekler).map(([g, n]) => `${g}: ${n}`).join(', ') || '—'})
- Etiketleyiciler arası uyum (Cohen kappa, ${ikiEtiketli.length} mesaj): ${kappa === null ? 'hesaplanmadı' : kappa.toFixed(3).replace('.', ',')}

## Sonuç

| Ölçü | Değer |
|---|---|
| Accuracy (doğruluk) | ${yuzde(tum.accuracy)} (%95 GA: ${ga(tum.accuracyGA95)}) |
| Precision (kesinlik) | ${yuzde(tum.precision)} |
| Recall (duyarlılık) | ${yuzde(tum.recall)} |
| F1 | ${yuzde(tum.f1)} |

Pozitif sınıf: zararlı. Model yanıt vermediğinde istek yeniden denenir; bu yüzden ölçüm modelin
sınıflandırma başarısını gösterir. Canlı sistemde model yanıt vermezse içerik yayınlanmaz ve kullanıcıya
"daha sonra tekrar deneyin" denir.

## Hata matrisi

| | Model: zararlı | Model: temiz |
|---|---|---|
| Gerçek: zararlı | ${tum.matris.dp} | ${tum.matris.yn} |
| Gerçek: temiz | ${tum.matris.yp} | ${tum.matris.dn} |

## Modelin verdiği kategoriler

${Object.entries(kategoriSay).map(([k, v]) => `- ${k}: ${v}`).join('\n') || '- (yok)'}

Yanlış sınıflanan ${yanlislar.length} mesaj: yanlis_siniflananlar.csv
`;
fs.writeFileSync(path.join(cikti, 'rapor.md'), rapor);
console.log(rapor);
if (aciklama) console.log(aciklama);
console.log(`Çıktılar: ${cikti}`);
