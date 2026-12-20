import WeeklyTopicStat from "../models/weekly_topic_stat.model.js";
import { classifyTopics, topicLabel, TOPIC_MODEL_NAME } from "../api/topicClassifier.js";
import { collectTrendMessages, weekStartOf } from "./weeklyTrends.js";

// En fazla 120 mesaj (3 istek); günde en fazla bir kez yeniden hesaplanır, hatadan sonra 1 saat beklenir.
export const TOPIC_SAMPLE_LIMIT = 120;
export const TOPIC_REFRESH_MS = 24 * 60 * 60 * 1000;
export const TOPIC_RETRY_AFTER_FAILURE_MS = 60 * 60 * 1000;
let lastTopicFailureAt = 0;

/** Etiketleri kategori sayımına çevirir (null'lar sayılmaz), çoktan aza. */
export const aggregateTopics = (labels) => {
  const counts = new Map();
  for (const l of labels) if (l) counts.set(l, (counts.get(l) || 0) + 1);
  return [...counts.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
};

/** Son 7 günün mesajlarını sınıflandırır; save=true ise haftanın kaydını yeniler. */
export const computeWeeklyTopics = async ({ to = new Date(), save = true } = {}) => {
  const from = new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  const messages = (await collectTrendMessages({ from, to })).slice(0, TOPIC_SAMPLE_LIMIT);
  if (!messages.length) return { from, to, items: [], sampledMessageCount: 0, classifiedMessageCount: 0, failed: false };

  const { labels, failedBatches } = await classifyTopics(messages.map((m) => m.content));
  const items = aggregateTopics(labels);
  const classified = items.reduce((t, x) => t + x.count, 0);
  const failed = classified === 0 && failedBatches > 0;

  if (save && classified > 0) {
    const week_start = weekStartOf(to);
    await WeeklyTopicStat.destroy({ where: { week_start } });
    await WeeklyTopicStat.bulkCreate(items.map((x) => ({
      week_start, category: x.category, message_count: x.count,
      sampled_message_count: messages.length, classified_message_count: classified, model: TOPIC_MODEL_NAME,
    })));
  }
  return { from, to, items, sampledMessageCount: messages.length, classifiedMessageCount: classified, failed };
};

const withShares = (items, total) => items.map((x) => ({ ...x, label: topicLabel(x.category), share: total ? x.count / total : 0 }));

/** Kayıtlı en son haftanın dağılımı ya da null. */
export const getLatestStoredTopics = async () => {
  const last = await WeeklyTopicStat.findOne({ order: [["week_start", "DESC"], ["created_at", "DESC"]], raw: true });
  if (!last) return null;
  const rows = await WeeklyTopicStat.findAll({ where: { week_start: last.week_start }, order: [["message_count", "DESC"]], raw: true });
  const items = rows.map((r) => ({ category: r.category, count: r.message_count }));
  return {
    week_start: String(last.week_start),
    createdAt: new Date(last.created_at),
    sampledMessageCount: last.sampled_message_count,
    classifiedMessageCount: last.classified_message_count,
    model: last.model,
    items: withShares(items, last.classified_message_count),
  };
};

/** Dashboard için: bu haftanın kaydı 24 saatten yeniyse model çağrılmaz; hatadan sonra 1 saat beklenir. */
export const getTopicsForDashboard = async ({ now = new Date() } = {}) => {
  const stored = await getLatestStoredTopics();
  const fresh = stored && stored.week_start === weekStartOf(now) && now.getTime() - stored.createdAt.getTime() < TOPIC_REFRESH_MS;
  if (fresh) return { ...stored, fromCache: true };
  if (now.getTime() - lastTopicFailureAt < TOPIC_RETRY_AFTER_FAILURE_MS) {
    return stored ? { ...stored, fromCache: true, stale: true } : { items: [], sampledMessageCount: null, classifiedMessageCount: 0, fromCache: true, unavailable: true };
  }
  const r = await computeWeeklyTopics({ to: now, save: true });
  if (r.failed) {
    lastTopicFailureAt = now.getTime();
    return stored ? { ...stored, fromCache: true, stale: true } : { items: [], sampledMessageCount: r.sampledMessageCount, classifiedMessageCount: 0, fromCache: false, unavailable: true };
  }
  return {
    week_start: weekStartOf(now), createdAt: now, sampledMessageCount: r.sampledMessageCount,
    classifiedMessageCount: r.classifiedMessageCount, model: TOPIC_MODEL_NAME,
    items: withShares(r.items, r.classifiedMessageCount), fromCache: false,
  };
};
