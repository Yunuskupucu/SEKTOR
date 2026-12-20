import cron from "node-cron";
import { computeWeeklyTrends } from "./src/lib/weeklyTrends.js";
import { computeWeeklyTopics } from "./src/lib/weeklyTopics.js";

// Her pazar 23:30'da (İstanbul) haftanın Trend Radar ve konu dağılımı kaydını kesinleştirir.
// Hafta içinde dashboard açıldıkça kayıt güncellenir; bu görev sunucu uyanıksa son hâli yazar.
export function startWeeklyTrendCron() {
  cron.schedule(
    "30 23 * * 0",
    async () => {
      try {
        const { trends, sampledMessageCount } = await computeWeeklyTrends({ save: true });
        console.log(`Haftalık trend kaydı: ${trends.length} konu, ${sampledMessageCount} mesaj.`);
      } catch (err) {
        console.error("Haftalık trend görevi hatası:", err);
      }
      try {
        const { items, classifiedMessageCount } = await computeWeeklyTopics({ save: true });
        console.log(`Haftalık konu dağılımı: ${items.length} kategori, ${classifiedMessageCount} mesaj.`);
      } catch (err) {
        console.error("Haftalık konu görevi hatası:", err);
      }
    },
    { timezone: "Europe/Istanbul" }
  );
}
