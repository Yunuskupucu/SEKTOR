import { DataTypes } from "sequelize";
import sequelize from "../lib/db.js";

// Her haftanın konu dağılımı: kategori başına sınıflandırılan mesaj sayısı.
const WeeklyTopicStat = sequelize.define(
  "WeeklyTopicStat",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    week_start: { type: DataTypes.DATEONLY, allowNull: false }, // haftanın pazartesisi (UTC)
    category: { type: DataTypes.STRING(30), allowNull: false },
    message_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    sampled_message_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    classified_message_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    model: { type: DataTypes.STRING(50) },
    created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  },
  {
    timestamps: false,
    tableName: "weekly_topic_stats",
    indexes: [{ fields: ["week_start"] }],
  }
);

export default WeeklyTopicStat;
