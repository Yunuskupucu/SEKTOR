#!/usr/bin/env node
/**
 * Mesaj gecikmesi ve yük testi (Faz 6).
 *
 * Sanal kullanıcılar aynı kanala bağlanır ve mesaj gönderir. Ölçülen süre: gönderme anından
 * mesajın (moderasyon ve veritabanı kaydından sonra) kanaldaki her kullanıcıya ulaşmasına kadar.
 *
 * Kullanım:
 *   node scripts/olcum/gecikme-olc.js --adres http://localhost:5001 --kanal 1 \
 *     --kullanicilar 1,2,3 --sanal 10 --mesaj 5 --aralik 1000 [--cikti klasör]
 *
 *   --kullanicilar  Veritabanında var olan kullanıcı kimlikleri; sanal kullanıcılar bunlara sırayla atanır.
 *   --sanal         Eş zamanlı sanal kullanıcı sayısı (ör. 10, 50, 100)
 *   --mesaj         Her sanal kullanıcının göndereceği mesaj sayısı
 *   --aralik        Bir kullanıcının iki mesajı arasındaki süre (ms)
 *
 * Mesajlar veritabanına yazılır: yalnızca test veritabanına bağlı bir sunucuda çalıştırın.
 * Moderasyonu kapalı ölçmek için sunucuyu MODERATION_ENABLED=false ile başlatın.
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { io } from 'socket.io-client';
import { yuzdelik } from './metrikler.js';

dotenv.config();
const argv = process.argv.slice(2);
const al = (ad, varsayilan) => { const i = argv.indexOf(ad); return i === -1 ? varsayilan : argv[i + 1]; };
const adres = al('--adres', 'http://localhost:5001');
const kanal = Number(al('--kanal', 1));
const kullanicilar = String(al('--kullanicilar', '1')).split(',').map(Number).filter(Boolean);
const sanal = Number(al('--sanal', 10));
const mesajSayisi = Number(al('--mesaj', 5));
const aralik = Number(al('--aralik', 1000));
const zamanAsimi = Number(al('--zaman-asimi', 30000));
const cikti = al('--cikti', null);

const yerel = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(adres);
if (!yerel && !argv.includes('--canli-onay')) {
  console.error(`Adres yerel değil (${adres}). Bu test veritabanına mesaj yazar. Bilerek yapıyorsanız --canli-onay ekleyin.`);
  process.exit(1);
}
if (!process.env.JWT_SECRET) { console.error('JWT_SECRET bulunamadı (.env)'); process.exit(1); }

const calisma = Date.now().toString(36);
const gonderim = new Map(); // nonce -> gönderme zamanı
const gonderenGecikme = [];
const tumGecikme = [];
const ulasan = new Map(); // nonce -> alıcı sayısı
let hataSayisi = 0;

const baglan = (sira) => new Promise((resolve, reject) => {
  const uid = kullanicilar[sira % kullanicilar.length];
  const token = jwt.sign({ id: uid }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const s = io(adres, { transports: ['websocket'], extraHeaders: { cookie: `jwt=${token}` }, forceNew: true, reconnection: false });
  const t = setTimeout(() => reject(new Error(`bağlantı zaman aşımı (${sira})`)), 15000);
  s.on('connect', () => { clearTimeout(t); s.emit('joinChannel', String(kanal)); resolve(s); });
  s.on('connect_error', (e) => { clearTimeout(t); reject(e); });
  s.on('messageError', () => { hataSayisi++; });
  s.on('newMessage', (m) => {
    const eslesme = String(m?.content || '').match(/\[olcum:([a-z0-9]+):(\d+):(\d+)\]/);
    const nonce = eslesme && eslesme[1] === calisma ? eslesme[0] : null;
    if (!nonce || !gonderim.has(nonce)) return;
    const sure = performance.now() - gonderim.get(nonce);
    tumGecikme.push(sure);
    ulasan.set(nonce, (ulasan.get(nonce) || 0) + 1);
    if (Number(eslesme[2]) === sira) gonderenGecikme.push(sure);
  });
});

const soketler = [];
for (let i = 0; i < sanal; i++) soketler.push(await baglan(i));
await new Promise((r) => setTimeout(r, 500)); // odaya katılımların tamamlanması

const gorevler = soketler.map((s, sira) => (async () => {
  await new Promise((r) => setTimeout(r, Math.random() * aralik)); // başlangıçları yay
  for (let k = 0; k < mesajSayisi; k++) {
    const nonce = `[olcum:${calisma}:${sira}:${k}]`;
    gonderim.set(nonce, performance.now());
    s.emit('sendMessage', { channel_id: kanal, content: `${nonce} gecikme ölçümü mesajı` });
    await new Promise((r) => setTimeout(r, aralik));
  }
})());
await Promise.all(gorevler);

const beklenen = gonderim.size * sanal;
const bitis = Date.now() + zamanAsimi;
while (tumGecikme.length < beklenen && Date.now() < bitis) await new Promise((r) => setTimeout(r, 200));
soketler.forEach((s) => s.close());

const ms = (x) => (x == null ? '-' : `${Math.round(x)} ms`);
const sonuc = {
  tarih: new Date().toISOString(), adres, kanal, sanalKullanici: sanal, kullaniciBasinaMesaj: mesajSayisi, aralikMs: aralik,
  gonderilen: gonderim.size, beklenenUlasim: beklenen, gerceklesenUlasim: tumGecikme.length,
  kayipUlasim: beklenen - tumGecikme.length, sunucuHatasi: hataSayisi,
  gonderen: { p50: yuzdelik(gonderenGecikme, 50), p95: yuzdelik(gonderenGecikme, 95), max: gonderenGecikme.length ? Math.max(...gonderenGecikme) : null },
  tumAlicilar: { p50: yuzdelik(tumGecikme, 50), p95: yuzdelik(tumGecikme, 95), max: tumGecikme.length ? Math.max(...tumGecikme) : null },
};
const ozet = `| Sanal kullanıcı | Mesaj | Gönderen p50 | Gönderen p95 | Tüm alıcılar p50 | Tüm alıcılar p95 | En yavaş | Kayıp ulaşım | Sunucu hatası |
|---|---|---|---|---|---|---|---|---|
| ${sanal} | ${gonderim.size} | ${ms(sonuc.gonderen.p50)} | ${ms(sonuc.gonderen.p95)} | ${ms(sonuc.tumAlicilar.p50)} | ${ms(sonuc.tumAlicilar.p95)} | ${ms(sonuc.tumAlicilar.max)} | ${sonuc.kayipUlasim} / ${beklenen} | ${hataSayisi} |`;
console.log(ozet);
if (cikti) {
  fs.mkdirSync(cikti, { recursive: true });
  const ad = `gecikme_${sanal}k_${calisma}`;
  fs.writeFileSync(path.join(cikti, `${ad}.json`), JSON.stringify({ ...sonuc, gonderenGecikme, tumGecikme }, null, 2));
  fs.writeFileSync(path.join(cikti, `${ad}.md`), ozet + '\n');
  console.log(`Kaydedildi: ${path.join(cikti, ad)}.json`);
}
process.exit(0);
