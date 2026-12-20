// Profil fotoğrafı moderasyonu: veritabanı, Gemini ve Cloudinary taklit edilir.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let karar = { allowed: true, category: null, error: false };
let yuklenen = 0;
let guncellenen = [];

mock.module('../src/api/geminiModeration.js', {
  namedExports: {
    moderateText: async () => ({ allowed: true, category: null, error: false }),
    moderateImage: async () => karar,
    MODERATED_IMAGE_TYPES: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
  },
});
mock.module('../src/models/filter_log.model.js', { defaultExport: { create: async (v) => v } });
mock.module('../src/models/user.model.js', {
  defaultExport: { update: async (v) => { guncellenen.push(v); return [1]; } },
});
mock.module('../src/lib/cloudinary.js', { defaultExport: {} });
mock.module('../src/lib/uploadToCloudinary.js', {
  namedExports: { uploadBufferToCloudinary: async () => { yuklenen++; return { secure_url: 'https://cdn.example/avatar.png' }; } },
});

const { updateAvatar } = await import('../src/controllers/auth.controller.js');

const cagir = async (mimetype = 'image/png') => {
  const res = { kod: 200, govde: null, hata: null, status(k) { this.kod = k; return this; }, json(g) { this.govde = g; return this; } };
  const req = { user: { id: 5 }, file: { buffer: Buffer.from('89504e47', 'hex'), mimetype, originalname: 'a.png' } };
  await updateAvatar(req, res, (e) => { res.hata = e; });
  return res;
};

beforeEach(() => { karar = { allowed: true, category: null, error: false }; yuklenen = 0; guncellenen = []; });

test('uygunsuz profil fotoğrafı yüklenmez', async () => {
  karar = { allowed: false, category: 'cinsel', error: false };
  const res = await cagir();
  assert.equal(res.kod, 400);
  assert.match(res.govde.message, /topluluk kurallarına uygun değil|uygun olmadığı/);
  assert.equal(yuklenen, 0);
  assert.equal(guncellenen.length, 0);
});

test('profil fotoğrafı denetlenemezse yüklenmez, 503 ile tekrar denemesi söylenir', async () => {
  karar = { allowed: false, category: null, error: true };
  const res = await cagir();
  assert.equal(res.hata?.status, 503);
  assert.match(res.hata.message, /daha sonra tekrar deneyin/);
  assert.equal(yuklenen, 0);
  assert.equal(guncellenen.length, 0);
});

test('temiz profil fotoğrafı yüklenir', async () => {
  const res = await cagir();
  assert.equal(res.kod, 200);
  assert.equal(yuklenen, 1);
  assert.equal(res.govde.avatar, 'https://cdn.example/avatar.png');
});
