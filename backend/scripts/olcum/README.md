# Ölçüm araçları (TÜBİTAK 2209-A, İP5)

## Ücretsiz kota ve ölçüm anahtarı

Ücretsiz Gemini kotası (gemini-2.5-flash-lite) **günde 20, dakikada 10 istektir** ve Google projesi başına sayılır;
gün Pasifik saatiyle, Türkiye saatiyle 11:00'de döner. Canlı site de aynı kotayı kullanır ve model yanıt
vermezse mesajlar yayınlanmaz. Bu yüzden ölçümü **ayrı bir Google projesinde** oluşturulan anahtarla yapın:

```
# backend/.env
OLCUM_GEMINI_API_KEY=...
```

Bu değişken yoksa ölçüm betikleri çalışmaz; ana anahtarla çalıştırmak için `--ana-anahtar` eklemek gerekir.

Her iki betik de tahminleri her istekten sonra `<çıktı>/tahminler.json` dosyasına yazar ve o gün yapılan istekleri
sayar. Günlük sınıra gelince (`--gunluk`, varsayılan 20) durur ve ara sonuç raporu yazar; **aynı komutu ertesi gün
yeniden çalıştırınca kaldığı yerden devam eder.** Model yanıt vermeyen mesaj kaydedilmez, sonraki çalıştırmada
yeniden denenir; üst üste iki hatada betik durur. İstekler arasında 6,5 saniye beklenir (`--bekle`).
Model çağırmadan raporu yeniden üretmek için: `--yalniz-rapor`.

İstem değişirse eski tahmin dosyasına devam edilmez; yeni ölçüm için başka bir `--cikti` klasörü verin.

## Moderasyon ölçümü — `moderasyon-olc.js`

1. `ornek_etiketleme.csv` biçiminde bir dosya hazırlayın: `id, metin, etiket_a, etiket_b, etiket`.
   İki kişi birbirinden bağımsız etiketler (0 temiz, 1 zararlı). Anlaşmazlıkta `etiket` sütununa ortak kararı yazın.
2. Çalıştırın (backend klasöründen):

   ```
   node scripts/olcum/moderasyon-olc.js veri/moderasyon_test.csv --cikti veri/olcum_moderasyon
   ```

   Her mesaj canlı sistemdeki istemle modele ayrı ayrı gönderilir: **200 mesaj = 200 istek ≈ 10 gün**
   (günde 20). Çıktılar: `tahminler.json`, `rapor.md`, `yanlis_siniflananlar.csv`.
3. Test kümesini istem geliştirirken kullanmayın; istem için ayrı bir geliştirme kümesi tutun.

Rapor: accuracy (%95 Wilson güven aralığı), precision, recall, F1, hata matrisi, Cohen kappa, istek sayısı.

## Konu sınıflandırması ölçümü — `konu-olc.js`

Etiketler kategori kimlikleridir (`hata_ayiklama`, `kariyer` …); liste ve sınır kuralları proje belgelerindeki
`konu_kategorileri.md` dosyasında. Biçim: `ornek_konu_etiketleme.csv`.

```
node scripts/olcum/konu-olc.js veri/konu_test.csv --cikti veri/olcum_konu
```

Mesajlar canlı sistemdeki gibi 40'arlı gruplar hâlinde sınıflandırılır: **200 mesaj = 5 istek.**
Rapor: accuracy (%95 GA), makro F1, kategori başına precision/recall/F1, karışıklık matrisi, Cohen kappa.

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
