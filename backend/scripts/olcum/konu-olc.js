#!/usr/bin/env node
/**
 * Konu sınıflandırması ölçümü (Faz 5).
 *
 * Kullanım (backend klasöründen):
 *   node scripts/olcum/konu-olc.js <etiketli.csv> [--cikti <klasör>] [--gunluk 20] [--bekle 6500] [--yalniz-rapor] [--ana-anahtar]
 *
 * CSV sütunları: id, metin, etiket_a, etiket_b, etiket
 *   Etiketler kategori kimliğidir (hata_ayiklama, kariyer, ...). Liste ve kılavuz: konu_kategorileri.md.
 *   etiket boşsa ve a = b ise o değer kullanılır.
 *
 * Mesajlar canlı sistemdeki gibi 40'arlı gruplar hâlinde sınıflandırılır (200 mesaj = 5 istek).
 * Tahminler <çıktı>/tahminler.json'a yazılır; yarıda kalırsa aynı komut kaldığı yerden sürer.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { csvOku, csvYaz } from './csv.js';
import { cohenKappa, cokSinifliMetrikler, karisiklikMatrisi } from './metrikler.js';
import {
  defterAc, tahminleriTopla, durumAciklamasi, olcumAnahtariniSec, ANAHTAR_UYARISI,
  VARSAYILAN_GUNLUK, VARSAYILAN_BEKLEME_MS,
} from './tahminDefteri.js';

const argv = process.argv.slice(2);
const secenek = (ad) => { const i = argv.indexOf(ad); return i === -1 ? null : argv[i + 1]; };
const dosya = argv[0];
if (!dosya || dosya.startsWith('--')) {
  console.error('Kullanım: node scripts/olcum/konu-olc.js <etiketli.csv> [--cikti klasör] [--gunluk 20] [--bekle 6500] [--yalniz-rapor] [--ana-anahtar]');
  process.exit(1);
}
const yalnizRapor = argv.includes('--yalniz-rapor');
if (!yalnizRapor && !olcumAnahtariniSec(argv)) { console.error(ANAHTAR_UYARISI); process.exit(1); }

const { TOPIC_IDS, TOPIC_MODEL_NAME, TOPIC_BATCH_SIZE, buildTopicPrompt, classifyTopicBatch, topicLabel } =
  await import('../../src/api/topicClassifier.js');

const cikti = secenek('--cikti') || path.join(path.dirname(dosya), 'olcum_konu');
fs.mkdirSync(cikti, { recursive: true });

const etiket = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim().toLowerCase());
const veri = csvOku(fs.readFileSync(dosya, 'utf8')).map((r) => {
  const a = etiket(r.etiket_a), b = etiket(r.etiket_b);
  return { id: String(r.id), metin: r.metin, a, b, nihai: etiket(r.etiket) ?? (a !== null && a === b ? a : null) };
});
const gecersiz = veri.flatMap((r) => [r.a, r.b, r.nihai].filter((x) => x !== null && !TOPIC_IDS.includes(x)).map((x) => `${r.id}: ${x}`));
if (gecersiz.length) { console.error(`Listede olmayan etiket: ${gecersiz.slice(0, 8).join(', ')}\nGeçerli: ${TOPIC_IDS.join(', ')}`); process.exit(1); }
const eksik = veri.filter((r) => r.nihai === null);
if (eksik.length) { console.error(`${eksik.length} satırın nihai etiketi yok (a ≠ b ve "etiket" boş). Örnek id: ${eksik.slice(0, 5).map((r) => r.id).join(', ')}`); process.exit(1); }
if (new Set(veri.map((r) => r.id)).size !== veri.length) { console.error('id sütununda tekrar var.'); process.exit(1); }

const ikiEtiketli = veri.filter((r) => r.a !== null && r.b !== null);
const kappa = ikiEtiketli.length ? cohenKappa(ikiEtiketli.map((r) => r.a), ikiEtiketli.map((r) => r.b)) : null;

const istemSurumu = crypto.createHash('sha256').update(buildTopicPrompt([])).digest('hex').slice(0, 12);
const defterDosyasi = path.join(cikti, 'tahminler.json');
const defter = defterAc(defterDosyasi, { model: TOPIC_MODEL_NAME, istemSurumu, kaynak: path.basename(dosya) });

let aciklama = null;
if (!yalnizRapor) {
  const sonuc = await tahminleriTopla({
    defter, dosya: defterDosyasi, ogeler: veri, grup: TOPIC_BATCH_SIZE,
    gunluk: Number(secenek('--gunluk') || VARSAYILAN_GUNLUK),
    bekleMs: Number(secenek('--bekle') || VARSAYILAN_BEKLEME_MS),
    calistir: async (grup) => {
      const { labels, error } = await classifyTopicBatch(grup.map((m) => m.metin));
      if (error) return { hata: true };
      // Geçerli etiket dönmeyen mesaj "yok" olarak kaydedilir: canlı sistemde de sayılmaz.
      return { sonuclar: Object.fromEntries(grup.map((m, i) => [m.id, { tahmin: labels[i] }])) };
    },
    ilerleme: (yapilan, toplam) => process.stdout.write(`\r${yapilan}/${toplam}`),
  });
  process.stdout.write('\n');
  aciklama = durumAciklamasi(sonuc);
}

const YOK = 'yok';
const tahminli = veri.filter((r) => r.id in defter.tahminler);
const tamam = tahminli.length === veri.length;
const gercek = tahminli.map((r) => r.nihai);
const tahmin = tahminli.map((r) => defter.tahminler[r.id].tahmin ?? YOK);
const m = cokSinifliMetrikler(gercek, tahmin);
const siniflar = [...TOPIC_IDS, ...(tahmin.includes(YOK) ? [YOK] : [])];
const km = karisiklikMatrisi(gercek, tahmin, siniflar);

const yuzde = (x) => `%${(x * 100).toFixed(1).replace('.', ',')}`;
const ad = (id) => (id === YOK ? 'etiket yok' : topicLabel(id));
const yanlislar = tahminli.filter((r, i) => r.nihai !== tahmin[i]);
fs.writeFileSync(path.join(cikti, 'yanlis_siniflananlar.csv'), csvYaz(
  yanlislar.map((r) => ({ id: r.id, metin: r.metin, gercek: r.nihai, tahmin: defter.tahminler[r.id].tahmin ?? YOK })),
  ['id', 'metin', 'gercek', 'tahmin']
));
const toplamIstek = Object.values(defter.istekler).reduce((t, x) => t + x, 0);
const gercekte = (id) => gercek.filter((x) => x === id).length;
const tahminde = (id) => tahmin.filter((x) => x === id).length;
const kisa = siniflar.map((_, i) => `K${i + 1}`);

const rapor = `# Konu sınıflandırması ölçümü${tamam ? '' : ' (ARA SONUÇ)'}

- Tarih: ${new Date().toLocaleString('tr-TR')}
- Veri: ${path.basename(dosya)} — ${veri.length} mesaj, ${TOPIC_IDS.length} kategori
- Tahmin edilen: ${tahminli.length}/${veri.length}${tamam ? '' : ` — ölçüm tamamlanmadı, değerler yalnızca tahmin edilen ${tahminli.length} mesaj için`}
- Model: ${TOPIC_MODEL_NAME} · istem sürümü: ${istemSurumu} · istek başına ${TOPIC_BATCH_SIZE} mesaj · toplam istek: ${toplamIstek}
- Etiketleyiciler arası uyum (Cohen kappa, ${ikiEtiketli.length} mesaj): ${kappa === null ? 'hesaplanmadı' : kappa.toFixed(3).replace('.', ',')}

## Sonuç

| Ölçü | Değer |
|---|---|
| Accuracy (doğruluk) | ${yuzde(m.accuracy)} (%95 GA: ${yuzde(m.accuracyGA95[0])} – ${yuzde(m.accuracyGA95[1])}) |
| Makro F1 | ${yuzde(m.makroF1)} |
| Geçerli etiket dönmeyen | ${tahminde(YOK)} |

## Kategori başına

| Kategori | Gerçek | Tahmin | Precision | Recall | F1 |
|---|---|---|---|---|---|
${TOPIC_IDS.map((id) => `| ${ad(id)} | ${gercekte(id)} | ${tahminde(id)} | ${m.sinif[id] ? yuzde(m.sinif[id].precision) : '—'} | ${m.sinif[id] ? yuzde(m.sinif[id].recall) : '—'} | ${m.sinif[id] ? yuzde(m.sinif[id].f1) : '—'} |`).join('\n')}

Makro F1, gerçek ya da tahmin edilen etiketlerde en az bir kez geçen kategorilerin ortalamasıdır.

## Karışıklık matrisi (satır: gerçek, sütun: model)

${siniflar.map((id, i) => `${kisa[i]} = ${ad(id)}`).join(' · ')}

| | ${kisa.join(' | ')} |
|---|${kisa.map(() => '---').join('|')}|
${siniflar.filter((g) => g !== YOK).map((g) => `| ${kisa[siniflar.indexOf(g)]} | ${siniflar.map((t) => km[g][t] || '·').join(' | ')} |`).join('\n')}

Yanlış sınıflanan ${yanlislar.length} mesaj: yanlis_siniflananlar.csv
`;
fs.writeFileSync(path.join(cikti, 'rapor.md'), rapor);
console.log(rapor);
if (aciklama) console.log(aciklama);
console.log(`Çıktılar: ${cikti}`);
