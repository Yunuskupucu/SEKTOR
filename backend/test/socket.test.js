import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'test-gizli-anahtar';
// Gerçek gönderim ve yapay zekâ modülleri yüklenmez (veritabanı bağlantısı gerektirir); testte enjekte edilir.
mock.module('../src/lib/handleSendMessage.js', { namedExports: { handleSendMessage: async () => ({}) } });
mock.module('../src/lib/handleAiReply.js', { namedExports: { handleAiReply: async () => {} } });
const { socketAuth, registerSocketHandlers } = await import('../src/lib/socketHandlers.js');

const kur = (cookie) => {
  const olaylar = {}; const giden = []; const odaya = []; const cagri = [];
  const socket = {
    data: {}, handshake: { headers: { cookie } },
    on: (ad, fn) => { olaylar[ad] = fn; },
    emit: (ad, v) => giden.push([ad, v]),
    join: (oda) => odaya.push(oda), leave: () => {},
  };
  const io = { on: (_, fn) => fn(socket), to: () => ({ emit: (ad, v) => giden.push([ad, v]) }) };
  socketAuth(socket, () => {});
  registerSocketHandlers(io, {
    handleSendMessage: async (v) => { cagri.push(v); return { id: 1, status: 'active', ...v }; },
    handleAiReply: async () => {},
  });
  return { olaylar, giden, odaya, cagri, socket };
};

test('çerezsiz bağlantı mesaj gönderemez', async () => {
  const k = kur(undefined);
  await k.olaylar.sendMessage({ user_id: 5, channel_id: 1, content: 'selam', optimisticId: 'o1' });
  assert.equal(k.cagri.length, 0);
  assert.deepEqual(k.giden[0][0], 'messageError');
  assert.equal(k.giden[0][1].optimisticId, 'o1');
});

test('çerezsiz bağlantı kanala katılamaz', () => {
  const k = kur(undefined);
  k.olaylar.joinChannel(1);
  assert.equal(k.odaya.length, 0);
});

test('gönderen çerezdeki kullanıcıdır, istemcinin user_id değeri kullanılmaz', async () => {
  const k = kur(`jwt=${jwt.sign({ id: 5 }, process.env.JWT_SECRET)}`);
  assert.equal(k.socket.data.userId, 5);
  await k.olaylar.sendMessage({ user_id: 999, channel_id: 1, content: 'selam' });
  assert.equal(k.cagri[0].user_id, 5);
  assert.equal(k.giden[0][0], 'newMessage');
});

test('boş mesaj reddedilir', async () => {
  const k = kur(`jwt=${jwt.sign({ id: 5 }, process.env.JWT_SECRET)}`);
  await k.olaylar.sendMessage({ channel_id: 1, content: '   ' });
  assert.equal(k.cagri.length, 0);
  assert.equal(k.giden[0][0], 'messageError');
});
