import { DataTypes } from "sequelize";
import sequelize from "../lib/db.js";

// Her haftanın Trend Radar sonucu. Rapor ve dashboard geçmişi için saklanır.
const WeeklyTrend = sequelize.define(
  "WeeklyTrend",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    week_start: { type: DataTypes.DATEONLY, allowNull: false }, // haftanın pazartesisi (UTC)
    rank: { type: DataTypes.INTEGER, allowNull: false },
    title: { type: DataTypes.STRING(150), allowNull: false },
    channel_name: { type: DataTypes.STRING(50) },
    content: { type: DataTypes.TEXT },
    mentions: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    hot: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    sampled_message_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    model: { type: DataTypes.STRING(50) },
    created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  },
  {
    timestamps: false,
    tableName: "weekly_trends",
    indexes: [{ fields: ["week_start"] }],
  }
);

export default WeeklyTrend;
