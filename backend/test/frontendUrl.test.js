import { test } from 'node:test';
import assert from 'node:assert/strict';

const { getFrontendUrl } = await import('../src/lib/utils.js');

test('giriş sonrası yönlendirme ortam değişkeninden gelir', () => {
  const eski = { f: process.env.FRONTEND_URL, c: process.env.CORS_ORIGINS };
  process.env.FRONTEND_URL = 'https://sektor.onrender.com/';
  assert.equal(getFrontendUrl(), 'https://sektor.onrender.com');
  delete process.env.FRONTEND_URL;
  process.env.CORS_ORIGINS = 'sektor-app.web.app, https://x.example';
  assert.equal(getFrontendUrl(), 'https://sektor-app.web.app');
  delete process.env.CORS_ORIGINS;
  assert.equal(getFrontendUrl(), 'http://localhost:5173');
  if (eski.f !== undefined) process.env.FRONTEND_URL = eski.f;
  if (eski.c !== undefined) process.env.CORS_ORIGINS = eski.c;
});
