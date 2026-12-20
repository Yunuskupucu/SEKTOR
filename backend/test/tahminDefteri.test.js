// Ölçüm defteri: günlük kota, kaldığı yerden devam, hatalı isteklerin yeniden denenmesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  pasifikGunu, defterAc, tahminleriTopla, durumAciklamasi, olcumAnahtariniSec,
} from '../scripts/olcum/tahminDefteri.js';
import { karisiklikMatrisi } from '../scripts/olcum/metrikler.js';

const geciciDosya = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'defter-')), 'tahminler.json');
const ogeler = Array.from({ length: 5 }, (_, i) => ({ id: String(i + 1), metin: `m${i + 1}` }));
const yanki = async (grup) => ({ sonuclar: Object.fromEntries(grup.map((o) => [o.id, { tahmin: o.metin }])) });
const hizli = { bekleMs: 0, uyu: async () => {} };

test('kota günü Pasifik saatine göre döner (Türkiye saatiyle 11:00)', () => {
  assert.equal(pasifikGunu(new Date('2026-12-21T07:59:00Z')), '2026-12-20');
  assert.equal(pasifikGunu(new Date('2026-12-21T08:01:00Z')), '2026-12-21');
});

test('günlük sınırda durur, ertesi gün kaldığı yerden devam eder', async () => {
  const dosya = geciciDosya();
  let saat = new Date('2027-01-05T12:00:00Z');
  const meta = { model: 'm', istemSurumu: 'v1' };
  const d1 = defterAc(dosya, meta);
  const r1 = await tahminleriTopla({ defter: d1, dosya, ogeler, calistir: yanki, gunluk: 3, simdi: () => saat, ...hizli });
  assert.deepEqual([r1.durum, r1.istek, r1.kalan], ['gunluk_sinir', 3, 2]);
  assert.match(durumAciklamasi(r1), /2 öğe kaldı/);

  // Aynı gün yeniden çalıştırma: diskteki sayaç yüzünden hiç istek atılmaz.
  const d2 = defterAc(dosya, meta);
  const r2 = await tahminleriTopla({ defter: d2, dosya, ogeler, calistir: yanki, gunluk: 3, simdi: () => saat, ...hizli });
  assert.deepEqual([r2.durum, r2.istek], ['gunluk_sinir', 0]);

  saat = new Date('2027-01-06T12:00:00Z');
  const cagrilan = [];
  const d3 = defterAc(dosya, meta);
  const r3 = await tahminleriTopla({ defter: d3, dosya, ogeler, calistir: async (g) => { cagrilan.push(...g.map((o) => o.id)); return yanki(g); }, gunluk: 3, simdi: () => saat, ...hizli });
  assert.deepEqual([r3.durum, r3.kalan], ['tamam', 0]);
  assert.deepEqual(cagrilan, ['4', '5']);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(dosya, 'utf8')).tahminler).length, 5);
});

test('hatalı istek kaydedilmez; üst üste iki hatada durur, sonra yeniden denenir', async () => {
  const dosya = geciciDosya();
  const d = defterAc(dosya, {});
  let n = 0;
  const r = await tahminleriTopla({ defter: d, dosya, ogeler, calistir: async (g) => (++n === 1 ? yanki(g) : { hata: true }), ...hizli });
  assert.deepEqual([r.durum, r.istek, r.kalan], ['ardisik_hata', 3, 4]);
  const r2 = await tahminleriTopla({ defter: defterAc(dosya, {}), dosya, ogeler, calistir: yanki, ...hizli });
  assert.deepEqual([r2.durum, r2.istek, r2.kalan], ['tamam', 4, 0]);
});

test('gruplu çalışır ve istekler arasında bekler', async () => {
  const dosya = geciciDosya();
  const gruplar = [];
  const beklemeler = [];
  await tahminleriTopla({
    defter: defterAc(dosya, {}), dosya, ogeler, grup: 2, bekleMs: 6500, uyu: async (ms) => { beklemeler.push(ms); },
    calistir: async (g) => { gruplar.push(g.map((o) => o.id)); return yanki(g); },
  });
  assert.deepEqual(gruplar, [['1', '2'], ['3', '4'], ['5']]);
  assert.deepEqual(beklemeler, [6500, 6500]);
});

test('başka istemle başlatılmış deftere devam edilmez', async () => {
  const dosya = geciciDosya();
  const d = defterAc(dosya, { model: 'm', istemSurumu: 'v1' });
  await tahminleriTopla({ defter: d, dosya, ogeler: ogeler.slice(0, 1), calistir: yanki, ...hizli });
  assert.throws(() => defterAc(dosya, { model: 'm', istemSurumu: 'v2' }), /istemSurumu/);
});

test('ölçüm anahtarı: ayrı anahtar varsa o kullanılır, yoksa ana anahtar yalnızca açıkça istenirse', () => {
  const env = { GEMINI_API_KEY: 'ana', OLCUM_GEMINI_API_KEY: 'olcum' };
  assert.equal(olcumAnahtariniSec([], env), 'olcum');
  assert.equal(env.GEMINI_API_KEY, 'olcum');
  assert.equal(olcumAnahtariniSec([], { GEMINI_API_KEY: 'ana' }), null);
  assert.equal(olcumAnahtariniSec(['--ana-anahtar'], { GEMINI_API_KEY: 'ana' }), 'ana');
});

test('çok sınıflı karışıklık matrisi', () => {
  const m = karisiklikMatrisi(['a', 'a', 'b', 'c'], ['a', 'b', 'b', 'yok'], ['a', 'b', 'c', 'yok']);
  assert.equal(m.a.a, 1);
  assert.equal(m.a.b, 1);
  assert.equal(m.b.b, 1);
  assert.equal(m.c.yok, 1);
  assert.equal(m.c.c, 0);
});
