import { Op } from "sequelize";
import Message from "../models/message.model.js";
import Channel from "../models/channel.model.js";
import WeeklyTrend from "../models/weekly_trend.model.js";
import { extractWeeklyTrends, TREND_MODEL_NAME } from "../api/geminiModeration.js";
import { getOrCreateJobChannelId } from "./jobChannel.js";
import { REMOVED_CONTENT } from "./moderation.js";

export const TREND_SAMPLE_LIMIT = 400;
// Ücretsiz Gemini kotası (günde 20 istek) moderasyonla paylaşılıyor: Trend Radar en fazla 6 saatte bir
// yeniden hesaplanır, model hata verirse 30 dakika yeniden denenmez.
export const TREND_REFRESH_MS = 6 * 60 * 60 * 1000;
export const TREND_RETRY_AFTER_FAILURE_MS = 30 * 60 * 1000;
let lastTrendFailureAt = 0;

/** Verilen tarihin haftasının pazartesisi (UTC), YYYY-MM-DD. */
export const weekStartOf = (date = new Date()) => {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7; // pazar = 7
  d.setUTCDate(d.getUTCDate() - (day - 1));
  return d.toISOString().slice(0, 10);
};

/** [from, to) aralığındaki yayında metin mesajlarını trend analizi için toplar. */
export const collectTrendMessages = async ({ from, to }) => {
  const jobChannelId = await getOrCreateJobChannelId();
  const rows = await Message.findAll({
    attributes: ["id", "content", "timestamp", "channel_id"],
    where: {
      status: "active",
      content: { [Op.ne]: REMOVED_CONTENT },
      type: { [Op.ne]: "job_post" },
      channel_id: { [Op.ne]: jobChannelId },
      timestamp: { [Op.gte]: from, [Op.lt]: to },
    },
    include: [{ model: Channel, attributes: ["id", "name"] }],
    order: [["timestamp", "DESC"]],
    limit: TREND_SAMPLE_LIMIT,
  });
  return rows
    .map((r) => ({ channelName: r.Channel?.name || "Bilinmeyen Kanal", content: (r.content || "").trim().slice(0, 300) }))
    .filter((m) => m.content);
};

/** Trendleri hesaplar; save=true ise haftanın kaydını yenisiyle değiştirir. */
export const computeWeeklyTrends = async ({ to = new Date(), save = true } = {}) => {
  const from = new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  const messages = await collectTrendMessages({ from, to });
  const trends = await extractWeeklyTrends(messages);

  if (save && trends.length) {
    const week_start = weekStartOf(to);
    await WeeklyTrend.destroy({ where: { week_start } });
    await WeeklyTrend.bulkCreate(
      trends.map((t, i) => ({
        week_start,
        rank: i + 1,
        title: t.title,
        channel_name: t.channel,
        content: t.content,
        mentions: t.mentions,
        hot: t.hot,
        sampled_message_count: messages.length,
        model: TREND_MODEL_NAME,
      }))
    );
  }

  return { from, to, trends, sampledMessageCount: messages.length };
};

/** Son `weeks` haftanın kayıtlı trendleri, haftaya göre gruplu, yeniden eskiye. */
export const getTrendHistory = async (weeks = 8) => {
  const rows = await WeeklyTrend.findAll({ order: [["week_start", "DESC"], ["rank", "ASC"]], raw: true });
  const byWeek = new Map();
  for (const r of rows) {
    if (!byWeek.has(r.week_start)) {
      if (byWeek.size >= weeks) break;
      byWeek.set(r.week_start, { week_start: r.week_start, sampledMessageCount: r.sampled_message_count, trends: [] });
    }
    byWeek.get(r.week_start).trends.push({
      rank: r.rank, title: r.title, channel: r.channel_name, content: r.content, mentions: r.mentions, hot: r.hot,
    });
  }
  return [...byWeek.values()];
};

/** Kayıtlı en son haftanın trendleri: { week_start, createdAt, sampledMessageCount, trends } ya da null. */
export const getLatestStoredTrends = async () => {
  const last = await WeeklyTrend.findOne({ order: [["week_start", "DESC"], ["created_at", "DESC"]], raw: true });
  if (!last) return null;
  const rows = await WeeklyTrend.findAll({ where: { week_start: last.week_start }, order: [["rank", "ASC"]], raw: true });
  return {
    week_start: String(last.week_start),
    createdAt: new Date(last.created_at),
    sampledMessageCount: last.sampled_message_count,
    trends: rows.map((r) => ({ title: r.title, channel: r.channel_name, content: r.content, mentions: r.mentions, hot: r.hot })),
  };
};

const fromStored = (stored, extra = {}) => ({
  from: new Date(stored.createdAt.getTime() - 7 * 24 * 60 * 60 * 1000),
  to: stored.createdAt,
  trends: stored.trends,
  sampledMessageCount: stored.sampledMessageCount,
  fromCache: true,
  ...extra,
});

/**
 * Dashboard için trendler. Bu haftanın kaydı 6 saatten yeniyse model çağrılmaz.
 * Son model hatası 30 dakikadan yeniyse yeniden denenmez; varsa son kayıt (stale=true) döner.
 */
export const getTrendsForDashboard = async ({ now = new Date() } = {}) => {
  const stored = await getLatestStoredTrends();
  const fresh = stored && stored.week_start === weekStartOf(now) && now.getTime() - stored.createdAt.getTime() < TREND_REFRESH_MS;
  if (fresh) return fromStored(stored);

  if (now.getTime() - lastTrendFailureAt < TREND_RETRY_AFTER_FAILURE_MS) {
    return stored ? fromStored(stored, { stale: true }) : { from: null, to: now, trends: [], sampledMessageCount: null, fromCache: true, unavailable: true };
  }

  const result = await computeWeeklyTrends({ to: now, save: true });
  if (!result.trends.length && result.sampledMessageCount) {
    lastTrendFailureAt = now.getTime();
    if (stored) return fromStored(stored, { stale: true });
  }
  return { ...result, fromCache: false };
};
