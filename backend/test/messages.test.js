// Mesaj uçlarının uçtan uca davranışı: veritabanı, Gemini ve Cloudinary taklit edilir.
import { test, mock, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'test-gizli-anahtar';

const kayit = { created: [], updated: [], logs: [], uploads: 0, emitted: [] };
let siradakiKarar = { allowed: true, category: null, error: false };
let siradakiGorselKarar = { allowed: true, category: null, error: false };
let gorselDenetimSayisi = 0;
let sonDenetlenen = null;
let duzenlenecek;

const mesajNesnesi = (veri) => ({ ...veri, toJSON() { return { ...veri }; } });

mock.module('../src/api/geminiModeration.js', {
  namedExports: {
    moderateText: async () => siradakiKarar,
    moderateImage: async (buffer, mimeType) => { gorselDenetimSayisi++; sonDenetlenen = { buffer, mimeType }; return siradakiGorselKarar; },
    MODERATED_IMAGE_TYPES: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
  },
});
mock.module('../src/models/user.model.js', {
  defaultExport: { findByPk: async (id) => (Number(id) === 5 ? { id: 5, fullname: 'Test' } : null) },
});
mock.module('../src/models/channel.model.js', {
  defaultExport: { findByPk: async (id) => (Number(id) === 1 ? { id: 1 } : null) },
});
mock.module('../src/models/filter_log.model.js', {
  defaultExport: { create: async (v) => { kayit.logs.push(v); return v; } },
});
mock.module('../src/models/message.model.js', {
  defaultExport: {
    create: async (v) => { kayit.created.push(v); return { id: 100, ...v }; },
    findByPk: async (id) => {
      if (duzenlenecek && Number(id) === duzenlenecek.id) return duzenlenecek;
      const son = kayit.created.at(-1) || {};
      return mesajNesnesi({ id: Number(id), ...son });
    },
    findAll: async () => [],
  },
});
mock.module('../src/lib/uploadToCloudinary.js', {
  namedExports: { uploadBufferToCloudinary: async () => { kayit.uploads++; return { secure_url: 'https://cdn.example/dosya.png' }; } },
});
mock.module('../src/lib/handleAiReply.js', { namedExports: { handleAiReply: async () => {} } });

const express = (await import('express')).default;
const cookieParser = (await import('cookie-parser')).default;
const messageRoutes = (await import('../src/routes/message.routes.js')).default;
const { errorHandler } = await import('../src/middleware/error.middleware.js');

const app = express();
app.use(express.json());
app.use(cookieParser());
app.set('io', { to: () => ({ emit: (ev, p) => kayit.emitted.push([ev, p]) }) });
app.use('/api/messages', messageRoutes);
app.use(errorHandler);
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const cerez = `jwt=${jwt.sign({ id: 5 }, process.env.JWT_SECRET)}`;
const json = (method, body, auth = true) => ({
  method,
  headers: { 'content-type': 'application/json', ...(auth ? { cookie: cerez } : {}) },
  body: JSON.stringify(body),
});
const dosyali = (icerik, tur = 'image/png', ad = 'a.png', bayt = Buffer.from('89504e47', 'hex')) => {
  const fd = new FormData();
  fd.append('channel_id', '1');
  fd.append('content', icerik);
  fd.append('user_id', '999');
  fd.append('file', new Blob([bayt], { type: tur }), ad);
  return { method: 'POST', headers: { cookie: cerez }, body: fd };
};

beforeEach(() => {
  kayit.created = []; kayit.updated = []; kayit.logs = []; kayit.uploads = 0; kayit.emitted = [];
  siradakiKarar = { allowed: true, category: null, error: false };
  siradakiGorselKarar = { allowed: true, category: null, error: false };
  gorselDenetimSayisi = 0;
  sonDenetlenen = null;
  duzenlenecek = undefined;
});

test('girişsiz mesaj gönderilemez', async () => {
  const r = await fetch(`${base}/api/messages`, json('POST', { channel_id: 1, content: 'selam', user_id: 5 }, false));
  assert.equal(r.status, 401);
  assert.equal(kayit.created.length, 0);
});

test('girişsiz mesajlar okunamaz', async () => {
  const r = await fetch(`${base}/api/messages/1`);
  assert.equal(r.status, 401);
});

test('gövdedeki user_id yok sayılır, gönderen oturumdaki kullanıcıdır', async () => {
  const r = await fetch(`${base}/api/messages`, json('POST', { channel_id: 1, content: 'selam', user_id: 999 }));
  assert.equal(r.status, 201);
  assert.equal(kayit.created[0].user_id, 5);
});

test('uygunsuz metin engellenir ve kategorisiyle kaydedilir', async () => {
  siradakiKarar = { allowed: false, category: 'hakaret', error: false };
  const r = await fetch(`${base}/api/messages`, json('POST', { channel_id: 1, content: 'kötü söz' }));
  assert.equal(r.status, 201);
  assert.equal(kayit.created[0].status, 'removed');
  assert.equal(kayit.created[0].content, 'Mesaj kaldırıldı.');
  assert.match(kayit.logs[0].flagged_reason, /hakaret \(mesaj\)/);
});

test('dosyalı mesajda uygunsuz metin engellenir, dosya yüklenmez', async () => {
  siradakiKarar = { allowed: false, category: 'hakaret', error: false };
  const r = await fetch(`${base}/api/messages/with-attachment`, dosyali('kötü söz'));
  assert.equal(r.status, 201);
  assert.equal(kayit.uploads, 0);
  assert.equal(kayit.created[0].status, 'removed');
  assert.equal(kayit.created[0].attachment, null);
  assert.equal(kayit.created[0].user_id, 5);
  assert.match(kayit.logs[0].flagged_reason, /dosyalı mesaj/);
});

test('dosyalı temiz mesaj yüklenir ve yayınlanır', async () => {
  const r = await fetch(`${base}/api/messages/with-attachment`, dosyali('ekran görüntüsü'));
  assert.equal(r.status, 201);
  assert.equal(kayit.uploads, 1);
  assert.equal(kayit.created[0].status, 'active');
  assert.equal(kayit.created[0].attachment, 'https://cdn.example/dosya.png');
});

test('uygunsuz görsel engellenir, dosya yüklenmez', async () => {
  siradakiGorselKarar = { allowed: false, category: 'spam', error: false };
  const r = await fetch(`${base}/api/messages/with-attachment`, dosyali('bakın'));
  assert.equal(r.status, 201);
  assert.equal(gorselDenetimSayisi, 1);
  assert.equal(kayit.uploads, 0);
  assert.equal(kayit.created[0].status, 'removed');
  assert.equal(kayit.created[0].removal_reason, 'moderation');
  assert.equal(kayit.created[0].attachment, null);
  assert.match(kayit.logs[0].flagged_reason, /spam \(görsel\)/);
});

test('metin yazılmadan gönderilen görsel de denetlenir', async () => {
  siradakiGorselKarar = { allowed: false, category: 'cinsel', error: false };
  const r = await fetch(`${base}/api/messages/with-attachment`, dosyali(''));
  assert.equal(r.status, 201);
  assert.equal(kayit.uploads, 0);
  assert.match(kayit.logs[0].flagged_reason, /cinsel \(görsel\)/);
});

const pdfYap = async (sayfa) => {
  const { PDFDocument } = await import('pdf-lib');
  const d = await PDFDocument.create();
  for (let i = 0; i < sayfa; i++) d.addPage();
  return Buffer.from(await d.save());
};

test('PDF yalnızca ilk 3 sayfasıyla denetlenir, temizse yüklenir', async () => {
  const r = await fetch(`${base}/api/messages/with-attachment`, dosyali('doküman', 'application/pdf', 'a.pdf', await pdfYap(5)));
  assert.equal(r.status, 201);
  assert.equal(gorselDenetimSayisi, 1);
  assert.equal(sonDenetlenen.mimeType, 'application/pdf');
  const { PDFDocument } = await import('pdf-lib');
  assert.equal((await PDFDocument.load(sonDenetlenen.buffer)).getPageCount(), 3);
  assert.equal(kayit.uploads, 1);
});

test('uygunsuz PDF yüklenmez ve kayda PDF olarak düşer', async () => {
  siradakiGorselKarar = { allowed: false, category: 'spam', error: false };
  const r = await fetch(`${base}/api/messages/with-attachment`, dosyali('', 'application/pdf', 'a.pdf', await pdfYap(1)));
  assert.equal(r.status, 201);
  assert.equal(kayit.uploads, 0);
  assert.equal(kayit.created[0].status, 'removed');
  assert.match(kayit.logs[0].flagged_reason, /spam \(PDF\)/);
});

test('okunamayan PDF 400 ile reddedilir, modele gönderilmez', async () => {
  const r = await fetch(`${base}/api/messages/with-attachment`, dosyali('doküman', 'application/pdf', 'a.pdf', Buffer.from('bozuk dosya')));
  assert.equal(r.status, 400);
  assert.match((await r.json()).message, /PDF dosyası okunamadı/);
  assert.equal(gorselDenetimSayisi, 0);
  assert.equal(kayit.uploads, 0);
  assert.equal(kayit.created.length, 0);
});

test('girişsiz dosyalı mesaj gönderilemez', async () => {
  const istek = dosyali('selam'); istek.headers = {};
  const r = await fetch(`${base}/api/messages/with-attachment`, istek);
  assert.equal(r.status, 401);
  assert.equal(kayit.uploads, 0);
});

const duzenlenebilir = () => {
  const m = mesajNesnesi({ id: 42, user_id: 5, channel_id: 1, content: 'temiz', status: 'active' });
  m.update = async (v) => { kayit.updated.push(v); Object.assign(m, v); };
  return m;
};

test('düzenlemede uygunsuz metin mesajı kaldırır', async () => {
  duzenlenecek = duzenlenebilir();
  siradakiKarar = { allowed: false, category: 'spam', error: false };
  const r = await fetch(`${base}/api/messages/42`, json('PATCH', { content: 'bedava kazan tıkla' }));
  assert.equal(r.status, 200);
  assert.equal(kayit.updated[0].status, 'removed');
  assert.equal(kayit.updated[0].removal_reason, 'moderation');
  assert.equal(kayit.updated[0].content, 'Mesaj kaldırıldı.');
  assert.match(kayit.logs[0].flagged_reason, /spam \(düzenleme\)/);
});

test('düzenlemede temiz metin kaydedilir', async () => {
  duzenlenecek = duzenlenebilir();
  const r = await fetch(`${base}/api/messages/42`, json('PATCH', { content: 'düzeltilmiş metin' }));
  assert.equal(r.status, 200);
  assert.equal(kayit.updated[0].content, 'düzeltilmiş metin');
  assert.equal(kayit.logs.length, 0);
});

test('model yanıt vermezse mesaj kaydedilmez, kullanıcıya tekrar denemesi söylenir', async () => {
  siradakiKarar = { allowed: false, category: null, error: true };
  const r = await fetch(`${base}/api/messages`, json('POST', { channel_id: 1, content: 'selam' }));
  assert.equal(r.status, 503);
  assert.match((await r.json()).message, /daha sonra tekrar deneyin/);
  assert.equal(kayit.created.length, 0);
  assert.equal(kayit.emitted.length, 0);
});

test('görsel denetlenemezse dosya yüklenmez ve mesaj kaydedilmez', async () => {
  siradakiGorselKarar = { allowed: false, category: null, error: true };
  const r = await fetch(`${base}/api/messages/with-attachment`, dosyali('bakın'));
  assert.equal(r.status, 503);
  assert.equal(kayit.uploads, 0);
  assert.equal(kayit.created.length, 0);
});

test('düzenleme denetlenemezse mesaj değişmez', async () => {
  duzenlenecek = duzenlenebilir();
  siradakiKarar = { allowed: false, category: null, error: true };
  const r = await fetch(`${base}/api/messages/42`, json('PATCH', { content: 'yeni metin' }));
  assert.equal(r.status, 503);
  assert.equal(kayit.updated.length, 0);
  assert.equal(duzenlenecek.content, 'temiz');
});
