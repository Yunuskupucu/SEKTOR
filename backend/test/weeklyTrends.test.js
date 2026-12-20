import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// Veritabanı modelleri yüklenmesin diye taklit edilir; yalnızca saf fonksiyonlar test edilir.
mock.module('../src/models/message.model.js', { defaultExport: {} });
mock.module('../src/models/channel.model.js', { defaultExport: {} });
mock.module('../src/models/weekly_trend.model.js', { defaultExport: {} });
mock.module('../src/lib/moderation.js', { namedExports: { REMOVED_CONTENT: 'Mesaj kaldırıldı.' } });
mock.module('../src/lib/jobChannel.js', { namedExports: { getOrCreateJobChannelId: async () => 9 } });

const { parseWeeklyTrendOutput, buildWeeklyTrendPrompt } = await import('../src/api/geminiModeration.js');
const { weekStartOf } = await import('../src/lib/weeklyTrends.js');

test('bahsedilme sayısı, geçerli ve farklı mesaj numaralarından hesaplanır', () => {
  const raw = '```json\n[{"title":"Docker imaj boyutu","channel":"DevOps","content":"x","message_ids":[1,2,2,99,0,"3"],"hot":true}]\n```';
  const [t] = parseWeeklyTrendOutput(raw, 5);
  assert.equal(t.title, 'Docker imaj boyutu');
  assert.equal(t.mentions, 3); // 1, 2, 3; tekrar eden 2, sınır dışı 0 ve 99 sayılmaz
  assert.equal(t.channel, 'DevOps');
});

test('konular bahsedilme sayısına göre sıralanır ve en fazla 10 döner', () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ title: `K${i}`, message_ids: Array.from({ length: i }, (_, j) => j + 1) }));
  const out = parseWeeklyTrendOutput(JSON.stringify(items), 20);
  assert.equal(out.length, 10);
  assert.equal(out[0].title, 'K11');
});

test('bozuk ya da boş model çıktısı boş liste verir', () => {
  assert.deepEqual(parseWeeklyTrendOutput('bilgi yok', 5), []);
  assert.deepEqual(parseWeeklyTrendOutput('[{bozuk', 5), []);
  assert.deepEqual(parseWeeklyTrendOutput('[{"content":"başlıksız"}]', 5), []);
});

test('istem mesajları numaralandırır ve kanal adını yazar', () => {
  const p = buildWeeklyTrendPrompt([{ channelName: 'Python', content: 'pandas\nsoru' }]);
  assert.ok(p.includes('1. [Python] pandas soru'));
});

test('hafta başlangıcı pazartesidir', () => {
  assert.equal(weekStartOf(new Date('2026-12-20T20:00:00Z')), '2026-12-14'); // pazar
  assert.equal(weekStartOf(new Date('2026-12-14T00:00:00Z')), '2026-12-14'); // pazartesi
  assert.equal(weekStartOf(new Date('2026-12-16T12:00:00Z')), '2026-12-14'); // çarşamba
});
