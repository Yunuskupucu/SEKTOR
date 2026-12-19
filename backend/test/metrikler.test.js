import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metrikler, cohenKappa, wilson, cokSinifliMetrikler, yuzdelik } from '../scripts/olcum/metrikler.js';

const yakin = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) < e, `${a} ≈ ${b}`);

test('ikili metrikler elle hesaplananla aynı', () => {
  // 4 DP, 1 YP, 3 DN, 2 YN
  const g = [1, 1, 1, 1, 0, 0, 0, 0, 1, 1];
  const t = [1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
  const m = metrikler(g, t);
  assert.deepEqual(m.matris, { dp: 4, yp: 1, dn: 3, yn: 2 });
  yakin(m.accuracy, 0.7);
  yakin(m.precision, 0.8);
  yakin(m.recall, 4 / 6);
  yakin(m.f1, (2 * 0.8 * (4 / 6)) / (0.8 + 4 / 6));
});

test('Cohen kappa bilinen örnek', () => {
  // Uyum 0,7; şans 0,5 → kappa 0,4
  const a = [1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
  const b = [1, 1, 1, 1, 0, 0, 0, 0, 1, 1];
  yakin(cohenKappa(a, b), 0.4);
  assert.equal(cohenKappa([1, 0, 1], [1, 0, 1]), 1);
});

test('Wilson aralığı: 75/100', () => {
  const [alt, ust] = wilson(75, 100);
  yakin(alt, 0.6569, 1e-3);
  yakin(ust, 0.8245, 1e-3);
});

test('çok sınıflı makro F1', () => {
  const r = cokSinifliMetrikler(['a', 'a', 'b', 'b'], ['a', 'b', 'b', 'b']);
  yakin(r.accuracy, 0.75);
  yakin(r.sinif.a.f1, 2 / 3);
  yakin(r.sinif.b.f1, 0.8);
  yakin(r.makroF1, (2 / 3 + 0.8) / 2);
});

test('yüzdelik', () => {
  assert.equal(yuzdelik([1, 2, 3, 4, 5], 50), 3);
  yakin(yuzdelik([10, 20, 30, 40], 95), 38.5);
  assert.equal(yuzdelik([], 50), null);
});
