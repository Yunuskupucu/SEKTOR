// Trend Radar'ın ücretsiz kotayı koruması: taze kayıt varken model çağrılmaz, hatadan sonra beklenir.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let kayitlar = [];
let modelCagrisi = 0;
let modelSonucu = [];
let mesajlar = [{ id: 1, content: 'react hook sorusu', timestamp: new Date(), channel_id: 2, Channel: { name: 'JavaScript' } }];

mock.module('../src/models/message.model.js', { defaultExport: { findAll: async () => mesajlar } });
mock.module('../src/models/channel.model.js', { defaultExport: {} });
mock.module('../src/models/weekly_trend.model.js', {
  defaultExport: {
    findOne: async () => [...kayitlar].sort((a, b) => (a.week_start < b.week_start ? 1 : -1))[0] || null,
    findAll: async ({ where }) => kayitlar.filter((k) => k.week_start === where.week_start),
    destroy: async ({ where }) => { kayitlar = kayitlar.filter((k) => k.week_start !== where.week_start); },
    bulkCreate: async (rows) => { kayitlar.push(...rows.map((r) => ({ ...r, created_at: suankiZaman }))); },
  },
});
mock.module('../src/lib/moderation.js', { namedExports: { REMOVED_CONTENT: 'Mesaj kaldırıldı.' } });
mock.module('../src/lib/jobChannel.js', { namedExports: { getOrCreateJobChannelId: async () => 9 } });
mock.module('../src/api/geminiModeration.js', {
  namedExports: {
    TREND_MODEL_NAME: 'test-model',
    extractWeeklyTrends: async () => { modelCagrisi++; return modelSonucu; },
  },
});

const { getTrendsForDashboard, weekStartOf } = await import('../src/lib/weeklyTrends.js');
let suankiZaman = new Date('2027-03-03T10:00:00Z'); // çarşamba
const dk = (n) => n * 60 * 1000;
const trend = { title: 'React 19', channel: 'JavaScript', content: 'özet', mentions: 3, hot: true };

beforeEach(() => { kayitlar = []; modelCagrisi = 0; modelSonucu = [trend]; });

test('bu haftanın kaydı 6 saatten yeniyse model çağrılmaz', async () => {
  kayitlar = [{ week_start: weekStartOf(suankiZaman), rank: 1, title: 'Kayıtlı', created_at: new Date(suankiZaman.getTime() - dk(60)), sampled_message_count: 5 }];
  const r = await getTrendsForDashboard({ now: suankiZaman });
  assert.equal(modelCagrisi, 0);
  assert.equal(r.fromCache, true);
  assert.equal(r.trends[0].title, 'Kayıtlı');
});

test('kayıt 6 saatten eskiyse yeniden hesaplanır ve kaydedilir', async () => {
  kayitlar = [{ week_start: weekStartOf(suankiZaman), rank: 1, title: 'Eski', created_at: new Date(suankiZaman.getTime() - dk(7 * 60)), sampled_message_count: 5 }];
  const r = await getTrendsForDashboard({ now: suankiZaman });
  assert.equal(modelCagrisi, 1);
  assert.equal(r.fromCache, false);
  assert.equal(kayitlar.length, 1);
  assert.equal(kayitlar[0].title, 'React 19');
});

test('geçen haftanın kaydı taze sayılmaz', async () => {
  kayitlar = [{ week_start: '2027-02-22', rank: 1, title: 'Geçen hafta', created_at: new Date(suankiZaman.getTime() - dk(10)), sampled_message_count: 5 }];
  await getTrendsForDashboard({ now: suankiZaman });
  assert.equal(modelCagrisi, 1);
});

test('model hata verirse 30 dakika yeniden denenmez, son kayıt gösterilir', async () => {
  kayitlar = [{ week_start: '2027-02-22', rank: 1, title: 'Geçen hafta', created_at: new Date('2027-02-28T20:00:00Z'), sampled_message_count: 5 }];
  modelSonucu = [];
  const t0 = new Date('2027-03-04T10:00:00Z');
  const r1 = await getTrendsForDashboard({ now: t0 });
  assert.equal(modelCagrisi, 1);
  assert.equal(r1.stale, true);
  assert.equal(r1.trends[0].title, 'Geçen hafta');
  const r2 = await getTrendsForDashboard({ now: new Date(t0.getTime() + dk(10)) });
  assert.equal(modelCagrisi, 1);
  assert.equal(r2.stale, true);
  await getTrendsForDashboard({ now: new Date(t0.getTime() + dk(31)) });
  assert.equal(modelCagrisi, 2);
});
