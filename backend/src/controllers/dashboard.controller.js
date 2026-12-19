import { Op, fn, col, QueryTypes } from "sequelize";
import sequelize from "../lib/db.js";
import { computeWeeklyTrends, getTrendHistory } from "../lib/weeklyTrends.js";
import User from "../models/user.model.js";
import Channel from "../models/channel.model.js";
import Message from "../models/message.model.js";
import JobPost from "../models/job_post.model.js";
import { getOrCreateJobChannelId } from "../lib/jobChannel.js";

let cachedTrends = null;
let cachedTrendsAt = null;
const TREND_CACHE_DURATION = 30 * 60 * 1000; // 30 dakika

export const getPublicGlobalStats = async (req, res, next) => {
  try {
    const now = new Date();

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(now.getDate() - 7);

  const [
  totalUsers,
  totalChannels,
  totalJobPosts,
  activeJobPosts,
  passiveJobPosts,
  activeChannelsLast7Days,
  activeUsersLast7Days,
] = await Promise.all([
  User.count(),
  Channel.count(),
  JobPost.count(),

  // status active ve süresi dolmamış olanlar
  JobPost.count({
    where: {
      status: "active",
      [Op.or]: [
        { expires_at: null },
        { expires_at: { [Op.gte]: now } },
      ],
    },
  }),

 
  JobPost.count({
    where: {
      status: {
        [Op.in]: ["passive", "expired"],
      },
    },
  }),

  Message.count({
    distinct: true,
    col: "channel_id",
    where: {
      timestamp: { [Op.gte]: sevenDaysAgo },
    },
  }),

  // Son 7 günde en az bir mesaj yazan kullanıcı
  Message.count({
    distinct: true,
    col: "user_id",
    where: {
      timestamp: { [Op.gte]: sevenDaysAgo },
    },
  }),
]);

return res.json({
  success: true,
  data: {
    totalUsers,
    totalChannels,
    totalJobPosts,
    activeJobPosts,
    passiveJobPosts,
    activeChannelsLast7Days,
    activeUsersLast7Days,
  },
});
  } catch (error) {
    return next(error);
  }
};

export const getMessageGlobalStats = async (req, res, next) => {
  try {
    const now = new Date();
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(now.getDate() - 7);

    const oneDayAgo = new Date();
    oneDayAgo.setDate(now.getDate() - 1);

    const [
      totalMessages,
      messagesLast7Days,
      messagesLast24Hours,
      removedMessagesLast7Days,
      textMessagesLast7Days,
      moderationRemovedLast7Days,
      textMessagesTotal,
      moderationRemovedTotal,
    ] = await Promise.all([
      Message.count(),

      Message.count({
        where: {
          timestamp: { [Op.gte]: sevenDaysAgo },
        },
      }),

      Message.count({
        where: {
          timestamp: { [Op.gte]: oneDayAgo },
        },
      }),

      
      Message.count({
        where: {
          status: "removed", 
          timestamp: { [Op.gte]: sevenDaysAgo },
        },
      }),

      // Engellenen mesaj oranı: yalnızca yapay zekânın engellediği metin mesajları / gönderilen metin mesajları.
      // Kullanıcının kendi sildiği mesajlar ve ilan duyuruları sayılmaz.
      Message.count({ where: { type: { [Op.ne]: "job_post" }, timestamp: { [Op.gte]: sevenDaysAgo } } }),
      Message.count({ where: { removal_reason: "moderation", timestamp: { [Op.gte]: sevenDaysAgo } } }),
      Message.count({ where: { type: { [Op.ne]: "job_post" } } }),
      Message.count({ where: { removal_reason: "moderation" } }),
    ]);

    const rate = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

    return res.json({
      success: true,
      data: {
        totalMessages,
        messagesLast7Days,
        messagesLast24Hours,
        removedMessagesLast7Days,
        textMessagesLast7Days,
        moderationRemovedLast7Days,
        blockedRateLast7Days: rate(moderationRemovedLast7Days, textMessagesLast7Days),
        textMessagesTotal,
        moderationRemovedTotal,
        blockedRateTotal: rate(moderationRemovedTotal, textMessagesTotal),
      },
    });
  } catch (error) {
    return next(error);
  }
}; 

export const getMessageStatsPerChannel = async (req, res, next) => {
  try {
    const messageCounts = await Message.findAll({
      attributes: [
        "channel_id",
        [fn("COUNT", col("id")), "messageCount"],
      ],
      group: ["channel_id"],
      order: [[fn("COUNT", col("id")), "DESC"]],
      raw: true,
    });

    const channelIds = messageCounts.map((item) => item.channel_id);

    const channels = await Channel.findAll({
      attributes: ["id", "name"],
      where: {
        id: channelIds,
      },
      raw: true,
    });

    const channelMap = new Map(
      channels.map((channel) => [channel.id, channel.name])
    );

    const messagesPerChannel = messageCounts.map((item) => ({
      channel_id: item.channel_id,
      channelName: channelMap.get(item.channel_id) || `Kanal ${item.channel_id}`,
      messageCount: Number(item.messageCount || 0),
    }));

    return res.json({
      success: true,
      data: {
        messagesPerChannel,
      },
    });
  } catch (error) {
    return next(error);
  }
};

export const getWeeklyTrends = async (req, res, next) => {
  try {
    const now = new Date();

    if (
      cachedTrends &&
      cachedTrendsAt &&
      now.getTime() - cachedTrendsAt.getTime() < TREND_CACHE_DURATION
    ) {
      return res.json({ success: true, data: { ...cachedTrends, fromCache: true } });
    }

    const { from, to, trends, sampledMessageCount } = await computeWeeklyTrends({ to: now, save: true });

    const data = {
      from,
      to,
      fromCache: false,
      sampledMessageCount,
      trends: trends.length
        ? trends
        : [
            {
              title: sampledMessageCount ? "Veri alınamadı" : "Bu hafta yeterli mesaj yok",
              content: sampledMessageCount
                ? "Trend verisi şu anda alınamıyor. API limiti dolmuş olabilir."
                : "Son 7 günde analiz edilecek teknik mesaj bulunamadı.",
              channel: null,
              mentions: 0,
              hot: false,
            },
          ],
    };

    // Yalnızca gerçek sonuçlar önbelleğe alınır; hata olursa bir sonraki istekte yeniden denenir.
    if (trends.length) {
      cachedTrends = data;
      cachedTrendsAt = now;
    }

    return res.json({ success: true, data });
  } catch (error) {
    return next(error);
  }
};

/** Kayıtlı haftalık trend geçmişi (rapor için). */
export const getWeeklyTrendHistory = async (req, res, next) => {
  try {
    const weeks = Math.min(Math.max(parseInt(req.query.weeks, 10) || 8, 1), 52);
    const history = await getTrendHistory(weeks);
    return res.json({ success: true, data: { history } });
  } catch (error) {
    return next(error);
  }
};

/** Son 7 gün, kanal başına: mesaj, katılan kişi, engellenen mesaj (öneri Şekil 3). */
export const getWeeklyChannelTable = async (req, res, next) => {
  try {
    const jobChannelId = await getOrCreateJobChannelId();
    const rows = await sequelize.query(
      `SELECT c.id AS channel_id,
              c.name AS channel_name,
              COUNT(m.id)::int AS message_count,
              COUNT(DISTINCT m.user_id)::int AS participant_count,
              COUNT(m.id) FILTER (WHERE m.removal_reason = 'moderation')::int AS blocked_count
         FROM channels c
         JOIN messages m ON m.channel_id = c.id
        WHERE m.timestamp >= NOW() - INTERVAL '7 days'
          AND c.id <> :jobChannelId
        GROUP BY c.id, c.name
        ORDER BY message_count DESC, c.name ASC`,
      { replacements: { jobChannelId }, type: QueryTypes.SELECT }
    );
    return res.json({ success: true, data: { channels: rows } });
  } catch (error) {
    return next(error);
  }
};

export const getWeeklyActivityStats = async (req, res, next) => {
  try {
    const now = new Date();
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(now.getDate() - 7);

    const rows = await Message.findAll({
      attributes: [
        [fn("DATE", col("timestamp")), "date"],
        [fn("COUNT", col("Message.id")), "messageCount"],
        [fn("COUNT", fn("DISTINCT", col("user_id"))), "activeUsers"],
      ],
      where: {
        timestamp: { [Op.gte]: sevenDaysAgo },
      },
      group: [fn("DATE", col("timestamp"))],
      order: [[fn("DATE", col("timestamp")), "ASC"]],
      raw: true,
    });

    const weeklyActivity = rows.map((row) => ({
      name: row.date,
      messages: Number(row.messageCount || 0),
      users: Number(row.activeUsers || 0),
    }));

    return res.json({
      success: true,
      data: {
        weeklyActivity,
      },
    });
  } catch (error) {
    return next(error);
  }
};