import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'test-gizli-anahtar';
const { getCookie, getUserIdFromToken } = await import('../src/lib/authToken.js');

test('çerez başlığından jwt okunur', () => {
  assert.equal(getCookie('a=1; jwt=abc.def; b=2', 'jwt'), 'abc.def');
  assert.equal(getCookie('a=1', 'jwt'), null);
  assert.equal(getCookie(undefined, 'jwt'), null);
});

test('geçerli token kullanıcı kimliğini verir', () => {
  const t = jwt.sign({ id: 7 }, process.env.JWT_SECRET);
  assert.equal(getUserIdFromToken(t), 7);
});

test('yanlış anahtarla, süresi dolmuş ya da bozuk token reddedilir', () => {
  assert.equal(getUserIdFromToken(jwt.sign({ id: 7 }, 'baska-anahtar')), null);
  assert.equal(getUserIdFromToken(jwt.sign({ id: 7, exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_SECRET)), null);
  assert.equal(getUserIdFromToken('bozuk'), null);
  assert.equal(getUserIdFromToken(null), null);
});
