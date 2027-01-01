# Jet Barkod

Saf HTML + vanilla JS + derlenmiş Tailwind. React yok, derleme adımı yok, `npm run build` yok.
Dosyayı kaydet, sayfayı yenile, biter. Depo **herkese açık**.

---

## 1. Cevap kuralları

Uzun anlatım token yakıyor. Varsayılan biçim şu:

- **İş bitti raporu: en fazla 5 madde.** Ne değişti, nerede, hangi hata çıktı. Başka bir şey yok.
- Yaptığın işi **tekrar anlatma**. Kod zaten orada, commit mesajı zaten orada.
- "Şimdi şunu yapıyorum", "kontrol ediyorum", "bakıyorum" gibi ara anlatım **yazma**. Sessizce yap.
- Kod parçasını cevaba **yapıştırma**. Dosya ve satır ver: `js/foo.js:120`.
- Seçenek listesi sunma. Bir tanesini seç, tek cümleyle gerekçelendir, devam et.
- Tablo, başlık, kalın yazı ancak gerçekten okumayı kolaylaştırıyorsa.

**İstisna:** Kullanıcı "tart", "düşün", "analiz et", "nasıl yapalım" derse uzun yaz. Talep edilen düşünme işidir, orada kısalık zarar verir.

**Dil:** Düzgün Türkçe. Yapay zeka gibi yazma. **Uzun tire (—) asla kullanma.**

## 2. Araç disiplini

Token'ın çoğu araç çıktısında gidiyor, cevaplarda değil. Sıralama en pahalıdan ucuza:

**Ekran görüntüsü en pahalı araç.** Bir tanesi 2000 token. Görsel doğrulama için:

1. Önce `javascript_tool` ile **ölç**. Yükseklik, taşma, sınıf durumu, hesaplanmış stil hepsi sayı olarak gelir ve neredeyse bedavadır.
2. Ekran görüntüsünü **yalnızca** görsel yerleşim gerçekten gözle görülecekse al, o da **bir tane**.
3. Aynı ekranı iki kez çekme. Animasyon yüzünden kare kaçtıysa `wait` + tek çekim.
4. Toplu çekim yapma. Birden çok adımı `browser_batch` içinde çekmek yerine tek ölçüm betiği yaz.

**Dosya okuma:** 500 satırdan büyük dosyayı baştan sona okuma. `grep -n` ile yeri bul, `sed -n 'A,Bp'` ile o parçayı al.

**Düzenleme:** Çok yerde aynı değişiklik gerekiyorsa tek python betiği yaz, iddialı (`assert`) eşleştir. Ard arda on `Edit` çağırma.

**Doğrulama:** `node --check` yeter. Değiştirmediğin dosyayı tekrar okuma, düzenleme başarılıysa zaten yazılmıştır.

## 3. Yerleşik kararlar (bir daha sorma)

- Commit ve push'u **sen** yaparsın, onay isteme. Hesap `dgdfurkan`.
- API anahtarı, token, parola **hiçbir zaman** commit edilen dosyaya yazılmaz. Depo herkese açık.
- Premium kilidi admin kontrolünde: admin açarsa kullanılır, açmazsa kilitli görünür.
- Kullanıcıya gösterilen her metin Türkçe. Dosya ve klasör adları da Türkçe.
- **Canlı panelden görülen hiçbir gerçek veri depoya yazılmaz.** Depo adı, müşteri,
  toplayıcı, kurye adı, sipariş kimliği, ürün kimliği, adres, lokasyon kodu ve depo
  kimliği dahil. Ekran çizerken canlı panele bakılır ama içine kurgusal veri yazılır.
  Depo herkese açık; bu bir kere sızarsa git geçmişinden de temizlemek gerekir.
- Eklenti kodu değişip manifest sürümü artınca `araclar/eklenti-paketle.sh`
  çalıştırılır ve güncellenen ZIP aynı commit'e girer. Kullanıcı ayarlardan
  `eklentiler/` altındaki ZIP'i indiriyor; depo güncel olup ZIP eski kalırsa
  sahaya eski sürüm gider. `--kontrol` hiçbir şey yazmadan bayatları listeler.
  Betik `eklentiler/asistan-surum.json`'u da yazar; o da aynı commit'e girer
  (sahadaki Asistan 1.0.0+ kendini bu listeyle günceller).
- Kayma, zıplama, boyut oynaması kabul edilmez. Ölç ve kanıtla.
- Dış CDN kullanma. Her şey yerelde: `js/vendor/`, `css/tailwind.build.css`.

## 4. Proje haritası

Aramadan önce **kod hafızasına** sor, sonra buraya bak, en son dosya aç.

`kod-hafizasi` MCP (codebase-memory-mcp) depoyu bir bilgi grafiğine indeksledi:
5.4k düğüm, 20k kenar, proje adı `jetbarkod`. Amacı token yakmadan yer bulmak.

| Soru | Araç |
| --- | --- |
| Bu isim nerede tanımlı | `search_graph` |
| Bunu kim çağırıyor, bu neyi çağırıyor | `trace_path` |
| Şu satırları göster | `get_code_snippet` |
| Genel yapı, katmanlar, rotalar | `get_architecture` (`aspects: ["overview"]`) |
| Niye böyle yapılmış | `manage_adr` (`mode: "sections"`) |
| Dosya değişti mi, indeks bayat mı | `detect_changes` |

Kural: `grep -rn` ile depo taramadan önce `search_graph` denenir. 16k satırlık
`js/counting.js` içinde fonksiyon aramak için dosya açılmaz, grafik sorulur,
dönen satır aralığı `sed -n 'A,Bp'` ile okunur.

Mimari kararlar ADR'de duruyor (`manage_adr`). Kalıcı bir karar değiştiğinde
ADR de güncellenir, yoksa bir sonraki oturum eski kararla çalışır.

İndeks otomatik tazeleniyor; büyük yeniden düzenlemeden sonra
`index_repository` elle çalıştırılır.

**Sayfalar** (`pages/`): `product_search.html` en büyüğü, ayarlar ve premium özellikler burada.
`counting.html` (v1), `counting_v2.html` (v2), `low_stock_products.html`, `shelf_missing.html`,
`dispatch_agenda.html`, `landing-scroll.html`. Kök dizinde `index.html` ve `admin.html`.

**Renkli Adet** (Siparişler > Ayarlar > Efektler, varsayılan açık, `jb_siparis_ayar.renkliAdet`): 2 mavi, 3 sarı, 4 bordo, 5 lacivert,
6+ kırmızı, altında adet kadar nokta (6+ çizgi), fotoğrafın köşesinde küçük sayı. Yalnız gövde sınıfı (`sip-renkli-adet`); kapalıyken eski görünüm. Kutu ölçüsü değişmez.

**Yeni Görünüm** (`js/yeni-gorunum.js` + `css/yeni-gorunum.css`, deneme; `/yeni-gorunum/` sayfası): gerçek sayfaların üstüne giyilen katman, ayrı sayfa değil. Anahtar bu cihazda (`jb_yeni_gorunum`),
aç/kapat `data-yeni-gorunum` düğmeleri (Ürün Arama telefon menüsü, Yardımcılar sağ üst) ve hesap menüsündeki "Eski Görünüme Dön"; `?yg=1` / `?yg=0` da olur. `js/hizli-gecis.js` yükler (`YG` sürümü; css/js değişince o ve
kendi `?v=`'si artar, `admin.html`'deki satır içi yükleyici aynı sürümde tutulur). Kapalıyken hiçbir dosya inmez, hiçbir sayfa değişmez. Bütün geçersiz kılmalar `@layer yg` içinde ve `!important`; `display` yazan kural gizli parçayı
açmamalı. Sayfaların kendi üst çubuğu gizlenir, düğmeleri hesap menüsünden asıl düğmeye basar. Metinler `YAZI` eşlemesinde. Kullanıcı onaylamadan varsayılan yapılmaz; eski görünümün dosyalarına dokunulmaz.
Kabuk (`js/kabuk.js`, yalnız Yeni Görünüm'de ve oturum varken; `YG` sürümüyle iner): sekmeler sayfayı kapatmaz, her sayfa kendi çerçevesinde bir kez açılır, dokununca yalnız görünen değişir (4-25 ms). Açık ürün, yazılan adet, açık sipariş, arama metni, kaydırma yerinde kalır.
Sayfa kabukla `window.JBSekme` üzerinden konuşur; kodla sayfa değiştirmek `JBGit(adres)` iledir, `location.href = '/sayim/'` yazılmaz. Arkadaki sayfa `document.hidden` görür (kaydını yazar, yoklaması durur, 2 sn ve üstü `setInterval` atlanır, animasyonlar durur), yalnız Siparişler hep görünür sayılır: sayacı (`sayiYaz`, üç sütundaki bütün paketlenmemişler) her sekmede menüde kırmızı.
Telefonda sayfa sonunda esneme yoktur (`overscroll-behavior-y: none`), üst ve alt çubuk hiçbir kaydırmada oynamaz. Safari panoyu sessizce okutmaz, "Yapıştır" baloncuğu açar: kendiliğinden pano okuyan kod önce `panoSessizOkunur` gibi `clipboard-read` iznini sorar, sorgu desteklenmiyorsa hiç denemez.
iPhone büyük bir katmanda CSS geçişi ya da `animate` başlatınca ~90 ms kare basmaz, saat işler: hareketin başı görünmez. Alt çubuğun kayan işareti (`hapGit`) ve siparişten listeye dönüş (`js/siparisler.js` `sur`) bu yüzden kare kare sürülür, geciken kare en çok 24 ms sayılır; katmanlar sipariş açıkken hazırlanır (`hazirla`). Sayfalar arası belirme konmaz (aynı kasmayı yapıyor).
Bu cihazda son 3 günde girilen Arama, Sayım, Ajanda, ekrana 2,5 sn dokunulmayınca teker teker arkada açılır (`siradakiniAc`, `jb_sekme_son`): ilk dokunuş da 10-25 ms. Yarım sayım varken Sayım, 2 GB bellekli ya da veri tasarruflu telefonda hiçbiri açılmaz; sipariş ya da pencere açıkken de beklenir; gösterilene kadar `inert`.
Android alttaki sistem çubuğunun payını (`safe-area-inset-bottom`) yalnız en dıştaki pencereye söyler, çerçevelere 0 verir: kabuk orada `viewport-fit=cover` yazmaz, boyunu kendisi kısaltır (`jb-pay`, `boyUydur`). `dvh` bilmeyen eski Chrome'da içinde `env()`/`var()` olan `100dvh` satırı yok sayılmaz, ölçü 0 olur: bu satırlar `--ekran` / `--yg-ekran` değişkeniyle yazılır.
iPhone ana ekran uygulamasında geçmişe kayıt eklenmez (`TEK_KAYIT`): telefonun kendi kenardan geri hareketi sayfayı kendi üstüne kaydırıp önceki sekmeye atlıyordu; kenardan çekiş açık pencereyi `kenarDinle` ile kapatır. Sipariş kapanırken gelen haber listeyi hareket bitince çizer (`cizBekle`). Kartta görünen her alan `imzaCikar`'da olmalı: eksik kalan alan sipariş açıkken ekrana düşmez, çıkınca liste birden oynar (kurye, sütun, banko böyleydi). Sipariş içinin imzası yalnız `detayImzasiCikar`'dan çıkar, değişen yalnız kendi satırına işlenir (`urunleriYamala`): gövde baştan yazılırsa fotoğraflar titrer. Telefonda `:hover` dokununca yapışır: hareketli `:hover` yalnız `@media (hover: hover) and (pointer: fine)` içinde.
Sayım penceresi açıkken de menü görünür (`:has(#countingBottomSheet…)`). Telefon uygulamayı kapatırsa açık ürün ve kaydedilmemiş adet `jb_sayim_yarim`'dan (60 dk) geri gelir; o arada başka cihaz saydıysa onun sayımı görünür. Siparişler'in gözü (`paketliGizli`) Yeni Görünüm'de hatırlanır.
Ekrandaki ya da yarım işi olan sayfa asla kendiliğinden yenilenmez: yeni sürüm üst çubukta "Güncelle" düğmesiyle söylenir (`JBGuncelle` önce indirir, sonra yeniler). Kendiliğinden yalnız telefonda geçer: uygulama yeni açılıp dokunulmadıysa ya da 30 dk dokunulmadı ve açık pencere, yazılı kutu yoksa.
Telefonda ana ekrana çıkıp dönmek uygulamayı kapatmaz, eski sürüm sürer; "güncelleme gelmedi" denince ilk bakılacak yer burası. Hesap menüsünün altında "Sürüm 29.12.7 · Güncel" yazar (gün, ay, o günün kaçıncı yayını; `YG`). **Her yayında `python3 araclar/surum-artir.py js/a.js css/b.css` çalıştırılır**: YG'yi artırır, verilen dosyaların `?v=`'sini bütün sayfalarda yükseltir. Artırılmazsa kullanıcı güncellendiğini göremez. Bilgisayarda kabuk için Asistan 1.0.32+ gerekir (`getirExtensionHelper.cerceve`); eskisinde sayfalar tek tek açılır. Asistan açık sayfaları `<html data-jb-kabuk>`'tan okur. Kapatmak için `hizli-gecis.js` `kabukOlur` false.

**Hızlı geçiş** (`js/hizli-gecis.js` her sayfanın `<head>`'inde ilk betik, `sw.js`): ana sayfalar (`sw.js` `ANINDA`) geçişte telefondaki kopyadan
anında açılır, arkada tazelenir; yeni sürüm bir sonraki geçişte, Yenile'de hemen gelir. Uygulama ana ekrandan baştan açılırken yeni sürüm en çok 1,2 sn beklenir, varsa ilk açılışta o gelir. Kopya ancak bütün sürümlü dosyaları inince değişir, eski sürüm
onu isteyen kopya varken silinmez: dosya değişince `?v=` artırmak bu yüzden şart. Açılış perdesi yalnız sekmedeki ilk açılışta (`jb-gecis` sınıfı).
Bir sayfa değiştiyse `sw.js` öbür sayfaların kopyasını da hemen tazeler (`hepsiniTazele`). Yeni sayfa eklenince `<head>`'e preconnect + bu betik konur, adı `ANINDA`'ya yazılır. Sunucu uzak (gidiş dönüş ~210 ms, yeni bağlantı ~620 ms, değişen adrese
ayrıca ön izin isteği): açılışa art arda istek eklenmez, adreste milisaniyeli saat kullanılmaz. Siparişler ürünleriyle tek istekte (`order_items(*)`) gelir;
dönüşte son görünüm (`jb_sip_son`, sessionStorage, 5 dk) hemen çizilir, Otomatik Terminal açıksa kullanılmaz. Sayım'da eski sayım erken gösterilmez
(silinen ürünü geri getirebilir). `veri/temp_products.js` JSON.parse'lı ve kısaltılmış, `araclar/veri-guncelle.js` üretir ve products.json ile eşitliğini denetler.

**Döngü ve büyük veri** (`js/sayim-dongu.js`, `js/counting.js`): bütün tabloların satırları (6 bin+, 3,4 MB) tek sorguda iner, bitene kadar Döngü bu cihazın
son bilinen özetiyle (`jb_dongu_ozet_<kullanıcı>`, `ozetAl`) hemen açılır ve "Güncelleniyor" yazar. Özet yalnız gösterimdir: `istatistik(ad)` onu ancak `ekran`
verilince kullanır; silme, çekme penceresi ve paylaşılan rapor gerçek veriyi bekler. Sekmeye dönünce yalnız son 48 saatte değişen satırlar istenir.
Her açılışta bütün tablolar sunucuyla eşitlenir ve hafif sorgu Finans'ı da besler: başka cihazda sayılan tablo, içine girilmeden 2-3 sn'de, açık Finans'ta 1 sn'de görünür. Canlı kanal, yoklama sürerken gelen haberi atmaz; çıkarken son 0,4 sn'nin sayımı kuyruğa yazılır.
Özeti kayıtlı olmayan tablo varken sayılar silinmez; küçük bir sorgu (`history->-1->>warehouseStockAt`) sayıları hemen getirir.

**Satış Kontrolü, Stok Yenile, Sayım Oluştur** (`js/sayim-satis.js`, Asistan 1.0.28 `arka-plan/panel-is.js`): sistem stoğu ürün çekilirken, raf sonra sayılır.
Satış sayımdan önceyse yalnız sistem, sonraysa depo da düşer; saat depo panelinin hareketlerinden (`StockReservation`, `FromPickingToPickingBasket`), önce Asistan sonra
`/api/depo-panel` `satis`. Okunamazsa farka göre tahmin, pencerede Önce/Sonra seçimi. `depoAt` = son düzeltme anı (history `_tl` içinde), aynı satış iki kez düşmesin diye.
Panel sayımının düzeltmesi satış değildir (`FromPickingToInventoryCounting` eksik, `FromInventoryCountingToPicking` fazla; Asistan 1.0.29, okunamazsa Sayım Geçmişi): sistem sayılan adede çekilince fark `ekSayim`'e geçer, kâr / zarar korunur (önceden siliniyordu).
Hesap `hesapla` saf fonksiyon, raftaki adetle çalışır (önceki sayım hariç). Finans listesindeki Stok Yenile (`data-rh-yenile`) ve sayım penceresindeki Stok Güncelle aynı hesabı kullanır, yeni sekme açmaz (`acik`).
Sayım tablosundaki kartlara yenile düğmesi KONMAZ (kullanıcı istemedi). Liste kartı (`rh-`), her genişlikte tek sütun ve solda: ad, altında Depo / Sistem / Eksik ve Stok Yenile, onun altında SKT'ler (adet, tarih, kalan gün); barkod kartta yok, fotoğrafa dokununca. Tarihler sağa atılmaz (kullanıcı reddetti).
Sayım Oluştur: `POST /gstore-inventory-checks` (kapsam 200, sebep 10), yalnız düğmeye basınca bir kez; ağ ve 5xx'te `belirsiz`, asla kendiliğinden yeniden denenmez.
Liste sayım sırasıyla rehbere gelir, 12 saat saklanır (`jb_rehber_sayim_`), SKT kendiliğinden. `site-koprusu.js` sekmede tek kopya çalışır (`__jbaSiteKoprusu`).
`users.counting_data` (200 KB+) canlı kanalda yalnız `ekKolon: 'counting_data'` isteyene gider (Sayım); jeton hesaba `/api/franchise-jeton` ile yazılır, kaydın
tamamı okunup geri yazılmaz (`js/test-counting-db.js` canlı sayfada bunu yapıyordu, sayfalardan çıkarıldı; hiçbir sayfaya eklenmez).

**Finans > Sayım Geçmişi** (`js/gecmis-finans.js` + `css/gecmis-finans.css`; `sayim/` ve `sayim-yeni/`, `sayim-v3/`'te eski pencere): panel sayımlarının alt kategori bazında kâr / zararı.
Genişliği Sayım Tabloları ile aynıdır (kabın tamamı, sağda boşluk bırakılmaz). 1000 px üstünde alt kategoriler iki sütun; açılan ürünler satırın altında boydan boya durur, yandaki kart oynamaz. Hiçbir şey listenin üstüne binmez (yapışkan çubuk yok), Döngü'ye Aktar listenin üstündeki satırda.
**Alt kategoriler birbirini kapatmaz** (kullanıcının kuralı): fark yalnız alt kategorinin içinde kapanır. Toplam Zarar = zarar edenlerin toplamı, Fazla = fazla çıkanların toplamı, zarardan düşülmez; seçim toplamı da yalnız zararı yazar. Liste üç bölüm: zarar edenler, fazla çıkanlar, tutarı olmayanlar.
Tek seferde tek alt kategori açılır (`acKapat`): başlığı ve ürünleri tek parça öne çıkar, gerisi flulaşır (`gf-odak`), Esc ya da başlık kapatır; aramada flu yok. Ürün kartının altında adet, birim fiyat, tutar (`gf-serit`).
Fiyat önce Döngü tablosundan gelir; tablolar inene kadar (`_isindi`) son görülen fiyat kullanılır (`jb_gf_son_<kullanıcı>`), yoksa iskelet durur: toplam bir kez yazılır, sonra değişmez.
Alt kategori: sayıldığı Döngü tablosu, yoksa `/stocks` (`productIds`, 100'erli; cihazda saklanır, fiyat günde bir). Kasa ve paletin fiyatı yok, kullanıcı girer (`asistan_ayar.sayimBirimFiyat`).
Döngü'ye Aktar: fark "Önceki Sayım" (`ekSayim`) olur. `planla` saf fonksiyon: sistem stoğu panel sayımından sonra okunduysa fark eklenir, önce okunduysa tablodaki farkla aynıdır; ikinci aktarım hiçbir şeyi değiştirmez.
Döngü tablosunda sayılmamış ürün Finans'ta eksik sayılmaz (`_buildFinancialDataForTable`). Bitmemiş ya da iptal edilen (durum 700) günlük sayım okunmaz; hafta sonu günlük sayım yok.
Baştan sona okunan aralıklar `asistan_ayar.sayimOkuma`'da; okunmamış gün varsa görünüm ve aktarma penceresi uyarır (arada okunmamış günler kâr / zararı sessizce eksiltiyordu).

**Veri katmanı:** `js/jb-db.js` yerel PostgREST istemcisi. **Supabase kütüphanesi kaldırıldı**, geri getirme.
`js/db-config.js`, `js/vps-api-config.js`.

**Kimlik:** `js/auth.js`, `js/auth-token.js`, `js/user-manager.js`, `js/guest-access.js`.

**Premium:** `js/premium-features.js`, `js/feature-definitions.js`, `js/feature-manager.js`, `js/feature-checker.js`.
Özellik kartına tıklanınca açılan modal: `pages/product_search.html` içinde `showPremiumFeatureDetail`.

**Asistan sayfası** (`/asistan/`, Yardımcılar > Jet Barkod Asistan): kendini güncelleme
(`js/asistan-guncelle.js` klasöre File System Access ile yazar, Asistan `arka-plan/kendini-guncelle.js`
yeniler; dosya adları yalnız harf, rakam, `._-`) ve Hızlı Bul etiketleri (`js/hb-etiket.js`,
ortak çekirdek `jet-barkod-asistan/ortak/etiket-dizin.js`, Asistan `arka-plan/etiket.js`).
Sessiz işler `js/asistan-arka.js`, `asistan-koprusu.js` Asistan selam verince yükler.
Sekmeler: Genel ve Fırın Pişirme (`#firin`, `js/firin-sim.js` + `css/firin-sim.css`): yeni fırın yönteminin
gün simülatörü. Hesap Asistan'ın kendi motoru `jet-barkod-asistan/ortak/firin-motor.js` (bildirim, fırın sayfası
paneli ve simülatör aynı dosya); kural değişince önce simülatörde denenir. Eski fırın yöntemine dokunulmaz.
Simülatörde hazır senaryolar olaylarıyla gelir, Kurgula rastgele gün üretir; ürün çizimleri kurgusal SVG.
Atık: ömür ayarlı (4 / 4,5 / 5 sa, varsayılan 4,5), parti dilimi bitmeden asla çıkmaz; kartta Pişti/Adet/Satıldı/Atık tablosu.
Fazla pişirme `fazla` satırı: "Ekleme Yapma". Fazla her gözlemde baştan hesaplanır (`fazlaYenile`): ek hakkı öneri × tolerans,
raf pişirmeden önce boşsa tek adet her zaman serbest; fazla pişen sonraki dilim önerisinden düşer (uyum gün toplamına bakar).
Ek pişirme yalnız öneri pişmiş ve raf boşken: tek adet, ACİL PİŞİR. Rafta ürün varken ek istenmez (eşik/ileri ayarı kalktı).
Raftaki taze ürün (önceki dilimden kalan, ek dahil; fazla hariç, o kredide) dilimin önerisinden düşer (`rafta`): elde varsa "öneri eksik" yok,
ömrü dolunca "1 Çıkar · 1 Pişir", sıra önce atık sonra pişirme. Hazırlıkta dilim başında rafta duran her ürün sayılır (raf doluyken önceden pişirilmez).
Kaybolan ürün (1.0.33, `ortak/firin-hafiza.js`): panel bazı ürünleri (20:00-00:00 kruvasanları) öneriden ya da yalnız o dilimden düşürüyor. Listede görülen her ürün saklanır (`jbaFirinHafiza`), kaybolunca hesaptan ÖNCE geri konur
(`JBA.firinHesap.tamamla`): bildirim, iki yöntem, tablo, çıkış listesi ve ses onu sıradan ürün gibi görür. Raf franchise stoğundan (12 sn, raf boşken 4 sn), okunamazsa panelin pişirme ve satış kayıtlarından (`JBA_FIRIN_STOK_SOR`); donuk son görülen − pişen + mal kabul.
Öneri bugün görülen; görülmediyse La Lorraine'de son 14 günün o dilimi, o da yoksa kruvasana tek adet. Panelin verdiği sayı (0 dahil) değişmez, ekmek bu hesapta yok. Kartta "Öneride Yok". Tanıda `firin.eklenen`, `panelDilim`.
Gün sonu: franchise Taze Fırın kategorisi okunur (`jbaFirinGunSonu`), ekmek dışında pişirdiğimiz ürün kalmamalı (donut sayılmaz). 23:50'de kendi alarmıyla baştan okunur, Siparişler kapalıyken de; kalan varsa sessiz Chrome bildirimi, okunamazsa 2 dk'da bir yeniden, asla "temiz" denmez (`jbaFirinSonKontrol`).
Atığa çıkacaklar rafta sayılmaz (`taze`). Listeden düşüp tedarikle gelen La Lorraine ürününün rafı franchise /stocks'tan; bayi oturumu yoksa depo panelinin
bugünkü pişirme (Donuk > Toplama) ve rezervasyon kayıtlarından tahmin edilir (`ftRafTahmini`, ACİL varken 10 sn'de bir, 1.0.19). Kartta çıkış mor, acil pişirme kırmızı, fazla sarı.
Asistan > Fırın > Fırın Bildirimi'nde yeni yöntemde uyarı türü tikleri (`jbaFirinGizli.turler`, kapatılanlar); acil pişirme her zaman gelir. Her ürünün olay kaydı defterde (`k.ol`, `M.olaylar`);
sipariş kartında "Pişirme ve Satış Saatleri" penceresi okur. Çıkış rengi mor.
Fırın sesi (`arka-plan/firin-ses.js`) yeni yöntemde yalnız satış rafı 0'a düşürüp ACİL PİŞİR çıkınca öter (`u.yeni`, `acil`, raf 0); atık, çıkar + pişir, öneri, hazırlık ve fazla sessiz, atık sesi kaldırıldı (1.0.18).
Satış saatleri depo panelinin stok hareketlerinden (`sayfa-koprusu.js` `firinSatislari`, 5 dk'da bir, 2 sn sayfa arası):
satış anı siparişin rezervasyonu (`StockReservation`), raftan toplama (`FromPickingToPickingBasket`) doğrular; teslim saati
pişirmeden sonra düştüğü için kullanılmaz. "Raf boşken pişti" kararı (`rafOncesi`) bu saatlerle;
pişirme saati aynı istekten (`FromFrozenToPicking`, Donuk > Toplama), saniyesiyle: partiler bu saatle baştan kurulur
(`kesinlestir`, `D.pm`), tahmini saat hiçbir yerde gösterilmez; hareketi okunmamış parti "Saat okunuyor", o sırada dakikada bir sorulur;

kontrol panelindeki fırın bildirimi (`moduller/firin-uyari.js`) 340 px, daralmış gelir: başlık + tek satır özet ("08-12 · 10 adet pişir"),
yeni uyarı gelince (yeni ürün ya da eylem/tür değişti, adet değil) kendiliğinden açılır, 10 sn - 5 dk sonra iner, fare üstündeyken inmez (`jbaFirinPano`),
ACİL PİŞİR varken her zaman açık gelir (sayfa açılışı ve "Kapalı Kalsın" dahil), `acil` süresi (5, 10, 20 dk, hiç; varsayılan 5 dk, 1.0.25) kadar açık durur, elle kapatılırsa yeni acile kadar kapalı kalır (kart ayarları `#firinPano` eski ve yeni yöntemde ortak, 1.0.26),
başlığa ya da çarpının yanındaki oka basınca liste açılır, sayfa yenilenince yine daralmış;
sipariş kartı kapalı başlar, tıklayınca açılır; saatler düğmesinin üstüne gelince pencere hemen açılır (120 ms), çıkınca kapanır (150 ms),
sola pencereye giden fareye geçiş üçgeni var; tıklayınca sabitlenir.

**Otomatik Terminal** (`/terminal/`, Yardımcılar > Otomatik Terminal, hak `jetBarkodAsistan`): el terminali (SUNMI L2, Getir Terminal)
adb ile bilgisayardan sürülür. Köprü `terminal-koprusu/kopru.js` (Node, bağımlılıksız, 127.0.0.1:47123, yalnız jetbarkod ve localhost:8899 kaynağı);
beyin `js/terminal-oto.js` Siparişler sayfasında çalışır (Web Locks ile tek sekme, hesapta tek bilgisayar). Akış: sipariş öter, sabit bekleme
sonrası Siparişi Gördüm, boş banko QR'ı (`JBBanko`), ürün barkodları sabit aralıkla (`com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED` yayını), 5+ penceresine Evet.
Tartılı ürün (`u.birim`) okutulmaz: baştan uyarılır, sona kalır, depocu terminalden okutur. Barkodu hazır olmayan ürün (`plan.ara`) diğerleri okutulurken raf etiketinden aranır (`JBGetirUrun.acele`), bulununca okutulur; bulunamazsa adıyla katalogdaki olası barkodlar (`JBSiparisler.adaylar`) denenir, "terminalden okut" ancak sonra çıkar ve o sırada da aranır. Tanınmayan ekran, hata metni,
yeni "Tamam/Kapat" penceresi, iptal, oturum düşmesi ve başka depocu girişi durdurur; iptalde Tamam + uygulama iki kez yeniden açılır.
Rastgele süre yok (insan taklidi yapılmaz); süreler ekran yüklenmesi için sabit ve ayarlı.
Gördüm ve banko (`gordumBanko`): sipariş görülünce hemen dokunulur (`gordumBek`, varsayılan 0), banko ekran okunmadan 1,6 sn sonra gönderilir, ikisi tek okumayla doğrulanır (`T7104_Header_Case` ya da sayaç).
Boşa düşerse aynı banko yeniden gider, bekleme bu bilgisayarda uzar (`jb_terminal_banko_ms`). Sipariş eşleşmesi bankodan sonra, ekran okunmadan liste tazelenerek (`siparisBul`).
Liste bayatsa (Siparişler sekmesi arkadayken kendini yenilemiyor) durulmaz, yenilenip beklenir; boşta da 45 sn'de bir yenilenir. Bağlantı yüzünden duran sipariş kendiliğinden, "Devam"a basılan sipariş hemen kaldığı yerden sürer (`siparisSurdur`: banko yoksa okutur, terminalin Okutulacak listesinde kalanları tamamlar).
Donma bekçisi: duran sipariş, ekranı açık kaldıkça 15 sn arayla 3 kez (bağlantıysa 5 sn arayla 20 kez) kendiliğinden yeniden denenir; sahipsiz açık sipariş (sayfa ortada yenilendi, Gördüm'e elle basıldı) 10 sn hiç değişmezse devralınır; beklenmeyen hata döngüyü öldürmez (`donguTuru`), tanıya `hata` olarak yazılır. Tanıda sayfa sürümü `surum`.
Siparişi Gördüm'e tek dokunuş: ekran 15 sn hiç değişmezse uygulama yeniden açılır, ancak sonra bir kez daha basılır
(geç değişen ekranda ikinci dokunuş bir sonraki ekranın düğmesine düşüyordu). Sipariş ekranı banko yazısıyla ya da Siparişler'deki
bankosuz sipariş önce terminaldeki kısa koddan (`order_id` son 4 hane), yoksa terminalde görünen ürün sayısından tanınır (`ekrandakiSiparis`;
"ilk sipariş" / "sorun yaşadı" yazıları ekranı sıkıştırınca ürünlerin yalnız bir kısmı görünür, eşitlikte karar verilmez); banko kabulü kodun ekrana gelmesi ya da ekranın değişmesiyle.
Kampanyalı ürün siparişte iki satır gelebiliyor (5 + 5, 5 + 2), terminal toplamı sorar (10, 7): `planKur` aynı ürünün satırlarını toplar (`topla`, `ayniUrun`: barkod, Getir kaydı, ad + görsel; kesik ad tek başına yetmez), adet penceresinde toplam ya da parçalardan biri kabul edilir. Gördüm yazıdan önce düğme etiketinden tanınır (`T7000_VerifyButton`; ilk müşteride ekran mor). Sipariş biterken okunan ekranda yeni sipariş varsa yeniden okunmadan basılır (`B.eldeki`).
Müşteri uyarıları ("önceki siparişinde sorun yaşadı", "ilk siparişi", ikisi birden) ekran okunur okunmaz ayrılır (`notlariAyir`), hiçbir karara karışmaz; tanıda `not`. Uyarının kırptığı satırda adet görünmez, en az 1 sayılır. Sipariş ortasında bağlantı koparsa geçici sayılır, gelince kaldığı yerden sürer.
Son ürünle terminal kendisi kapatırsa bitiş sayılır. Hız: ekran okuması (uiautomator) ~2,5 sn, her yayın ~1,4 sn (Android 7). Ürünler 8'e kadar gruplar halinde 0,5 sn arayla gider (`urunSn`, `GRUP_ADET`), grup sonunda tek ekran okunur;
sonda terminalin "Okutulacak (n)" listesiyle uzlaşılır: listede kalan ürün yeniden, sonra sıradaki barkoduyla okutulur; hiçbiri geçmezse sipariş durmaz, ürün tartılı gibi sona kalır.
Bilgi penceresi (Tamam) kendiliğinden kapatılır; soru soran, eksik/iptal geçen pencereye dokunulmaz, sipariş ekranı dönünce sürer. "Eksik Ürün Bildir" (T7109, x 248-472) Gördüm ile aynı yerde: asla basılmaz, geniş düğmeye sol ucundan dokunulur (`hedefNokta`).
Bir üründen 5 ve üstü en sonda, tek başına: terminal "Ürün adedi girin" penceresi açar (`T7110_ProductQuantityDialog`, adet dolu gelir, klavye pencereyi yukarı kaydırır); sayı siparişle aynıysa Tamam'ın yeri iki okumada sabitlenince basılır (`adetOnay`, 3 deneme). Ana ekran kontrolü hata sözcüğünden önce gelir. Depocu durumu (Müsait/Meşgul/Mola) asla değiştirilmez, yalnız gösterilir.
Tanı: son 16 ekran, eylemler, sayfa ve köprü kaydı hesaba yazılır (`asistan_ayar.terminalTani`); sorun olunca oradan okunur, depoya yazılmaz.
Köprü kablo takılıysa kabloyu seçer, `/kayitlar` bugünkü kaydı verir. 1.3.0: barkod yayınları üst üste binebilir, `/durum` kablonun neden kullanılmadığını söyler (`kablo`, `usbGuc`).
1.4.0: hazır olmayan Wi-Fi bağlantısı önce kesilip sonra kurulur (`wifiDene`): izinsiz kalan bağlantıya `adb connect` "already connected" deyip hiçbir şey yapmıyor, bağlandı sayılıyordu. Sonuç yazıdan değil cihaz listesinden okunur. Kablo çıkınca aynı istekte Wi-Fi'ya geçilir; komuta "closed" diyen bağlantı bir dakika kenara alınır; kablo çalışırken izin sorusu yeniden açılmaz (siparişin üstüne biner). `/durum` `wifi`: hazir, izin, kapali, kopuk. Terminalde "her zaman izin ver" işaretli olmalı.
1.5.0: `adb devices` üç kez üst üste cevap vermezse adb sunucusu yeniden başlatılır (`adbIzle`; terminal komutları sayılmaz), bir anlık ret yeniden denenir, terminalin değişen Wi-Fi adresi kablodan öğrenilir, Windows'ta pencereye yazılmaz (pencereye tıklayınca köprü donuyordu).
Sahiplik: ikinci sekme kilit sırasında bekler, ilki kapanınca devralır. Terminali bağlı olmayan bilgisayar öbürünü engellemez, durum kaydının üstüne yazmaz (`B.baskasi`); terminal sonradan bağlanırsa (`B.koptu`) başkası sürüyorsa beklenir.
Telefon komutu saatle değil kimliğiyle (`n`) ayırt edilir (`B.sonKomut`), cihaz saatleri farklı olabilir. Bilgisayar 100 sn susarsa telefonda "Bilgisayar cevap vermiyor". Duran sipariş dakikada bir, en çok 5 kez seslenir; şarj olmayan terminalde pil %25'in altında uyarılır (`pilBak`).
Sayfanın en üstünde ana anahtar: kapalıyken köprü, cihaz ve ayar kartları gizli, köprüye sorulmaz; kapatınca terminale giden her eylem
(`eylem()`) kesilir. Telefonda yalnız anahtar görünür, açık olanı kapatır (`terminalKomut` `kapat`, açılıştan eski komut sayılmaz: `acikZ`).
Banko aralığı onaylanmadan hiçbir siparişe dokunulmaz. Ayarlar bu bilgisayarda (`jb_terminal_oto`),
telefona durum ve Durdur/Devam `asistan_ayar` (`terminalDurum`, `terminalKomut`) ile gider. Özellik kapalıysa Siparişler'de hiçbir şey görünmez.
`kopru-ayar.json` (cihaz IP) ve `kayit/` commit edilmez. Köprü değişince `eklentiler/Jet Barkod - Terminal Köprüsü.zip` yeniden üretilir
(tek üst klasör `Jet-Barkod-Terminal-Koprusu`, içinde kopru.js, iki başlatıcı, BENI-OKU.txt).
Windows'ta tek dosya yeter: `terminal-koprusu/Jet-Barkod-Kopru-Windows.bat` (bat + PowerShell karması) Node.js'i (nodejs.org, SHA256 doğrulamalı)
ve adb'yi (dl.google.com) `%LOCALAPPDATA%\JetBarkodKopru`'ya indirir, kopru.js'i her açılışta siteden tazeler, Başlangıç ve masaüstü kısayolu koyar.
İş yeri bilgisayarı Windows; sayfa Windows'ta bu dosyayı, Mac'te ZIP'i indirtir.

**Franchise duyuruları → Telegram:** Asistan `arka-plan/duyuru.js` saatte bir duyuru listesini ve
yeni duyurunun ürün stoğunu okur; `vps-api/duyuru/` ayrıştırır, kartı çizer, hesap başına bir kez yollar.
Ayar Telegram Raporları > Duyurular (`ayar.duyuru`).

**Franchise (bayi) jetonu:** `getir_api_info`'nun sahibi arka plan (bayi isteğinin başlığı, `arka-plan/sayim-hazirligi.js`);
geçerli, ≤48 sa ve daha yeni verilmiş jeton kazanır. Yerel jeton bitince hesaptaki en yeni jeton alınır (`franchise-jeton.js`
`jbaFranchiseTazele`, dakikada bir; kurye ve fırın 401'de de sorar): jetonu yakalayan ile kurye kartını çizen Asistan farklı kopya olabiliyor.
Jetonun hesaba yazılması dakikada bir yeniden denenir, 10 dk'da bir doğrulanır (1.0.23; önceden tek denemeydi, kaçarsa stok düğmesi bütün gün "Oturum yok" diyordu); sayfa da Asistan'daki yeniyse hesaba yazar (`js/franchise-oturum.js` `esitle`). Sonuç tanıda `gonderim`.
Asistan > Durum > Oturumlar (1.0.24, `arka-plan/oturum-durum.js`, `arayuz/oturum.js`): franchise, depo paneli, hesap ve Chrome site izni; pencereye jeton gitmez, yalnız saatleri. Yenile yalnız basınca açık sekmeyi yeniler.
Chrome'da `api.flowcobalt.com` izni kapalıysa `/rest/v1` çalışır ama `/api/...` "ağ" hatası verir (CORS): jeton yakalanır, hesaba hiç yazılamaz. Tanıda `gonderim: "site izni kapalı"` ve `izin`; simgede "!", pencerede İzin Ver.
Fırın birden çok panel sekmesinde 401 alanı bırakıp sıradakine geçer (`firinSor`), panel yeni oturum alınca beklemeden sorar, iki tur redde arkadaki sekmeyi yeniler.
Her Asistan kopyası tanısını `asistan_ayar.asistanTani-<cihaz>`'a yazar (sürüm, jeton iat/exp ve kaynağı, kurye/fırın durumu; jeton yok).

**Eklenti tanıtım ve kurulum sihirbazı:** `js/eklenti-rehberi.js` + `css/eklenti-rehberi.css`.
Ekran görüntüsü değil, satır içi SVG sahneler. Adımlar tek ızgara gözünde üst üste durur,
panel boyu hiçbir genişlikte oynamaz. Bu kuralı bozma.

**Ürün listesi kendiliğinden** (`vps-api/katalog-oto/`, Asistan 1.0.31 `arka-plan/katalog-oto.js`, `.github/workflows/urun-listesi.yml`, admin.html'de `js/admin-katalog-oto.js`):
admin sayfasında seçilen gün, saat (varsayılan Pzt, Çar, Cum 23:30) ve hesapla raf etiketleri çekilir, `products.json` ve `temp_products.js` kendiliğinden yenilenir. Mac gerekmez; çeken hesabın bilgisayarında depo paneli açık olmalı.
Asistan açık panel sekmesinden sayfa sayfa okur (0,7 sn ara, sekme açmaz), sunucuya bırakır; sunucu denetler (`denetle.js`), GitHub işi 15 dakikada bir bakıp ikinci kez denetler (`araclar/katalog-yayinla.js`) ve yayınlar. Sunucuda GitHub anahtarı yoktur.
Panelin toplamından bir ürün eksikse sayılmaz; çok ürün düşmüş, barkodu boşalmış ya da değişmişse bekletilir, site eski listeyle kalır, admin "Yine de Yayınla" diyebilir. Raf kodu hiç alınmaz (`shelf` "-").
Admin kartı beş adımı ve okunan sayfayı canlı gösterir (Asistan her sayfayı ayrı bırakır). Kartta "17 yeni, 37 değişen" tıklanır, pencerede ürünler, barkodları ve neyin değiştiği (`veri/katalog-degisim/<kimlik>.json`, son 20 liste; yayın betiği yazar). Kaçan gün, bilgisayar açılınca tamamlanır. Haber Telegram'a ancak liste gerçekten sitedeyken gider. Depoya artık robot da commit atıyor: **işe başlamadan `git pull --rebase`**.

**Chrome eklentileri** (kök dizin, hepsi MV3): `getir-warehouse-html-copy-extension` (Toplu Kopyalama),
`getir-stock-barcodes-extension` (Stok Barkodları), `getir-stock-sync-extension` (Sayım Hazırlığı, en büyüğü,
`webRequest` ile token yakalar), `getir-warehouse-orders-search-extension` (Sipariş İçi Ürün Arama),
`getir-low-stock-alert-extension`, `getir-warehouse-shelf-label-fetcher`, `getir-product-fetcher`.
Dağıtılan ZIP'ler `eklentiler/` altında, adları Türkçe; `araclar/eklenti-paketle.sh`
üretiyor. Asistan ZIP'i düz kök, diğerleri tek üst klasör taşıyor; ikisi de sahada
kurulu, yapı değiştirilmez.
Fırın Pişirme şu an yer imi: `eklentiler/firin-pisirme.js`.

**Sayfa başına eklenti çakışması:** franchise.getir.com'da 4, warehouse.getir.com'da 3,
jetbarkod.com.tr'de 3 eklenti aynı anda çalışıyor.

**Büyük dosyalar** (baştan sona okuma): `js/counting.js` 16k satır, `js/admin.js` 5k,
`admin.html` ve `pages/product_search.html` on binlerce satır.

**Yerel sunucu:** `.claude/launch.json` içinde `jetbarkod-static`, port 8899. `preview_start` ile aç.

**Tasarım kaynakları:** Renk, gölge ve font token'ları `css/siparisler.css` içindeki
`:root`'ta. Hareket token'ları `css/motion.css` içinde (`--motion-micro/fast/normal/panel`,
`--motion-ease-out/standard`). Yeni değer uydurulmaz, buradan seçilir.

**Ürün fotoğrafı büyütme** her yerde aynı pencere: `js/urun-foto.js` + `css/urun-foto.css` (`JBUrunFoto.ac(adres, ad, secenek)`; barkod, galeri, `kiyas` ile yan yana karşılaştırma,
yakınlaştırma ikisinde birlikte). Hiçbir sayfaya ayrı fotoğraf penceresi yazılmaz.

## 5. Arayüz işlerinde skill sırası

Arayüze dokunan her işte üçü sırayla kullanılır:

1. **`arayuz-sistemi`** karar verir. Tipografi ölçeği, boşluk, yarıçap, renk, hiyerarşi,
   dört durum (yükleniyor/boş/hata/dolu), mobil dokunma hedefleri. "Çirkin oldu",
   "AI işi gibi" geri bildirimi geldiğinde de buradan başlanır.
2. **`hareket`** animasyonu yazar. Süre ve eğri `motion.css` token'larından seçilir,
   yalnız `transform` ve `opacity` animate edilir, azaltılmış hareket desteklenir.
   Sürükleme jesti kuralları (yön kilidi, `passive: false`, hayalet tık) burada.
3. **`ui-dogrula`** kanıtlar. Kayma, taşma, kırılma noktası ve animasyon fazı ölçümle
   doğrulanır. Ekran görüntüsü en son ve tek adet.

## 6. Açık işler

- Tek eklenti birleştirme (`Jet Barkod Asistan`). Eskiler silinmeden, yanına. Sıra:
  Toplu Kopyalama, Stok Barkodları, Fırın, Sipariş Arama, Düşük Stok, Sayım Hazırlığı.
- `getir-warehouse-shelf-label-fetcher` ve `getir-product-fetcher` gereksiz yere `https://*/*` istiyor.
  Tek sebebi `admin_panel_inject.js`. jetbarkod.com.tr ile sınırlandırılabilir.
- Site ile eklenti arasındaki `postMessage` çağrıları hedef kaynağı `'*'` veriyor. Kısıtlanmalı.
- `sql_files/security_02_drop_plaintext_password.sql` çalıştırılacak.
- **27 Kas 2026: `vps-api/` tamamı VPS'e gönderildi** (rsync, `veri/` hariç tutulmalı) ve servis yeniden başlatıldı.
  Aşağıdaki işlerin sunucu dosyası kısmı bitti; yalnız SQL'ler bekliyor (hangisinin daha önce çalıştığı doğrulanmadı,
  kullanıcıya sorulmadan "bitti" sayılmaz). Gönderim tarifi hafızada (`vps-gonderim`).
  - `sql_files/siparis_canli_v2.sql` (eski `siparis_canli.sql`'i de içeriyor): anlık kanal, paket, teslimat.
    Çalışana kadar sayfalar yoklamayla idare ediyor, Paketle "sunucu güncellemesi bekleniyor" der.
  - `sql_files/sayim_dongu.sql`: Döngü son çekim zamanı yalnız o cihazda kalıyor.
  - `sql_files/sayim_gecmisi_paylasim.sql`: Sayım Geçmişi telefona, herkese açık Döngü raporu (`/dongu/#anahtar`).
  - `sql_files/satistan_kaldirma.sql`: Satıştan Kaldırma sayfası ve Asistan aktarımı.
  - `sql_files/itiraz_yazici.sql`: İtiraz Yazıcı. Gemini anahtarı JWT_SECRET'tan türetilen anahtarla şifreli;
    JWT_SECRET değişirse kayıtlı anahtarlar çözülmez. İstenirse `.env`'e `ITIRAZ_SIFRE` (64 hex).
  - `sql_files/gunluk_sayim.sql`: Asistan 06:00 listesi.
  - `sql_files/gece_raporu.sql` (önce `sayim_gecmisi_paylasim.sql` ve `itiraz_yazici.sql`).
  - `sql_files/telegram_ayar.sql` (önce `gece_raporu.sql`): Telegram Raporları ayarlarının ve Performans zamanlı
    gönderiminin kalıcılığı.
  - `sql_files/itiraz_rapor.sql` (önce `gece_raporu.sql`): itiraz kartında sipariş bilgisi. Kurye ve toplayıcı adı
    franchise sipariş detayından (`courier.courier`, `picking.picker`).
  - `sql_files/sayim_fark.sql` (+ `sayim_gecmisi_paylasim.sql`): Sayım Farkı raporlanan görevler.
- Ürün Hareketi ve Mal Kabul Talepleri depo paneli jetonuyla çalışıyor (`/api/depo-panel`): Getir'in depo ağ geçidi
  başka siteden gelen tarayıcı isteğini 503'le kesiyor. Jeton 15 dk yaşıyor, panel yalnız istek attıkça yenileniyor;
  depo paneli açık bilgisayar şart. Mal Kabul form doldurma Asistan 0.60.0 (`arka-plan/talep-formu.js`); GÖNDER'e asla basılmaz.
- `vps-api/urun-ara.js` (`/api/depo-panel` `urun`: raf etiketi araması sunucudan, Asistan'ı cevap vermeyen cihaz ve telefon için) VPS'e gönderilecek; SQL yok. Gönderilene kadar sayfa yalnız Asistan'la arar. Seçim kuralları `sayfa-koprusu.js` `urunSec` ile aynı kalmalı.
- `vps-api/depo-jeton.js` `satis` işlemi (Satış Kontrolü'nde satış saati ve panel sayımı, telefon ve Asistan'sız cihaz için) VPS'e gönderilecek; SQL yok. Gönderilene kadar orada tahmin + Önce/Sonra seçimi çalışır.
- Anlık red/iptal kuyruğu bellekte: servis tam o 2 dk içinde yeniden başlarsa o redler gitmez.
- `sw.js` (kök) sürümlü dosyaları telefonda saklıyor. Bir sorun olursa dosyanın başındaki "KAPATMAK
  GEREKİRSE" bloğu yayınlanır.
- VPS'te apt upgrade + reboot bekliyor.
- İtiraz raporu taze okuma ve kalan hak (`vps-api/gece-raporu`, `vps-api/itiraz/hak.js`, Asistan 1.0.14) VPS'e gönderilecek; SQL yok (`asistan_ayar.itirazHak`).
- `vps-api/katalog-oto/` `fark` ucu (bekletilen listenin ayrıntısı siteye girmeden görünsün) VPS'e gönderilecek; SQL yok, acelesi yok. Gönderilene kadar yalnız siteye giren listelerin ayrıntısı açılır.
- `vps-api/duyuru/` (Duyurular, Asistan 1.0.2) VPS'e gönderilecek; SQL yok (`asistan_ayar` kullanıyor). Önce VPS, sonra Asistan güncellemesi.
- Asistan 1.0.0 geçişi: sahadaki 0.63 kendini yenileyemez. Klasör `/asistan/`'dan seçilip
  güncellendikten sonra chrome://extensions'ta bir kez yeniden yüklenmeli; sonrası kendiliğinden.
