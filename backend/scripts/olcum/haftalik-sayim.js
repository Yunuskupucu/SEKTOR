#!/usr/bin/env node
/**
 * Haftalık sayım (Faz 7): rapordaki hedeflerin her hafta kaydı. Yalnızca okur (READ ONLY işlem).
 *
 * Kullanım:
 *   node scripts/olcum/haftalik-sayim.js [--bitis 2027-03-07] [--ekip 1,2] [--cikti klasör]
 *
 *   --bitis  7 günlük pencerenin son günü (varsayılan: bugün). Pencere: bitis-7 gün < t ≤ bitis sonu.
 *   --ekip   Proje ekibinin kullanıcı kimlikleri; ilan sayıları ekip hariç ayrıca verilir.
 *   --cikti  Verilirse sonuç JSON olarak kaydedilir ve haftalik.md tablosuna bir satır eklenir.
 *
 * Bağlantı .env'deki DATABASE_URL ile kurulur (yerel kopya için DB_SSL=false).
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config();
const argv = process.argv.slice(2);
const al = (ad, v) => { const i = argv.indexOf(ad); return i === -1 ? v : argv[i + 1]; };
const bitisGun = al('--bitis', new Date().toISOString().slice(0, 10));
const ekip = String(al('--ekip', '')).split(',').map(Number).filter(Boolean);
const cikti = al('--cikti', null);
if (!/^\d{4}-\d{2}-\d{2}$/.test(bitisGun)) { console.error('--bitis YYYY-AA-GG olmalı'); process.exit(1); }

// Pencere İstanbul saatiyle: bitiş gününün sonu (24:00, UTC+3)
const bitis = new Date(`${bitisGun}T24:00:00+03:00`);
const baslangic = new Date(bitis.getTime() - 7 * 24 * 3600 * 1000);

const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
});
await client.connect();
await client.query('BEGIN READ ONLY');
const tek = async (sql, p = []) => Object.values((await client.query(sql, p)).rows[0])[0];
const P = [baslangic, bitis];
const isKanali = `(SELECT id FROM channels WHERE name ILIKE 'İş İlanları')`;

const s = {
  bitis: bitisGun,
  pencere: `${baslangic.toISOString()} – ${bitis.toISOString()}`,
  kayitliKullanici: Number(await tek(`SELECT count(*) FROM users WHERE created_at < $1`, [bitis])),
  aktifKullanici7g: Number(await tek(`SELECT count(DISTINCT user_id) FROM messages WHERE timestamp > $1 AND timestamp <= $2`, P)),
  metinMesaj7g: Number(await tek(`SELECT count(*) FROM messages WHERE type='text' AND timestamp > $1 AND timestamp <= $2`, P)),
  engellenen7g: Number(await tek(`SELECT count(*) FROM messages WHERE type='text' AND status='removed' AND removal_reason='moderation' AND timestamp > $1 AND timestamp <= $2`, P)),
  aktifKanal7g: Number(await tek(`SELECT count(DISTINCT channel_id) FROM messages WHERE type='text' AND timestamp > $1 AND timestamp <= $2 AND channel_id NOT IN ${isKanali}`, P)),
  ilanToplam: Number(await tek(`SELECT count(*) FROM job_posts WHERE created_at < $1`, [bitis])),
  ilanVerenKullanici: Number(await tek(`SELECT count(DISTINCT user_id) FROM job_posts WHERE created_at < $1`, [bitis])),
  ilan7g: Number(await tek(`SELECT count(*) FROM job_posts WHERE created_at > $1 AND created_at <= $2`, P)),
};
if (ekip.length) {
  s.ilanEkipHaric = Number(await tek(`SELECT count(*) FROM job_posts WHERE created_at < $1 AND user_id <> ALL($2::int[])`, [bitis, ekip]));
  s.ilanVerenEkipHaric = Number(await tek(`SELECT count(DISTINCT user_id) FROM job_posts WHERE created_at < $1 AND user_id <> ALL($2::int[])`, [bitis, ekip]));
}
s.engellenenOrani7g = s.metinMesaj7g ? s.engellenen7g / s.metinMesaj7g : null;
const trend = (await client.query(
  `SELECT week_start, count(*)::int AS adet, max(sampled_message_count) AS ornek FROM weekly_trends
   WHERE week_start <= $1::date GROUP BY week_start ORDER BY week_start DESC LIMIT 1`, [bitisGun])).rows[0];
s.sonTrendHaftasi = trend ? String(trend.week_start instanceof Date ? trend.week_start.toISOString().slice(0, 10) : trend.week_start) : null;
s.sonTrendSayisi = trend ? trend.adet : 0;
s.sonTrendOrnekMesaj = trend ? trend.ornek : null;
await client.query('ROLLBACK');
await client.end();

const yuzde = (x) => (x == null ? '-' : `%${(x * 100).toFixed(1).replace('.', ',')}`);
const ilan = ekip.length ? `${s.ilanToplam} (ekip hariç ${s.ilanEkipHaric}; ${s.ilanVerenEkipHaric} kişi)` : `${s.ilanToplam} (${s.ilanVerenKullanici} kişi)`;
const baslik = '| Hafta sonu | Kayıtlı | Aktif (7g) | Mesaj (7g) | Engellenen (7g) | Aktif kanal (7g) | İlan (toplam) | Yeni ilan (7g) | Trend (hafta) |\n|---|---|---|---|---|---|---|---|---|';
const satir = `| ${s.bitis} | ${s.kayitliKullanici} | ${s.aktifKullanici7g} | ${s.metinMesaj7g} | ${s.engellenen7g} (${yuzde(s.engellenenOrani7g)}) | ${s.aktifKanal7g} | ${ilan} | ${s.ilan7g} | ${s.sonTrendSayisi}${s.sonTrendHaftasi ? ` (${s.sonTrendHaftasi})` : ''} |`;
console.log(baslik + '\n' + satir);
if (cikti) {
  fs.mkdirSync(cikti, { recursive: true });
  fs.writeFileSync(path.join(cikti, `haftalik_${s.bitis}.json`), JSON.stringify(s, null, 2));
  const md = path.join(cikti, 'haftalik.md');
  if (!fs.existsSync(md)) fs.writeFileSync(md, '# Haftalık sayım\n\n' + baslik + '\n');
  fs.appendFileSync(md, satir + '\n');
  console.log(`Kaydedildi: ${md}`);
}
