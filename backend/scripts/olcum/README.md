# Ölçüm araçları (TÜBİTAK 2209-A, İP5)

## Moderasyon ölçümü — `moderasyon-olc.js`

1. `ornek_etiketleme.csv` biçiminde bir dosya hazırlayın: `id, metin, etiket_a, etiket_b, etiket`.
   İki kişi birbirinden bağımsız etiketler (0 temiz, 1 zararlı). Anlaşmazlıkta `etiket` sütununa ortak kararı yazın.
2. Çalıştırın:

   ```
   node scripts/olcum/moderasyon-olc.js veri/moderasyon_test.csv --cikti veri/olcum_sonuc
   ```

   Her mesaj modele bir kez gönderilir; `tahminler.json`, `rapor.md` ve `yanlis_siniflananlar.csv` yazılır.
   Metrikleri yeniden hesaplamak için modeli tekrar çağırmayın: `--tahminler veri/olcum_sonuc/tahminler.json`.
3. Test kümesini istem geliştirirken kullanmayın; istem için ayrı bir geliştirme kümesi tutun.

Rapor: accuracy (%95 Wilson güven aralığı), precision, recall, F1, hata matrisi, Cohen kappa, model hataları.

## Gecikme ve yük — `gecikme-olc.js`

Yalnızca **test veritabanına** bağlı bir sunucuda çalıştırın; mesajlar veritabanına yazılır.

```
# Sunucu (moderasyon açık ya da MODERATION_ENABLED=false ile kapalı):
DATABASE_URL=postgres://localhost/sektor_yerel DB_SSL=false PORT=5055 node src/index.js

# Test:
node scripts/olcum/gecikme-olc.js --adres http://localhost:5055 --kanal 1 --kullanicilar 1,2,3 \
  --sanal 10 --mesaj 5 --aralik 1000 --cikti veri/gecikme
```

Ölçülen süre: gönderme anından mesajın kanaldaki her kullanıcıya ulaşmasına kadar (moderasyon ve
veritabanı kaydı dahil). Rapor: p50, p95, en yavaş, kayıp ulaşım, sunucu hatası.

Hedef süreyi ölçümden **önce** belirleyip tarihiyle not edin.

## Bağlantı kopması — `baglanti-kopma.js`

Bir kullanıcının ağ bağlantısı kesilir; kopukken o kullanıcı bir mesaj yazar, başka biri de bir mesaj yazar.
Yeniden bağlanınca hangi mesajların ulaştığı raporlanır. Yalnızca yerel test sunucusunda:

```
node scripts/olcum/baglanti-kopma.js --adres http://localhost:5055 --kanal 1 --a 1 --b 2
```

## Haftalık sayım — `haftalik-sayim.js`

Veritabanından yalnızca okur. Kayıtlı ve aktif kullanıcı, metin mesajı, moderasyonun engellediği mesaj ve oranı,
aktif kanal, ilan (ekip hariç ayrıca) ve o haftanın trend sayısı:

```
node scripts/olcum/haftalik-sayim.js --ekip <ekip kullanıcı kimlikleri> --cikti veri/haftalik
```
