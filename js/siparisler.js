/**
 * Siparişler sayfası
 * ============================================================================
 *
 * Depo panelinden eklentinin yazdığı siparişleri gösterir ve toplama işini
 * yürütür. Depocu barkodları okuttuktan sonra telefonu eline alıyor, sipariş
 * burada duruyor, tek tek işaretleyerek topluyor.
 *
 * VERİ
 * `orders` ve `order_items` tabloları. Yazan taraf eklenti, okuyan taraf
 * burası. Satırlar kullanıcı bazlı; RLS zaten kendi siparişinden başkasını
 * göstermiyor.
 *
 * SIRALAMA
 * Ürünler geldikleri sırada değil, toplama sırasında diziliyor:
 * `js/siparis-sirala.js`. Fırın ve dondurma başta, su sonda, benzerler yan
 * yana.
 *
 * TAZELEME
 * Sayım sayfasındaki mantık: belirli aralıkla yoklama, sekme öne gelince
 * hemen bir kez. Websocket yok, sunucuya yük bindirmiyor.
 *
 * EKRAN
 * Yerleşim ve görsel dil `Jet-Barkod-Siparisler-Premium/` referansından:
 * iki şerit (Hazırlanıyor / Hazırlandı), sipariş kartı, sağdan kayan detay
 * (solda ürünler, sağda künye), sabit alt çubuk, barkod ve ayar pencereleri,
 * bildirim.
 *
 * KATEGORİLER
 * Fırın/dondurma/su hangi ürünleri kapsayacağı (anahtar kelime + renk)
 * ayarlardan değişebiliyor; kullanıcı yepyeni bir kategori de açabiliyor.
 * Sınıflandırmayı gerçekten yapan `js/siparis-sirala.js`, burası yalnız
 * kullanıcının ayarını o modülün beklediği biçime çeviriyor. Kart zemini
 * kategori renklerinin soluk karışımından hesaplanıyor (sipariş hangi
 * kategoriden ağırlıklıysa).
 * ============================================================================
 */
(function (global) {
    'use strict';

    /* YOKLAMA
       İki katmanlı. 1,5 saniyede bir yalnız sipariş başlıkları soruluyor
       (birkaç yüz bayt); bir şey değiştiyse ürünlerle birlikte tam çekim
       yapılıyor. Bir depocunun tiki diğer cihazlara böylece 1-2 saniyede
       ulaşıyor. Tik ürün satırında değişiyor; başlığa iz bırakması için
       veritabanı `orders.son_isaret` damgasını kendisi basıyor
       (sql_files/siparis_canli.sql). O sütun yoksa sayfa 3 saniyede bir
       tam çekime düşüyor, yine çalışıyor. Hiçbir koşulda 20 saniyeden uzun
       süre tam çekimsiz kalınmıyor. */
    var HAFIF_MS = 1500;
    var GUVENLIK_MS = 20000;
    var YEDEK_TAM_MS = 3000;
    var CANLI_YOKLAMA_MS = 10000;   // canlı kanal açıkken güvenlik ağı
    var durum = {
        siparisler: [],
        secili: null,
        detayGorunum: 'liste',
        bantSirasi: null,
        yukSirasi: null,
        kategoriler: null,
        kodUrun: null,
        yukleniyor: true,
        sonImza: '',
        sonYenileme: null,
        /* Giriş animasyonu yalnız içerik gerçekten değiştiğinde oynuyor.
           Her yoklamada yeniden oynasa ekran titrerdi. İki şerit ayrı ayrı
           izleniyor. */
        kartImzasi: { hazirlaniyor: '', hazir: '', yolda: '' },
        detayImzasi: '',
        /* Şerit sıralaması. Varsayılan: hazırlanan en eski başta (sırası
           gelen önde), bankoda bekleyen en yeni başta (yeni gelen hemen
           görülsün), yoldakiler kuryeye göre gruplu. Cihaza özel; ayarlardan
           ya da şerit başlığındaki rozetten değişiyor ve hatırlanıyor. */
        seritSira: { hazirlaniyor: 'sure', hazir: 'sureTers', yolda: 'kurye' },
        /* Paketlileri Gizle düğmesi. Eski görünümde kalıcı değil: sayfa yenilenince
           her şey yine görünür, "sipariş kayboldu" sanılmasın. Yeni Görünüm'de
           bırakıldığı gibi kalır (kullanıcı istedi). */
        paketliGizli: false,
        renkliAdet: true,
        /* Çoklu adet efekti, cihaza özel. mod: tam (kenar ışığı + sayı),
           sayi (yalnız sayı), kapali. guc: kenar ışığının sertliği 0-100. */
        efekt: { mod: 'tam', guc: 60, titresim: true }
    };

    var SERIT_VARSAYILAN = { hazirlaniyor: 'sure', hazir: 'sureTers', yolda: 'kurye' };

    /* Cihaza özel ayarlar. Depocunun telefonu ile ofisteki bilgisayar aynı
       hesabı kullanıyor ama aynı ekranı istemiyor; bu yüzden sunucuya değil
       yerel depoya yazılıyor. */
    var AYAR_ANAHTARI = 'jb_siparis_ayar';

    function ayarOku() {
        try {
            var h = JSON.parse(localStorage.getItem(AYAR_ANAHTARI) || '{}');
            if (h && typeof h === 'object') return h;
        } catch (e) { /* sessiz */ }
        return {};
    }

    function ayarYaz(yeni) {
        try {
            localStorage.setItem(AYAR_ANAHTARI, JSON.stringify(Object.assign(ayarOku(), yeni)));
        } catch (e) { /* sessiz */ }
    }
    var zamanlayici = null;

    // ==================================================================
    // Yardımcılar
    // ==================================================================

    function el(id) { return document.getElementById(id); }

    function kacir(t) {
        return String(t == null ? '' : t)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function oturum() {
        try { return (global.authUtils && global.authUtils.checkAuth()) || null; }
        catch (e) { return null; }
    }

    function db() { return global.jbDb || null; }

    /** Adet tam sayıysa "3", kesirliyse "1,5" yazılır. Kilo bazlı ürünler için. */
    function adetYaz(n) {
        var s = Number(n);
        if (!isFinite(s)) return '1';
        if (Math.abs(s - Math.round(s)) < 0.0005) return String(Math.round(s));
        return s.toFixed(3).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',');
    }

    /* Toplam ve alınan: ürün ÇEŞİTİ değil ADET bazlı. Aynı üründen 5 varsa
       5 parçadır, 1 değil. Kilo bazlı ürünlerde (Erpiliç bonfile, baget vb.)
       adet 0.882, 1.867 gibi kesirli geliyor; bunlar en yakın tam sayıya
       (0.88 → 1, 1.87 → 2) yuvarlanır. Böylece "8.874 parça" yerine "9 parça"
       gibi kartta anlamlı sayı çıkar; gerçek miktar ve birim satırın adet
       kutusunda "0,882 kg" olarak korunur. */
    function urunAdet(u) {
        var n = Number(u && u.adet);
        if (!isFinite(n) || n <= 0) return 1;
        return Math.max(1, Math.round(n));
    }
    function toplamAdet(urunler) {
        return (urunler || []).reduce(function (a, u) { return a + urunAdet(u); }, 0);
    }
    function alinanAdet(urunler) {
        return (urunler || []).reduce(function (a, u) { return a + (u.alindi ? urunAdet(u) : 0); }, 0);
    }

    // ==================================================================
    // Katalog: ürün adı ve görselinden barkoda
    //
    // Sipariş detayında ürün kimliği gelmiyor, yalnız ad ve görsel var.
    // Katalogda ikisiyle de arıyoruz: önce görsel adresi (birebir), sonra
    // sadeleştirilmiş ad. Sonuç önbelleğe alınıyor, her çizimde yeniden
    // aranmıyor.
    // ==================================================================

    var HARF = { 'ı': 'i', 'ğ': 'g', 'ü': 'u', 'ş': 's', 'ö': 'o', 'ç': 'c' };

    function sade(metin) {
        return String(metin == null ? '' : metin)
            .toLocaleLowerCase('tr')
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .replace(/[ığüşöçâîû]/g, function (m) { return HARF[m] || m; })
            .replace(/(\d)[.,](\d)/g, '$1$2')
            .replace(/[^a-z0-9]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    var katalogDizin = null;
    var gorselDizin = null;
    var eslestirDizin = null;
    var barkodOnbellek = new Map();

    /* PRODUCTS_DATA `const` olarak tanımlanıyor; üst düzey const window'a
       yazılmaz, yalnız betik kapsamında durur. `global.PRODUCTS_DATA` bu
       yüzden boş geliyordu. Çıplak adla okumak gerekiyor. */
    function katalogListesi() {
        try {
            if (typeof PRODUCTS_DATA !== 'undefined' && PRODUCTS_DATA && PRODUCTS_DATA.products) {
                return PRODUCTS_DATA.products;
            }
        } catch (e) { /* tanımlı değil */ }
        return (global.PRODUCTS_DATA && global.PRODUCTS_DATA.products) || [];
    }

    function katalogHazirla() {
        if (katalogDizin) return;
        var liste = katalogListesi();
        katalogDizin = new Map();
        liste.forEach(function (p) {
            if (!p || !p.name) return;
            var a = sade(p.name);
            if (!katalogDizin.has(a)) katalogDizin.set(a, p);
        });
        try {
            var G = global.GetirCdnPaste;
            if (G && liste.length) {
                gorselDizin = (typeof G.getOrBuildGetirImageProductIndex === 'function')
                    ? G.getOrBuildGetirImageProductIndex(liste)
                    : G.buildGetirImageProductIndex(liste);
            }
        } catch (e) { gorselDizin = null; }
        try {
            if (global.JBUrunEslestir && liste.length) eslestirDizin = global.JBUrunEslestir.dizin(liste);
        } catch (e) { eslestirDizin = null; }
    }

    /**
     * Siparişin kimliği. Banko varsa o; depocu bankoya yürüyor, aradığı sayı
     * bu. Banko henüz atanmadıysa eskiden siparişin son dört hanesi
     * yazılıyordu, kullanıcının hiçbir yerde görmediği bir koddu. Onun yerine
     * ne kadar zamandır beklediği yazıyor; anlamı olan tek şey o.
     *
     * @returns {{etiket: string, deger: string, bankoVar: boolean}}
     */
    function siparisKimligi(s) {
        if (s.banko) return { etiket: 'Banko', deger: String(s.banko), bankoVar: true };
        return { etiket: 'Banko yok', deger: '–', bankoVar: false };
    }

    /**
     * Ürünün ekranda görünecek adı. Panelden ad gelmediyse katalogdan
     * bulunan ad kullanılıyor; o da yoksa barkod yazılıyor. "Adı gelmedi"
     * gibi bir hata metni kullanıcıya gösterilmiyor.
     */
    function urunBasligi(u, bilgi) {
        /* Panel "Mantar Paket" gibi kısa ad veriyor, oysa katalogda
           "Mantar Paket (400 g)" var. Görsele göre eşleştirdiğimiz
           katalog adı 2 çeşitten doğru olanı bulur; onu öncelikli tut.
           Görsel eşleşmezse panel adı, o da yoksa katalog adı. */
        if (bilgi.gorselEsti && bilgi.katalogAdi) return bilgi.katalogAdi;
        // Katalog dışı: franchise sipariş detayındaki tam ad ölçüyü de taşıyor
        if (u.tamAd) return u.tamAd;
        if (u.ad) return u.ad;
        if (bilgi.katalogAdi) return bilgi.katalogAdi;
        if (bilgi.barkodlar.length) return bilgi.barkodlar[0];
        return 'Ürün';
    }

    function katalogBarkodlari(urun) {
        return (urun && Array.isArray(urun.barcodes))
            ? urun.barcodes.map(function (b) { return b && b.code ? String(b.code).trim() : ''; }).filter(Boolean)
            : [];
    }

    /* Eşleşme js/getir-urun-eslestir.js'te: önce ürün kimliği, sonra görsel ve
       ad birlikte; görsel başka boyutu gösterirse ad kazanır. Kesin
       bağlanamayan satır js/getir-urun-cozucu.js ile raf etiketinden aranır
       (bu bilgisayarda Asistan ve depo paneli varsa). Katalog dışı çıkan
       ürünün barkodu Getir'den gelir, satır yeşil görünür.

       durum: katalog | getir (katalogda yok, raf etiketinden) | hayalet
       (henüz bulunamadı; ad ve görsel siparişten, barkod bekleniyor) */
    function cozumBul(u) {
        var GU = global.JBGetirUrun;
        var E = global.JBUrunEslestir;
        /* Satıra yazılmış kimlik sıra numarasına bağlı. Panel sırayı başka
           ürüne verirse eski kimlik yanlış ürünü kesin gösterirdi; ölçüsü
           satırın adıyla çelişen katalog ürünü kabul edilmez. */
        var uid = u.urunId;
        if (uid && E && eslestirDizin && u.ad) {
            var kp = eslestirDizin.byId.get(String(uid).toLowerCase());
            if (kp && E.olcuCakisir(u.ad, kp.name)) uid = '';
        }
        /* Kimlik katalogda yok ama barkodları biliniyor (franchise sipariş
           detayı ya da raf etiketi bulmuş, belki başka cihaz satıra yazmış):
           ad ya da görselle tahmin edilen katalog ürününe hiç bakılmaz. */
        var disiBarkod = (u.frBarkodlar && u.frBarkodlar.length) ? u.frBarkodlar : (u.dbBarkodlar || []);
        if (uid && eslestirDizin && !eslestirDizin.byId.has(String(uid).toLowerCase()) && disiBarkod.length) {
            return { durum: 'getir', urun: null, getir: { id: String(uid).toLowerCase(), ad: u.tamAd || u.ad, gorsel: u.gorsel, barkodlar: disiBarkod.slice() }, metin: '', kimlik: true };
        }
        var satir = { ad: u.ad, gorsel: u.gorsel, urunId: uid };
        var c;
        if (GU && eslestirDizin) c = GU.coz(satir, eslestirDizin);
        else if (E && eslestirDizin) {
            var r = E.eslestir(satir, eslestirDizin);
            c = { durum: r.urun ? 'katalog' : 'hayalet', urun: r.urun, getir: null, metin: r.urun ? '' : 'Barkod bulunamadı' };
        } else {
            // Eşleştirici yüklenmediyse eski yol: görsel, sonra ad
            var urun = null;
            if (gorselDizin && u.gorsel) {
                try { urun = global.GetirCdnPaste.findProductByGetirImageUrlFromIndex(gorselDizin, u.gorsel); } catch (e) { urun = null; }
            }
            if (!urun && u.ad && katalogDizin) urun = katalogDizin.get(sade(u.ad)) || null;
            c = { durum: urun ? 'katalog' : 'hayalet', urun: urun, getir: null, metin: urun ? '' : 'Barkod bulunamadı' };
        }
        /* Başka cihaz (Asistan'lı bilgisayar) raf etiketinden bulup siparişe
           yazmış: kimlik ve barkodlar satırda. Telefon Getir'e soramıyor. */
        if (c.durum === 'hayalet' && /^[a-f0-9]{24}$/i.test(String(u.urunId || '')) && u.dbBarkodlar && u.dbBarkodlar.length) {
            c = { durum: 'getir', urun: null, getir: { id: String(u.urunId).toLowerCase(), ad: u.ad, gorsel: u.gorsel, barkodlar: u.dbBarkodlar }, metin: '' };
        }
        /* Yalnız adla ya da görselle tahmin: franchise sipariş detayı kimliği
           söyleyecekse (kısa süre) tahmin gösterilmez, satır hayalet bekler.
           Cevap gelmezse ya da sorulamıyorsa tahmin gösterilir. */
        if (c.durum === 'katalog' && c.gecici && !c.guvenli) {
            frIste(u);
            if (frBekliyor(u)) c = { durum: 'hayalet', urun: null, getir: null, metin: 'Barkod aranıyor', tahmin: c.urun };
        }
        return c;
    }

    /** @returns {{barkodlar: string[], katalogAdi: string, gorselEsti: boolean, katalogGorsel: string, urunId: string, durum: string, durumMetni: string, rafla: boolean}} */
    function barkodBul(u) {
        var anahtar = (u.urunId || '') + '|' + (u.gorsel || '') + '|' + (u.ad || '') + '|' + ((u.dbBarkodlar || []).join(',')) +
            '|' + ((u.frBarkodlar || []).join(',')) + '|' + (u.tamAd || '');
        if (barkodOnbellek.has(anahtar)) return barkodOnbellek.get(anahtar);

        katalogHazirla();
        var c = cozumBul(u);
        var urun = c.urun;
        var g = c.getir;
        var E = global.JBUrunEslestir;
        /* Satır ad ve görselle güvenli bağlanamıyor (yalnız ad ya da yalnız
           görsel tutuyor): kimlikle, öğrenilmiş görselle ya da tahminle
           gösteriliyor. Doğrulanırken hayalet olup altında durum yazabilir;
           satır boyu oynamasın diye yuva hep yerinde, boş kalır. */
        var GUc = global.JBGetirUrun;
        var rafla = c.durum === 'katalog' && !!E && !!eslestirDizin && !!GUc && !!GUc.guvenliMi &&
            !GUc.guvenliMi(E.eslestir({ ad: u.ad, gorsel: u.gorsel }, eslestirDizin));

        /* Otomatik Terminal yalnız kesin ya da güvenli bağlanan satırı okutur:
           kesin = Getir'in kendi kaydı (kimlik, raf etiketi, sipariş detayı)
           ya da ad + görsel birlikte; guvenli = görsel ve kısa ad aynı ürünü
           gösteriyor; tahmin = yalnız ad ya da yalnız görsel */
        var kesinlik = (c.durum === 'getir' || c.kesin || c.raf || c.kimlik) ? 'kesin'
            : (c.durum === 'katalog' && c.guvenli && !rafla) ? 'guvenli' : 'tahmin';

        var sonuc = {
            durum: c.durum,
            durumMetni: c.metin || '',
            rafla: rafla,
            kesinlik: kesinlik,
            barkodlar: urun ? katalogBarkodlari(urun) : (g ? g.barkodlar.slice() : []),
            katalogAdi: urun ? (urun.name || '') : (g ? (g.ad || '') : ''),
            /* Stok düğmesi (js/urun-stok.js) ürün kimliğiyle soruyor; katalog
               dışı üründe de Getir kimliği var */
            urunId: urun && /^[0-9a-f]{24}$/i.test(String(urun.id || '')) ? String(urun.id) : (g ? g.id : ''),
            /* Panel "Mantar Paket" gibi kısa ad verebiliyor; katalogda eşleşen
               ürünün tam adı öncelikli (bkz. urunBasligi) */
            gorselEsti: !!urun,
            /* Panelden görsel gelmediyse (ya da adres kırıksa) katalogdaki
               görseli kullanıyoruz. Telefonda/başka bilgisayarda eklenti
               olmadığı için oradan Getir'e istek atılamıyor; katalog
               yerel dosya olduğundan her cihazda çalışıyor. */
            katalogGorsel: urun ? (urun.image || '') : (g ? (g.gorsel || '') : '')
        };
        barkodOnbellek.set(anahtar, sonuc);
        kimlikYazPlanla(u, sonuc, c);
        // Ad ve görsel kesin bağlayamadı: franchise sipariş detayı kimliği söyler
        // Öğrenilmiş görselle bulunan satır da doğrulanır: Getir görseli başka boyuta verdiyse kayıt düzelir
        if (c.durum === 'hayalet' || c.gecici || (c.raf && !c.kesin) || (c.durum === 'getir' && !sonuc.barkodlar.length)) frIste(u);
        return sonuc;
    }

    /* KİMLİĞİ SİPARİŞE YAZ
       Raf etiketi bu bilgisayarda bir satırı bağladıysa ürün kimliği (katalog
       dışıysa barkodları da) sipariş satırına yazılır; telefon ve diğer
       cihazlar aynı sonucu Getir'e sormadan görür. Satır başına bir kez.
       `barkodlar` kolonu sql_files/siparis_urun_barkod.sql ile geliyor;
       yoksa yalnız kimlik yazılır. */
    var kimlikYazilan = new Set();
    var barkodKolonuYok = false;

    function kimlikYazPlanla(u, bilgi, c) {
        // Yalnız raf etiketinin bağladığı satır; katalog eşleşmesi zaten her cihazda aynı
        if (!c.raf || !u || !u.siparisId || !bilgi.urunId) return;
        var kimlikAyni = String((u.dbUrunId != null ? u.dbUrunId : u.urunId) || '').toLowerCase() === bilgi.urunId.toLowerCase();
        var barkodEksik = c.durum === 'getir' && !barkodKolonuYok && !(u.dbBarkodlar || []).length;
        if (kimlikAyni && !barkodEksik) return;
        var k = u.siparisId + '|' + u.sira + '|' + bilgi.urunId;
        if (kimlikYazilan.has(k)) return;
        kimlikYazilan.add(k);
        setTimeout(function () { kimlikYaz(u, bilgi); }, 0);
    }

    async function kimlikYaz(u, bilgi) {
        var d = db();
        if (!d) return;
        var govde = { urun_id: bilgi.urunId };
        if (bilgi.durum === 'getir' && !barkodKolonuYok && bilgi.barkodlar.length) {
            govde.barkodlar = bilgi.barkodlar.join(',').slice(0, 400);
        }
        var sonuc;
        try {
            sonuc = await d.from('order_items').update(govde).eq('order_uuid', u.siparisId).eq('sira', u.sira);
        } catch (e) { sonuc = { error: e }; }
        if (sonuc && sonuc.error && govde.barkodlar !== undefined &&
            /barkodlar/i.test(String((sonuc.error && (sonuc.error.message || sonuc.error.details)) || sonuc.error))) {
            barkodKolonuYok = true;
            delete govde.barkodlar;
            try { sonuc = await d.from('order_items').update(govde).eq('order_uuid', u.siparisId).eq('sira', u.sira); }
            catch (e) { sonuc = { error: e }; }
        }
        if (sonuc && !sonuc.error) {
            u.urunId = bilgi.urunId;
            u.dbUrunId = bilgi.urunId;
            if (govde.barkodlar) u.dbBarkodlar = bilgi.barkodlar.slice();
        }
    }

    /* FRANCHISE SİPARİŞ DETAYI
       Depo panelinin sipariş detayında ürün kimliği yok, ad kısa geliyor
       ("Erikli Doğal Kaynak Suyu": 500 ml mi, 5 L mi belli değil). Franchise
       panelinin Sipariş Detayı isteği (js/franchise-oturum.js; İtiraz Yazıcı
       da aynısını kullanıyor) her ürünün kimliğini, tam adını ve barkodlarını
       veriyor. Jeton hesapta durduğu için telefon da sorabiliyor.

       Yalnız ad ve görselle kesin bağlanamayan satırı olan sipariş için,
       sipariş başına bir kez, istekler arasında 1,1 sn. Ürün `index` ile
       satırın `sira`sı eşleşir; ad ya da görsel de tutmalı. Sonuç sipariş
       satırına yazılır (katalog dışıysa barkodlarla), öbür cihazlar sormaz. */
    var frBilgi = new Map();          // order_id → { urunler: Map(sira → ürün), liste }
    var frSorulan = new Map();        // order_id → son deneme
    var frKuyruk = [];
    var frCalisiyor = false;
    var frSon = 0;
    var frOturumYok = 0;
    var FR_TEKRAR_MS = 60 * 1000;
    var FR_ARA_MS = 1100;
    var FR_BEKLE_MS = 12 * 1000;      // tahmin bu kadar hayalet bekler, sonra gösterilir

    /** Siparişin franchise detayı soruldu ve cevabı kısa süredir bekleniyor mu */
    function frBekliyor(u) {
        var no = String((u && u.getirNo) || '').toLowerCase();
        if (!/^[a-f0-9]{24}$/.test(no) || !global.franchiseOturum || typeof global.franchiseOturum.siparisOzeti !== 'function') return false;
        if (frBilgi.has(no) || Date.now() < frOturumYok) return false;
        var t = frSorulan.get(no);
        return !!t && Date.now() - t < FR_BEKLE_MS;
    }

    function frIste(u) {
        var no = String((u && u.getirNo) || '').toLowerCase();
        if (!/^[a-f0-9]{24}$/.test(no) || !global.franchiseOturum || typeof global.franchiseOturum.siparisOzeti !== 'function') return;
        var b = frBilgi.get(no);
        if (b && frEsle(b, u)) return;
        var simdi = Date.now();
        if (simdi < frOturumYok || simdi - (frSorulan.get(no) || 0) < FR_TEKRAR_MS) return;
        frSorulan.set(no, simdi);
        if (frKuyruk.indexOf(no) === -1) frKuyruk.push(no);
        // Cevap gelmese de hayalet sonsuza kalmaz: süre dolunca tahmin gösterilir
        setTimeout(function () { if (!frBilgi.has(no)) cozumTazele(); }, FR_BEKLE_MS + 200);
        frCalistir();
    }

    async function frCalistir() {
        if (frCalisiyor) return;
        frCalisiyor = true;
        var hataVar = false;
        try {
            while (frKuyruk.length) {
                var no = frKuyruk.shift();
                var bekle = frSon + FR_ARA_MS - Date.now();
                if (bekle > 0) await new Promise(function (r) { setTimeout(r, bekle); });
                frSon = Date.now();
                var o;
                try {
                    o = await global.franchiseOturum.siparisOzeti(no);
                } catch (e) {
                    // Jeton yok ya da eski: bir dakika sorulmaz, raf etiketi devam eder
                    hataVar = true;
                    if (e && (e.kod === 'oturum' || e.kod === 'depo')) { frOturumYok = Date.now() + FR_TEKRAR_MS; frKuyruk.length = 0; break; }
                    continue;
                }
                var liste = (o && o.urunler || []).filter(function (p) { return p && p.id; });
                var harita = new Map();
                liste.forEach(function (p) { if (p.sira != null && !harita.has(p.sira)) harita.set(p.sira, p); });
                frBilgi.set(no, { urunler: harita, liste: liste });
                frSonucUygula(no);
            }
        } finally {
            frCalisiyor = false;
            // Sorulamadı: bekleyen hayalet satırlar tahmine döner
            if (hataVar) cozumTazele();
        }
    }

    /** Satırın franchise ürünü: aynı sıra ve aynı ad (ya da görsel); sıra kaydıysa tek adlı aday. */
    function frEsle(b, u) {
        var E = global.JBUrunEslestir;
        var ayni = function (p) {
            return !!p && (sade(p.ad) === sade(u.ad) ||
                (!!E && !!p.gorsel && !!u.gorsel && E.gorselAnahtari(p.gorsel) === E.gorselAnahtari(u.gorsel)));
        };
        var p = b.urunler.get(u.sira);
        if (ayni(p)) return p;
        var l = b.liste.filter(function (x) { return sade(x.ad) === sade(u.ad); });
        return l.length === 1 ? l[0] : null;
    }

    /** Önbellekteki franchise bilgisini siparişin satırlarına işler; değişen olduysa true. */
    function frUygula(s) {
        var b = s && s.order_id && frBilgi.get(String(s.order_id).toLowerCase());
        if (!b) return false;
        var degisti = false;
        (s.urunler || []).forEach(function (u) {
            var p = frEsle(b, u);
            if (!p) return;
            if (u.urunId === p.id && u.tamAd === p.tamAd && Array.isArray(u.frBarkodlar)) return;
            frOgren(u, p);
            u.urunId = p.id;
            u.tamAd = p.tamAd || '';
            u.frBarkodlar = (p.barkodlar || []).slice(0, 8);
            degisti = true;
        });
        return degisti;
    }

    /* Franchise detayı satırı kesin bağladı: görsel + ad → ürün öğrenilir
       (bu tarayıcı ve hesap). Ad ve görsel zaten aynı ürünü güvenle
       buluyorsa öğrenmeye gerek yok. */
    function frOgren(u, p) {
        var GU = global.JBGetirUrun;
        var E = global.JBUrunEslestir;
        if (!GU || !GU.ogren || !E || !u || !u.ad) return;
        katalogHazirla();
        if (!eslestirDizin) return;
        var r = E.eslestir({ ad: u.ad, gorsel: u.gorsel }, eslestirDizin);
        if (GU.guvenliMi(r) && String(r.urun.id).toLowerCase() === String(p.id).toLowerCase()) return;
        GU.ogren({ ad: u.ad, gorsel: u.gorsel }, { id: p.id, ad: p.tamAd || u.ad, barkodlar: p.barkodlar });
    }

    function frSonucUygula(no) {
        var hepsi = (durum.siparisler || []).slice();
        if (durum.secili && hepsi.indexOf(durum.secili) === -1) hepsi.push(durum.secili);
        var degisti = false;
        hepsi.forEach(function (s) {
            if (String(s.order_id || '').toLowerCase() !== no) return;
            if (frUygula(s)) degisti = true;
            (s.urunler || []).forEach(frYazPlanla);
        });
        if (degisti) cozumTazele();
    }

    /* Franchise kimliğini satıra yaz: ad ve görsel o ürünü kesin bulmuyorsa
       (telefonda jeton eskiyse de doğru çıksın) ya da ürün katalog dışıysa. */
    function frYazPlanla(u) {
        if (!u || !u.siparisId || !u.urunId || !Array.isArray(u.frBarkodlar)) return;
        katalogHazirla();
        var E = global.JBUrunEslestir;
        if (!E || !eslestirDizin) return;
        var disi = !eslestirDizin.byId.has(u.urunId);
        var dbAyni = String(u.dbUrunId || '') === u.urunId;
        if (dbAyni && (!disi || barkodKolonuYok || (u.dbBarkodlar || []).length || !u.frBarkodlar.length)) return;
        if (!dbAyni && !disi && !u.dbUrunId) {
            var r = E.eslestir({ ad: u.ad, gorsel: u.gorsel }, eslestirDizin);
            if (r.kesin && r.urun && String(r.urun.id).toLowerCase() === u.urunId) return;
        }
        var k = u.siparisId + '|' + u.sira + '|' + u.urunId;
        if (kimlikYazilan.has(k)) return;
        kimlikYazilan.add(k);
        var bilgi = { urunId: u.urunId, durum: disi ? 'getir' : 'katalog', barkodlar: disi ? u.frBarkodlar.slice() : [] };
        setTimeout(function () { kimlikYaz(u, bilgi); }, 0);
    }

    /* Bant adları panelin kendi kolon adlarıyla aynı; depocu iki ekranda
       aynı kelimeyi görüyor. */
    var BANT_ADI = {
        hazir: 'Hazırlandı',
        hazirlaniyor: 'Hazırlanıyor',
        yolda: 'Yolda',
        bitti: 'Kapandı'
    };

    // ==================================================================
    // Veri
    // ==================================================================

    var gomuluYok = false;       // sunucu gömülü order_items sorgusunu tanımadı

    async function siparisleriCek() {
        var o = oturum();
        var d = db();
        if (!o || !o.username || !d) return null;

        /* Kolon listesi yerine `*`: `toplayici_foto`/`kurye_foto` kolonları
           VPS'te göç çalışmadan önce yoksa, adı geçen kolon listesi
           PostgREST'te hata veriyor ve bütün sipariş çekimi patlıyordu.
           `*` ile eksik kolon yalnız gelmemiş oluyor. Tabloda müşteri
           verisi yok, hepsi bizim yazdığımız alanlar. */
        /* PENCERE
           Eskiden son 60 kayıt körlemesine çekiliyordu. Bunların bir kısmı
           zaten `eskimisMi` ile ekranda gizleniyordu, ama `order_items`
           sorgusu onları da kapsıyordu: her turda boşuna yüzlerce ürün
           satırı taşınıyordu. Şikâyet edilen yavaşlık buydu.

           Pencere `ESKIME_MS` ile aynı: üç saat. Sınırı geçmiş kayıt
           panelde kesinlikle yok, çekmenin anlamı da yok. `updated_at`
           eklenti nabzıyla tazeleniyor, yani uzun süren sipariş
           pencerede kalmaya devam ediyor. */
        /* Pencerenin başı 10 dakikaya yuvarlanıyor (geriye doğru). Milisaniyeli
           saat her turda adresi değiştiriyordu; tarayıcı değişen adrese her
           seferinde ön izin isteği (CORS) atıyor, süre ikiye katlanıyordu. */
        var pencere = new Date(Math.floor((Date.now() - ESKIME_MS) / 600000) * 600000).toISOString();
        /* TEK İSTEK
           Ürünler siparişle aynı yanıtta geliyor (gömülü order_items). Eskiden
           önce siparişler, sonra ürünleri soruluyordu; sunucu uzak, her gidiş
           dönüş ekrana gecikme olarak yansıyordu. Gömülü sorgu reddedilirse
           (ilişki tanınmazsa) eski iki istekli yola dönülür. */
        var cekimBasi = Date.now();
        var siparisSonuc = null;
        if (!gomuluYok) {
            siparisSonuc = await d.from('orders')
                .select('*,order_items(*)')
                .eq('username', o.username)
                .gte('updated_at', pencere)
                .order('created_at', { ascending: false })
                .limit(60);
            if (siparisSonuc.error && /^PGRST(1|2)\d\d$/.test(String(siparisSonuc.error.code || ''))) {
                gomuluYok = true;
                siparisSonuc = null;
            }
        }
        if (!siparisSonuc) {
            siparisSonuc = await d.from('orders')
                .select('*')
                .eq('username', o.username)
                .gte('updated_at', pencere)
                .order('created_at', { ascending: false })
                .limit(60);
        }

        if (siparisSonuc.error) throw new Error(siparisSonuc.error.message || 'Siparişler alınamadı');
        var siparisler = siparisSonuc.data || [];
        if (!siparisler.length) return [];

        var kimlikler = siparisler.map(function (s) { return s.id; });
        /* Ürün sorgusu bu anda yola çıkıyor. Bu andan SONRA onaylanan bir
           tik, bu yanıtta görünmeyebilir; aşağıda yerel değer korunuyor. */
        var satirlar = [];
        /* SIRALAMA ŞART
           PostgREST `order` verilmeyen sorguda satır sırası için hiçbir
           garanti vermiyor; aynı sorgu iki turda farklı sırada dönebiliyor.
           `JBSiparisSirala.sirala` küme sırasını "kümenin ilk göründüğü
           yer"e göre kuruyor, yani girdi sırası değişince çıktı sırası da
           değişiyordu. Depocu bir ürünü tikliyor, iki saniye sonraki
           tazelemede liste kendiliğinden yeniden diziliyordu. */
        /* `*`: `barkodlar` kolonu (sql_files/siparis_urun_barkod.sql) henüz
           yoksa adı geçen kolon listesi bütün çekimi düşürürdü */
        if (siparisler.every(function (s) { return Array.isArray(s.order_items); })) {
            siparisler.forEach(function (s) {
                satirlar = satirlar.concat(s.order_items);
                delete s.order_items;
            });
            satirlar.sort(function (a, b) { return Number(a.sira) - Number(b.sira); });
        } else {
            cekimBasi = Date.now();
            var satirSonuc = await d.from('order_items')
                .select('*')
                .in('order_uuid', kimlikler)
                .order('sira', { ascending: true });

            if (satirSonuc.error) throw new Error(satirSonuc.error.message || 'Ürünler alınamadı');
            satirlar = satirSonuc.data || [];
        }

        var harita = new Map();
        satirlar.forEach(function (r) {
            if (!harita.has(r.order_uuid)) harita.set(r.order_uuid, []);
            harita.get(r.order_uuid).push(r);
        });

        siparisler.forEach(function (s) {
            var ham = (harita.get(s.id) || []).map(function (r) {
                return {
                    siparisId: s.id,
                    sira: r.sira,
                    ad: r.urun_adi || '',
                    gorsel: r.gorsel_id || '',
                    urunId: /^[a-f0-9]{24}$/i.test(String(r.urun_id || '')) ? String(r.urun_id).toLowerCase() : '',
                    dbUrunId: /^[a-f0-9]{24}$/i.test(String(r.urun_id || '')) ? String(r.urun_id).toLowerCase() : '',
                    getirNo: s.order_id || '',
                    dbBarkodlar: r.barkodlar ? String(r.barkodlar).split(',').map(function (b) { return b.trim(); }).filter(Boolean).slice(0, 8) : [],
                    adet: r.adet,
                    birim: r.birim || '',
                    anaKategori: r.ana_kategori || '',
                    sinif: r.sinif || '',
                    altSinif: r.alt_sinif || '',
                    alindi: bekleyenUygula(s.id, r.sira, !!r.alindi, cekimBasi)
                };
            });
            s.urunler = (global.JBSiparisSirala && global.JBSiparisSirala.sirala)
                ? global.JBSiparisSirala.sirala(ham, { sira: durum.bantSirasi, kurallar: kategoriKurallari() })
                : ham;
            frUygula(s);
            paketBekleyenUygula(s);
        });

        return siparisler;
    }

    function sureImzasi(siparisler) { return siparisler.map(gecenSure).join('|'); }

    function imzaCikar(siparisler) {
        return siparisler.map(function (s) {
            /* Kartta görünen her şey imzada. Biri eksik kalınca o değişiklik ekrana
               düşmüyor, siparişten çıkınca hepsi birden yer değiştiriyordu
               (kurye ataması, sütun, toplayıcı, banko böyleydi). */
            return s.id + ':' + s.toplama_durumu + ':' + s.durum + ':' + (s.paketlendi_at || '') + ':' +
                   [s.kolon, s.kurye, s.kurye_foto, s.toplayici, s.toplayici_foto, s.banko, s.poset_sayisi, s.toplam_adet, s.sepet_zamani, s.eksik_urun_var]
                       .map(function (x) { return x == null ? '' : x; }).join('~') + ':' +
                   (s.adres ? 1 : 0) + (s.musteri_notu ? 1 : 0) + ':' +
                   (s.urunler || []).filter(function (u) { return u.alindi; }).length +
                   '/' + (s.urunler || []).map(function (u) {
                       // İşaret ayrı ayrı: biri alınıp öbürü bırakılınca sayı aynı kalıyor
                       return u.sira + (u.alindi ? '+' : '-') + (u.adet == null ? '' : u.adet) + (u.dbUrunId || '') + (u.dbBarkodlar || []).join('.');
                   }).join(',');
        }).join('|');
    }

    /* TEK UÇUŞ
       Aynı anda iki tam çekim olmuyor. İkisi yarışınca geç başlayan erken
       bitebiliyor, sonra erken başlayanın ESKİ verisi ekrana basılıyordu:
       tik bir an görünüp geri kalkıyordu. Çekim sürerken gelen istek
       bekletiliyor, bitince tek bir tane daha yapılıyor. */
    var _tazeleSoz = null;
    var _tazeleBekleyen = false;
    var _tazeleZorla = false;
    var sonTamCekim = 0;

    function tazele(zorla) {
        if (_tazeleSoz) {
            _tazeleBekleyen = true;
            _tazeleZorla = _tazeleZorla || !!zorla;
            return _tazeleSoz;
        }
        sonTamCekim = Date.now();
        _tazeleSoz = tazeleIc(!!zorla).catch(function (e) {
            console.warn('Sipariş tazeleme:', e && e.message);
        }).then(function () {
            _tazeleSoz = null;
            if (_tazeleBekleyen) {
                var z = _tazeleZorla;
                _tazeleBekleyen = false;
                _tazeleZorla = false;
                return tazele(z);
            }
        });
        return _tazeleSoz;
    }

    /* Asistan'lı bilgisayarda açık siparişlerin hepsi taranır: katalogda
       bulunamayan satır sipariş açılmadan raf etiketinden aranır, kimliği
       siparişe yazılır; depocu telefonda açtığında barkod hazır olur.
       barkodBul önbellekli; aynı satır ikinci kez hesaplanmaz. */
    function rafOnTara(siparisler) {
        var A = global.JetBarkodAsistan && global.JetBarkodAsistan.durum;
        if (!global.JBGetirUrun || !A || !A.kurulu) return;
        (siparisler || []).forEach(function (s) {
            (s.urunler || []).forEach(function (u) { barkodBul(u); });
        });
    }

    async function tazeleIc(zorla) {
        var yeni;
        try {
            yeni = await siparisleriCek();
        } catch (e) {
            console.warn('Siparişler alınamadı:', e && e.message);
            return;
        }
        if (yeni === null) return;

        var imza = imzaCikar(yeni);
        durum.yukleniyor = false;
        durum.sonYenileme = Date.now();
        /* Erken çıkıştan ÖNCE: ürünü gelmemiş sipariş varken liste hiç
           değişmiyor, imza sabit kalıyor ve aşağıdaki return bildirimi
           hiç çalıştırmıyordu. Tam da bu durumda haber vermek gerekiyor. */
        urunEksikleriBildir(yeni);
        /* Canlılık göstergesi de erken çıkıştan önce tazelenir. Veri
           donduğunda imza hiç değişmez; aşağıdaki return çalışsaydı
           gösterge tam da uyarması gereken anda donmuş kalırdı. */
        durum.siparisler = yeni;
        canliliksGoster();
        rafOnTara(yeni);
        /* Pencere dışında kalmış kayıtlar çekilen listede olmadığı için
           erken çıkıştan önce temizleniyor; kendi iç aralığı var, her
           turda istek atmıyor. */
        copToplama();
        if (!zorla && imza === durum.sonImza) {
            /* Hiçbir şey değişmese de "19 dk." yazıları ilerlesin; siparişten
               çıkınca hepsi birden atlamasın. */
            var sureler = sureImzasi(yeni);
            if (sureler !== durum.sureImzasi) { durum.sureImzasi = sureler; ciz(); }
            return;
        }
        /* Kurye alıp gitmiş ve eskimiş kayıtlar siliniyor; ekrana da
           girmiyorlar. Silme başarısız olursa liste yine de çizilir,
           yalnız o kayıt bir sonraki turda tekrar denenir. */
        var silinen = await gidenleriSil(yeni);
        if (silinen.length) {
            yeni = yeni.filter(function (s) { return silinen.indexOf(s.id) === -1; });
            imza = imzaCikar(yeni);
        }

        durum.sonImza = imza;
        durum.siparisler = yeni;
        // Panelde el değiştirmeye geçmiş siparişler burada kapanıyor.
        bitenleriKapat(yeni);

        if (durum.secili) {
            var guncel = yeni.filter(function (s) { return s.id === durum.secili.id; })[0];
            durum.secili = guncel || null;
            // Sipariş listeden düştü: geçmiş yığınından da düşsün
            if (!guncel) katmanDustu('detay');
        }
        ciz();
    }

    // ==================================================================
    // Hafif yoklama
    // ==================================================================

    var isaretKolonu = null;     // null: bilinmiyor · true · false (göç yok)
    var sonHafifImza = '';
    var hafifSuruyor = false;
    var donguSaati = null;

    function kolonYokHatasi(h) {
        if (!h) return false;
        var kod = String(h.code || '');
        return kod === '42703' || kod === 'PGRST204' || /son_isaret/.test(String(h.message || ''));
    }

    async function hafifYokla() {
        if (hafifSuruyor) return;
        var o = oturum();
        var d = db();
        if (!o || !o.username || !d) return;
        hafifSuruyor = true;
        try {
            var pencere = new Date(Date.now() - ESKIME_MS).toISOString();
            var kolonlar = 'id,updated_at,toplama_durumu' + (isaretKolonu === false ? '' : ',son_isaret');
            var r = await d.from('orders')
                .select(kolonlar)
                .eq('username', o.username)
                .gte('updated_at', pencere)
                .order('created_at', { ascending: false })
                .limit(60);
            if (r.error) {
                if (isaretKolonu !== false && kolonYokHatasi(r.error)) isaretKolonu = false;
                return;
            }
            if (isaretKolonu === null) isaretKolonu = true;
            var imza = (r.data || []).map(function (x) {
                return x.id + ':' + x.updated_at + ':' + x.toplama_durumu + ':' + (x.son_isaret || '');
            }).join('|');
            if (imza !== sonHafifImza) {
                var ilk = !sonHafifImza;
                sonHafifImza = imza;
                // İlk turda imza yalnız öğreniliyor; tam çekim zaten yeni yapıldı
                if (!ilk || Date.now() - sonTamCekim > HAFIF_MS) await tazele(false);
            }
        } catch (e) {
            /* Ağ yok: bir sonraki turda yine denenir */
        } finally {
            hafifSuruyor = false;
        }
    }

    function dongu() {
        clearTimeout(donguSaati);
        donguSaati = null;
        if (document.visibilityState !== 'visible') return;
        var aralik = isaretKolonu === false ? YEDEK_TAM_MS : GUVENLIK_MS;
        var is = (Date.now() - sonTamCekim >= aralik) ? tazele(false) : hafifYokla();
        var sonra = function () {
            clearTimeout(donguSaati);
            if (document.visibilityState === 'visible') donguSaati = setTimeout(dongu, canliAcik() ? CANLI_YOKLAMA_MS : HAFIF_MS);
        };
        Promise.resolve(is).then(sonra, sonra);
    }

    /* Ürünü gelmemiş siparişleri eklentiye bildirir.

       Neden gerekli: telefonda ya da eklentisiz bir bilgisayarda bu sayfa
       yalnız veritabanını okuyabiliyor, Getir'e istek atamıyor. Ürünler
       bir sebeple yazılamadıysa o cihaz kendi başına düzeltemez. Bu mesaj
       depo panelinin açık olduğu makineye ulaşıyor, iş orada yapılıyor ve
       sonuç veritabanı üzerinden bütün cihazlara dönüyor.

       Eklenti yoksa mesajı kimse dinlemez, zararsız. Aynı sipariş için
       60 saniyede birden fazla istek çıkmıyor. */
    var _eksikSorulan = new Map();
    var EKSIK_TEKRAR_MS = 60 * 1000;

    function urunEksikleriBildir(liste) {
        try {
            var simdi = Date.now();
            var eksik = [];
            (liste || []).forEach(function (s) {
                if (!s || !s.order_id) return;
                if ((s.urunler || []).length) return;
                if (eskimisMi(s) || panelBitirmisMi(s)) return;
                if (simdi - (_eksikSorulan.get(s.order_id) || 0) < EKSIK_TEKRAR_MS) return;
                _eksikSorulan.set(s.order_id, simdi);
                eksik.push(s.order_id);
            });
            if (!eksik.length) return;
            global.postMessage({ type: 'JB_SIPARIS_URUN_EKSIK', siparisler: eksik }, global.location.origin);
        } catch (e) { /* eklenti yoksa sessiz */ }
    }

    // ==================================================================
    // Yazma
    // ==================================================================

    /* TİK YAZMA
       Eskiden her dokunuş ayrı bir istekti. Hızlı iki dokunuşta (tikle,
       vazgeç) istekler sunucuya ters sırada varabiliyor, ekranla
       veritabanı ayrı düşüyordu. Yoklama da tik kaydedilmeden başlamışsa
       eski veriyi getirip tiki geri kaldırıyordu.

       Şimdi her ürün için tek bir yazıcı var. Ekran anında dönüyor; yazıcı
       uçuştayken yeni dokunuş gelirse yalnız istenen son durum hatırlanıyor
       ve uçuş bitince o yazılıyor. Onaylanmamış ya da yoklamadan sonra
       onaylanmış tik, yoklama yanıtında ezilmiyor (`bekleyenUygula`).
       Ağ hatasında üç kez yeniden deneniyor; gene olmazsa ekran
       sunucunun bildiği son hâle dönüyor ve uyarı çıkıyor. */
    var bekleyen = new Map();

    function bekleyenAnahtar(siparisId, sira) { return siparisId + '|' + sira; }

    function bekleyenUygula(siparisId, sira, sunucu, cekimBasi) {
        var k = bekleyenAnahtar(siparisId, sira);
        var b = bekleyen.get(k);
        if (!b) return sunucu;
        if (b.ucusta || b.istenen !== b.yazilan) return b.istenen;
        if (cekimBasi < b.onay) return b.istenen;
        // Onaydan sonra başlamış bir okuma: sunucu artık yetkili (başka cihaz değiştirmiş olabilir)
        bekleyen.delete(k);
        return sunucu;
    }

    function urunuBul(siparisId, sira) {
        var kaynak = (durum.secili && durum.secili.id === siparisId) ? durum.secili
            : (durum.siparisler || []).filter(function (x) { return x.id === siparisId; })[0];
        if (!kaynak) return null;
        return (kaynak.urunler || []).filter(function (u) { return u.sira === sira; })[0] || null;
    }

    /* Sipariş içinin imzası TEK yerden çıkar. İki ayrı yerde yazılınca biri
       eksik kalmıştı: her işaretten yarım saniye sonra bütün satırlar
       fotoğraflarıyla baştan yazılıyor, ekran titriyordu. */
    function detayImzasiCikar(s) {
        var urunler = s.urunler || [];
        return s.id + '|' + durum.detayGorunum + '|' +
            urunler.map(function (u) { return u.sira + (u.alindi ? '+' : '-') + (u.adet == null ? '' : u.adet); }).join(',') + '|' +
            cozumImzasi(urunler);
    }

    function detayImzasiTazele(siparis) {
        if (!durum.secili || durum.secili.id !== siparis.id) return;
        durum.detayImzasi = detayImzasiCikar(siparis);
    }

    function urunIsaretle(siparis, urun, alindi) {
        if (!db()) {
            /* Sessizce hiçbir şey yapmak en kötüsü: depocu işaretlediğini
               sanıp geçiyor. */
            if (global.JBDiyalog) global.JBDiyalog.hata('Veri bağlantısı yok, işaretleme kaydedilemez.');
            return;
        }
        var k = bekleyenAnahtar(siparis.id, urun.sira);
        var b = bekleyen.get(k);
        if (!b) {
            b = { siparisId: siparis.id, sira: urun.sira, ilk: !!urun.alindi, istenen: alindi,
                  yazilan: null, ucusta: false, onay: 0, deneme: 0 };
            bekleyen.set(k, b);
        } else {
            b.istenen = alindi;
        }

        /* Ekran anında dönüyor; ağ beklemesi elde hissedilmesin. Yalnız o
           satır güncelleniyor: gövdeyi yeniden yazmak kaydırmayı başa
           atıyor ve bütün satırları yeniden belirtiyordu. */
        urun.alindi = alindi;
        satiriTazele(urun);
        isaretEfekti(urun, alindi);
        detayImzasiTazele(siparis);
        durumuPlanla(siparis.id);

        if (!b.ucusta) isaretPompala(b);
    }

    var YENIDEN_DENE_MS = [600, 1500, 3500];

    async function isaretPompala(b) {
        var d = db();
        if (!d) return;
        b.ucusta = true;
        var hedef = b.istenen;
        var sonuc;
        try {
            sonuc = await d.from('order_items')
                .update({ alindi: hedef })
                .eq('order_uuid', b.siparisId)
                .eq('sira', b.sira)
                .select('sira');
        } catch (e) {
            sonuc = { error: e };
        }
        b.ucusta = false;

        var tamam = sonuc && !sonuc.error && Array.isArray(sonuc.data) && sonuc.data.length > 0;
        if (!tamam) {
            /* Hata yoksa ama hiç satır güncellenmediyse sipariş silinmiş
               demektir; yeniden denemenin anlamı yok. */
            if (sonuc && sonuc.error && b.deneme < YENIDEN_DENE_MS.length) {
                var bekle = YENIDEN_DENE_MS[b.deneme];
                b.deneme++;
                setTimeout(function () { if (!b.ucusta && bekleyen.get(bekleyenAnahtar(b.siparisId, b.sira)) === b) isaretPompala(b); }, bekle);
                return;
            }
            bekleyen.delete(bekleyenAnahtar(b.siparisId, b.sira));
            var u = urunuBul(b.siparisId, b.sira);
            if (u) {
                u.alindi = b.ilk;
                if (durum.secili && durum.secili.id === b.siparisId) {
                    satiriTazele(u);
                    detayImzasiTazele(durum.secili);
                }
                cizIste();
            }
            if (global.JBDiyalog) global.JBDiyalog.hata('Ürün işaretlenemedi. Bağlantını kontrol et.');
            return;
        }

        b.deneme = 0;
        b.yazilan = hedef;
        b.ilk = hedef;
        b.onay = Date.now();
        // Uçuş sürerken fikir değiştiyse son istenen durumu yaz
        if (b.istenen !== hedef) isaretPompala(b);
    }

    /* Bekleyen kayıtlar sonsuza dek birikmesin: bir dakikadır onaylı ve
       sakin olanlar düşüyor. */
    setInterval(function () {
        var sinir = Date.now() - 60 * 1000;
        bekleyen.forEach(function (b, k) {
            if (!b.ucusta && b.istenen === b.yazilan && b.onay && b.onay < sinir) bekleyen.delete(k);
        });
    }, 30 * 1000);

    /* Toplama durumu (bekliyor/toplaniyor/toplandi) ve kart sayaçları her
       dokunuşta değil, dokunuşlar durulunca bir kez yazılıyor. Hızlı
       tiklemede hem ağ hem çizim yükü düşüyor. */
    var _durumSaatleri = new Map();

    function durumuPlanla(siparisId) {
        clearTimeout(_durumSaatleri.get(siparisId));
        _durumSaatleri.set(siparisId, setTimeout(function () {
            _durumSaatleri.delete(siparisId);
            var s = (durum.secili && durum.secili.id === siparisId) ? durum.secili
                : (durum.siparisler || []).filter(function (x) { return x.id === siparisId; })[0];
            if (!s) return;
            var urunler = s.urunler || [];
            var hepsi = urunler.length > 0 && urunler.every(function (u) { return u.alindi; });
            var hedef = hepsi ? 'toplandi' : (urunler.some(function (u) { return u.alindi; }) ? 'toplaniyor' : 'bekliyor');
            if (hedef !== s.toplama_durumu) siparisDurumu(s, hedef, true);
            cizIste();
        }, 450));
    }

    var _cizimKaresi = 0;
    function cizIste() {
        if (_cizimKaresi) return;
        _cizimKaresi = requestAnimationFrame(function () {
            _cizimKaresi = 0;
            ciz();
        });
    }

    async function siparisDurumu(siparis, yeni, sessiz) {
        var d = db();
        if (!d) {
            if (global.JBDiyalog) global.JBDiyalog.hata('Veri bağlantısı yok, durum kaydedilemez.');
            return;
        }
        var eski = siparis.toplama_durumu;
        siparis.toplama_durumu = yeni;
        if (!sessiz) ciz(); else ilerlemeyiTazele();

        /* `updated_at` yazılmıyor: o damga depo panelinin nabzı. Sitedeki
           tikler onu tazeleseydi panel sustuğu hâlde gösterge "Canlı"
           derdi. Değişikliği diğer cihazlar `toplama_durumu` üzerinden
           görüyor. */
        var sonuc = await d.from('orders')
            .update({ toplama_durumu: yeni })
            .eq('id', siparis.id);

        if (sonuc.error) {
            siparis.toplama_durumu = eski;
            if (!sessiz) ciz();
            if (!sessiz && global.JBDiyalog) global.JBDiyalog.hata('Sipariş durumu kaydedilemedi.');
        }
    }


    // ==================================================================
    // Bant: sınıflandırma, renk, arka plan
    // ==================================================================

    /*
     * Panelin kolon adına göre bant. Kolon adı panelin kendi metni; sayı
     * koduna göre tahmin yürütmüyoruz.
     *
     *   hazir         Hazırlandı. Depocunun asıl işi bu.
     *   hazirlaniyor  Toplayıcı Bekliyor, Doğrulanıyor, Hazırlanıyor.
     *   yolda         El Değiştiriliyor, Yolda. Kurye üzerine almış.
     *   bitti         Teslim Edildi, İptal, Tamamlandı, Ulaştı. Bitmiş siparişler.
     */
    var KOLON_BITTI = /(teslim|iptal|tamamlan)/;
    var KOLON_YOLDA = /(el degistir|yolda|ulast)/;
    var KOLON_HAZIR = /hazirland/;

    function kolonAdi(s) { return sade(s && s.kolon); }

    /* Panelden düşen siparişi eklenti siliyor. Bu ikinci savunma katmanı:
       eklenti kapalıysa ya da warehouse sekmesi hiç açılmadıysa silme
       çalışmaz, DB'de kalıntı durur. Üç saati geçmiş bir sipariş panelde
       kesinlikle yok, ekranda da göstermiyoruz.

       `updated_at` de bakılıyor: eklenti siparişe her dokunduğunda bu alan
       tazeleniyor. Yani "panel hâlâ bu siparişi gösteriyor" demek. Yalnız
       sepet zamanına bakmak uzun süren siparişleri haksız yere gizliyordu. */
    var ESKIME_MS = 3 * 60 * 60 * 1000;

    function eskimisMi(s) {
        var damgalar = [s.updated_at, s.sepet_zamani, s.created_at];
        var enYeni = 0;
        for (var i = 0; i < damgalar.length; i++) {
            if (!damgalar[i]) continue;
            var t = new Date(damgalar[i]).getTime();
            if (isFinite(t) && t > enYeni) enYeni = t;
        }
        if (!enYeni) return false;
        return (Date.now() - enYeni) > ESKIME_MS;
    }

    function panelBitirmisMi(s) { return KOLON_BITTI.test(kolonAdi(s)); }

    function panelBandi(s) {
        var k = kolonAdi(s);
        if (KOLON_BITTI.test(k)) return 'bitti';
        if (KOLON_YOLDA.test(k)) return 'yolda';
        if (KOLON_HAZIR.test(k)) return 'hazir';
        return 'hazirlaniyor';
    }

    /** Panelde biten siparişleri sunucuda da kapatır. Bir kez yazar. */
    async function bitenleriKapat(liste) {
        var kapatilacak = liste.filter(function (s) {
            return s.toplama_durumu !== 'toplandi' && panelBitirmisMi(s);
        });
        if (!kapatilacak.length) return false;
        for (var i = 0; i < kapatilacak.length; i++) {
            kapatilacak[i].toplama_durumu = 'toplandi';
            await siparisDurumu(kapatilacak[i], 'toplandi', true);
        }
        return true;
    }

    /*
     * Kurye alıp gittiyse kayıt yer kaplamasın: sipariş veritabanından
     * siliniyor, kapananlar listesinde de görünmüyor. "El değiştiriliyor"
     * silinmiyor; kurye henüz depoda olabiliyor, o aşamada sipariş
     * kapananlarda dursun ki bakılabilsin. Yolda/ulaştı/teslim/iptal ise
     * iş bitmiş demektir.
     *
     * Eskiyen kayıtlar da gidiyor: panelden düşmüş, bir daha güncellenmeyecek
     * ve kimsenin işine yaramayan satırlar.
     *
     * `order_items` foreign key'de ON DELETE CASCADE; ürün satırları
     * siparişle birlikte gidiyor, ayrı silme gerekmiyor.
     */
    var GIDEN_KOLON = /(teslim|iptal|tamamlan)/;
    function gitmisMi(s) {
        var k = kolonAdi(s);
        if (GIDEN_KOLON.test(k)) return true;
        if (eskimisMi(s)) return true;
        return false;
    }

    /* Tek istekte siliniyor. Önceden her kayıt için ayrı DELETE atılıyordu;
       yirmi kalıntı yirmi gidiş dönüş demekti ve arada biri patlarsa
       gerisi yarım kalıyordu. */
    var SILME_PARCA = 80;

    async function gidenleriSil(liste) {
        var d = db();
        if (!d) return [];
        var silinecek = liste.filter(gitmisMi).map(function (s) { return s.id; });
        if (!silinecek.length) return [];

        var silinen = [];
        for (var i = 0; i < silinecek.length; i += SILME_PARCA) {
            var parca = silinecek.slice(i, i + SILME_PARCA);
            var sonuc = await d.from('orders').delete().in('id', parca);
            if (!sonuc.error) silinen = silinen.concat(parca);
        }
        return silinen;
    }

    /* ÇÖP TOPLAMA
       Pencere dışındaki kayıtlar artık hiç çekilmiyor, dolayısıyla
       `gidenleriSil` onları göremiyor: görmediğini silemez. Geçmişte
       birikmiş ne varsa burada tek istekle gidiyor.

       Silme ölçütü zaman, kolon değil. Panelde üç saattir dokunulmamış
       bir sipariş yok; eklenti nabzı duran her siparişin damgasını
       dakikada bir tazeliyor. Eklenti hiç çalışmasa bile bu temizlik
       site tarafından yürüyor, yani çöp tek bir zincire bağlı değil. */
    var COP_ARALIK_MS = 10 * 60 * 1000;
    var sonCopToplama = 0;

    async function copToplama() {
        var o = oturum();
        var d = db();
        if (!o || !o.username || !d) return 0;
        if (Date.now() - sonCopToplama < COP_ARALIK_MS) return 0;
        sonCopToplama = Date.now();

        var sinir = new Date(Date.now() - ESKIME_MS).toISOString();
        var sonuc = await d.from('orders')
            .delete()
            .eq('username', o.username)
            .lt('updated_at', sinir);
        return sonuc && sonuc.error ? 0 : 1;
    }

    function bandaGore(s) {
        if (eskimisMi(s)) return 'bitti';
        return panelBandi(s);
    }

    /** "2 dk.", "1 sa. 20 dk." */
    function gecenSure(s) {
        var t = s.sepet_zamani || s.created_at;
        if (!t) return '';
        var ms = Date.now() - new Date(t).getTime();
        if (!isFinite(ms) || ms < 0) return '';
        var dk = Math.floor(ms / 60000);
        if (dk < 1) return 'az önce';
        if (dk < 60) return dk + ' dk.';
        return Math.floor(dk / 60) + ' sa. ' + (dk % 60) + ' dk.';
    }

    function saatYaz(t) {
        if (!t) return '';
        var d = new Date(t);
        return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    }

    function basHarfler(ad) {
        var p = String(ad || '').trim().split(/\s+/).filter(Boolean);
        if (!p.length) return '–';
        if (p.length === 1) return p[0].slice(0, 2).toLocaleUpperCase('tr');
        return (p[0][0] + p[p.length - 1][0]).toLocaleUpperCase('tr');
    }

    /* Kategori tanımları: hangi kelime hangi bandı tetikliyor, rengi ne.
       Yerleşik üçü (fırın/dondurma/su) `siparis-sirala.js`in varsayılanından
       geliyor; kullanıcı ayarlardan hem bunların kelimelerini değiştirebiliyor
       hem yepyeni bir kategori açabiliyor. "Diğer ürünler" bandının belirli
       bir kategorisi yok, sabit gri kalıyor. */
    function kategoriBul(bant) {
        return (durum.kategoriler || []).filter(function (k) { return k.kume === bant; })[0] || null;
    }

    function bantRengi(bant) {
        if (!bant || bant === 'orta') return '#98a2b3';
        var k = kategoriBul(bant);
        return (k && k.renk) || '#98a2b3';
    }

    function bantEtiket(bant) {
        if (!bant || bant === 'orta') return 'Diğer ürünler';
        var k = kategoriBul(bant);
        return (k && k.etiket) || bant;
    }

    /** `siparis-sirala.js`e verilecek biçim: yalnız sınıflandırmada gereken alanlar. */
    function kategoriKurallari() {
        return (durum.kategoriler || []).map(function (k) {
            return { kume: k.kume, etiket: k.etiket, urunler: k.urunler, dahil: k.dahil, haric: k.haric };
        });
    }

    /** Siparişin bant dağılımı: [{bant, sayi}] çoktan aza. */
    function bantDagilimi(s) {
        var sayim = {};
        (s.urunler || []).forEach(function (u) {
            var b = u.toplamaBandi || 'orta';
            sayim[b] = (sayim[b] || 0) + 1;
        });
        return Object.keys(sayim)
            .map(function (b) { return { bant: b, sayi: sayim[b] }; })
            .sort(function (a, b) { return b.sayi - a.sayi; });
    }

    /** Renk + beyaz karışımı, kart zemininde soluk bir ipucu. */
    function pastel(hex) {
        return 'color-mix(in srgb, ' + hex + ' 14%, white)';
    }

    /**
     * Kart zemini siparişin içindeki kategorileri gösteriyor: tek kategori
     * varsa düz soluk renk, birden fazlaysa yatay şeritler halinde bölünmüş
     * gradyan. "Diğer ürünler" zemine yansımıyor, yalnız fırın/dondurma/su.
     */
    function kartArkaPlan(s) {
        var dagilim = bantDagilimi(s).filter(function (x) { return x.bant !== 'orta'; });
        if (!dagilim.length) return '#ffffff';
        var renkler = dagilim.map(function (x) { return pastel(bantRengi(x.bant)); });
        if (renkler.length === 1) return renkler[0];
        var adim = 100 / renkler.length;
        var duraklar = [];
        renkler.forEach(function (r, i) {
            duraklar.push(r + ' ' + (i * adim).toFixed(2) + '%');
            duraklar.push(r + ' ' + ((i + 1) * adim).toFixed(2) + '%');
        });
        return 'linear-gradient(90deg, ' + duraklar.join(', ') + ')';
    }

    var TIK = '<svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-9"/></svg>';
    var OK_SAG = '<svg viewBox="0 0 18 18"><path d="m7 4 5 5-5 5"/></svg>';
    var POSET_IKON = '<svg class="sip-poset-ikon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7h12l1.2 13.2a1 1 0 0 1-1 1.1H5.8a1 1 0 0 1-1-1.1L6 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg>';

    // ==================================================================
    // Çizim: sipariş kartı
    // ==================================================================

    var BAS_RENKLER = ['#3b82f6','#ef4444','#10b981','#f59e0b','#8b5cf6','#ec4899','#06b6d4','#f97316'];
    function basRenk(ad) {
        var h = 0;
        for (var i = 0; i < ad.length; i++) h = ad.charCodeAt(i) + ((h << 5) - h);
        return BAS_RENKLER[Math.abs(h) % BAS_RENKLER.length];
    }

    var BOS_ICON_KURYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5.5" cy="17.5" r="2.5"/><circle cx="18.5" cy="17.5" r="2.5"/><path d="M15 17.5h-4L8 8h3l1.5 3h5.5l-1.5 5"/></svg>';
    var BOS_ICON_TOPLAYICI = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c1.4-3.6 4.2-5.5 7-5.5s5.6 1.9 7 5.5"/></svg>';

    /* Kişi fotoğrafını sayfaya bir kez indir. Sonraki `ciz`'lerde
       aynı URL browser cache'ten anında paint edilir, harflerden
       fotoğrafa "zıplama" olmuyor. */
    var _fotoOnbellek = new Set();
    /* Yüklenmiş fotoğraflar. Kart yeniden kurulsa bile (başka şeride
       geçince) bu adreslerdeki fotoğraf görünür başlıyor; saydamdan
       belirme geçişi tekrar oynamıyor, fotoğraf bir an kaybolmuyor. */
    var _fotoYuklu = new Set();
    function fotoOnyukle(url) {
        if (!url || _fotoOnbellek.has(url)) return;
        _fotoOnbellek.add(url);
        var img = new Image();
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.onload = function () { _fotoYuklu.add(url); };
        img.src = url;
    }

    function kisiCip(ad, foto, kurye) {
        var varMi = !!ad;
        var bas = varMi ? basHarfler(ad) : '';
        var renk = varMi ? basRenk(ad) : '#cbd5e1';
        /* Foto varsa harf yazma; harf → foto geçişi göz yoruyordu.
           Foto yüklenene kadar sadece renkli daire görünür, sonra
           `yuklu` sınıfıyla belirir. Cache'ten geliyorsa yükleme
           anlıktır ve geçiş görülmez. */
        var fotoHtml = (varMi && foto)
            ? '<img src="' + kacir(foto) + '" alt="" decoding="async" referrerpolicy="no-referrer"' +
              (_fotoYuklu.has(foto) ? ' class="yuklu"' : ' onload="this.classList.add(\'yuklu\')"') +
              ' onerror="this.remove()">'
            : '';
        var icerik = varMi
            ? (foto ? '' : '<b>' + kacir(bas) + '</b>')
            : (kurye ? BOS_ICON_KURYE : BOS_ICON_TOPLAYICI);
        return '<span class="sip-kart__kisi' + (kurye ? ' sip-kart__kisi--kurye' : '') +
                    (varMi ? '' : ' sip-kart__kisi--bos') + '">' +
            '<span class="sip-kart__bas" style="background:' + renk + '">' +
                fotoHtml + icerik +
            '</span>' +
            (varMi ? '<span class="sip-kart__kisiad">' + kacir(ad) + '</span>' : '') +
        '</span>';
    }

    function kartCiz(s, sira) {
        var urunler = s.urunler || [];
        var toplam = toplamAdet(urunler);
        var alinan = alinanAdet(urunler);
        /* Ürünler henüz gelmediyse panel künyesindeki toplam_adet
           göstergesine düş; kullanıcı "3 parça var" bilsin. */
        if (!toplam && s.toplam_adet != null) toplam = Number(s.toplam_adet) || 0;
        var oran = toplam ? Math.round(alinan / toplam * 100) : 0;
        var kimlik = siparisKimligi(s);
        var tam = oran === 100 && toplam > 0;

        var kisiler = kisiCip(s.toplayici, s.toplayici_foto, false) +
                      kisiCip(s.kurye, s.kurye_foto, true);

        var paketli = paketliMi(s);
        var ilerleme = paketli
            ? '<span class="sip-kart__paket">' + PAKET_IKON + '<b>Paketlendi</b><em>' + alinan + '/' + toplam + '<span> parça</span></em></span>'
            : '<span class="sip-kart__ilerleme">' +
                '<span><i style="width:' + oran + '%"></i></span>' +
                '<strong>' + alinan + '<span>/' + toplam + ' parça</span></strong>' +
              '</span>';

        return '<button type="button" class="sip-kart' + (sira != null ? ' sip-kart--gir' : '') +
               (tam ? ' sip-kart--tam' : '') + (paketli ? ' sip-kart--paketli' : '') +
               '" data-siparis="' + kacir(s.id) + '" style="--kart-zemin:' + kartArkaPlan(s) +
               ';--i:' + (sira || 0) + '" aria-label="' + kacir(kimlik.deger) + ' siparişini aç">' +
            '<span class="sip-kart__ust">' +
                '<strong class="sip-kart__numara' + (kimlik.bankoVar ? '' : ' sip-kart__numara--yok') + '">' + kacir(kimlik.deger) + '</strong>' +
                '<span class="sip-kart__sure">' + kacir(gecenSure(s)) + '</span>' +
            '</span>' +
            '<span class="sip-kart__kisiler">' + kisiler + '</span>' +
            ilerleme +
        '</button>';
    }

    // ==================================================================
    // Çizim: ürün satırı / kutucuğu
    // ==================================================================

    /* Satırda tek barkod duruyor: depocu okutacağı kodu aramasın. Fazlası
       varsa ada dokununca açılan pencerede hepsi görünüyor. */
    /* Ürünün barkodlarının hepsi satırda. Önceden yalnız ilki yazılıp
       gerisi "+2" rozetine sıkışıyordu; depocu elindeki kodu listede
       göremeyip her seferinde pencereyi açmak zorunda kalıyordu. Üçten
       fazlası satırı şişirdiği için gerisi rozette kalıyor. */
    function kodCiz(bilgi) {
        if (!bilgi.barkodlar.length) return '<span class="sip-kod sip-kod--yok">barkod yok</span>';
        return '<span class="sip-kod">' + kacir(bilgi.barkodlar[0]) + '</span>';
    }

    /**
     * Ürün görselinin adresi. Önce panelden gelen, o yoksa katalogdaki.
     * İkisi de yoksa boş kutu çiziliyor.
     */
    function urunGorseli(u, bilgi) {
        if (u.gorsel) return u.gorsel;
        return (bilgi && bilgi.katalogGorsel) || '';
    }

    /* Görsel yüklenemedi: varsa katalog adresine bir kez düş, o da
       tutmazsa kutuyu "Görsel yok" durumuna al. Kırık görsel simgesi
       bırakmıyoruz. Satır içi `onerror`'dan çağrılıyor. */
    global.JBUrunGorselHata = function (img) {
        if (!img) return;
        var yedek = img.getAttribute('data-yedek');
        if (yedek && img.getAttribute('src') !== yedek) {
            img.removeAttribute('data-yedek');
            img.setAttribute('src', yedek);
            return;
        }
        var kap = img.parentElement;
        img.remove();
        if (kap && kap.classList) {
            kap.classList.add('sip-urun__gorsel--bos');
            kap.removeAttribute('data-buyut');
        }
    };

    /* Stok: Ürün Arama'daki düğmenin aynısı (franchise panelinin stok isteği,
       sayımdaki adet, bugün gelen transfer). Ürünün fotoğrafı büyütülünce
       pencerenin sol üstünde durur; listede yer kaplamaz. Pencere kapanınca
       ve başka siparişe geçince sonuç silinir, bir sonraki açılış "Stok"
       düğmesiyle başlar. Katalog dışı ürünün de Getir kimliği varsa çalışır. */
    function fotoStokDugmesi(bilgi) {
        var S = global.JBUrunStok;
        return S && bilgi && bilgi.urunId ? S.dugme(bilgi.urunId) : '';
    }

    function stokSifirla() {
        if (global.JBUrunStok) global.JBUrunStok.sifirla();
    }

    /* Adın altındaki tek satırlık yuva (28 px): katalog dışı satırın durumu.
       Hayalet satır bulununca yuva yerinde kalıyor, içi değişiyor: satır
       boyu oynamıyor. Katalogdaki ürüne yazı konmaz; hayaletten kataloğa
       dönen satırda yuva boş kalır. "Katalogda yok" yalnız Getir'den gelen
       katalog dışı üründe. */
    function urunYuvasi(bilgi) {
        if (bilgi.durum === 'hayalet') {
            var bekliyor = /aranıyor/.test(bilgi.durumMetni || '');
            return '<div class="sip-urun__stok"><span class="sip-urun__durum' + (bekliyor ? ' is-araniyor' : '') + '">' +
                '<i aria-hidden="true"></i><span>' + kacir(bilgi.durumMetni || 'Barkod bulunamadı') + '</span></span></div>';
        }
        if (bilgi.durum === 'getir') {
            return '<div class="sip-urun__stok"><span class="sip-urun__durum sip-urun__durum--getir"><i aria-hidden="true"></i><span>Katalogda yok</span></span></div>';
        }
        if (bilgi.rafla) {
            return '<div class="sip-urun__stok sip-urun__stok--bos" aria-hidden="true"></div>';
        }
        return '';
    }

    function urunCiz(u, sira) {
        var bilgi = barkodBul(u);
        var adres = urunGorseli(u, bilgi);
        /* Panel adresi yüklenemezse katalog adresine düşülüyor; o da
           tutmazsa kutu boş görünüyor (kırık görsel simgesi kalmıyor).
           `data-yedek` yalnız iki adres farklıysa yazılıyor. */
        var yedek = (u.gorsel && bilgi.katalogGorsel && bilgi.katalogGorsel !== u.gorsel)
            ? bilgi.katalogGorsel : '';
        var gorsel = adres
            ? '<button type="button" class="sip-urun__gorsel" data-buyut="' + u.sira + '" aria-label="' +
                  kacir(urunBasligi(u, bilgi)) + ' görselini büyüt">' +
                  '<img src="' + kacir(adres) + '" alt="" loading="lazy" referrerpolicy="no-referrer"' +
                  (yedek ? ' data-yedek="' + kacir(yedek) + '"' : '') +
                  ' onerror="JBUrunGorselHata(this)">' +
                  (bilgi.durum === 'getir' ? '<span class="sip-urun__yeni">Yeni</span>' : '') +
                  (!u.birim && urunAdet(u) > 1 ? '<span class="sip-urun__kose" data-adet="' + kacir(adetYaz(u.adet)) + '" aria-hidden="true">×' + adetYaz(u.adet) + '</span>' : '') +
              '</button>'
            : '<span class="sip-urun__gorsel sip-urun__gorsel--bos"></span>';

        return '<div class="sip-urun' + (u.alindi ? ' sip-urun--alindi' : '') +
               (bilgi.durum === 'hayalet' ? ' sip-urun--hayalet' + (/aranıyor/.test(bilgi.durumMetni || '') ? ' is-araniyor' : '') : '') +
               (bilgi.durum === 'getir' ? ' sip-urun--getir' : '') +
               '" data-sira="' + u.sira + '" style="--i:' + Math.min(Math.max((sira || 1) - 1, 0), 16) + '">' +
            gorsel +
            '<div class="sip-urun__bilgi">' +
                '<button type="button" class="sip-urun__ad" data-barkod="' + u.sira + '"' +
                    ' aria-label="Barkodları göster">' +
                    '<span>' + kacir(urunBasligi(u, bilgi)) + '</span>' +
                '</button>' +
                urunYuvasi(bilgi) +
            '</div>' +
            '<div class="sip-urun__eylem">' +
                '<span class="sip-adet' + (u.birim ? ' sip-adet--birim' : '') +
                    (!u.birim && urunAdet(u) > 1 ? ' sip-adet--coklu' : '') +
                    '" data-adet="' + kacir(adetYaz(u.adet)) + '">' + adetYaz(u.adet) +
                    (u.birim ? '<u>' + kacir(u.birim) + '</u>' : '') + '</span>' +
                '<button type="button" class="sip-al" data-isaretle="' + u.sira + '"' +
                    ' aria-pressed="' + (u.alindi ? 'true' : 'false') +
                    '" aria-label="Alındı olarak işaretle">' + TIK + '</button>' +
            '</div>' +
            (bilgi.durum === 'hayalet' && /aranıyor/.test(bilgi.durumMetni || '') ? YUKLE : '') +
        '</div>';
    }

    /* Barkod aranıyor: kartın alt kenarında akan ince çubuk */
    var YUKLE = '<span class="sip-yukle" aria-hidden="true"></span>';

    /**
     * Ardışık aynı bantları gruplar. Hem çizim hem sayaç tazeleme aynı
     * gruplamayı kullanıyor ki ikisi birbirinden ayrı düşmesin.
     */
    function bantlariTopla(urunler) {
        var gruplar = [];
        var suanki = null;
        urunler.forEach(function (u) {
            var b = u.toplamaBandi || 'orta';
            if (b !== suanki) { gruplar.push({ bant: b, urunler: [] }); suanki = b; }
            gruplar[gruplar.length - 1].urunler.push(u);
        });
        return gruplar;
    }

    /**
     * Ürünleri bantlara ayırıp her bandın üstüne başlık koyar. Numara rozeti
     * bantları aşıp tüm siparişte kesintisiz devam ediyor; depocu "12
     * üründen kaçıncısındayım" diye tek bakışta görüyor. Her bant kendi
     * bölümünde: yapışkan başlıklar aynı kapsayıcıda olsaydı geçilen
     * bantların başlıkları tepede üst üste yığılırdı.
     */
    function bantlaraAyir(urunler) {
        var sayac = 0;
        return bantlariTopla(urunler).map(function (g) {
            var toplam = toplamAdet(g.urunler);
            var alinan = alinanAdet(g.urunler);
            return '<section class="sip-bolum">' +
                '<div class="sip-bant' + (alinan === toplam ? ' sip-bant--bitti' : '') +
                '" style="--bant:' + bantRengi(g.bant) + '">' +
                    '<i></i><b>' + kacir(bantEtiket(g.bant)) + '</b><s></s>' +
                    '<span>' + alinan + '/' + toplam + '</span>' +
                '</div>' +
                g.urunler.map(function (u) { sayac++; return urunCiz(u, sayac); }).join('') +
            '</section>';
        }).join('');
    }

    /* Panelden fotoğraf adresi geldiyse yüz görünüyor, gelmediyse baş
       harfler. Adres bozuksa `onerror` ile baş harflere düşülüyor; kırık
       görsel simgesi bırakmak en kötüsü. */
    function yanKisiler(s) {
        var satir = function (ad, foto, rol, kurye, aktif) {
            var bas = kacir(basHarfler(ad));
            var ic = (ad && foto)
                ? '<img src="' + kacir(foto) + '" alt="" referrerpolicy="no-referrer"' +
                  ' onerror="this.remove()"><b>' + bas + '</b>'
                : bas;
            var sinif = 'sip-avatar' + (kurye ? ' sip-avatar--kurye' : '') +
                    (ad ? '' : ' sip-avatar--bos') + (ad && foto ? ' sip-avatar--foto' : '');
            var avatar = (ad && foto)
                ? '<button type="button" class="' + sinif + '" data-kisi-foto="' + kacir(foto) +
                  '" data-kisi-ad="' + kacir(ad) + '" data-kisi-rol="' + rol + '" aria-label="' +
                  kacir(ad) + ' fotoğrafını büyüt">' + ic + '</button>'
                : '<span class="' + sinif + '">' + ic + '</span>';
            return '<div class="sip-kisi-satir">' + avatar +
                '<div><small>' + rol + '</small><strong>' + kacir(ad || 'Atanmadı') + '</strong></div>' +
                (ad && aktif ? '<span class="sip-kisi-durum"><i></i>Aktif</span>' : '') +
            '</div>';
        };
        return '<p class="sip-yan-etiket">GÖREVLİLER</p>' +
               satir(s.toplayici, s.toplayici_foto, 'Toplayıcı', false, true) +
               satir(s.kurye, s.kurye_foto, 'Kurye', true, false);
    }

    var BOS_IKON = '<svg viewBox="0 0 24 24"><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9Z"/><path d="m4.5 7.8 7.5 4.3 7.5-4.3"/></svg>';

    /* Ürün işaretlenince bütün gövdeyi yeniden çizmek iki şeyi bozuyordu:
       kaydırma başa dönüyor ve bütün satırlar yeniden beliriyordu. Artık
       yalnız o satır ve sayaçlar güncelleniyor. */
    function satiriTazele(urun) {
        var oge = el('detayGovde').querySelector('[data-sira="' + urun.sira + '"]');
        if (oge) {
            satirIsaretle(oge, urun.alindi);
        }
        ilerlemeyiTazele();
    }

    /* "Paketlendi" etiketi durum etiketinin altına giriyor, durum etiketi
       yukarı kayıyor. Birden zıplamasın: eski yerinden yenisine kayar. */
    function paketRozetiGoster(paketli, ayniSiparis) {
        var paket = el('detayPaketRozet');
        if (paket.hidden === !paketli) return;
        var ustteki = [el('detayRozet'), el('detayYas')];
        var once = ustteki.map(function (e) { return e.getBoundingClientRect().top; });
        paket.hidden = !paketli;
        if (!ayniSiparis || !paket.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var ayar = { duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
        ustteki.forEach(function (e, i) {
            var fark = once[i] - e.getBoundingClientRect().top;
            if (fark) e.animate([{ transform: 'translateY(' + fark + 'px)' }, { transform: 'none' }], ayar);
        });
        if (paketli) paket.animate([{ opacity: 0 }, { opacity: 1 }], ayar);
    }

    /* Sipariş açıkken gelen değişiklik (başka telefonun işareti, bulunan
       barkod) yalnız kendi satırına işlenir; öbür satırlar ve fotoğraflar
       ellenmez. Ürün eklenmiş, çıkmış ya da sıra değişmişse `false` döner,
       gövde baştan yazılır. */
    var _satirSablonu = document.createElement('div');

    function urunleriYamala(govde, urunler) {
        var satirlar = govde.querySelectorAll('.sip-urun[data-sira]');
        if (!urunler.length || satirlar.length !== urunler.length) return false;
        for (var i = 0; i < urunler.length; i++) {
            if (satirlar[i].getAttribute('data-sira') !== String(urunler[i].sira)) return false;
        }
        var bantlar = govde.querySelectorAll('.sip-bolum');
        var gruplar = bantlariTopla(urunler);
        if (bantlar.length !== gruplar.length) return false;
        for (var j = 0; j < gruplar.length; j++) {
            if (bantlar[j].querySelectorAll('.sip-urun').length !== gruplar[j].urunler.length) return false;
        }
        urunler.forEach(function (u, i) {
            var oge = satirlar[i];
            var html = satirYazilisi(u, i + 1);
            if (oge.classList.contains('sip-urun--alindi') !== !!u.alindi) {
                oge.classList.remove('sip-urun--tik', 'sip-urun--geri');
                satirIsaretle(oge, u.alindi);
            }
            if (html === _satirYazilisi.get(oge)) return;
            _satirSablonu.innerHTML = html;
            var yeni = _satirSablonu.firstChild;
            satirIsaretle(yeni, u.alindi);
            var a = oge.querySelector('.sip-urun__gorsel img');
            var b = yeni.querySelector('.sip-urun__gorsel img');
            // Aynı fotoğraf yeniden yüklenmesin, eski düğüm taşınır
            if (a && b && a.getAttribute('src') === b.getAttribute('src')) b.parentNode.replaceChild(a, b);
            oge.parentNode.replaceChild(yeni, oge);
            _satirYazilisi.set(yeni, html);
        });
        return true;
    }

    /* Satırın işaret dışındaki yazılışı. Ekrandaki düğümle değil bununla
       karşılaştırılıyor: yüklenemeyen fotoğrafın adresi sonradan yedeğe döner. */
    var _satirYazilisi = new WeakMap();

    function satirYazilisi(u, sira) { return urunCiz(Object.assign({}, u, { alindi: false }), sira); }

    function satirlariTani(govde, urunler) {
        govde.querySelectorAll('.sip-urun[data-sira]').forEach(function (oge, i) {
            if (urunler[i]) _satirYazilisi.set(oge, satirYazilisi(urunler[i], i + 1));
        });
    }

    function satirIsaretle(oge, alindi) {
        oge.classList.toggle('sip-urun--alindi', !!alindi);
        var d = oge.querySelector('[data-isaretle]');
        if (d) d.setAttribute('aria-pressed', alindi ? 'true' : 'false');
    }

    /* TİK HİSSİ
       Tek adetli üründe kısa ve net bir onay: düğme hafifçe büzülüp
       açılıyor, tik çiziliyor, satır yeşile dolarak dönüyor.

       Çoklu adette ekranın kenarları adet kadar nabız atıyor (oyunlarda
       hasar alınca kenarda beliren ışık gibi) ve satırın ortasında
       "×3 ADET" damgası beliriyor. Renk adetle değişiyor: 2 mavi, 3 mor,
       4 turuncu, 5 ve üstü kırmızı; yani göz rengi tanıdıkça sayıyı
       okumadan anlıyor. Destekleyen telefonda aynı sayıda titreşim de var.

       Hepsi `pointer-events: none` ve yalnız transform/opacity: liste
       akmıyor, sonraki dokunuşu engellemiyor. Azaltılmış harekette nabız
       ve büyüme yok, damga sakin görünüp kayboluyor. */
    var COKLU_RENK = { 2: '#2563eb', 3: '#7c3aed', 4: '#d97706', 5: '#d92d20' };

    function titret(alindi, n) {
        try {
            if (!navigator.vibrate || !durum.efekt.titresim) return;
            if (!alindi) { navigator.vibrate(8); return; }
            if (n <= 1) { navigator.vibrate(14); return; }
            var desen = [];
            for (var i = 0; i < Math.min(n, 5); i++) desen.push(26, 60);
            navigator.vibrate(desen);
        } catch (e) { /* desteklenmiyor */ }
    }

    var _duyuruSaati = null;
    function canliDuyur(metin) {
        var b = el('sipDuyuru');
        if (!b) return;
        b.textContent = '';
        clearTimeout(_duyuruSaati);
        _duyuruSaati = setTimeout(function () { b.textContent = metin; }, 30);
    }

    function cokluEfektKatmani() {
        var e = el('sipCokluEfekt');
        if (e) return e;
        e = document.createElement('div');
        e.id = 'sipCokluEfekt';
        e.className = 'sip-coklu-efekt';
        e.setAttribute('aria-hidden', 'true');
        document.body.appendChild(e);
        return e;
    }

    function isaretEfekti(urun, alindi) {
        var n = urun.birim ? 1 : urunAdet(urun);
        titret(alindi, n);
        var oge = el('detayGovde').querySelector('[data-sira="' + urun.sira + '"]');
        if (!oge) return;

        oge.classList.remove('sip-urun--tik', 'sip-urun--geri');
        void oge.offsetWidth;
        if (!alindi) { oge.classList.add('sip-urun--geri'); return; }
        oge.classList.add('sip-urun--tik');
        if (n <= 1) return;
        cokluEfektOynat(oge, n);
    }

    /* Kenar ışığının sertliği (0-100) üç şeyi birlikte ayarlıyor: en
       parlak anın opaklığı, kenardaki hattın kalınlığı ve içe sönen
       ışığın genişliği. */
    function kenarIsigiAyarla(ef, renk, guc) {
        var g = Math.max(0, Math.min(100, guc)) / 100;
        ef.style.setProperty('--efekt-renk', renk);
        ef.style.setProperty('--efekt-tepe', (0.2 + 0.75 * g).toFixed(2));
        ef.style.boxShadow = 'inset 0 0 0 ' + Math.round(2 + 4 * g) + 'px ' + renk +
            ', inset 0 0 ' + Math.round(28 + 64 * g) + 'px ' + Math.round(4 + 10 * g) + 'px ' + renk;
    }

    function cokluEfektOynat(oge, n) {
        var mod = durum.efekt.mod;
        if (mod === 'kapali') { canliDuyur(n + ' adet alındı'); return; }
        var m = Math.min(n, 5);
        var renk = COKLU_RENK[m];

        if (mod === 'tam') {
            var ef = cokluEfektKatmani();
            kenarIsigiAyarla(ef, renk, durum.efekt.guc);
            ef.style.setProperty('--n', m);
            ef.classList.remove('oyna');
            void ef.offsetWidth;
            ef.classList.add('oyna');
            clearTimeout(ef._saat);
            ef._saat = setTimeout(function () { ef.classList.remove('oyna'); }, 1300);
        }

        if (!oge) { canliDuyur(n + ' adet alındı'); return; }
        var eski = oge.querySelector('.sip-damga');
        if (eski) eski.remove();
        var damga = document.createElement('span');
        damga.className = 'sip-damga';
        damga.setAttribute('aria-hidden', 'true');
        damga.style.setProperty('--efekt-renk', renk);
        damga.innerHTML = '<b>×' + n + '</b><small>ADET</small>';
        oge.appendChild(damga);
        setTimeout(function () { if (damga.parentNode) damga.remove(); }, 1200);

        var kutu = oge.querySelector('.sip-adet');
        if (kutu) {
            kutu.style.setProperty('--n', m);
            kutu.style.setProperty('--efekt-renk', renk);
            kutu.classList.remove('sip-adet--nabiz');
            void kutu.offsetWidth;
            kutu.classList.add('sip-adet--nabiz');
        }
        canliDuyur(n + ' adet alındı');
    }

    /** Bant sayaçları, yan panel, alt çubuk ve bitir düğmesi. */
    function ilerlemeyiTazele() {
        var s = durum.secili;
        if (!s) return;
        var urunler = s.urunler || [];
        var alinan = alinanAdet(urunler);
        var toplam = toplamAdet(urunler);
        var oran = toplam ? Math.round(alinan / toplam * 100) : 0;
        var tam = oran === 100 && toplam > 0;

        var basliklar = el('detayGovde').querySelectorAll('.sip-bant');
        bantlariTopla(urunler).forEach(function (g, i) {
            var b = basliklar[i];
            if (!b) return;
            var gt = toplamAdet(g.urunler);
            var ga = alinanAdet(g.urunler);
            b.querySelector('span').textContent = ga + '/' + gt;
            b.classList.toggle('sip-bant--bitti', ga === gt);
        });

        el('olcuAlindi').textContent = alinan + '/' + toplam;
        el('araclarSayi').textContent = alinan + '/' + toplam;
        el('yanSayac').textContent = alinan + ' / ' + toplam + ' parça';
        el('altAlinan').textContent = alinan;
        el('altToplam').textContent = toplam;

        [el('yanYol'), el('altYol')].forEach(function (y) {
            y.firstElementChild.style.width = oran + '%';
            y.classList.toggle('tam', tam);
        });

        /* BİTİR
           Üç hâl: toplama sürüyor (Bitir), hepsi alındı (Tamamla), sipariş
           toplandı (Toplandı, dokununca yalnız kapanır). Eskiden toplandıktan
           sonra düğme "Geri al"a dönüyordu; yanlışlıkla basılınca iş geri
           açılıyordu. Geri açmak gerekiyorsa bir ürünün tikini kaldırmak
           yeter, sipariş kendiliğinden toplanıyor durumuna döner. */
        var bitir = el('detayBitir');
        var hal = !toplam ? 'bos' : (s.toplama_durumu === 'toplandi' ? 'bitti' : (tam ? 'tam' : 'suruyor'));
        bitir.setAttribute('data-hal', hal);
        bitir.querySelector('span').textContent = hal === 'bitti' ? 'Toplandı' : (hal === 'tam' ? 'Tamamla' : 'Bitir');
        bitir.classList.toggle('sip-bitir--tam', hal === 'tam');
        bitir.classList.toggle('sip-bitir--bitti', hal === 'bitti');
        bitir.disabled = hal === 'bos';

        var paket = el('detayPaket');
        var paketli = paketliMi(s);
        paket.setAttribute('aria-pressed', paketli ? 'true' : 'false');
        paket.classList.toggle('sip-paket--var', paketli);
        paket.querySelector('span').textContent = paketli ? 'Paketlendi' : 'Paketle';
    }

    // ==================================================================
    // Çizim: şeritler + detay
    // ==================================================================

    var ISKELET_SAYISI = 2;

    /**
     * Tek bir şeridi (Hazırlanıyor ya da Hazırlandı) çizer. Kartlar yalnız
     * liste gerçekten değiştiğinde sıralı beliriyor; her yoklamada oynasa
     * ekran titrerdi. Şeritler birbirinden bağımsız: biri değişirken öbürü
     * yeniden yazılmıyor.
     *
     * @returns {Array} o şeritteki siparişler (sayaç ve toplam için)
     */
    /* Şerit başlığındaki rozet bunları sırayla geziyor. Etiket rozette
       yazılı duruyor: eskiden yalnız `title` vardı, dokunmatikte hover
       olmadığı için depocu hangi sıralamada olduğunu göremiyordu. */
    var SIRA_IKON = {
        sure:     '<svg viewBox="0 0 20 20"><path d="M10 4v12M6 12l4 4 4-4"/></svg>',
        sureTers: '<svg viewBox="0 0 20 20"><path d="M10 16V4M6 8l4-4 4 4"/></svg>',
        temiz:    '<svg viewBox="0 0 20 20"><path d="M3 5h14M3 10h9M3 15h5"/></svg>',
        banko:    '<svg viewBox="0 0 20 20"><path d="M7 3v14M13 3v14M3 7h14M3 13h14"/></svg>',
        kurye:    '<svg viewBox="0 0 20 20"><path d="M10 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM4 17c0-3 2.7-5 6-5s6 2 6 5"/></svg>'
    };

    var SIRA_SECENEKLERI = [
        { anahtar: 'sure',     kisa: 'Eski önce',  etiket: 'En eski sipariş başta' },
        { anahtar: 'sureTers', kisa: 'Yeni önce',  etiket: 'En yeni sipariş başta' },
        { anahtar: 'temiz',    kisa: 'Kolay önce', etiket: 'Kategorisiz siparişler başta, ağır olanlar sonda' },
        { anahtar: 'banko',    kisa: 'Banko',      etiket: 'Banko numarasına göre' },
        { anahtar: 'kurye',    kisa: 'Kurye',      etiket: 'Kurye adına göre' }
    ];

    /* KATEGORİ YÜKÜ
       Depocu önce kolay siparişi alıp bankoya bırakmak istiyor: içinde
       fırın ya da dondurma olmayan sipariş tek turda toplanıyor, dondurmalı
       olan dolabı açmayı gerektiriyor.

       Yük iki sayıdan oluşuyor. Birincisi siparişin içindeki EN AĞIR
       kategori; ağırlık sırasını kullanıcı ayarlardan diziyor. İkincisi
       kaç ayrı kategori olduğu, çünkü "fırın" tek turdur ama "fırın + su"
       iki ayrı rafa gitmek demektir. Hiç kategorisi olmayan sipariş, yani
       kartı beyaz görünen sipariş, en hafif olanıdır.

       Ürünleri henüz gelmemiş sipariş de beyaz sayılıyor; kartı da beyaz
       çiziliyor, yani ekranla tutarlı. */
    function kategoriYuku(s) {
        var sira = durum.yukSirasi || [];
        var gorulen = {};
        (s.urunler || []).forEach(function (u) {
            var b = u.toplamaBandi || 'orta';
            if (b && b !== 'orta') gorulen[b] = true;
        });
        var bantlar = Object.keys(gorulen);
        if (!bantlar.length) return [0, 0];
        var enAgir = 0;
        bantlar.forEach(function (b) {
            var i = sira.indexOf(b);
            enAgir = Math.max(enAgir, i < 0 ? sira.length + 1 : i + 1);
        });
        return [enAgir, bantlar.length];
    }

    function bankoSiraDegeri(s) {
        var k = siparisKimligi(s);
        if (!k.bankoVar) return 99999;
        var m = String(k.deger).match(/\d+/);
        return m ? parseInt(m[0], 10) : 99999;
    }

    /*
     * Şu an fiilen toplanan sipariş şeridin en üstünde durur.
     *
     * Hazırlanıyor şeridimiz panelin üç sütununu birden topluyor:
     * Toplayıcı Bekliyor, Hazırlanıyor, Doğrulanıyor. Depocunun elindeki
     * iş bunların yalnız biri: toplayıcı atanmış ve panelde Hazırlanıyor
     * sütununda duran sipariş. Onu aramak için listeyi taramasın.
     *
     * Toplayıcı adı eklentiden bir tur geç gelebiliyor. O aradaki sipariş
     * en dibe düşmesin diye ikinci kademeye alınıyor.
     *
     * Seçilen sıralama kriteri (süre / banko / kurye) iptal olmuyor,
     * grupların İÇİNDE çalışmaya devam ediyor.
     */
    var KOLON_TOPLANIYOR = /hazirlaniyor/;

    function aktifToplamaSirasi(s) {
        if (!KOLON_TOPLANIYOR.test(kolonAdi(s))) return 2;
        return String(s.toplayici || '').trim() ? 0 : 1;
    }

    function zamanDegeri(s) {
        var t = new Date(s.sepet_zamani || s.created_at || 0).getTime();
        return isFinite(t) ? t : 0;
    }

    function kuryeAnahtari(s) { return String(s.kurye || '').trim().toLocaleLowerCase('tr'); }

    function sirala(liste, kriter) {
        var karsilastir;
        if (kriter === 'banko') {
            karsilastir = function (a, b) { return bankoSiraDegeri(a) - bankoSiraDegeri(b); };
        } else if (kriter === 'sureTers') {
            karsilastir = function (a, b) { return zamanDegeri(b) - zamanDegeri(a); };
        } else if (kriter === 'temiz') {
            karsilastir = function (a, b) {
                var ya = kategoriYuku(a);
                var yb = kategoriYuku(b);
                /* Eşit yükte en eski sipariş öne geçiyor; iki kolay sipariş
                   arasında bekleyeni seçmek doğru olan. */
                return (ya[0] - yb[0]) || (ya[1] - yb[1]) || (zamanDegeri(a) - zamanDegeri(b));
            };
        } else if (kriter === 'kurye') {
            karsilastir = function (a, b) {
                var ka = kuryeAnahtari(a);
                var kb = kuryeAnahtari(b);
                if (!ka && !kb) return zamanDegeri(a) - zamanDegeri(b);
                if (!ka) return 1;
                if (!kb) return -1;
                return ka.localeCompare(kb, 'tr') || (zamanDegeri(a) - zamanDegeri(b));
            };
        } else {
            karsilastir = function (a, b) { return zamanDegeri(a) - zamanDegeri(b); };
        }

        return liste.slice().sort(function (a, b) {
            return (aktifToplamaSirasi(a) - aktifToplamaSirasi(b)) || karsilastir(a, b);
        });
    }

    function seritCiz(bant, listeId, bosId, imzaAnahtari) {
        var kriter = durum.seritSira[bant] || 'sure';
        var tum = durum.siparisler.filter(function (s) { return bandaGore(s) === bant; });
        tum = sirala(tum, kriter);
        var liste = durum.paketliGizli ? tum.filter(function (s) { return !paketliMi(s); }) : tum;
        var kutu = el(listeId);

        var kartImza = durum.yukleniyor ? 'y' : liste.map(function (s) { return s.id; }).join(',');
        var kartYeni = kartImza !== durum.kartImzasi[imzaAnahtari];
        durum.kartImzasi[imzaAnahtari] = kartImza;

        if (durum.yukleniyor) {
            var iskelet = '';
            for (var i = 0; i < ISKELET_SAYISI; i++) iskelet += '<div class="sip-iskelet"></div>';
            kutu.innerHTML = iskelet;
            el(bosId).hidden = true;
        } else if (!liste.length) {
            kutu.innerHTML = '';
            var bos = el(bosId);
            if (!bos.dataset.metin) bos.dataset.metin = bos.textContent;
            bos.textContent = tum.length ? 'Hepsi paketlendi' : bos.dataset.metin;
            bos.hidden = false;
        } else {
            el(bosId).hidden = true;
            seritiYamala(kutu, liste, kartYeni, kriter === 'kurye');
        }
        return tum;
    }

    /* KARTLAR YERİNDE GÜNCELLENİYOR
       Eskiden her çizimde (her tikte, detaya girip çıkınca, her yoklamada)
       şeridin bütün kartları silinip yeniden yazılıyordu. Kurye ve
       toplayıcı fotoğrafları da yeniden yükleniyor, milisaniyelik bir an
       kaybolup geri geliyordu; ekran bozuluyormuş gibi görünüyordu.

       Şimdi kartlar sipariş kimliğiyle eşleniyor. Değişmeyen kart hiç
       ellenmiyor. Değişende yalnız değişen parça değişiyor: ilerleme
       çubuğu yerinde kayıyor, süre yazısı yerinde yazılıyor, kişi kısmı
       ancak kişi gerçekten değiştiyse yenileniyor. Yeni gelen kart
       belirme animasyonuyla giriyor, var olanlar bir daha oynamıyor. */
    var _kartParcalari = new WeakMap();
    var _kartSablonu = document.createElement('div');

    function kartParcala(html) {
        _kartSablonu.innerHTML = html;
        var dugum = _kartSablonu.firstElementChild;
        _kartSablonu.removeChild(dugum);
        return {
            dugum: dugum,
            /* Karşılaştırmada fotoğrafın yüklenme izi (yuklu sınıfı, onload)
               yok sayılıyor: yalnız fotoğraf yüklendi diye kişi kısmı
               yeniden kurulmasın. */
            parcalar: Array.prototype.map.call(dugum.children, function (c) {
                return c.outerHTML.replace(/ class="yuklu"| onload="[^"]*"/g, '');
            })
        };
    }

    function kartYamala(eski, yeni) {
        ['class', 'style', 'aria-label'].forEach(function (a) {
            var v = yeni.dugum.getAttribute(a);
            /* Belirme sınıfı ilk girişte kalsın; yeniden eklemek animasyonu
               baştan oynatır, kaldırmak ise etkisiz. */
            if (a === 'class' && eski.classList.contains('sip-kart--gir')) v = (v || '') + ' sip-kart--gir';
            if (eski.getAttribute(a) !== v) {
                if (v == null) eski.removeAttribute(a); else eski.setAttribute(a, v);
            }
        });
        var eskiParcalar = _kartParcalari.get(eski) || [];
        var yeniCocuklar = Array.prototype.slice.call(yeni.dugum.children);
        yeniCocuklar.forEach(function (yc, i) {
            if (eskiParcalar[i] === yeni.parcalar[i]) return;
            var ec = eski.children[i];
            if (!ec) { eski.appendChild(yc); return; }
            if (ec.classList.contains('sip-kart__ilerleme') && yc.classList.contains('sip-kart__ilerleme')) {
                // Çubuk yerinde kaysın: genişlik geçişi korunuyor
                var ei = ec.querySelector('i'); var yi = yc.querySelector('i');
                if (ei && yi) ei.style.width = yi.style.width;
                var es = ec.querySelector('strong'); var ys = yc.querySelector('strong');
                if (es && ys && es.innerHTML !== ys.innerHTML) es.innerHTML = ys.innerHTML;
                return;
            }
            eski.replaceChild(yc, ec);
        });
        while (eski.children.length > yeniCocuklar.length) eski.removeChild(eski.lastElementChild);
        _kartParcalari.set(eski, yeni.parcalar);
    }

    /* Kuryeye göre sıralıyken her kuryenin siparişleri bir başlığın
       altında toplanıyor: başlık satırın tamamını kaplıyor, yeni kurye
       hep yeni satırdan başlıyor. Başlık düğümleri yeniden kullanılıyor,
       her tazelemede baştan kurulmuyor. */
    function grupBasligi(n, ad, adet) {
        if (!n) {
            n = document.createElement('div');
            n.className = 'sip-grup';
            n.innerHTML = '<span class="sip-grup__ad"></span><span class="sip-grup__sayi"></span>';
        }
        var a = n.firstChild, b = n.lastChild, sayi = adet + ' paket';
        if (a.textContent !== ad) a.textContent = ad;
        if (b.textContent !== sayi) b.textContent = sayi;
        return n;
    }

    function seritiYamala(kutu, liste, kartYeni, grupla) {
        var mevcut = new Map();
        var basliklar = new Map();
        Array.prototype.slice.call(kutu.children).forEach(function (n) {
            var id = n.getAttribute('data-siparis');
            var g = n.getAttribute('data-grup');
            if (id && !mevcut.has(id)) mevcut.set(id, n);
            else if (grupla && g && !basliklar.has(g)) basliklar.set(g, n);
            else kutu.removeChild(n);   // iskelet, eski başlık ya da yinelenen düğüm
        });
        var adetler = {};
        if (grupla) liste.forEach(function (s) { var k = kuryeAnahtari(s); adetler[k] = (adetler[k] || 0) + 1; });
        var gorulen = {};
        var oncekiGrup = null;
        var onceki = null;
        liste.forEach(function (s, idx) {
            if (grupla) {
                var k = kuryeAnahtari(s);
                if (k !== oncekiGrup) {
                    oncekiGrup = k;
                    /* Aynı kurye iki yerde bölünürse (aktif toplama önde) ikinci başlık ayrı anahtar alır */
                    gorulen[k] = (gorulen[k] || 0) + 1;
                    var anahtar = k + '#' + gorulen[k];
                    var bas = basliklar.get(anahtar);
                    if (bas) basliklar.delete(anahtar);
                    bas = grupBasligi(bas, String(s.kurye || '').trim() || 'Kurye atanmadı', adetler[k]);
                    bas.setAttribute('data-grup', anahtar);
                    var yer = onceki ? onceki.nextSibling : kutu.firstChild;
                    if (bas !== yer) kutu.insertBefore(bas, yer);
                    onceki = bas;
                }
            }
            var n = mevcut.get(s.id);
            if (n) {
                mevcut.delete(s.id);
                kartYamala(n, kartParcala(kartCiz(s, null)));
            } else {
                var p = kartParcala(kartCiz(s, kartYeni ? Math.min(idx, 12) : null));
                n = p.dugum;
                _kartParcalari.set(n, kartParcala(kartCiz(s, null)).parcalar);
            }
            var hedef = onceki ? onceki.nextSibling : kutu.firstChild;
            if (n !== hedef) kutu.insertBefore(n, hedef);
            onceki = n;
        });
        mevcut.forEach(function (n) { if (n.parentNode === kutu) kutu.removeChild(n); });
        basliklar.forEach(function (n) { if (n.parentNode === kutu) kutu.removeChild(n); });
    }

    /**
     * Başlıktaki canlılık göstergesi.
     *
     * Eskiden burada "Canlı · 13:15" yazıyordu ama o saat SİTENİN
     * veritabanını okuduğu andı, verinin tazeliği değil. Depo panelinin
     * açık olduğu bilgisayarda eklenti sustuğunda (güncelleme sonrası
     * yetim kalan sekme, kapanan tarayıcı) veritabanı donuyor; site yine
     * "Canlı" diyordu ve kullanıcı saatler öncesinin siparişlerine
     * bakarken bunu bilmiyordu.
     *
     * Artık ölçü verinin kendisi: en son güncellenen siparişin damgası.
     * Eklenti yazmayı bıraktığı an bu damga eskimeye başlar ve gösterge
     * uyarıya döner.
     */
    /* Depo paneli dakikada bir nabız atıyor. İki buçuk dakika susarsa
       gecikme, on dakika susarsa kopukluk sayılıyor; eskiden yirmi
       dakika bekleniyordu ve kesinti saatlerce fark edilmiyordu. */
    var TAZE_MS = 150 * 1000;
    var KOPUK_MS = 10 * 60 * 1000;

    function verininYasi() {
        var enYeni = 0;
        (durum.siparisler || []).forEach(function (s) {
            var t = s && s.updated_at ? new Date(s.updated_at).getTime() : 0;
            if (isFinite(t) && t > enYeni) enYeni = t;
        });
        return enYeni ? (Date.now() - enYeni) : null;
    }

    /* Kopukluk yalnız küçük bir yazıyla anlatılınca depoda kimse fark
       etmiyordu. Listenin üstünde ne yapılacağını söyleyen bir şerit var. */
    function kopukSeridi(metin) {
        var b = el('sipKopuk');
        if (!b) return;
        if (!metin) { b.hidden = true; return; }
        b.hidden = false;
        b.querySelector('[data-kopuk-sure]').textContent = metin;
    }

    function canliliksGoster() {
        var kutu = el('sonGuncelleme');
        if (!kutu) return;
        kopukSeridi(null);
        var kap = kutu.closest('.sip-canli');
        var yas = verininYasi();

        /* Hiç sipariş yoksa yaş ölçülemez. Panel gerçekten boş olabilir,
           bu bir hata değil; site kendi okuma saatini gösteriyor. */
        if (yas === null) {
            var saat = durum.sonYenileme ? saatYaz(durum.sonYenileme) : null;
            kutu.textContent = 'Canlı · ' + (saat || 'yükleniyor');
            if (kap) kap.classList.remove('sip-canli--eski', 'sip-canli--kopuk');
            kutu.removeAttribute('title');
            return;
        }

        var dk = Math.floor(yas / 60000);
        if (yas < TAZE_MS) {
            kutu.textContent = 'Canlı · ' + saatYaz(Date.now() - yas);
            if (kap) kap.classList.remove('sip-canli--eski', 'sip-canli--kopuk');
            kutu.removeAttribute('title');
        } else if (yas < KOPUK_MS) {
            kutu.textContent = 'Veri ' + dk + ' dk. önce';
            if (kap) { kap.classList.add('sip-canli--eski'); kap.classList.remove('sip-canli--kopuk'); }
            kutu.setAttribute('title', 'Depo paneli bir süredir yeni veri göndermedi.');
        } else {
            var metin = dk < 60 ? (dk + ' dk.') : (Math.floor(dk / 60) + ' sa.');
            kopukSeridi(metin);
            kutu.textContent = 'Bağlantı kesik · ' + metin;
            if (kap) { kap.classList.add('sip-canli--kopuk'); kap.classList.remove('sip-canli--eski'); }
            kutu.setAttribute('title',
                'Depo paneli ' + metin + ' önce sustu. warehouse.getir.com sipariş ' +
                'ekranının açık olduğu bilgisayarda sayfayı yenile.');
        }
    }

    /* Sipariş kapanırken (ya da parmakla çekilirken) gelen haber listeyi
       hareketin ortasında oynatmasın: çizim hareketin bitmesini bekler. */
    var cizBekle = null, cizIlk = 0;

    function ciz() {
        clearTimeout(cizBekle);
        if (global.JBSiparisKaydir && global.JBSiparisKaydir.suruyor() && Date.now() - (cizIlk = cizIlk || Date.now()) < 4000) {
            cizBekle = setTimeout(ciz, 120);
            return;
        }
        cizIlk = 0;
        /* Kişi fotoğraflarını çizim öncesi ön-yükle: browser cache'e
           girsinler ki innerHTML sıfırlamalarında img mount edilir
           edilmez paint olsun, harften fotoğrafa zıplama olmasın. */
        (durum.siparisler || []).forEach(function (s) {
            if (s.toplayici_foto) fotoOnyukle(s.toplayici_foto);
            if (s.kurye_foto) fotoOnyukle(s.kurye_foto);
        });

        var hazirlaniyor = seritCiz('hazirlaniyor', 'izgaraHazirlaniyor', 'bosHazirlaniyor', 'hazirlaniyor');
        var hazir = seritCiz('hazir', 'izgaraHazir', 'bosHazir', 'hazir');
        var yolda = seritCiz('yolda', 'izgaraYolda', 'bosYolda', 'yolda');

        el('sayacHazirlaniyor').textContent = hazirlaniyor.length;
        el('sayacHazir').textContent = hazir.length;
        el('sayacYolda').textContent = yolda.length;

        var hazirParca = hazir.reduce(function (a, s) { return a + (s.toplam_adet || (s.urunler || []).length); }, 0);
        el('ozetHazirParca').textContent = adetYaz(hazirParca);

        canliliksGoster();
        kapananSayiTazele();
        topluPaketSayiTazele();
        // Öbür sekmelerde Siparişler'in üstündeki kırmızı sayı: üç sütunda paketlenmemiş ne varsa
        if (global.JBSekme && !durum.yukleniyor) {
            global.JBSekme.sayiYaz([].concat(hazirlaniyor, hazir, yolda).filter(function (s) { return !paketliMi(s); }).length);
        }

        detayiCiz();
    }

    // ==================================================================
    // Paket, sipariş bilgisi, tüm barkodlar
    // ==================================================================

    var PAKET_IKON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6.5 10 3l7 3.5v7L10 17l-7-3.5zM3 6.5 10 10l7-3.5M10 10v7"/></svg>';

    function paketliMi(s) { return !!(s && s.paketlendi_at); }

    /* Paket yazılırken gelen tazeleme eski değeri ekrana basmasın:
       yazma onaylanana kadar (en fazla 15 sn) yerel değer geçerli. */
    var _paketBekleyen = new Map();

    function paketBekleyenUygula(s) {
        var b = _paketBekleyen.get(s.id);
        if (!b) return;
        if (Date.now() - b.zaman > 15000) { _paketBekleyen.delete(s.id); return; }
        s.paketlendi_at = b.deger;
    }

    async function paketDegistir(s) {
        var d = db();
        if (!d || !s) return;
        var eski = s.paketlendi_at || null;
        var yeni = eski ? null : new Date().toISOString();
        s.paketlendi_at = yeni;
        _paketBekleyen.set(s.id, { deger: yeni, zaman: Date.now() });
        ciz();
        /* `updated_at` yazılmıyor: o damga depo panelinin nabzı (bkz. siparisDurumu) */
        var sonuc = await d.from('orders').update({ paketlendi_at: yeni }).eq('id', s.id);
        _paketBekleyen.delete(s.id);
        if (sonuc.error) {
            s.paketlendi_at = eski;
            ciz();
            var metin = String(sonuc.error.code || '') + ' ' + String(sonuc.error.message || '');
            bildir(/paketlendi_at|42703|PGRST204/.test(metin)
                ? 'Paket için sunucu güncellemesi bekleniyor'
                : 'Paket bilgisi kaydedilemedi');
            return;
        }
        var kimlik = siparisKimligi(s);
        bildir(yeni
            ? (kimlik.bankoVar ? kimlik.deger + ' paketlendi' : 'Sipariş paketlendi')
            : 'Paket geri alındı');
    }

    /* Hepsini Paketle: başkası poşetleyip tiklemediyse Hazırlandı ve
       Yolda'daki paketlenmemiş siparişler tek dokunuşla paketlendi olur.
       Hazırlanıyor'a dokunulmaz. Geri almak için kartta tek tek Paketle. */
    var _topluPaketSuruyor = false;

    function topluPaketAdaylari() {
        if (durum.yukleniyor) return [];
        return (durum.siparisler || []).filter(function (s) {
            var b = bandaGore(s);
            return (b === 'hazir' || b === 'yolda') && !paketliMi(s);
        });
    }

    function topluPaketSayiTazele() {
        var d = el('topluPaketSayi'), dugme = el('topluPaketle');
        if (!d || !dugme) return;
        var n = topluPaketAdaylari().length;
        d.hidden = n === 0;
        d.textContent = String(n);
        dugme.setAttribute('aria-disabled', n && !_topluPaketSuruyor ? 'false' : 'true');
        dugme.setAttribute('aria-label', n ? 'Hepsini paketle, ' + n + ' sipariş' : 'Paketlenecek sipariş yok');
    }

    async function topluPaketle() {
        if (_topluPaketSuruyor) return;
        var d = db();
        var liste = topluPaketAdaylari();
        if (!liste.length) { bildir('Paketlenecek sipariş yok'); return; }
        if (!d) return;
        _topluPaketSuruyor = true;
        var zaman = new Date().toISOString();
        var simdi = Date.now();
        liste.forEach(function (s) {
            s.paketlendi_at = zaman;
            _paketBekleyen.set(s.id, { deger: zaman, zaman: simdi });
        });
        ciz();
        var kimlikler = liste.map(function (s) { return s.id; });
        var sonuc;
        try {
            /* `updated_at` yazılmıyor: o damga depo panelinin nabzı */
            sonuc = await d.from('orders').update({ paketlendi_at: zaman }).in('id', kimlikler);
        } catch (e) {
            sonuc = { error: { message: String((e && e.message) || e) } };
        }
        kimlikler.forEach(function (k) { _paketBekleyen.delete(k); });
        _topluPaketSuruyor = false;
        if (sonuc && sonuc.error) {
            liste.forEach(function (s) { if (s.paketlendi_at === zaman) s.paketlendi_at = null; });
            ciz();
            var metin = String(sonuc.error.code || '') + ' ' + String(sonuc.error.message || '');
            bildir(/paketlendi_at|42703|PGRST204/.test(metin)
                ? 'Paket için sunucu güncellemesi bekleniyor'
                : 'Paket bilgisi kaydedilemedi');
            return;
        }
        ciz();
        bildir(liste.length + ' sipariş paketlendi');
    }

    function tarihSaat(deger) {
        var t = deger ? new Date(deger) : null;
        if (!t || !isFinite(t.getTime())) return '';
        return String(t.getDate()).padStart(2, '0') + '.' + String(t.getMonth() + 1).padStart(2, '0') + '.' + t.getFullYear() +
            ' ' + String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
    }

    function bilgiAc() {
        var s = durum.secili;
        if (!s) return;
        var kimlik = siparisKimligi(s);
        el('bilgiEtiket').textContent = kimlik.bankoVar ? 'BANKO ' + kimlik.deger : 'SİPARİŞ';
        el('bilgiBaslik').textContent = 'Teslimat ve Sipariş';

        var satir = function (etiket, deger, kopya) {
            if (deger === null || deger === undefined || String(deger).trim() === '') return '';
            return '<div class="sip-bilgi__satir"><dt>' + kacir(etiket) + '</dt><dd>' +
                '<span>' + kacir(String(deger).trim()) + '</span>' +
                (kopya ? '<button type="button" class="sip-bilgi__kopya" data-bilgi-kopya="' + kacir(String(deger).trim()) + '" aria-label="' + kacir(etiket) + ' kopyala"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9" height="9" rx="2"/><path d="M4 12V5a1 1 0 0 1 1-1h7"/></svg></button>' : '') +
                '</dd></div>';
        };

        var adresVar = !!(s.adres || s.adres_tarifi || s.musteri_notu);
        var teslimat = adresVar
            ? satir('Adres', s.adres, true) + satir('Adres Tarifi', s.adres_tarifi, true) + satir('Müşteri Notu', s.musteri_notu, false)
            : '<p class="sip-bilgi__bos">Adres henüz gelmedi. Depo panelinin açık olduğu bilgisayarda Jet Barkod Asistan güncel olmalı.</p>';

        var urunler = s.urunler || [];
        var kunye =
            satir('Sipariş', s.order_id ? '#' + String(s.order_id).slice(-4) : '', false) +
            satir('Durum', s.kolon || BANT_ADI[bandaGore(s)] || '', false) +
            satir('Toplayıcı', s.toplayici, false) +
            satir('Kurye', s.kurye, false) +
            satir('Parça', adetYaz(s.toplam_adet != null ? s.toplam_adet : toplamAdet(urunler)), false) +
            satir('Poşet', s.poset_sayisi, false) +
            satir('Sepete Alındı', tarihSaat(s.sepet_zamani), false) +
            satir('Paketlendi', paketliMi(s) ? tarihSaat(s.paketlendi_at) : '', false);

        el('bilgiGovde').innerHTML =
            '<section class="sip-bilgi__bolum"><h3>Teslimat</h3><dl>' + teslimat + '</dl></section>' +
            '<section class="sip-bilgi__bolum"><h3>Sipariş</h3><dl>' + kunye + '</dl></section>';
        katAc('siparisBilgi');
    }

    /* TÜM BARKODLAR
       Siparişin bütün ürünleri toplama sırasıyla alt alta, her biri gerçek
       ve okutulabilir barkoduyla. Depocu telefonu tutup kaydırarak el
       okuyucusuyla tek tek okutuyor; ürüne dokunup pencere açmak yok.
       Birden çok barkodu olan üründe altındaki seçenekle değiştirilir. */
    function tbCiz(kutu, kod) {
        if (!kutu) return;
        if (!kod) {
            // Hayalet satır: barkod raf etiketinden bekleniyor, kutu çizim boyunda kalır
            var bos = kutu.getAttribute('data-tb-bos');
            kutu.classList.toggle('sip-tb__cizim--bekle', !!bos);
            kutu.innerHTML = '<span class="sip-tb__yok">' + kacir(bos || 'Katalogda barkod yok') + '</span>' +
                (/aranıyor/.test(bos || '') ? YUKLE : '');
            return;
        }
        kutu.classList.remove('sip-tb__cizim--bekle');
        var alan = Math.min(360, Math.max(160, (kutu.clientWidth || 280) - 16));
        var cizim = global.JBBarkodSvg ? global.JBBarkodSvg.ciz(kod, { genislik: alan, cubuk: 64, etiket: kod + ' barkodu' }) : null;
        // Rakamlar çizimin altında zaten yazıyor; ayrıca yazılmıyor
        kutu.innerHTML = cizim ? cizim.svg : '<span class="sip-tb__yok">' + kacir(kodBicim(kod)) + '</span>';
    }

    /* ×N rengi, tikteki efektle aynı dil: 2 mavi, 3 mor, 4 turuncu, 5+ kırmızı.
       Tek adet ve tartılı ürün (kg) varsayılan lacivertte kalıyor. */
    function tbAdetRengi(u) {
        if (u.birim) return '';
        var n = Math.floor(Number(u.adet) || 0);
        if (n < 2) return '';
        return COKLU_RENK[Math.min(n, 5)] || '';
    }

    var OK_SOL = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 5-5 5 5 5"/></svg>';
    var OK_SAG = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg>';

    function tbUrunHtml(u, i) {
        var bilgi = barkodBul(u);
        var kodlar = bilgi.barkodlar;
        var gorsel = urunGorseli(u, bilgi);
        var cok = kodlar.length > 1;
        var tur = bilgi.durum === 'getir' ? ' sip-tb__urun--getir' : (bilgi.durum === 'hayalet' ? ' sip-tb__urun--hayalet' : '');
        return '<article class="sip-tb__urun' + tur + (u.alindi ? ' is-alindi' : '') + '" data-tb-i="' + i + '" data-tb-sira="0">' +
            '<div class="sip-tb__ust">' +
                (gorsel
                    ? '<button type="button" class="sip-tb__gorsel" data-tb-foto="' + i + '" aria-label="Görseli büyüt"><img src="' + kacir(gorsel) + '" alt="" loading="lazy" decoding="async"></button>'
                    : '<span class="sip-tb__gorsel sip-tb__gorsel--bos" aria-hidden="true"></span>') +
                '<div class="sip-tb__metin"><strong>' + kacir(urunBasligi(u, bilgi)) + '</strong>' +
                    (u.alindi ? '<small><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4.5 10.5 3.5 3.5 7.5-8"/></svg>Alındı</small>' : '') + '</div>' +
                '<span class="sip-tb__adet"' + (tbAdetRengi(u) ? ' style="background:' + tbAdetRengi(u) + '"' : '') + '><small>×</small>' + kacir(adetYaz(u.adet)) + (u.birim ? '<em>' + kacir(u.birim) + '</em>' : '') + '</span>' +
            '</div>' +
            '<div class="sip-tb__barkod">' +
                '<div class="sip-tb__cizim" data-tb-kod="' + kacir(kodlar[0] || '') + '"' +
                    (bilgi.durum === 'hayalet' ? ' data-tb-bos="' + kacir(bilgi.durumMetni || 'Barkod bulunamadı') + '"' : '') + '></div>' +
            '</div>' +
            (cok
                ? '<div class="sip-tb__gecis">' +
                    '<button type="button" class="sip-tb__ok" data-tb-ok="-1" aria-label="Önceki barkod">' + OK_SOL + '</button>' +
                    '<p class="sip-tb__sayac"><b>1</b> / ' + kodlar.length + ' barkod</p>' +
                    '<button type="button" class="sip-tb__ok" data-tb-ok="1" aria-label="Sonraki barkod">' + OK_SAG + '</button>' +
                  '</div>'
                : '') +
        '</article>';
    }

    /* Raf etiketi bir satırı bağladığında Tüm Barkodlar açıksa yalnız o satır
       yeniden çizilir; kaydırma ve diğer satırların seçili barkodu korunur. */
    function tbTazele() {
        var kap = el('siparisTumBarkod');
        var s = durum.secili;
        if (!kap || kap.hidden || !s) return;
        var urunler = s.urunler || [];
        el('tbListe').querySelectorAll('[data-tb-i]').forEach(function (a) {
            var i = Number(a.getAttribute('data-tb-i'));
            var u = urunler[i];
            if (!u) return;
            var bilgi = barkodBul(u);
            var cizim = a.querySelector('[data-tb-kod]');
            var eskiKod = cizim ? cizim.getAttribute('data-tb-kod') : '';
            var hayaletti = a.classList.contains('sip-tb__urun--hayalet');
            if (!hayaletti && eskiKod === (bilgi.barkodlar[0] || '')) return;
            if (hayaletti && bilgi.durum === 'hayalet') {
                // Yalnız durum metni değişti
                if (cizim && cizim.getAttribute('data-tb-bos') !== bilgi.durumMetni) {
                    cizim.setAttribute('data-tb-bos', bilgi.durumMetni || 'Barkod bulunamadı');
                    tbCiz(cizim, '');
                }
                return;
            }
            var tmp = document.createElement('div');
            tmp.innerHTML = tbUrunHtml(u, i);
            var yeni = tmp.firstElementChild;
            if (!yeni) return;
            a.replaceWith(yeni);
            var k = yeni.querySelector('[data-tb-kod]');
            if (k) tbCiz(k, k.getAttribute('data-tb-kod'));
        });
    }

    /* Satırların eşleşme durumu: raf etiketinden sonuç gelince değişir ve
       gövde (girişsiz, kaydırma korunarak) yeniden çizilir. */
    function cozumImzasi(urunler) {
        return urunler.map(function (u) {
            var b = barkodBul(u);
            return b.durum.charAt(0) + (b.urunId || '') + (b.barkodlar[0] || '') + (b.durum === 'hayalet' ? b.durumMetni : '');
        }).join(',');
    }

    /* Raf etiketinden sonuç geldi: önbellek boşalır, açık detay ve Tüm
       Barkodlar yerinde tazelenir; barkodu bekleyen pencere açıksa dolar. */
    function cozumTazele() {
        barkodOnbellek.clear();
        cizIste();
        tbTazele();
        var ku = durum.kodUrun;
        var kp = el('siparisKodlar');
        if (ku && kp && !kp.hidden && el('kodBos') && !el('kodBos').hidden && barkodBul(ku).barkodlar.length) kodlariAc(ku);
    }
    if (global.JBGetirUrun) global.JBGetirUrun.dinle(cozumTazele);

    function tumBarkodlarAc() {
        var s = durum.secili;
        if (!s) return;
        var kimlik = siparisKimligi(s);
        var urunler = s.urunler || [];
        el('tbEtiket').textContent = kimlik.bankoVar ? 'BANKO ' + kimlik.deger : 'SİPARİŞ';
        el('tbBaslik').textContent = urunler.length + ' Ürün · ' + adetYaz(toplamAdet(urunler)) + ' Parça';
        el('tbListe').innerHTML = urunler.length ? urunler.map(tbUrunHtml).join('') : '<p class="sip-bilgi__bos">Ürünler henüz gelmedi.</p>';
        katAc('siparisTumBarkod');
        // Çizim kutunun gerçek genişliğine göre: pencere açıldıktan sonra
        el('tbListe').querySelectorAll('[data-tb-kod]').forEach(function (k) { tbCiz(k, k.getAttribute('data-tb-kod')); });
        el('tbListe').scrollTop = 0;
    }

    function tbBarkodKaydir(urunEl, yon) {
        var s = durum.secili;
        if (!s || !urunEl) return;
        var u = (s.urunler || [])[Number(urunEl.getAttribute('data-tb-i'))];
        if (!u) return;
        var kodlar = barkodBul(u).barkodlar;
        if (kodlar.length < 2) return;
        var sira = (Number(urunEl.getAttribute('data-tb-sira')) + yon + kodlar.length) % kodlar.length;
        urunEl.setAttribute('data-tb-sira', String(sira));
        tbCiz(urunEl.querySelector('.sip-tb__cizim'), kodlar[sira]);
        var sayac = urunEl.querySelector('.sip-tb__sayac b');
        if (sayac) sayac.textContent = String(sira + 1);
    }

    function detayiCiz() {
        var detay = el('siparisDetay');
        var s = durum.secili;
        if (!s) {
            detay.classList.remove('acik');
            detay.setAttribute('aria-hidden', 'true');
            document.body.classList.remove('sip-detay-acik');
            return;
        }

        var urunler = s.urunler || [];
        var kimlik = siparisKimligi(s);
        var bant = bandaGore(s);

        el('detayEtiket').textContent = kimlik.bankoVar ? 'BANKO' : 'BANKO ATANMADI';
        var buyuk = el('detayBanko');
        buyuk.textContent = kimlik.bankoVar ? kimlik.deger : (gecenSure(s) || 'Yeni');
        buyuk.classList.toggle('kucuk', !kimlik.bankoVar);

        var rozet = el('detayRozet');
        rozet.className = 'sip-rozet sip-rozet--' + bant;
        rozet.querySelector('b').textContent = BANT_ADI[bant] || '';
        el('detayYas').textContent = gecenSure(s) ? gecenSure(s) + ' önce' : '';
        paketRozetiGoster(paketliMi(s), durum.detayImzasi.split('|')[0] === s.id);
        // Adres ekranda açıkça yazmıyor; sağ üstteki simgede nokta "adres/not var" der
        el('detayAdresNokta').hidden = !(s.adres || s.musteri_notu);

        el('olcuParca').textContent = adetYaz(s.toplam_adet != null ? s.toplam_adet : urunler.length);
        el('olcuCesit').textContent = urunler.length;
        el('olcuPoset').innerHTML = (s.poset_sayisi != null ? s.poset_sayisi : '–');
        /* Görevliler yalnız değiştiyse yeniden yazılıyor; yoksa her tikte
           fotoğraflar bir an kaybolup geri geliyordu. */
        var kisilerHtml = yanKisiler(s);
        if (kisilerHtml !== durum.kisilerHtml) {
            durum.kisilerHtml = kisilerHtml;
            el('detayKisiler').innerHTML = kisilerHtml;
        }
        el('yanNot').textContent = s.eksik_urun_var
            ? 'Panelde eksik ürün işaretli. Bulamazsan panelden bildir.'
            : 'Toplama sırasına göre listelendi.';

        /* Gövde yalnız gerçekten değiştiyse yeniden yazılıyor: yoklama
           sırasında kaydırma başa dönmesin, satırlar boşuna belirmesin. */
        var govde = el('detayGovde');
        var imza = detayImzasiCikar(s);
        var eski = durum.detayImzasi.split('|');
        var yeniSiparis = eski[0] !== s.id || eski[1] !== durum.detayGorunum;
        if (imza !== durum.detayImzasi && !yeniSiparis && urunleriYamala(govde, urunler)) {
            durum.detayImzasi = imza;
        } else if (imza !== durum.detayImzasi) {
            var kaydirma = govde.scrollTop;
            durum.detayImzasi = imza;
            govde.className = 'sip-urunler sip-urunler--' + durum.detayGorunum +
                              (yeniSiparis ? ' sip-urunler--gir' : '');
            govde.innerHTML = urunler.length
                ? bantlaraAyir(urunler)
                : '<div class="sip-bos"><span>' + BOS_IKON + '</span><strong>Ürünler henüz gelmedi</strong>' +
                  '<p>Depo paneli açıksa birkaç saniyede iniyor. Gelmiyorsa panel sekmesinde ' +
                  'konsolu açıp <code>jbaLog()</code> yaz, son satır sebebi söylüyor.</p></div>';
            satirlariTani(govde, urunler);
            govde.scrollTop = yeniSiparis ? 0 : kaydirma;
        }

        document.querySelectorAll('#detayGorunum button').forEach(function (b) {
            b.setAttribute('aria-selected', String(b.getAttribute('data-detay-gorunum') === durum.detayGorunum));
        });
        ilerlemeyiTazele();

        detay.classList.add('acik');
        detay.setAttribute('aria-hidden', 'false');
        document.body.classList.add('sip-detay-acik');
    }

    // ==================================================================
    // Katmanlar: barkod, görsel, ayarlar, bildirim
    // ==================================================================

    /* GERİ TUŞU VE KATMANLAR
       Açık olan her şey (sipariş detayı, barkod penceresi, fotoğraf,
       ayarlar, kapananlar) bir yığında ve her biri tarayıcı geçmişinde bir
       kayıt. Geri tuşu ya da geri hareketi her zaman EN ÜSTTEKİNİ kapatıyor.

       Eskiden yalnız detay geçmişe yazılıyordu. Fotoğraf ya da barkod
       açıkken geri basılınca alttaki detay kapanıyor, üstteki pencere
       ortada kalıyordu; geçmiş ile ekran birbirinden kopuyor, bazen sayfa
       dokunuşa cevap vermez hâle geliyordu. */
    var katmanlar = [];
    /* Yeni Görünüm'ün kabuğunda geçmişi kabuk tutar (js/kabuk.js): sekmeler
       arasında gezip dönünce açık pencerenin kaydı başka sekmeninkine karışmasın. */
    var gecmis = (global.JBSekme && global.JBSekme.gecmis) || global.history;
    var gecmisAtla = 0;
    var KATMAN_KAPAT = {};

    /* Sayfa bir katman açıkken yenilendiyse o anki geçmiş kaydı bizden
       kalma; yığın boş başladığı için sahipsiz. Kaydı nötrle ki ilk geri
       basışı boşa gitmesin. */
    try {
        if (history.state && history.state.jbKatman) history.replaceState(null, '');
    } catch (e) { /* sessiz */ }

    function katmanAc(ad) {
        katmanlar.push(ad);
        try { gecmis.pushState({ jbKatman: ad, derinlik: katmanlar.length }, ''); } catch (e) { /* sessiz */ }
    }

    /** Katman ekrandaki düğmeyle kapandı: geçmiş kaydı da tüketilsin. */
    function katmanKapandi(ad) {
        var i = katmanlar.lastIndexOf(ad);
        if (i === -1) return;
        var enUst = i === katmanlar.length - 1;
        katmanlar.splice(i, 1);
        if (enUst) {
            gecmisAtla++;
            try { gecmis.back(); } catch (e) { gecmisAtla--; }
        }
    }

    /** Katman veri yüzünden kendiliğinden gitti: yalnız yığından düşsün. */
    function katmanDustu(ad) {
        var i = katmanlar.lastIndexOf(ad);
        if (i !== -1) katmanlar.splice(i, 1);
    }

    window.addEventListener('popstate', function () {
        if (gecmisAtla > 0) { gecmisAtla--; durumuOnar(); return; }
        var ad = katmanlar.pop();
        if (ad && KATMAN_KAPAT[ad]) {
            try { KATMAN_KAPAT[ad](); } catch (e) { console.warn('Katman kapatılamadı:', e); }
        }
        durumuOnar();
    });

    function katGizle(id) {
        var k = el(id);
        if (k) k.hidden = true;
        if (!document.querySelector('.sip-kat:not([hidden])')) {
            document.body.classList.remove('sip-kat-acik');
        }
    }

    function katAc(id) {
        var k = el(id);
        if (!k) return;
        if (!k.hidden) return;
        k.hidden = false;
        document.body.classList.add('sip-kat-acik');
        KATMAN_KAPAT[id] = function () { katGizle(id); };
        katmanAc(id);
    }

    function katKapat(id) {
        var k = el(id);
        if (!k || k.hidden) { katmanDustu(id); return; }
        katGizle(id);
        katmanKapandi(id);
    }

    KATMAN_KAPAT.foto = function () {
        if (global.JBUrunFoto && global.JBUrunFoto.acikMi()) global.JBUrunFoto.kapat();
    };

    /* GÜVENLİK AĞI
       Ekran ile durum birbirinden koparsa (yarım kalmış bir kaydırma,
       uygulamadan çıkıp dönme, beklenmedik bir hata) sayfa dokunuşa
       cevap vermez hâle gelebiliyordu: görünmez bir katman ekranı
       kaplıyor ya da gövde kilitli kalıyordu. Sekmeye her dönüşte ve her
       geri hareketinden sonra ekran duruma göre onarılıyor. */
    function durumuOnar() {
        var detay = el('siparisDetay');
        if (detay && !durum.secili) {
            detay.classList.remove('acik');
            detay.setAttribute('aria-hidden', 'true');
            detay.style.transition = '';
            detay.style.transform = '';
            detay.style.opacity = '';
            document.body.classList.remove('sip-detay-acik');
            katmanDustu('detay');
        }
        if (global.JBSiparisKaydir) global.JBSiparisKaydir.sifirla();
        ['siparisKodlar', 'siparisAyar', 'siparisKapananlar', 'siparisBilgi', 'siparisTumBarkod'].forEach(function (id) {
            var k = el(id);
            if (k && k.hidden) katmanDustu(id);
        });
        if (!document.querySelector('.sip-kat:not([hidden])')) {
            document.body.classList.remove('sip-kat-acik');
        }
        if (!(global.JBUrunFoto && global.JBUrunFoto.acikMi())) katmanDustu('foto');
    }

    var bildirimSaati = null;

    function bildir(metin) {
        var b = el('siparisBildirim');
        b.querySelector('span').textContent = metin;
        b.classList.add('acik');
        clearTimeout(bildirimSaati);
        bildirimSaati = setTimeout(function () { b.classList.remove('acik'); }, 2200);
    }

    function kopyala(kod, mesaj) {
        try {
            navigator.clipboard.writeText(kod);
            bildir(mesaj || 'Barkod kopyalandı');
        } catch (e) { /* pano izni yoksa kod zaten ekranda */ }
    }

    /* BARKOD PENCERESİ
       Eskiden üstte süs çizgiler vardı: koddan türetiliyordu ama gerçek
       bir barkod değildi, okuyucu okumuyordu; iriydi ve hangi koda ait
       olduğu belli değildi. Diğer kodlar da sarmalanan rozetlerdi, çok
       barkodlu üründe pencere taşıyordu.

       Şimdi seçili kodun gerçek, okutulabilir barkodu çiziliyor (EAN-13,
       EAN-8, UPC-A, olmadı Code 128; js/barkod-svg.js). Altında haneler
       okunaklı gruplarla ve kopyala düğmesi. Bütün kodlar altta liste:
       birine dokununca üstteki barkod ona geçiyor. Liste kendi içinde
       kayıyor, pencere hiçbir zaman ekrandan taşmıyor. */
    function kodBicim(kod) {
        var k = String(kod || '');
        if (/^\d{13}$/.test(k)) return k.slice(0, 1) + ' ' + k.slice(1, 7) + ' ' + k.slice(7);
        if (/^\d{8}$/.test(k)) return k.slice(0, 4) + ' ' + k.slice(4);
        if (/^\d{12}$/.test(k)) return k.slice(0, 1) + ' ' + k.slice(1, 6) + ' ' + k.slice(6, 11) + ' ' + k.slice(11);
        return k;
    }

    function kodSec(i) {
        var u = durum.kodUrun;
        if (!u) return;
        var liste = barkodBul(u).barkodlar;
        if (!liste.length) return;
        i = Math.max(0, Math.min(liste.length - 1, i));
        durum.kodSecili = i;
        var kod = liste[i];
        var kutu = el('kodCizim');
        kutu.hidden = false;
        var alan = Math.max(160, (kutu.clientWidth || 300) - 24);
        var cizim = global.JBBarkodSvg ? global.JBBarkodSvg.ciz(kod, { genislik: alan, etiket: kod + ' barkodu' }) : null;
        kutu.innerHTML = cizim ? cizim.svg : '<span class="sip-bk__duz">' + kacir(kodBicim(kod)) + '</span>';
        el('kodTur').textContent = (cizim ? cizim.tur + ' · ' : '') + (liste.length > 1 ? (i + 1) + '. barkod' : 'tek barkod');
        el('kodKopya').setAttribute('data-kopyala', kod);
        el('kodListe').querySelectorAll('[data-kod-sec]').forEach(function (b) {
            var secili = Number(b.getAttribute('data-kod-sec')) === i;
            b.classList.toggle('is-secili', secili);
            b.setAttribute('aria-selected', secili ? 'true' : 'false');
        });
    }

    function kodlariAc(u) {
        var bilgi = barkodBul(u);
        durum.kodUrun = u;
        var g = el('kodGorsel');
        var gd = el('kodGorselDugme');
        var kodAdres = urunGorseli(u, bilgi);
        if (kodAdres) { g.src = kodAdres; gd.hidden = false; }
        else { g.removeAttribute('src'); gd.hidden = true; }

        el('kodAd').textContent = urunBasligi(u, bilgi);
        var n = bilgi.barkodlar.length;
        el('kodNot').textContent = adetYaz(u.adet) + (u.birim ? ' ' + u.birim : ' adet') +
            (n ? '  ·  ' + n + ' barkod' : '');

        var varMi = n > 0;
        el('kodSecili').hidden = !varMi;
        el('kodBos').hidden = varMi;
        el('kodListeKap').hidden = n < 2;

        if (varMi) {
            el('kodSayi').textContent = n;
            el('kodListe').innerHTML = bilgi.barkodlar.map(function (b, i) {
                var tur = global.JBBarkodSvg && global.JBBarkodSvg.desen(b);
                return '<button type="button" class="sip-bk__satir" role="option" data-kod-sec="' + i + '" aria-selected="false">' +
                    '<span class="sip-bk__sira">' + (i + 1) + '</span>' +
                    '<span class="sip-bk__satir-kod">' + kacir(kodBicim(b)) + '</span>' +
                    '<span class="sip-bk__satir-tur">' + kacir(tur ? tur.tur : '') + '</span>' +
                    '<svg class="sip-bk__tik" viewBox="0 0 20 20" aria-hidden="true"><path d="m4.5 10.5 3.5 3.5 7.5-8"/></svg>' +
                '</button>';
            }).join('');
        } else {
            el('kodBos').textContent = bilgi.durum === 'hayalet' && /aranıyor/.test(bilgi.durumMetni)
                ? 'Barkod aranıyor; bulununca burada görünecek.'
                : 'Bu ürünün barkodu bulunamadı. Barkodu panelden okutman gerekiyor.';
            el('kodListe').innerHTML = '';
        }
        katAc('siparisKodlar');
        // Çizim kutunun gerçek genişliğine göre: pencere açıldıktan sonra
        if (varMi) kodSec(0);
    }

    /* Ürün ve kişi fotoğrafı arama sayfasındaki pencereyle açılıyor
       (js/urun-foto.js): her fotoğraf aynı çerçevede, yakınlaştırılabilir.
       Ürünün adının altında barkodları kaydırılabilir şerit olarak. */
    var _fotoYeniden = false;

    function fotoAc(adres, baslik, secenek) {
        if (!adres || !global.JBUrunFoto) return;
        /* Kapanmakta olan pencere hemen yeniden açılırsa, eski açılışın
           kapanış haberi bu sırada geliyor. O haber geçmiş kaydını silmesin:
           aynı kayıt yeni açılışa devrediliyor. */
        _fotoYeniden = true;
        try {
            global.JBUrunFoto.ac(adres, baslik, Object.assign({}, secenek || {}, {
                kapaninca: function () {
                    if (secenek && secenek.kose) stokSifirla();
                    if (!_fotoYeniden) katmanKapandi('foto');
                }
            }));
        } finally {
            _fotoYeniden = false;
        }
        if (katmanlar.indexOf('foto') === -1) katmanAc('foto');
    }

    function gorseliBuyut(u) {
        if (!u) return;
        var bilgi = barkodBul(u);
        var adres = urunGorseli(u, bilgi);
        if (!adres) return;
        // Her açılış temiz başlar: önceki ürünün stok sonucu burada görünmez
        stokSifirla();
        fotoAc(adres, urunBasligi(u, bilgi), { barkodlar: bilgi.barkodlar, kose: fotoStokDugmesi(bilgi) });
    }

    function kisiFotoAc(dugum) {
        var foto = dugum && dugum.getAttribute('data-kisi-foto');
        if (!foto) return;
        var ad = dugum.getAttribute('data-kisi-ad') || '';
        var rol = dugum.getAttribute('data-kisi-rol') || '';
        fotoAc(foto, ad + (rol ? ' · ' + rol : ''), { arac: false });
    }

    // ---- Ayarlar ----

    function siraCiz() {
        el('ayarSira').innerHTML = durum.bantSirasi.map(function (k, i) {
            return '<div class="sip-sira__oge">' +
                '<span class="sip-sira__no">' + (i + 1) + '</span>' +
                '<span class="sip-sira__ad">' + kacir(bantEtiket(k)) + '</span>' +
                '<button type="button" data-bant="' + k + '" data-tasi="-1" aria-label="Yukarı"' +
                    (i === 0 ? ' disabled' : '') + '>' +
                    '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg></button>' +
                '<button type="button" data-bant="' + k + '" data-tasi="1" aria-label="Aşağı"' +
                    (i === durum.bantSirasi.length - 1 ? ' disabled' : '') + '>' +
                    '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button>' +
            '</div>';
        }).join('');
    }

    // ==================================================================
    // Kategoriler: hangi ürün hangi banda giriyor
    //
    // Yerleşik üçü (fırın/dondurma/su) `siparis-sirala.js`in varsayılanından
    // geliyor; kullanıcı bunların kelimelerini ve rengini değiştirebiliyor,
    // ayrıca tamamen yeni kategori açabiliyor. Hepsi cihaza özel, sunucuya
    // yazılmıyor. Renk girdisi Hızlı Bul eklentisindeki kategori renk
    // satırıyla aynı düzen.
    // ==================================================================

    function kelimeleriOku(metin) {
        return String(metin || '').split(',')
            .map(function (k) { return k.trim(); })
            .filter(Boolean);
    }

    function kelimeleriYaz(dizi) {
        return (dizi || []).join(', ');
    }

    /**
     * Ayarlarda saklanan ham veriyi doğrulayıp kullanılabilir kategori
     * dizisine çevirir. Kayıt yoksa ya da tamamen bozuksa `siparis-sirala`
     * modülünün varsayılanına dönülüyor.
     */
    function kategorileriYukle(ayar) {
        var varsayilan = (global.JBSiparisSirala && global.JBSiparisSirala.KURALLAR) || [];
        var kayitli = ayar && Array.isArray(ayar.kategoriler) ? ayar.kategoriler : null;

        if (!kayitli || !kayitli.length) {
            ayarYaz({ kurallarSurum: (global.JBSiparisSirala && global.JBSiparisSirala.KURALLAR_SURUM) || 0 });
            return varsayilan.map(function (k) {
                return {
                    kume: k.kume, etiket: k.etiket, renk: k.renk || '#98a2b3',
                    urunler: [],
                    dahil: (k.dahil || []).slice(), haric: (k.haric || []).slice(), yerlesik: true
                };
            });
        }

        /* YERLEŞİK KURALLARIN TAZELENMESİ
           Ayarlar cihazda saklanıyor. Fırın, dondurma ve su listeleri
           sahadan gelen bilgiyle güncellendiğinde eski kayıt yüzünden
           kimse yeni listeyi görmüyordu. `KURALLAR_SURUM` artınca yerleşik
           üçünün kelime listeleri bir kez varsayılana çekiliyor.

           Dokunulmayanlar: kullanıcının katalogdan tek tek seçtiği ürünler
           (`urunler`), seçtiği renk ve kendi eklediği kategoriler. O emek
           gitmesin. */
        var surum = (global.JBSiparisSirala && global.JBSiparisSirala.KURALLAR_SURUM) || 0;
        if ((ayar.kurallarSurum || 0) < surum) {
            var varsayilanHarita = {};
            varsayilan.forEach(function (v) { varsayilanHarita[v.kume] = v; });
            kayitli = kayitli.map(function (k) {
                var v = k && k.yerlesik && varsayilanHarita[k.kume];
                if (!v) return k;
                return Object.assign({}, k, {
                    dahil: (v.dahil || []).slice(),
                    haric: (v.haric || []).slice()
                });
            });
            ayarYaz({ kategoriler: kayitli, kurallarSurum: surum });
        }

        var temiz = kayitli.filter(function (k) {
            return k && typeof k.kume === 'string' && k.kume && typeof k.etiket === 'string' && k.etiket;
        }).map(function (k) {
            return {
                kume: k.kume,
                etiket: k.etiket,
                renk: (typeof k.renk === 'string' && /^#[0-9a-f]{6}$/i.test(k.renk)) ? k.renk : '#98a2b3',
                urunler: Array.isArray(k.urunler) ? k.urunler.filter(function (x) { return typeof x === 'string' && x; }) : [],
                dahil: Array.isArray(k.dahil) ? k.dahil.filter(function (x) { return typeof x === 'string' && x; }) : [],
                haric: Array.isArray(k.haric) ? k.haric.filter(function (x) { return typeof x === 'string' && x; }) : [],
                yerlesik: !!k.yerlesik
            };
        });
        return temiz.length ? temiz : kategorileriYukle({});
    }

    /* Bant sırası ile kategori listesi birbirinden kopmasın: silinen
       kategorinin kalıntısı sırada kalmasın, yeni eklenen kategori sıraya
       düşmemiş olmasın. Her açılışta ve her değişiklikte çalışıyor. */
    /* SİPARİŞ ÖNCELİK SIRASI
       "Kolay önce" sıralamasının ağırlık listesi. Toplama sırasından ayrı
       tutuluyor: toplama sırası depoda hangi rafa önce gidileceğini
       söylüyor, bu liste ise hangi SİPARİŞİN önce alınacağını. İkisi aynı
       şey değil; fırına önce gidiyor olman fırınlı siparişin kolay olduğu
       anlamına gelmiyor. 'orta' burada yok, kategorisiz sipariş zaten en
       hafif sayılıyor. */
    function yukSirasiOnar() {
        var gecerli = {};
        (durum.kategoriler || []).forEach(function (k) { gecerli[k.kume] = true; });
        durum.yukSirasi = (durum.yukSirasi || []).filter(function (k) {
            return gecerli[k] && k !== 'orta';
        });
        (durum.kategoriler || []).forEach(function (k) {
            if (k.kume === 'orta') return;
            if (durum.yukSirasi.indexOf(k.kume) === -1) durum.yukSirasi.push(k.kume);
        });
    }

    function yukSirasiCiz() {
        var kap = el('ayarYukSira');
        if (!kap) return;
        if (!durum.yukSirasi.length) {
            kap.innerHTML = '<p class="sip-ayar__not">Kategori yok.</p>';
            return;
        }
        kap.innerHTML = durum.yukSirasi.map(function (k, i) {
            return '<div class="sip-sira__oge">' +
                '<span class="sip-sira__no">' + (i + 1) + '</span>' +
                '<span class="sip-sira__ad">' + kacir(bantEtiket(k)) + '</span>' +
                '<button type="button" data-yuk="' + kacir(k) + '" data-tasi="-1" aria-label="Yukarı"' +
                    (i === 0 ? ' disabled' : '') + '>' +
                    '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg></button>' +
                '<button type="button" data-yuk="' + kacir(k) + '" data-tasi="1" aria-label="Aşağı"' +
                    (i === durum.yukSirasi.length - 1 ? ' disabled' : '') + '>' +
                    '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button>' +
            '</div>';
        }).join('');
    }

    function bantSirasiOnar() {
        var gecerli = { orta: true };
        (durum.kategoriler || []).forEach(function (k) { gecerli[k.kume] = true; });
        durum.bantSirasi = (durum.bantSirasi || []).filter(function (k) { return gecerli[k]; });

        var suIndex = durum.bantSirasi.indexOf('su');
        (durum.kategoriler || []).forEach(function (k) {
            if (durum.bantSirasi.indexOf(k.kume) !== -1) return;
            var yer = suIndex === -1 ? durum.bantSirasi.length : suIndex;
            durum.bantSirasi.splice(yer, 0, k.kume);
            if (suIndex !== -1) suIndex++;
        });
        if (durum.bantSirasi.indexOf('orta') === -1) durum.bantSirasi.push('orta');
    }

    function kategoriSlugUret(ad) {
        var taban = (global.JBSiparisSirala && global.JBSiparisSirala.sade)
            ? global.JBSiparisSirala.sade(ad).replace(/\s+/g, '-')
            : String(ad || '').toLocaleLowerCase('tr').replace(/[^a-z0-9]+/g, '-');
        if (!taban) taban = 'kategori';
        var mevcut = (durum.kategoriler || []).map(function (k) { return k.kume; }).concat(['orta']);
        var aday = taban, sayac = 2;
        while (mevcut.indexOf(aday) !== -1) { aday = taban + '-' + sayac; sayac++; }
        return aday;
    }

    /*
     * Kategori tanımı değişince kaydediliyor, sıra listesi güncelleniyor.
     * Ekrandaki siparişler yalnız yeniden ÇİZİLMÜYOR, gerçekten yeniden
     * SINIFLANDIRILIYOR: `tazele(true)` siparişleri güncel kurallarla tekrar
     * `sirala()`dan geçiriyor. Yalnız ciz() çağırmak yetmezdi; ürünlerin
     * `toplamaBandi`'ı zaten hesaplanmış haliyle önbellekte kalır, "Temizlik"
     * kategorisini silince ürün ekranda hâlâ "temizlik" bandında görünürdü.
     * İmzalar sıfırlanıyor ki kart zemini ve bant başlıkları da tazelensin;
     * onlar sipariş id'sine göre atlanıyordu, kategori değişince aynı id
     * için farklı renk/bant çizilmesi gerekiyor.
     *
     * Ayarlar penceresindeki kategori kartları burada yeniden ÇİZİLMİYOR:
     * kullanıcı bir kelime kutusuna yazarken kartı yeniden basmak imleci
     * kaybettirirdi.
     */
    function kategorileriDegisti() {
        ayarYaz({ kategoriler: durum.kategoriler });
        bantSirasiOnar();
        yukSirasiOnar();
        ayarYaz({ bantSirasi: durum.bantSirasi, yukSirasi: durum.yukSirasi });
        siraCiz();
        yukSirasiCiz();
        durum.kartImzasi = { hazirlaniyor: '', hazir: '', yolda: '' };
        durum.detayImzasi = '';
        tazele(true);
    }

    /**
     * Katalogda ada göre arama. 9.000 küsür ürün var; her tuşta tamamını
     * gezmek yerine sadeleştirilmiş adları bir kez kurup onun üstünde
     * geziyoruz. Sonuç sekiz taneyle sınırlı: uzun liste seçtirmiyor,
     * yazmayı sürdürtüyor.
     */
    var KATALOG_ARAMA_SINIRI = 8;

    function katalogAra(sorgu) {
        var q = sade(sorgu);
        if (q.length < 2) return [];
        katalogHazirla();
        var sonuc = [];
        katalogDizin.forEach(function (urun, sadeAd) {
            if (sonuc.length >= KATALOG_ARAMA_SINIRI) return;
            if (sadeAd.indexOf(q) !== -1) sonuc.push(urun);
        });
        return sonuc;
    }

    /** Bir ürün hangi kategoride seçili? (Aynı ürün iki yerde olmasın.) */
    function urunSeciliMi(ad) {
        var a = sade(ad);
        return (durum.kategoriler || []).filter(function (k) {
            return (k.urunler || []).some(function (u) { return sade(u) === a; });
        })[0] || null;
    }

    function urunCipleri(k) {
        if (!(k.urunler || []).length) {
            return '<p class="sip-kat-kart__bos">Henüz ürün seçilmedi. Aşağıdan arayıp ekle.</p>';
        }
        return '<div class="sip-kat-cipler">' + k.urunler.map(function (ad) {
            return '<span class="sip-kat-cip">' + kacir(ad) +
                '<button type="button" data-urun-cikar="' + kacir(k.kume) + '" data-urun-ad="' + kacir(ad) +
                '" aria-label="' + kacir(ad) + ' ürününü çıkar">' + CARPI_IKON + '</button>' +
            '</span>';
        }).join('') + '</div>';
    }

    function kategorileriCiz() {
        el('ayarKategoriler').innerHTML = (durum.kategoriler || []).map(function (k) {
            var adAlani = k.yerlesik
                ? '<strong class="sip-kat-kart__ad">' + kacir(k.etiket) + '</strong>'
                : '<input type="text" class="sip-kat-kart__ad--ozel" data-kategori-ad="' + kacir(k.kume) +
                  '" value="' + kacir(k.etiket) + '" maxlength="24" aria-label="Kategori adı">';
            var silDugmesi = k.yerlesik ? '' :
                '<button type="button" class="sip-kat-kart__sil" data-kategori-sil="' + kacir(k.kume) +
                '" aria-label="' + kacir(k.etiket) + ' kategorisini sil">' + SIL_IKON + '</button>';
            return '<div class="sip-kat-kart" data-kume="' + kacir(k.kume) + '">' +
                '<div class="sip-kat-kart__ust">' +
                    '<input type="color" data-kategori-renk="' + k.kume + '" value="' + k.renk +
                    '" aria-label="' + kacir(k.etiket) + ' rengi">' +
                    adAlani +
                    '<span class="sip-kat-kart__sayi">' + (k.urunler || []).length + ' ürün</span>' +
                    silDugmesi +
                '</div>' +
                urunCipleri(k) +
                '<div class="sip-kat-arama">' +
                    '<input type="search" data-urun-ara="' + k.kume + '" autocomplete="off"' +
                        ' placeholder="Katalogdan ürün ara ve ekle">' +
                    '<div class="sip-kat-oneri" data-oneri="' + k.kume + '" hidden></div>' +
                '</div>' +
                /* Anahtar kelime tek tek seçmenin anlamsız olduğu geniş
                   gruplar için ("ekmek" bütün ekmekleri yakalıyor). Kapalı
                   duruyor; asıl yol ürün seçmek. */
                '<details class="sip-kat-gelismis">' +
                    '<summary>Anahtar kelimeler (gelişmiş)</summary>' +
                    '<label>Bu kelimeler geçerse bu kategoriye girsin' +
                        '<textarea data-kategori-dahil="' + k.kume + '" rows="2" placeholder="ör. deterjan, çamaşır suyu">' +
                            kacir(kelimeleriYaz(k.dahil)) +
                        '</textarea>' +
                    '</label>' +
                    '<label>Hariç tutulacaklar' +
                        '<textarea data-kategori-haric="' + k.kume + '" rows="1" placeholder="yanlış yakalananları buraya yaz">' +
                            kacir(kelimeleriYaz(k.haric)) +
                        '</textarea>' +
                    '</label>' +
                '</details>' +
            '</div>';
        }).join('');
    }

    /** Arama kutusunun altındaki öneri listesi. */
    function onerileriCiz(kume, sorgu) {
        var kutu = document.querySelector('[data-oneri="' + kume + '"]');
        if (!kutu) return;
        var bulunan = katalogAra(sorgu);
        if (!bulunan.length) {
            kutu.hidden = sade(sorgu).length < 2;
            kutu.innerHTML = '<p class="sip-kat-oneri__bos">Eşleşen ürün yok</p>';
            return;
        }
        kutu.hidden = false;
        kutu.innerHTML = bulunan.map(function (p) {
            var sahibi = urunSeciliMi(p.name);
            var not = sahibi
                ? '<em>' + kacir(sahibi.kume === kume ? 'ekli' : sahibi.etiket) + '</em>'
                : '';
            return '<button type="button" class="sip-kat-oneri__oge' + (sahibi ? ' dolu' : '') +
                '" data-urun-ekle="' + kacir(kume) + '" data-urun-ad="' + kacir(p.name) + '">' +
                (p.image
                    ? '<img src="' + kacir(p.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
                    : '<span class="sip-kat-oneri__bosgorsel"></span>') +
                '<span>' + kacir(p.name) + '</span>' + not +
            '</button>';
        }).join('');
    }

    function urunEkle(kume, ad) {
        var k = kategoriBul(kume);
        if (!k || !ad) return;
        var a = sade(ad);
        /* Aynı ürün iki kategoride duramaz: hangi bandın kazandığı kural
           sırasına kalırdı, o da kullanıcıya görünmeyen bir davranış olurdu.
           Eskisinden çıkarılıp yenisine alınıyor. */
        (durum.kategoriler || []).forEach(function (x) {
            x.urunler = (x.urunler || []).filter(function (u) { return sade(u) !== a; });
        });
        k.urunler.push(ad);
        kategorileriDegisti();
        kategorileriCiz();
        bildir(ad + ' → ' + k.etiket);
        /* Kullanıcı arka arkaya ürün ekliyor; kutu yeniden odaklanıyor. */
        var kutu = document.querySelector('[data-urun-ara="' + kume + '"]');
        if (kutu) { kutu.focus(); kutu.scrollIntoView({ block: 'center' }); }
    }

    function urunCikar(kume, ad) {
        var k = kategoriBul(kume);
        if (!k) return;
        var a = sade(ad);
        k.urunler = (k.urunler || []).filter(function (u) { return sade(u) !== a; });
        kategorileriDegisti();
        kategorileriCiz();
    }

    function kategoriEkle() {
        var adGirdi = el('kategoriAdi');
        var ad = adGirdi.value.trim();
        if (!ad) { bildir('Önce kategoriye bir ad yaz'); adGirdi.focus(); return; }

        var kume = kategoriSlugUret(ad);
        var renk = el('kategoriRenk').value || '#16a34a';
        durum.kategoriler.push({ kume: kume, etiket: ad, renk: renk, dahil: [], haric: [], yerlesik: false });
        kategorileriDegisti();
        kategorileriCiz();

        adGirdi.value = '';
        bildir(ad + ' kategorisi eklendi, şimdi kelimelerini yaz');
        /* Kullanıcı direkt kelime yazmaya devam etsin; yeni kartın kelime
           kutusuna odaklanıp göze getiriliyor. */
        var yeniKutu = document.querySelector('.sip-kat-kart[data-kume="' + kume + '"] [data-kategori-dahil]');
        if (yeniKutu) {
            yeniKutu.scrollIntoView({ block: 'center', behavior: 'smooth' });
            yeniKutu.focus();
        }
    }

    function kategoriSil(kume) {
        var k = kategoriBul(kume);
        if (!k || k.yerlesik) return;
        durum.kategoriler = durum.kategoriler.filter(function (x) { return x.kume !== kume; });
        kategorileriDegisti();
        kategorileriCiz();
        if (durum.secili && durum.secili.urunler && durum.secili.urunler.some(function (u) { return u.toplamaBandi === kume; })) {
            durum.detayImzasi = '';
        }
        bildir(k.etiket + ' kategorisi silindi');
    }

    var SIL_IKON = '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>';
    var CARPI_IKON = '<svg viewBox="0 0 20 20"><path d="m5 5 10 10M15 5 5 15"/></svg>';

    /* AYARLAR
       Dört sekme, her birinde tek bir konu: Sıralama, Toplama,
       Kategoriler, Efektler. Eskiden hepsi alt alta tek uzun sayfaydı ve
       kategori kartları açılınca neyin nerede olduğu kayboluyordu. */
    var AYAR_SEKMELERI = ['siralama', 'toplama', 'kategoriler', 'efektler'];
    var _aktifAyarSekmesi = 'siralama';

    function ayarSekmesiGoster(ad) {
        if (AYAR_SEKMELERI.indexOf(ad) === -1) ad = 'siralama';
        _aktifAyarSekmesi = ad;
        document.querySelectorAll('#ayarSekmeler [data-ayar-sekme]').forEach(function (b) {
            var secili = b.getAttribute('data-ayar-sekme') === ad;
            b.setAttribute('aria-selected', secili ? 'true' : 'false');
            b.tabIndex = secili ? 0 : -1;
        });
        document.querySelectorAll('#siparisAyar [data-ayar-bolum]').forEach(function (p) {
            p.hidden = p.getAttribute('data-ayar-bolum') !== ad;
        });
        var kutu = el('siparisAyar').querySelector('.sip-ayar__govde');
        if (kutu) kutu.scrollTop = 0;
    }

    var BANT_ETIKETI = { hazirlaniyor: 'Hazırlanıyor', hazir: 'Hazırlandı', yolda: 'Yolda' };

    function seritSiraCiz() {
        var kap = el('ayarSeritSira');
        if (!kap) return;
        kap.innerHTML = Object.keys(BANT_ETIKETI).map(function (b) {
            return '<label class="sip-ayar-satir">' +
                '<span class="sip-ayar-satir__ad">' + BANT_ETIKETI[b] + '</span>' +
                '<span class="sip-secici">' +
                    '<select data-serit-sira="' + b + '" aria-label="' + BANT_ETIKETI[b] + ' sıralaması">' +
                    SIRA_SECENEKLERI.map(function (o) {
                        return '<option value="' + o.anahtar + '"' + (durum.seritSira[b] === o.anahtar ? ' selected' : '') +
                            '>' + kacir(o.kisa) + '</option>';
                    }).join('') +
                    '</select>' +
                    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 8 4 4 4-4"/></svg>' +
                '</span>' +
            '</label>';
        }).join('');
        var not = el('ayarSeritNot');
        if (not) {
            var varsayilanMi = Object.keys(SERIT_VARSAYILAN).every(function (b) { return durum.seritSira[b] === SERIT_VARSAYILAN[b]; });
            not.hidden = varsayilanMi;
        }
    }

    /* Renkli Adet: her adet ayrı renkte, sayı ürün fotoğrafında da yazar.
       Yalnız gövde sınıfı değişiyor, liste yeniden çizilmiyor. Kapalıyken
       eski görünüm. Ayar hiç yapılmamışsa açık. */
    function adetGorunumUygula() {
        document.body.classList.toggle('sip-renkli-adet', durum.renkliAdet !== false);
    }

    function efektAyarCiz() {
        var e = durum.efekt;
        el('ayarRenkliAdet').checked = durum.renkliAdet !== false;
        document.querySelectorAll('#ayarEfektMod input[name="efektMod"]').forEach(function (r) {
            r.checked = r.value === e.mod;
        });
        var guc = el('ayarEfektGuc');
        guc.value = e.guc;
        guc.disabled = e.mod !== 'tam';
        el('ayarEfektGucDeger').textContent = e.guc;
        el('ayarEfektGucSatir').classList.toggle('is-pasif', e.mod !== 'tam');
        el('ayarTitresim').checked = !!e.titresim;
        el('ayarTitresimSatir').hidden = !('vibrate' in navigator);
    }

    function efektYaz(degisim) {
        Object.assign(durum.efekt, degisim);
        ayarYaz({ efekt: durum.efekt });
        efektAyarCiz();
    }

    /* Ayarlardaki "Dene": seçili hâliyle 3 adetlik efekt. */
    function efektDene() {
        var n = 3;
        if (durum.efekt.titresim) titret(true, n);
        var onizleme = el('ayarEfektOnizleme');
        cokluEfektOynat(onizleme, n);
    }

    function ayarAc() {
        siraCiz();
        yukSirasiCiz();
        kategorileriCiz();
        seritSiraCiz();
        efektAyarCiz();
        ayarSekmesiGoster(_aktifAyarSekmesi);
        katAc('siparisAyar');
    }

    // ==================================================================
    // Kapananlar
    //
    // Depocu yanlışlıkla "Toplandı" diyebiliyor ya da panelde sipariş ileri
    // gidiyor; ikisinde de sipariş şeritlerden düşüyor ve bir daha
    // bulunamıyordu. Buradan son kapananlar görünüyor: elle kapatılan geri
    // açılabiliyor, panelde teslime geçen yalnız okunabiliyor (onu geri
    // açmak yalan olurdu, panelde iş bitmiş).
    // ==================================================================

    var KAPANAN_SINIRI = 30;

    /* En yeni kapanan başta. Panelden düşen sipariş silindiği için burada
       yalnız elle kapatılanlar ve henüz silinmemiş olanlar kalıyor. */
    function kapananlar() {
        return durum.siparisler
            .filter(function (s) { return bandaGore(s) === 'bitti'; })
            .slice()
            .sort(function (a, b) {
                var ta = new Date(a.sepet_zamani || a.created_at || 0).getTime() || 0;
                var tb = new Date(b.sepet_zamani || b.created_at || 0).getTime() || 0;
                return tb - ta;
            })
            .slice(0, KAPANAN_SINIRI);
    }

    function kapananSayiTazele() {
        var d = el('kapananSayi');
        if (!d) return;
        var n = kapananlar().length;
        var yeni = String(n);
        /* Sıfırken rozet yok: "0" yazan bir rozet bilgi değil gürültü. */
        d.hidden = n === 0;
        el('kapananlarAc').setAttribute('aria-label', n ? 'Kapananlar, ' + n + ' sipariş' : 'Kapananlar');
        if (d.textContent === yeni) return;
        d.textContent = yeni;
        /* Değişimi tek seferlik bir vurguyla bildiriyoruz. Sınıf önce
           kaldırılıp reflow tetikleniyor; yoksa ikinci değişimde animasyon
           hiç yeniden başlamazdı. */
        d.classList.remove('sip-sayi--degisti');
        void d.offsetWidth;
        d.classList.add('sip-sayi--degisti');
    }

    function kapananlariCiz() {
        var liste = kapananlar();
        if (!liste.length) {
            el('kapananListe').innerHTML =
                '<p class="sip-kapanan__bos">Kapanan sipariş yok.</p>';
            return;
        }
        el('kapananListe').innerHTML = liste.map(function (s) {
            var urunler = s.urunler || [];
            var kimlik = siparisKimligi(s);
            var panelBitti = panelBitirmisMi(s);
            var eskidi = eskimisMi(s);
            var neden = panelBitti ? 'Panelde teslime geçti'
                : (eskidi ? 'Eskidi, panelde yok' : 'Elle kapatıldı');
            var zaman = s.sepet_zamani || s.created_at;
            /* Aynı banko gün içinde birden çok siparişe verilebiliyor;
               saat olmadan hangisi olduğu ayırt edilemiyordu. */
            var saat = zaman ? saatYaz(new Date(zaman).getTime()) : '';

            return '<div class="sip-kapanan__oge">' +
                '<span class="sip-kapanan__banko' + (kimlik.bankoVar ? '' : ' yok') + '">' +
                    kacir(kimlik.deger) + '</span>' +
                '<div class="sip-kapanan__bilgi">' +
                    '<strong>' + (kimlik.bankoVar ? 'Banko ' + kacir(kimlik.deger) : 'Bankosuz') +
                        (saat ? '<span>' + saat + '</span>' : '') + '</strong>' +
                    '<small>' + urunler.length + ' çeşit · ' + kacir(neden) + '</small>' +
                '</div>' +
                '<div class="sip-kapanan__eylem">' +
                    '<button type="button" class="sip-kapanan__ac" data-kapanan-ac="' + kacir(s.id) + '">Aç</button>' +
                    /* Geri açma yalnız elle kapatılanlara. Panelde teslime
                       geçmiş ya da eskimiş siparişi geri açmak yalan olurdu:
                       bir sonraki yoklamada yine kapanır. */
                    (panelBitti || eskidi ? '' :
                        '<button type="button" class="sip-kapanan__geri" data-kapanan-geri="' + kacir(s.id) + '">Geri aç</button>') +
                '</div>' +
            '</div>';
        }).join('');
    }

    function kapananlariAc() {
        kapananlariCiz();
        katAc('siparisKapananlar');
    }

    function kapananiGeriAc(id) {
        var s = durum.siparisler.filter(function (x) { return x.id === id; })[0];
        if (!s) return;
        siparisDurumu(s, 'bekliyor');
        katKapat('siparisKapananlar');
        bildir((s.banko ? 'Banko ' + s.banko : 'Sipariş') + ' geri açıldı');
    }

    // ==================================================================
    // Olaylar
    // ==================================================================

    /* ==================================================================
       ANDROID GERİ TUŞU
       ------------------------------------------------------------------
       El terminalinin altındaki geri tuşu tarayıcı geçmişini işletiyor.
       Sipariş detayı ayrı bir sayfa değil, aynı sayfada açılan bir panel;
       geçmişte karşılığı yoktu ve geri tuşu depocuyu doğrudan Ürün Arama
       sayfasına atıyordu. Yanlışlıkla basıldığında yapılan iş kayboluyor.

       Detay ve üstündeki her pencere geçmişe bir kayıt bırakıyor
       (`katmanAc`); geri tuşu her seferinde en üsttekini kapatıyor, sayfadan
       çıkmıyor. Ekrandaki düğmeyle kapanan katman kendi kaydını
       `katmanKapandi` ile tüketiyor. Ayrıntı: "GERİ TUŞU VE KATMANLAR".
       ================================================================== */
    function azaltilmisHareket() {
        try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
    }

    /* Geri düğmesi, Esc ve geri tuşu: kaydırarak kapatmanın aynısı.
       Panel sağa kayıyor, arkadaki liste soldan gelip yerine oturuyor,
       gölge sönüyor. Eskiden yalnız panel kayıyordu ve liste birden
       beliriyordu; kaydırmayla aynı his yoktu. */
    function detayiKaydirarakKapat() {
        if (azaltilmisHareket() || !global.JBSiparisKaydir) { detayiGercektenKapat(); return; }
        global.JBSiparisKaydir.kapat(detayiGercektenKapat);
    }

    function detayiGercektenKapat() {
        durum.secili = null;
        durum.detayImzasi = '';
        detayiCiz();
        /* Liste sipariş açıkken de güncel tutuluyor; bütün kartların
           denetlenmesi hareketin son karesine binmesin. */
        setTimeout(ciz, 80);
    }

    /** Ekrandaki geri düğmesi, kaydırma sonu, Esc. */
    function detayiKapat(animasyonAtla) {
        if (durum.secili) {
            if (animasyonAtla === true) detayiGercektenKapat();
            else detayiKaydirarakKapat();
        }
        katmanKapandi('detay');
    }

    KATMAN_KAPAT.detay = function () {
        if (durum.secili) detayiKaydirarakKapat();
    };

    function siparisAc(id) {
        var tumu = durum.siparisler;
        if (global.JBSiparisKaydir) global.JBSiparisKaydir.aciliyor();
        stokSifirla();
        durum.secili = tumu.filter(function (s) { return s.id === id; })[0] || null;
        durum.detayImzasi = '';
        if (durum.secili && katmanlar.indexOf('detay') === -1) katmanAc('detay');
        ciz();
        /* Detay panelindeki TÜM scroll'lu elementleri sıfırla; window
           scroll'una dokunma (siparişler sayfası kaldığı yerde kalsın).
           Mobil layout `.sip-detay__yerlesim` üzerinde, masaüstünde
           `.sip-yan` yan panelde ve `#detayGovde` ürün listesinde scroll
           tutar. Üçünü de baştan alıyoruz ki yeni siparişte üstte olsun. */
        var detay = el('siparisDetay');
        if (detay) {
            detay.scrollTop = 0;
            var yerlesim = detay.querySelector('.sip-detay__yerlesim');
            if (yerlesim) yerlesim.scrollTop = 0;
            var yan = detay.querySelector('.sip-yan');
            if (yan) yan.scrollTop = 0;
        }
        var govde = el('detayGovde'); if (govde) govde.scrollTop = 0;
        if (durum.secili && durum.odak) odagaKaydir();
    }

    /* ODAK MODU
       Siparişleri peş peşe toplayan depocu her siparişte künyeyi geçip
       ürünlere inmek için kaydırıyordu. Odak açıkken detay doğrudan
       "Toplama sırası / Ürünler" başlığından başlıyor; künye yukarıda,
       istenirse yukarı kaydırınca görünüyor. Kapalıyken her şey eskisi
       gibi en üstten başlıyor. Tercih bu cihazda saklanıyor.

       Yalnız telefonda iş görüyor: masaüstünde künye yanda ve ürünler
       zaten ilk bakışta görünüyor, orada kaydırılacak bir şey yok. */
    function odagaKaydir() {
        var detay = el('siparisDetay');
        var kap = detay && detay.querySelector('.sip-detay__yerlesim');
        var hedef = detay && detay.querySelector('.sip-calisma');
        if (!kap || !hedef) return;
        if (kap.scrollHeight <= kap.clientHeight + 1) return;
        var fark = hedef.getBoundingClientRect().top - kap.getBoundingClientRect().top;
        kap.scrollTop = Math.max(0, kap.scrollTop + fark - 8);
    }

    function odakDugmesiniYaz() {
        var d = el('odakModu');
        if (!d) return;
        d.setAttribute('aria-pressed', durum.odak ? 'true' : 'false');
        d.classList.toggle('is-acik', !!durum.odak);
        d.title = durum.odak
            ? 'Odak açık: siparişe girince ürünlerden başlıyor. Kapatmak için dokun.'
            : 'Odak modu: siparişe girince ürünlerden başla';
    }

    var BANT_HARITA = {
        'sip-serit--hazirlaniyor': 'hazirlaniyor',
        'sip-serit--hazir': 'hazir',
        'sip-serit--yolda': 'yolda'
    };

    function seritBantBul(baslik) {
        var serit = baslik.closest('.sip-serit');
        if (!serit) return null;
        for (var sinif in BANT_HARITA) {
            if (serit.classList.contains(sinif)) return BANT_HARITA[sinif];
        }
        return null;
    }

    function siraSecenegi(anahtar) {
        return SIRA_SECENEKLERI.filter(function (x) { return x.anahtar === anahtar; })[0] ||
               SIRA_SECENEKLERI[0];
    }

    function siraBaslikGuncelle(bant) {
        var serit = el('siparisAkis').querySelector('.sip-serit--' + bant);
        if (!serit) return;
        var rozet = serit.querySelector('.sip-sira-rozet');
        if (!rozet) return;
        var sec = siraSecenegi(durum.seritSira[bant] || 'sure');
        rozet.innerHTML = (SIRA_IKON[sec.anahtar] || SIRA_IKON.sure) +
                          '<b>' + kacir(sec.kisa) + '</b>';
        rozet.title = sec.etiket;
        rozet.setAttribute('aria-label', 'Sıralama: ' + sec.etiket + '. Değiştirmek için tıkla.');
    }

    function siraDegistir(baslik) {
        var bant = seritBantBul(baslik);
        if (!bant) return;
        var simdiki = durum.seritSira[bant] || 'sure';
        var anahtarlar = SIRA_SECENEKLERI.map(function (s) { return s.anahtar; });
        var idx = anahtarlar.indexOf(simdiki);
        seritSirasiAyarla(bant, anahtarlar[(idx + 1) % anahtarlar.length]);
    }

    function seritSirasiAyarla(bant, anahtar) {
        if (!siraSecenegiVarMi(anahtar)) return;
        durum.seritSira[bant] = anahtar;
        ayarYaz({ seritSira: durum.seritSira });
        durum.kartImzasi[bant] = '';
        ciz();
        siraBaslikGuncelle(bant);
        if (!el('siparisAyar').hidden) seritSiraCiz();
    }

    function siraSecenegiVarMi(anahtar) {
        return SIRA_SECENEKLERI.some(function (x) { return x.anahtar === anahtar; });
    }

    /* KAYDIRARAK GERİ
       iOS'taki gibi: panel parmağı birebir takip ediyor, arkadaki liste
       soldan hafifçe kayarak geliyor, aradaki gölge açılıyor. Bırakınca
       karar mesafeye VE hıza göre: ekranın üçte birini geçtiyse ya da hızlı
       bir fiske attıysa kapanıyor, yoksa yaya gibi yerine dönüyor. Kalan
       yol parmağın hızından devam ediyor, yani hareket elden kopmuyor.

       Eskiden yalnız sol kenardan 30 piksellik şeritten başlıyordu ve
       eşik sabit 70 pikseldi; parmak kenarı ıskalayınca hiç çalışmıyordu.
       Artık detayın her yerinden başlıyor; yön kilidi katı (yatay hareket
       dikeyin 1,4 katı), dikey kaydırma bozulmuyor.

       DONMA
       Eski hareket bir dokunuşta "aktif" kalabiliyordu (uygulamadan çıkıp
       dönünce dokunuşun bitişi hiç gelmiyor). O hâlde sonraki her dokunuş
       kaydırmayı engelliyordu: sayfa donmuş gibiydi. Şimdi her yeni
       dokunuş, iptal, sekme değişimi ve geri tuşu durumu sıfırlıyor. */
    function kaydirarakGeriKur() {
        var panel = el('siparisDetay');
        if (!panel) return;
        var arkalar = [document.querySelector('.sip-ust'), document.querySelector('.sip-sayfa')].filter(Boolean);
        var golge = document.createElement('div');
        golge.className = 'sip-geri-golge';
        golge.hidden = true;
        golge.setAttribute('aria-hidden', 'true');
        document.body.appendChild(golge);

        var PARALAKS = 0.28;
        var d = null;
        var kare = 0;
        var hayaletBitis = 0;
        /* Dönüş hareketi başlarken iPhone panelin ve uzun listenin katmanını
           o anda kuruyordu: ekran donuyor, hareketin ortası hiç görünmüyordu.
           Telefonda katmanlar sipariş açılıp oturunca boşta hazırlanıyor
           (liste için css `.sip-sayfa`). Bilgisayarda gerek yok. */
        var dokunmatik = false;
        try { dokunmatik = window.matchMedia('(pointer: coarse)').matches; } catch (e) { /* sessiz */ }
        var hazirSaati = null;
        var sonX = 0;               // panelin ekrandaki yeri

        function hazirla() {
            if (!dokunmatik || !durum.secili || d) return;
            panel.classList.add('sip-detay--suruk');
            golge.hidden = false;
            stilYaz(0, panel.getBoundingClientRect().width || window.innerWidth);   // panelin arkasında, görünmüyor
        }

        function stilYaz(x, w) {
            var p = Math.min(1, Math.max(0, x / w));
            sonX = x;
            panel.style.transition = 'none';
            panel.style.transform = 'translate3d(' + x + 'px,0,0)';
            arkalar.forEach(function (a) {
                a.style.transition = 'none';
                a.style.transform = 'translate3d(' + (-PARALAKS * w * (1 - p)) + 'px,0,0)';
            });
            golge.style.transition = 'none';
            golge.style.opacity = String(1 - p);
        }

        /* Panel yerine kendi yayıyla oturuyor: parmağın bıraktığı yerden ve
           hızdan başlıyor (hiz: px/ms). CSS geçişi kullanılmıyor, çünkü
           iPhone geçişi başlatırken ~90 ms kare basmıyor, saat ise işliyor:
           liste birden yerinde beliriyordu. Burada her kare en çok 24 ms
           sayılıyor, geciken kare hareketi atlatmıyor. */
        var YAY = 0.02;
        function sur(x0, hiz, kapaniyor, bitince) {
            var is = d, w = is.w;
            var hedef = kapaniyor ? w + 8 : 0;      // tam yerinde yavaşlayıp sürünmesin
            var a = x0 - hedef, b = hiz + YAY * a;
            var t = 0, onceki = null;
            // Ekran o sırada kapanırsa kare gelmez; yarım kalmasın
            setTimeout(function () { if (d === is) bitince(); }, 1500);
            function adim(simdi) {
                kare = 0;
                if (d !== is) return;
                if (onceki !== null) t += Math.min(24, Math.max(0, simdi - onceki));
                onceki = simdi;
                var x = hedef + (a + b * t) * Math.exp(-YAY * t);
                if ((kapaniyor ? x >= w : x < 0.6) || t > 700) {
                    stilYaz(kapaniyor ? w : 0, w);
                    bitince();
                    return;
                }
                stilYaz(Math.max(0, x), w);
                kare = requestAnimationFrame(adim);
            }
            if (kare) cancelAnimationFrame(kare);
            kare = requestAnimationFrame(adim);
        }

        function sifirla() {
            if (kare) { cancelAnimationFrame(kare); kare = 0; }
            d = null;
            panel.classList.remove('sip-detay--suruk');
            panel.style.transition = '';
            panel.style.transform = '';
            arkalar.forEach(function (a) { a.style.transition = ''; a.style.transform = ''; });
            golge.hidden = true;
            golge.style.transition = '';
            golge.style.opacity = '';
            hazirla();
        }

        global.JBSiparisKaydir = {
            suruyor: function () { return !!(d && d.yon === 'x'); },
            sifirla: function () { if (!d || !d.bitiyor) sifirla(); },
            /* Sipariş açılıyor. Önceki dönüş sürüyorsa yarıda kesilir: yoksa
               dönüşün sonu yeni açılan siparişi de kapatıyordu. */
            aciliyor: function () {
                if (d) sifirla();
                clearTimeout(hazirSaati);
                hazirSaati = setTimeout(hazirla, 450);
            },
            /* Düğmeyle kapanış: kaydırmanın son yarısını baştan sona oynat.
               Zaten kapanıyorsa ikinci çağrı yok sayılıyor (Esc'ye iki kez
               basmak animasyonu yarıda kesmesin). Parmaktan bırakılmış panel
               yerine otururken geri gelirse bulunduğu yerden kapanır: Android'in
               geri hareketi önce dokunuşu iptal ediyor, sonra geri basıyor. */
            kapat: function (bitince) {
                if (d && d.bitiyor && d.kapaniyor) return;
                var w = panel.getBoundingClientRect().width || window.innerWidth;
                var x0 = d && d.yon === 'x' ? Math.max(0, sonX) : 0;
                d = { bitiyor: true, kapaniyor: true, yon: 'x', dx: 0, w: w, iz: [] };
                golge.hidden = false;
                panel.classList.add('sip-detay--suruk');
                stilYaz(x0, w);
                sur(x0, 0, true, function () {
                    /* Panel ekran dışındayken aynı karede kapanıyor ve
                       stiller siliniyor: bir an geri görünme olmuyor. */
                    bitince();
                    sifirla();
                });
            }
        };

        function cerceve() {
            kare = 0;
            if (d && d.yon === 'x' && !d.bitiyor) stilYaz(Math.max(0, d.dx), d.w);
        }

        panel.addEventListener('touchstart', function (e) {
            if (d && d.bitiyor) return;
            d = null;
            if (!durum.secili || e.touches.length !== 1 || azaltilmisHareket()) return;
            if (e.target.closest('input, textarea, select, [data-yatay]')) return;
            var t = e.touches[0];
            d = { x0: t.clientX, y0: t.clientY, dx: 0, yon: null, bitiyor: false, kenar: t.clientX < 32,
                  w: panel.getBoundingClientRect().width || window.innerWidth,
                  iz: [{ t: e.timeStamp, x: t.clientX }] };
        }, { passive: true });

        panel.addEventListener('touchmove', function (e) {
            if (!d || d.bitiyor) return;
            if (e.touches.length !== 1) { if (d.yon === 'x') geriBirak(false); else d = null; return; }
            var t = e.touches[0];
            var dx = t.clientX - d.x0;
            var dy = t.clientY - d.y0;
            if (d.yon === null) {
                // iPhone'un "kenardan geri" hareketi bizimkiyle birlikte başlamasın
                if (d.kenar && dx > Math.abs(dy) && e.cancelable) e.preventDefault();
                if (Math.abs(dx) + Math.abs(dy) < 10) return;
                if (dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                    d.yon = 'x';
                    /* Yalnız eşik payı düşülüyor. Telefon meşgulken ilk hareket tek
                       büyük adım olarak geliyor; hepsi silinince çekiş boşa gidiyordu. */
                    d.x0 += 10;
                    golge.hidden = false;
                    panel.classList.add('sip-detay--suruk');
                } else {
                    d = null;                   // dikey: sayfa normal kayar
                    return;
                }
            }
            if (e.cancelable) e.preventDefault();
            d.dx = t.clientX - d.x0;
            d.iz.push({ t: e.timeStamp, x: t.clientX });
            if (d.iz.length > 8) d.iz.shift();
            if (!kare) kare = requestAnimationFrame(cerceve);
        }, { passive: false });

        function hiz() {
            if (!d || d.iz.length < 2) return 0;
            var son = d.iz[d.iz.length - 1];
            var ilk = d.iz[0];
            for (var i = d.iz.length - 2; i >= 0; i--) {
                if (son.t - d.iz[i].t > 100) break;
                ilk = d.iz[i];
            }
            var sure = son.t - ilk.t;
            return sure > 0 ? (son.x - ilk.x) / sure : 0;
        }

        function geriBirak(iptal) {
            if (!d) return;
            if (d.yon !== 'x') { d = null; return; }
            if (kare) { cancelAnimationFrame(kare); kare = 0; }
            var v = iptal ? 0 : hiz();
            var x = Math.max(0, d.dx);
            var kapat = !iptal && (x > d.w * 0.33 || (v > 0.45 && x > 24));
            d.bitiyor = true;
            d.kapaniyor = kapat;
            if (kapat) hayaletBitis = Date.now() + 650;
            sur(x, kapat ? Math.max(0, v) : Math.min(0, v), kapat, function () {
                if (kapat) {
                    /* Panel ekran dışındayken aynı karede kapanıyor ve stiller
                       siliniyor; CSS'in kapanış konumu da ekran dışı, bir an
                       geri görünme olmuyor. */
                    detayiKapat(true);
                }
                sifirla();
            });
        }

        panel.addEventListener('touchend', function () { geriBirak(false); }, { passive: true });
        panel.addEventListener('touchcancel', function () { geriBirak(true); }, { passive: true });
        window.addEventListener('blur', function () { if (d && !d.bitiyor) geriBirak(true); });

        /* Hayalet tık: parmak kalkınca tarayıcı bir tık daha üretebiliyor
           ve alttaki kartı açabiliyordu. Kapanıştan hemen sonraki tık yutuluyor.
           Ekrana yeniden dokunulduysa o tık gerçektir: yutulunca sayfa donmuş
           gibi oluyor, sıradaki siparişe iki kez basmak gerekiyordu. */
        document.addEventListener('touchstart', function () {
            if (hayaletBitis && d === null) hayaletBitis = 0;
        }, { capture: true, passive: true });
        document.addEventListener('click', function (e) {
            if (hayaletBitis && Date.now() < hayaletBitis) {
                e.stopPropagation();
                e.preventDefault();
                hayaletBitis = 0;
            }
        }, true);
    }

    function baglan() {
        /* İki şerit de aynı kapsayıcının altında; tek dinleyici kartı
           bulup açıyor. */
        el('siparisAkis').addEventListener('click', function (e) {
            var kart = e.target.closest('.sip-kart');
            if (kart) { siparisAc(kart.getAttribute('data-siparis')); return; }

            var baslik = e.target.closest('.sip-serit__ust');
            if (baslik) siraDegistir(baslik);
        });

        /* Yenile: çekim sürdükçe ikon döner, bitince durur (en az bir tur,
           yoksa hızlı yanıtta göz hareketi yakalayamıyor). */
        el('topluPaketle').addEventListener('click', topluPaketle);

        el('paketliGizle').addEventListener('click', function () {
            durum.paketliGizli = !durum.paketliGizli;
            el('paketliGizle').setAttribute('aria-pressed', durum.paketliGizli ? 'true' : 'false');
            ayarYaz({ paketliGizli: durum.paketliGizli });
            ciz();
        });

        el('siparisYenile').addEventListener('click', function () {
            var d = el('siparisYenile');
            if (d.classList.contains('donuyor')) return;
            d.classList.add('donuyor');
            d.setAttribute('aria-busy', 'true');
            var bas = Date.now();
            sonTamCekim = 0;
            tazele(true).then(function () {
                setTimeout(function () {
                    d.classList.remove('donuyor');
                    d.removeAttribute('aria-busy');
                }, Math.max(0, 600 - (Date.now() - bas)));
            });
        });

        /* Doğrudan `detayiKapat` bağlanamaz: dinleyici event nesnesini
           ilk argüman olarak geçiriyor ve o da `animasyonAtla` sayılıp
           kapanış animasyonunu iptal ediyordu. */
        el('detayGeri').addEventListener('click', function () { detayiKapat(); });

        kaydirarakGeriKur();

        /* Kişi fotoğrafı yalnız sipariş detayında büyüyor. Ana ekrandaki
           kartın her yeri siparişi açıyor; kişiye dokunmak da öyle. */
        el('detayKisiler').addEventListener('click', function (e) {
            var kf = e.target.closest('[data-kisi-foto]');
            if (kf) kisiFotoAc(kf);
        });

        el('detayGovde').addEventListener('click', function (e) {
            if (!durum.secili) return;
            var urunBul = function (n) {
                return (durum.secili.urunler || []).filter(function (x) { return x.sira === n; })[0];
            };

            var img = e.target.closest('[data-buyut]');
            if (img) { var u1 = urunBul(Number(img.getAttribute('data-buyut'))); if (u1) gorseliBuyut(u1); return; }

            var ad = e.target.closest('[data-barkod]');
            if (ad) { var u2 = urunBul(Number(ad.getAttribute('data-barkod'))); if (u2) kodlariAc(u2); return; }

            /* İşaretleme tik düğmesinden ve hemen yanındaki adet kutusundan.
               Ada dokunmak barkodu açıyor; depocu barkoda bakarken ürünü
               yanlışlıkla alınmış işaretlemesin. */
            var al = e.target.closest('[data-isaretle]');
            if (!al) {
                var adet = e.target.closest('.sip-adet');
                var satir = adet && adet.closest('.sip-urun[data-sira]');
                if (!satir) return;
                al = satir.querySelector('[data-isaretle]');
                if (!al) return;
            }
            var u3 = urunBul(Number(al.getAttribute('data-isaretle')));
            if (u3) urunIsaretle(durum.secili, u3, !u3.alindi);
        });

        document.querySelectorAll('#detayGorunum button').forEach(function (b) {
            b.addEventListener('click', function () {
                durum.detayGorunum = b.getAttribute('data-detay-gorunum');
                ayarYaz({ detayGorunum: durum.detayGorunum });
                ciz();
            });
        });

        el('detayPaket').addEventListener('click', function () { paketDegistir(durum.secili); });
        el('detayBilgiAc').addEventListener('click', bilgiAc);
        el('detayBarkodlarAc').addEventListener('click', tumBarkodlarAc);
        el('bilgiKapat').addEventListener('click', function () { katKapat('siparisBilgi'); });
        el('tbKapat').addEventListener('click', function () { katKapat('siparisTumBarkod'); });
        el('siparisBilgi').addEventListener('click', function (e) {
            if (e.target === el('siparisBilgi')) { katKapat('siparisBilgi'); return; }
            var k = e.target.closest('[data-bilgi-kopya]');
            if (k) kopyala(k.getAttribute('data-bilgi-kopya'), 'Kopyalandı');
        });
        el('siparisTumBarkod').addEventListener('click', function (e) {
            if (e.target === el('siparisTumBarkod')) { katKapat('siparisTumBarkod'); return; }
            var ok = e.target.closest('[data-tb-ok]');
            if (ok) { tbBarkodKaydir(ok.closest('.sip-tb__urun'), Number(ok.getAttribute('data-tb-ok'))); return; }
            var foto = e.target.closest('[data-tb-foto]');
            if (foto && durum.secili) {
                var fu = (durum.secili.urunler || [])[Number(foto.getAttribute('data-tb-foto'))];
                if (fu) gorseliBuyut(fu);
            }
        });

        el('detayBitir').addEventListener('click', function () {
            var s = durum.secili;
            if (!s) return;
            var hal = el('detayBitir').getAttribute('data-hal');
            if (hal === 'bitti') { detayiKapat(); return; }
            var kapat = function () {
                if (!durum.secili || durum.secili.id !== s.id) return;
                clearTimeout(_durumSaatleri.get(s.id));
                _durumSaatleri.delete(s.id);
                siparisDurumu(s, 'toplandi', true);
                bildir((s.banko ? 'Banko ' + s.banko : 'Sipariş') + ' toplandı');
                setTimeout(function () { if (durum.secili && durum.secili.id === s.id) detayiKapat(); }, 260);
            };
            if (hal === 'tam') { kapat(); return; }
            var urunler = s.urunler || [];
            var eksik = toplamAdet(urunler) - alinanAdet(urunler);
            var soru = eksik + ' parça henüz alınmadı. Sipariş yine de toplandı sayılsın mı?';
            if (global.JBDiyalog && global.JBDiyalog.onay) {
                global.JBDiyalog.onay(soru, { baslik: 'Siparişi bitir', onayYazi: 'Evet, bitir', vazgecYazi: 'Vazgeç' })
                    .then(function (evet) { if (evet) kapat(); });
            } else if (window.confirm(soru)) {
                kapat();
            }
        });

        // ---- Katmanlar ----
        el('kodKapat').addEventListener('click', function () { katKapat('siparisKodlar'); });
        el('kodGorselDugme').addEventListener('click', function () { gorseliBuyut(durum.kodUrun); });
        el('siparisKodlar').addEventListener('click', function (e) {
            if (e.target === el('siparisKodlar')) { katKapat('siparisKodlar'); return; }
            var sec = e.target.closest('[data-kod-sec]');
            if (sec) { kodSec(Number(sec.getAttribute('data-kod-sec'))); return; }
            var k = e.target.closest('[data-kopyala]');
            if (k && k.getAttribute('data-kopyala')) {
                kopyala(k.getAttribute('data-kopyala'));
                if (k.id === 'kodKopya') {
                    k.classList.add('is-tamam');
                    k.querySelector('span').textContent = 'Kopyalandı';
                    clearTimeout(k._saat);
                    k._saat = setTimeout(function () {
                        k.classList.remove('is-tamam');
                        k.querySelector('span').textContent = 'Kopyala';
                    }, 1400);
                }
            }
        });
        el('kodListe').addEventListener('keydown', function (e) {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            var yeni = (durum.kodSecili || 0) + (e.key === 'ArrowDown' ? 1 : -1);
            kodSec(yeni);
            var b = el('kodListe').querySelector('[data-kod-sec="' + durum.kodSecili + '"]');
            if (b) b.focus();
        });

        el('kapananlarAc').addEventListener('click', kapananlariAc);
        el('kapananKapat').addEventListener('click', function () { katKapat('siparisKapananlar'); });
        el('siparisKapananlar').addEventListener('click', function (e) {
            if (e.target === el('siparisKapananlar')) { katKapat('siparisKapananlar'); return; }
            var ac = e.target.closest('[data-kapanan-ac]');
            if (ac) {
                /* Pencere kapanıp detay açılıyor. Geri gidip yeni kayıt
                   yazmak yerine pencerenin geçmiş kaydı detaya devrediliyor:
                   ikisi aynı anda yapılınca tarayıcı yanlış kaydı geri
                   alabiliyordu. */
                var i = katmanlar.lastIndexOf('siparisKapananlar');
                katGizle('siparisKapananlar');
                if (i !== -1 && i === katmanlar.length - 1 && katmanlar.indexOf('detay') === -1) {
                    katmanlar[i] = 'detay';
                    try { gecmis.replaceState({ jbKatman: 'detay', derinlik: katmanlar.length }, ''); } catch (err) { /* sessiz */ }
                } else {
                    katmanKapandi('siparisKapananlar');
                }
                siparisAc(ac.getAttribute('data-kapanan-ac'));
                return;
            }
            var geri = e.target.closest('[data-kapanan-geri]');
            if (geri) kapananiGeriAc(geri.getAttribute('data-kapanan-geri'));
        });

        el('siparisAyarAc').addEventListener('click', ayarAc);

        el('odakModu').addEventListener('click', function () {
            durum.odak = !durum.odak;
            ayarYaz({ odak: durum.odak });
            odakDugmesiniYaz();
            bildir(durum.odak ? 'Odak açık: siparişler ürünlerden başlayacak' : 'Odak kapalı');
        });

        // ---- Ayar sekmeleri ----
        el('ayarSekmeler').addEventListener('click', function (e) {
            var b = e.target.closest('[data-ayar-sekme]');
            if (b) ayarSekmesiGoster(b.getAttribute('data-ayar-sekme'));
        });
        el('ayarSekmeler').addEventListener('keydown', function (e) {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            e.preventDefault();
            var i = AYAR_SEKMELERI.indexOf(_aktifAyarSekmesi) + (e.key === 'ArrowRight' ? 1 : -1);
            var ad = AYAR_SEKMELERI[(i + AYAR_SEKMELERI.length) % AYAR_SEKMELERI.length];
            ayarSekmesiGoster(ad);
            var b = el('ayarSekmeler').querySelector('[data-ayar-sekme="' + ad + '"]');
            if (b) b.focus();
        });
        el('ayarSeritSira').addEventListener('change', function (e) {
            var sec = e.target.closest('[data-serit-sira]');
            if (sec) seritSirasiAyarla(sec.getAttribute('data-serit-sira'), sec.value);
        });
        el('ayarSeritSifirla').addEventListener('click', function () {
            durum.seritSira = Object.assign({}, SERIT_VARSAYILAN);
            ayarYaz({ seritSira: durum.seritSira });
            durum.kartImzasi = { hazirlaniyor: '', hazir: '', yolda: '' };
            ['hazirlaniyor', 'hazir', 'yolda'].forEach(siraBaslikGuncelle);
            ciz();
            seritSiraCiz();
        });
        el('ayarEfektMod').addEventListener('change', function (e) {
            if (e.target.name === 'efektMod') efektYaz({ mod: e.target.value });
        });
        el('ayarEfektGuc').addEventListener('input', function (e) {
            durum.efekt.guc = Number(e.target.value) || 0;
            el('ayarEfektGucDeger').textContent = durum.efekt.guc;
        });
        el('ayarEfektGuc').addEventListener('change', function (e) {
            efektYaz({ guc: Number(e.target.value) || 0 });
            efektDene();
        });
        el('ayarRenkliAdet').addEventListener('change', function (e) {
            durum.renkliAdet = !!e.target.checked;
            ayarYaz({ renkliAdet: durum.renkliAdet });
            adetGorunumUygula();
        });
        el('ayarTitresim').addEventListener('change', function (e) {
            efektYaz({ titresim: !!e.target.checked });
        });
        el('ayarEfektDene').addEventListener('click', efektDene);
        el('ayarKapat').addEventListener('click', function () { katKapat('siparisAyar'); });
        el('siparisAyar').addEventListener('click', function (e) {
            if (e.target === el('siparisAyar')) katKapat('siparisAyar');
        });

        /* Renk girdisi sürüklenirken anında uygulanıyor; "input" olayı
           "change"den daha erken ve daha sık geliyor. Kelime kutuları ise
           "change"de kaydediyor: her tuşta yeniden sıralamak yazarken
           rahatsız ederdi. */
        el('ayarKategoriler').addEventListener('input', function (e) {
            var t = e.target.closest('[data-kategori-renk]');
            if (!t) return;
            var k = kategoriBul(t.getAttribute('data-kategori-renk'));
            if (!k) return;
            k.renk = t.value;
            kategorileriDegisti();
        });
        el('ayarKategoriler').addEventListener('change', function (e) {
            var dahilEl = e.target.closest('[data-kategori-dahil]');
            if (dahilEl) {
                var k1 = kategoriBul(dahilEl.getAttribute('data-kategori-dahil'));
                if (k1) { k1.dahil = kelimeleriOku(dahilEl.value); kategorileriDegisti(); }
                return;
            }
            var haricEl = e.target.closest('[data-kategori-haric]');
            if (haricEl) {
                var k2 = kategoriBul(haricEl.getAttribute('data-kategori-haric'));
                if (k2) { k2.haric = kelimeleriOku(haricEl.value); kategorileriDegisti(); }
                return;
            }
            var adEl = e.target.closest('[data-kategori-ad]');
            if (adEl) {
                var k3 = kategoriBul(adEl.getAttribute('data-kategori-ad'));
                if (!k3) return;
                var yeniAd = adEl.value.trim();
                if (!yeniAd) { adEl.value = k3.etiket; return; }
                k3.etiket = yeniAd;
                kategorileriDegisti();
            }
        });
        el('ayarKategoriler').addEventListener('click', function (e) {
            var sil = e.target.closest('[data-kategori-sil]');
            if (sil) { kategoriSil(sil.getAttribute('data-kategori-sil')); return; }

            var ekle = e.target.closest('[data-urun-ekle]');
            if (ekle) {
                urunEkle(ekle.getAttribute('data-urun-ekle'), ekle.getAttribute('data-urun-ad'));
                return;
            }
            var cikar = e.target.closest('[data-urun-cikar]');
            if (cikar) urunCikar(cikar.getAttribute('data-urun-cikar'), cikar.getAttribute('data-urun-ad'));
        });

        /* Arama her tuşta değil, kısa bir duraklamadan sonra çalışıyor;
           9.000 ürünü her harfte taramanın anlamı yok. */
        var aramaSaati = null;
        el('ayarKategoriler').addEventListener('input', function (e) {
            var kutu = e.target.closest('[data-urun-ara]');
            if (!kutu) return;
            clearTimeout(aramaSaati);
            var kume = kutu.getAttribute('data-urun-ara');
            var sorgu = kutu.value;
            aramaSaati = setTimeout(function () { onerileriCiz(kume, sorgu); }, 120);
        });
        el('kategoriEkle').addEventListener('click', kategoriEkle);

        el('ayarYukSira').addEventListener('click', function (e) {
            var d = e.target.closest('[data-tasi]');
            if (!d) return;
            var yon = Number(d.getAttribute('data-tasi'));
            var k = d.getAttribute('data-yuk');
            var dizi = durum.yukSirasi.slice();
            var i = dizi.indexOf(k);
            var j = i + yon;
            if (i < 0 || j < 0 || j >= dizi.length) return;
            dizi[i] = dizi[j];
            dizi[j] = k;
            durum.yukSirasi = dizi;
            ayarYaz({ yukSirasi: dizi });
            yukSirasiCiz();
            /* Yalnız "Kolay önce" seçili şeritler etkileniyor ama kart
               imzasını sıfırlamak en ucuzu; liste zaten elde. */
            durum.kartImzasi = { hazirlaniyor: '', hazir: '', yolda: '' };
            ciz();
        });

        el('ayarSira').addEventListener('click', function (e) {
            var d = e.target.closest('[data-tasi]');
            if (!d) return;
            var yon = Number(d.getAttribute('data-tasi'));
            var k = d.getAttribute('data-bant');
            var dizi = durum.bantSirasi.slice();
            var i = dizi.indexOf(k);
            var j = i + yon;
            if (i < 0 || j < 0 || j >= dizi.length) return;
            dizi[i] = dizi[j];
            dizi[j] = k;
            durum.bantSirasi = dizi;
            ayarYaz({ bantSirasi: dizi });
            siraCiz();
            durum.detayImzasi = '';
            tazele(true);
        });

        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape') return;
            // Üstteki katman önce kapanmalı; Esc bir seferde ikisini kapatmasın.
            if (!el('siparisKodlar').hidden) { katKapat('siparisKodlar'); return; }
            if (!el('siparisTumBarkod').hidden) { katKapat('siparisTumBarkod'); return; }
            if (!el('siparisBilgi').hidden) { katKapat('siparisBilgi'); return; }
            if (!el('siparisAyar').hidden) { katKapat('siparisAyar'); return; }
            if (!el('siparisKapananlar').hidden) { katKapat('siparisKapananlar'); return; }
            if (durum.secili) detayiKapat();
        });

        /* Sekme öne gelince hemen bir kez tazele; depocu telefonu cebinden
           çıkardığında eski listeye bakmasın. Arka planda yoklama durur,
           pil ve veri harcamaz. */
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible') {
                durumuOnar();
                sonTamCekim = 0;
                dongu();
            } else {
                clearTimeout(donguSaati);
                if (global.JBSiparisKaydir) global.JBSiparisKaydir.sifirla();
            }
        });
        window.addEventListener('pageshow', function () { durumuOnar(); dongu(); });
        window.addEventListener('online', function () { sonTamCekim = 0; dongu(); });
    }

    /* CANLI KANAL
       Sunucu bir sipariş ya da ürün satırı değiştiği an haber veriyor
       (js/jb-db.js `canli`, vps-api/canli.js). Haber gelince yoklamayı
       beklemeden tazeleniyor: başka telefondaki tik, yeni sipariş, kurye
       değişikliği bir ağ gidiş-dönüşünde ekranda. Kanal açıkken yoklama
       yalnız güvenlik ağı olarak seyrek dönüyor. */
    var _canliBirak = null;

    function canliAcik() {
        var d = db();
        return !!(d && d.canli && d.canli.saglikliMi());
    }

    function canliBagla() {
        var d = db();
        if (_canliBirak || !d || !d.canli) return;
        _canliBirak = d.canli.dinle(function (olaylar, sifirla) {
            var ilgili = sifirla || olaylar.some(function (o) {
                return o.t === 'orders' || o.t === 'order_items' || o.t === '*';
            });
            if (ilgili) tazele(false);
        });
    }

    function yoklamayiBaslat() {
        canliBagla();
        dongu();
    }

    // ==================================================================
    // Açılış
    // ==================================================================

    async function hakVarMi() {
        var p = global.premiumFeatures;
        if (!p) return false;
        try {
            if (typeof p.init === 'function' && !p.checkPremiumFeature('siparisTakibi')) await p.init();
            if (!p.checkPremiumFeature('siparisTakibi') && typeof p.loadPremiumFeatures === 'function') {
                await p.loadPremiumFeatures();
            }
        } catch (e) { /* sessiz */ }
        return !!p.checkPremiumFeature('siparisTakibi');
    }

    /* Üç bölümden yalnız biri açık kalmalı. */
    function bolumGoster(id) {
        ['siparisGiris', 'siparisYetkiYok', 'siparisIcerik'].forEach(function (x) {
            var e = el(x);
            if (e) e.hidden = (x !== id);
        });
    }

    /* SON GÖRÜNÜM
       Başka sayfaya gidip dönünce liste sunucuyu beklemeden, bırakıldığı
       hâliyle çiziliyor; güncel liste aynı anda isteniyor ve gelince yerine
       geçiyor. Yalnız bu sekmede (sessionStorage) ve 5 dakika geçerli; oturum
       kapanınca silinir. Otomatik Terminal bu bilgisayarda açıksa kullanılmaz:
       terminal yalnız sunucudan yeni gelmiş listeyle çalışmalı. */
    var SON_GORUNUM = 'jb_sip_son';
    var SON_GORUNUM_MS = 5 * 60 * 1000;

    function sonGorunumYaz() {
        try {
            var o = oturum();
            if (!o || !o.username) { sessionStorage.removeItem(SON_GORUNUM); return; }
            if (durum.yukleniyor || !durum.sonYenileme) return;
            sessionStorage.setItem(SON_GORUNUM, JSON.stringify({ k: o.username, z: durum.sonYenileme, s: durum.siparisler }));
        } catch (e) { /* yer yoksa eski kopya yanıltmasın */
            try { sessionStorage.removeItem(SON_GORUNUM); } catch (e2) { /* yoksay */ }
        }
    }

    function sonGorunumKur(kullanici) {
        try {
            if (JSON.parse(localStorage.getItem('jb_terminal_oto') || '{}').acik) return;
            var v = JSON.parse(sessionStorage.getItem(SON_GORUNUM) || 'null');
            if (!v || v.k !== kullanici || !Array.isArray(v.s) || !(Date.now() - v.z < SON_GORUNUM_MS)) return;
            durum.siparisler = v.s;
            durum.sonYenileme = v.z;
            durum.yukleniyor = false;
        } catch (e) { /* bozuk kopya: normal açılış */ }
    }

    async function basla() {
        var o = oturum();
        if (!o || !o.username) { bolumGoster('siparisGiris'); return; }
        if (!(await hakVarMi())) { bolumGoster('siparisYetkiYok'); return; }

        var ayar = ayarOku();
        if (['liste', 'ikili', 'uclu', 'dortlu'].indexOf(ayar.detayGorunum) !== -1) durum.detayGorunum = ayar.detayGorunum;
        durum.odak = ayar.odak === true;
        durum.renkliAdet = ayar.renkliAdet !== false;
        if (ayar.paketliGizli === true && global.JBYeniGorunum && global.JBYeniGorunum.acik) {
            durum.paketliGizli = true;
            el('paketliGizle').setAttribute('aria-pressed', 'true');
        }
        adetGorunumUygula();
        odakDugmesiniYaz();
        durum.seritSira = Object.assign({}, SERIT_VARSAYILAN);
        if (ayar.seritSira && typeof ayar.seritSira === 'object') {
            Object.keys(SERIT_VARSAYILAN).forEach(function (b) {
                if (siraSecenegiVarMi(ayar.seritSira[b])) durum.seritSira[b] = ayar.seritSira[b];
            });
        }
        if (ayar.efekt && typeof ayar.efekt === 'object') {
            var ef = ayar.efekt;
            if (['tam', 'sayi', 'kapali'].indexOf(ef.mod) !== -1) durum.efekt.mod = ef.mod;
            if (isFinite(Number(ef.guc))) durum.efekt.guc = Math.max(0, Math.min(100, Math.round(Number(ef.guc))));
            if (typeof ef.titresim === 'boolean') durum.efekt.titresim = ef.titresim;
        }

        var vars = (global.JBSiparisSirala && global.JBSiparisSirala.VARSAYILAN_SIRA) || ['firin', 'dondurma', 'orta', 'su'];
        durum.bantSirasi = Array.isArray(ayar.bantSirasi) && ayar.bantSirasi.length
            ? ayar.bantSirasi.slice()
            : vars.slice();
        durum.kategoriler = kategorileriYukle(ayar);
        bantSirasiOnar();
        /* Varsayılan yük sırası: su en hafif, dondurma en ağır. Depocunun
           anlattığı akış bu. */
        durum.yukSirasi = Array.isArray(ayar.yukSirasi) && ayar.yukSirasi.length
            ? ayar.yukSirasi.slice()
            : ['su', 'firin', 'dondurma'];
        yukSirasiOnar();
        /* Rozetlerin içeriği JS'ten geliyor; açılışta bir kez doldurulmazsa
           kullanıcı boş bir hap görüyor. Eskiden HTML'de emoji yazılıydı,
           bu adım gerekmiyordu. */
        ['hazirlaniyor', 'hazir', 'yolda'].forEach(siraBaslikGuncelle);

        bolumGoster('siparisIcerik');
        baglan();
        sonGorunumKur(o.username);
        window.addEventListener('pagehide', sonGorunumYaz);
        ciz();
        tazele(true).then(yoklamayiBaslat);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', basla);
    } else {
        basla();
    }

    /** Kesin bağlanamayan satırın olabilecek barkodları (Otomatik Terminal sırayla dener). */
    function barkodAdaylari(u) {
        katalogHazirla();
        var E = global.JBUrunEslestir;
        var l = barkodBul(u).barkodlar.slice(0, 2);
        if (E && E.adaylar && eslestirDizin) {
            E.adaylar({ ad: u.ad, gorsel: u.gorsel }, eslestirDizin).forEach(function (p) {
                var k = katalogBarkodlari(p)[0];
                if (k && l.indexOf(k) === -1) l.push(k);
            });
        }
        return l;
    }

    /* Otomatik Terminal (js/terminal-oto.js) aynı barkodu ve adedi kullanır:
       telefonda görünen barkod terminale okutulan barkodla aynı kalsın */
    global.JBSiparisler = {
        tazele: tazele,
        durum: durum,
        barkod: barkodBul,
        adaylar: barkodAdaylari,
        bant: bandaGore,
        adet: urunAdet,
        baslik: urunBasligi
    };
})(window);
