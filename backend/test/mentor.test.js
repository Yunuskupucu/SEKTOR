// E-mentorluk: profil alanları, profil metni moderasyonu ve mentor listesi. Veritabanı ve Gemini taklit edilir.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let karar = { allowed: true, category: null, error: false };
let denetlenen = [];
let mevcut = { id: 5, bio: 'eski', is_mentor: false, mentor_expertise: null };
let guncellenen = [];
let sonSorgu = null;

mock.module('../src/api/geminiModeration.js', {
  namedExports: {
    moderateText: async (t) => { denetlenen.push(t); return karar; },
    moderateImage: async () => ({ allowed: true, category: null, error: false }),
    MODERATED_IMAGE_TYPES: ['image/png'],
  },
});
mock.module('../src/models/filter_log.model.js', { defaultExport: { create: async (v) => v } });
mock.module('../src/models/user.model.js', {
  defaultExport: {
    findByPk: async () => ({ ...mevcut, ...(guncellenen.at(-1) || {}) }),
    update: async (v) => { guncellenen.push(v); return [1]; },
    findAll: async (q) => { sonSorgu = q; return [{ id: 7, fullname: 'Ayşe' }]; },
  },
});
mock.module('../src/lib/cloudinary.js', { defaultExport: {} });
mock.module('../src/lib/uploadToCloudinary.js', { namedExports: { uploadBufferToCloudinary: async () => ({}) } });

const { updateProfile } = await import('../src/controllers/auth.controller.js');
const { getMentors, MENTOR_ATTRIBUTES } = await import('../src/controllers/mentor.controller.js');
const { normalizeExpertise } = await import('../src/lib/mentor.js');

const cagir = async (fn, req) => {
  const res = { kod: 200, govde: null, hata: null, status(k) { this.kod = k; return this; }, json(g) { this.govde = g; return this; } };
  await fn({ user: { id: 5 }, query: {}, ...req }, res, (e) => { res.hata = e; });
  return res;
};

beforeEach(() => {
  karar = { allowed: true, category: null, error: false };
  denetlenen = []; guncellenen = []; sonSorgu = null;
  mevcut = { id: 5, bio: 'eski', is_mentor: false, mentor_expertise: null };
});

test('uzmanlık alanları kırpılır, tekrarlar atılır, en fazla 8 alan kalır', () => {
  assert.equal(normalizeExpertise(' React ,node.js,  , react, SQL '), 'React, node.js, SQL');
  assert.equal(normalizeExpertise(''), null);
  assert.equal(normalizeExpertise(Array.from({ length: 12 }, (_, i) => `a${i}`)).split(', ').length, 8);
  assert.equal(normalizeExpertise('x'.repeat(60)).length, 40);
});

test('uzmanlık alanı yazmadan mentor olunamaz', async () => {
  const res = await cagir(updateProfile, { body: { is_mentor: true, mentor_expertise: '  ' } });
  assert.equal(res.kod, 400);
  assert.equal(guncellenen.length, 0);
});

test('mentor işareti ve uzmanlık kaydedilir, profil metni denetlenir', async () => {
  const res = await cagir(updateProfile, { body: { bio: 'eski', is_mentor: true, mentor_expertise: 'React, Node.js' } });
  assert.equal(res.kod, 200);
  assert.equal(guncellenen[0].is_mentor, true);
  assert.equal(guncellenen[0].mentor_expertise, 'React, Node.js');
  assert.match(denetlenen[0], /Uzmanlık alanları: React, Node\.js/);
});

test('uygunsuz tanıtım metni kaydedilmez', async () => {
  karar = { allowed: false, category: 'hakaret', error: false };
  const res = await cagir(updateProfile, { body: { bio: 'herkes aptal' } });
  assert.equal(res.kod, 400);
  assert.match(res.govde.message, /topluluk kurallarına uygun/);
  assert.equal(guncellenen.length, 0);
});

test('metin değişmediyse modele gönderilmez (kota korunur)', async () => {
  const res = await cagir(updateProfile, { body: { fullname: 'Yeni Ad', bio: 'eski' } });
  assert.equal(res.kod, 200);
  assert.equal(denetlenen.length, 0);
});

test('profil metni denetlenemezse kaydedilmez, 503 döner', async () => {
  karar = { allowed: false, category: null, error: true };
  const res = await cagir(updateProfile, { body: { bio: 'yeni tanıtım' } });
  assert.equal(res.hata?.status, 503);
  assert.equal(guncellenen.length, 0);
});

test('mentor listesi yalnızca mentorları, e-posta olmadan döndürür', async () => {
  const res = await cagir(getMentors, {});
  assert.equal(res.kod, 200);
  assert.equal(sonSorgu.where.is_mentor, true);
  assert.ok(!MENTOR_ATTRIBUTES.includes('email'));
  assert.deepEqual(sonSorgu.attributes, MENTOR_ATTRIBUTES);
});

test('alan araması uzmanlıkta geçenleri süzer, joker karakterler kaçırılır', async () => {
  await cagir(getMentors, { query: { alan: 're%act' } });
  const kosul = Object.getOwnPropertySymbols(sonSorgu.where.mentor_expertise).map((s) => sonSorgu.where.mentor_expertise[s])[0];
  assert.equal(kosul, '%re\\%act%');
});
