import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { notFound, errorHandler } from '../src/middleware/error.middleware.js';

const app = express();
app.use(express.json());
app.post('/api/json', (req, res) => res.json({ ok: true }));
app.get('/api/patla', (req, res, next) => next(new Error('veritabanı şifresi: gizli')));
app.use(notFound);
app.use(errorHandler);
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

test('tanımsız API yolu JSON 404 döner', async () => {
  const r = await fetch(`${base}/api/yok`);
  assert.equal(r.status, 404);
  assert.equal((await r.json()).success, false);
});

test('bozuk JSON 400 döner', async () => {
  const r = await fetch(`${base}/api/json`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bozuk' });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).message, 'Geçersiz JSON gövdesi');
});

test('üretimde iç hata ayrıntısı gönderilmez', async () => {
  const eski = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const orijinal = console.error; console.error = () => {};
  const r = await fetch(`${base}/api/patla`);
  console.error = orijinal; process.env.NODE_ENV = eski;
  const body = await r.json();
  assert.equal(r.status, 500);
  assert.equal(body.message, 'Sunucu hatası');
  assert.equal(body.error, undefined);
});
