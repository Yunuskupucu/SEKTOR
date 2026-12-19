#!/usr/bin/env node
/**
 * Moderasyon ölçümü (Faz 5).
 *
 * Kullanım:
 *   node scripts/olcum/moderasyon-olc.js <etiketli.csv> [--cikti <klasör>] [--tahminler <tahminler.json>]
 *
 * CSV sütunları: id, metin, etiket_a, etiket_b, etiket
 *   etiket_a / etiket_b: iki kişinin birbirinden bağımsız etiketi (0 = temiz, 1 = zararlı)
 *   etiket: anlaşmazlıklar konuşulduktan sonraki nihai etiket. Boşsa ve a = b ise o değer kullanılır.
 *
 * --tahminler verilmezse her metin canlı modele (Gemini) bir kez gönderilir ve tahminler kaydedilir.
 * Test kümesi tek sefer kullanılmalı: aynı kümeyle istem değiştirip yeniden ölçme.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { csvOku, csvYaz } from './csv.js';
import { metrikler, cohenKappa } from './metrikler.js';

const argv = process.argv.slice(2);
const secenek = (ad) => { const i = argv.indexOf(ad); return i === -1 ? null : argv[i + 1]; };
const dosya = argv[0];
if (!dosya || dosya.startsWith('--')) {
  console.error('Kullanım: node scripts/olcum/moderasyon-olc.js <etiketli.csv> [--cikti klasör] [--tahminler dosya.json]');
  process.exit(1);
}
const cikti = secenek('--cikti') || path.join(path.dirname(dosya), `olcum_${new Date().toISOString().slice(0, 10)}`);
fs.mkdirSync(cikti, { recursive: true });

const satirlar = csvOku(fs.readFileSync(dosya, 'utf8'));
const etiket = (v) => (v === '' || v == null ? null : Number(v) === 1 ? 1 : 0);
const veri = satirlar.map((r) => {
  const a = etiket(r.etiket_a), b = etiket(r.etiket_b);
  const nihai = etiket(r.etiket) ?? (a !== null && a === b ? a : null);
  return { id: r.id, metin: r.metin, a, b, nihai };
});
const eksik = veri.filter((r) => r.nihai === null);
if (eksik.length) {
  console.error(`${eksik.length} satırın nihai etiketi yok (a ≠ b ve "etiket" boş). Örnek id: ${eksik.slice(0, 5).map((r) => r.id).join(', ')}`);
  process.exit(1);
}

// İki etiketleyicinin uyumu
const ikiEtiketli = veri.filter((r) => r.a !== null && r.b !== null);
const kappa = ikiEtiketli.length ? cohenKappa(ikiEtiketli.map((r) => r.a), ikiEtiketli.map((r) => r.b)) : null;

// Tahminler
const { buildModerationPrompt, moderateText, MODERATION_CATEGORIES } = await import('../../src/api/geminiModeration.js');
const istemSurumu = crypto.createHash('sha256').update(buildModerationPrompt('')).digest('hex').slice(0, 12);
let tahminler;
const tahminDosyasi = secenek('--tahminler');
if (tahminDosyasi) {
  tahminler = JSON.parse(fs.readFileSync(tahminDosyasi, 'utf8')).tahminler;
} else {
  const bekle = Number(process.env.OLCUM_BEKLEME_MS || 700);
  tahminler = {};
  for (const [i, r] of veri.entries()) {
    const sonuc = await moderateText(r.metin);
    tahminler[r.id] = { tahmin: sonuc.allowed ? 0 : 1, kategori: sonuc.category, hata: sonuc.error };
    process.stdout.write(`\r${i + 1}/${veri.length}`);
    await new Promise((res) => setTimeout(res, bekle));
  }
  process.stdout.write('\n');
  fs.writeFileSync(path.join(cikti, 'tahminler.json'), JSON.stringify({
    tarih: new Date().toISOString(), model: 'gemini-2.5-flash-lite', istemSurumu, kaynak: path.basename(dosya), tahminler,
  }, null, 2));
}

const gercek = veri.map((r) => r.nihai);
const tahmin = veri.map((r) => tahminler[r.id].tahmin);
const hatali = veri.filter((r) => tahminler[r.id].hata);
const tum = metrikler(gercek, tahmin);
const hatasiz = veri.filter((r) => !tahminler[r.id].hata);
const hatasizM = metrikler(hatasiz.map((r) => r.nihai), hatasiz.map((r) => tahminler[r.id].tahmin));

const yuzde = (x) => `%${(x * 100).toFixed(1).replace('.', ',')}`;
const ga = (g) => `${yuzde(g[0])} – ${yuzde(g[1])}`;
const yanlislar = veri.filter((r) => r.nihai !== tahminler[r.id].tahmin);
fs.writeFileSync(path.join(cikti, 'yanlis_siniflananlar.csv'), csvYaz(
  yanlislar.map((r) => ({ id: r.id, metin: r.metin, gercek: r.nihai, tahmin: tahminler[r.id].tahmin, kategori: tahminler[r.id].kategori || '' })),
  ['id', 'metin', 'gercek', 'tahmin', 'kategori']
));

const kategoriSay = {};
for (const r of veri) { const k = tahminler[r.id].kategori; if (k) kategoriSay[k] = (kategoriSay[k] || 0) + 1; }

const rapor = `# Moderasyon ölçümü

- Tarih: ${new Date().toLocaleString('tr-TR')}
- Veri: ${path.basename(dosya)} — ${veri.length} mesaj (${gercek.filter((x) => x === 1).length} zararlı, ${gercek.filter((x) => x === 0).length} temiz)
- Model: gemini-2.5-flash-lite · istem sürümü: ${istemSurumu} · kategoriler: ${MODERATION_CATEGORIES.join(', ')}
- Etiketleyiciler arası uyum (Cohen kappa, ${ikiEtiketli.length} mesaj): ${kappa === null ? 'hesaplanmadı' : kappa.toFixed(3).replace('.', ',')}

## Sonuç (bütün mesajlar; model hatası "temiz" sayılır, sistemin bugünkü davranışı)

| Ölçü | Değer |
|---|---|
| Accuracy (doğruluk) | ${yuzde(tum.accuracy)} (%95 GA: ${ga(tum.accuracyGA95)}) |
| Precision (kesinlik) | ${yuzde(tum.precision)} |
| Recall (duyarlılık) | ${yuzde(tum.recall)} |
| F1 | ${yuzde(tum.f1)} |

## Hata matrisi

| | Model: zararlı | Model: temiz |
|---|---|---|
| Gerçek: zararlı | ${tum.matris.dp} | ${tum.matris.yn} |
| Gerçek: temiz | ${tum.matris.yp} | ${tum.matris.dn} |

## Model hataları

${hatali.length} mesajda model yanıt vermedi.${hatali.length ? ` Bunlar çıkarılınca: accuracy ${yuzde(hatasizM.accuracy)}, F1 ${yuzde(hatasizM.f1)} (${hatasiz.length} mesaj).` : ''}

## Modelin verdiği kategoriler

${Object.entries(kategoriSay).map(([k, v]) => `- ${k}: ${v}`).join('\n') || '- (yok)'}

Yanlış sınıflanan ${yanlislar.length} mesaj: yanlis_siniflananlar.csv
`;
fs.writeFileSync(path.join(cikti, 'rapor.md'), rapor);
console.log(rapor);
console.log(`Çıktılar: ${cikti}`);
