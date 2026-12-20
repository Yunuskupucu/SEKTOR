#!/usr/bin/env node
/**
 * Bağlantı kopması denemesi (Faz 6). Yalnızca yerel test sunucusunda çalıştırın.
 *
 * A ve B aynı kanala bağlanır. A'nın bağlantısı zorla kesilir (ağ kopması gibi). A kopukken:
 *   - A bir mesaj yazar (istemci tamponunda bekler),
 *   - B bir mesaj yazar (A canlı olarak alamaz).
 * A otomatik yeniden bağlanır ve arayüzün yaptığı gibi kanala tekrar katılır.
 *
 * Kullanım: node scripts/olcum/baglanti-kopma.js --adres http://localhost:5055 --kanal 1 --a 1 --b 2
 */
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { io } from 'socket.io-client';

dotenv.config();
const argv = process.argv.slice(2);
const al = (ad, v) => { const i = argv.indexOf(ad); return i === -1 ? v : argv[i + 1]; };
const adres = al('--adres', 'http://localhost:5055');
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(adres)) { console.error('Yalnızca yerel adres.'); process.exit(1); }
const kanal = String(al('--kanal', 1));
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const etiket = Date.now().toString(36);

const istemci = (uid, ad) => {
  const token = jwt.sign({ id: Number(uid) }, process.env.JWT_SECRET, { expiresIn: '10m' });
  const s = io(adres, { transports: ['websocket'], extraHeaders: { cookie: `jwt=${token}` }, forceNew: true, reconnectionDelay: 500, reconnectionDelayMax: 1000 });
  s.alinan = [];
  s.token = token;
  s.baglanti = 0;
  s.yakalanan = [];
  // Arayüzdeki davranış: kanala katıl; yeniden bağlanmada son 50 mesajı çek.
  s.on('connect', async () => {
    s.emit('joinChannel', kanal);
    if (s.baglanti++ === 0) return;
    const yanit = await fetch(`${adres}/api/messages/${kanal}?limit=50`, { headers: { cookie: `jwt=${token}` } });
    const { items = [] } = await yanit.json();
    s.yakalanan.push(...items.map((m) => String(m.content)).filter((c) => c.includes(etiket)));
  });
  s.on('newMessage', (m) => { if (String(m.content).includes(etiket)) s.alinan.push(m.content); });
  s.ad = ad;
  return s;
};

const A = istemci(al('--a', 1), 'A');
const B = istemci(al('--b', 2), 'B');
await bekle(1500);

let yenidenBaglandi = 0;
A.io.on('reconnect', () => { yenidenBaglandi++; });
A.io.engine.close(); // ağ kopması
await bekle(100);
console.log('A bağlı mı (kopma sonrası):', A.connected);
A.emit('sendMessage', { channel_id: Number(kanal), content: `[${etiket}] A kopukken yazdı` });
B.emit('sendMessage', { channel_id: Number(kanal), content: `[${etiket}] B, A kopukken yazdı` });

await bekle(6000);
const sonuc = {
  aYenidenBaglandi: yenidenBaglandi > 0,
  aKendiMesajiniGordu: A.alinan.some((x) => x.includes('A kopukken')),
  bAninMesajiniGordu: B.alinan.some((x) => x.includes('A kopukken')),
  aKopukkenGelenMesajiCanliGordu: A.alinan.some((x) => x.includes('B, A kopukken')),
  aKopukkenGelenMesajiYenidenCekinceBuldu: A.yakalanan.some((x) => x.includes('B, A kopukken')),
};
console.log(JSON.stringify(sonuc, null, 2));
A.close(); B.close();
process.exit(0);
