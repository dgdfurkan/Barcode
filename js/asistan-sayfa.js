/**
 * Jet Barkod Asistan sayfası (/asistan/)
 * ============================================================================
 *
 * 1. Otomatik güncelleme: Asistan klasörünü bağlar, durumu gösterir, elle
 *    güncellemeyi başlatır (js/asistan-guncelle.js).
 * 2. Hızlı Bul etiketleri: etiket tanımı (ürün + alt kategori − çıkarılan),
 *    depo listesi ve dizin (js/hb-etiket.js, ortak çekirdek
 *    jet-barkod-asistan/ortak/etiket-dizin.js).
 * ============================================================================
 */
(function (global) {
    'use strict';

    var HAKLAR = ['jetBarkodAsistan'];
    var ZIP = '../eklentiler/Jet%20Barkod%20-%20Asistan.zip';
    var RENKLER = ['#2563eb', '#d97706', '#7c3aed', '#0891b2', '#0e9f6e', '#d92d20', '#db2777', '#475569'];
    var ESKI_VARSAYILAN = [
        { name: 'Su', includes: ['erikli doğal kaynak suyu', 'hayat su', 'kuzeyden doğal mineralli su', 'damla su'], excludes: ['kuzeyden cam', 'erikli cam'], color: '#2563eb' },
        { name: 'Fırın', includes: ['ekmek', 'la lorraine'], excludes: ['uno', 'untad'], color: '#d97706' },
        { name: 'Dondurma', includes: ['cornetto', 'golf', 'algida', 'carte', 'magnum', 'dondurma', 'mochiko'], excludes: [], color: '#7c3aed' },
        { name: 'Donuk', includes: ['superfresh', 'donuk', 'dondurulmuş'], excludes: [], color: '#0891b2' }
    ];
    var SAYFA_BOY = 100;      // listelerde bir seferde gösterilen satır; fazlası "Devamını Göster" ile
    var TOPLU_SINIR = 300;    // "Tümünü Ekle" en çok bu kadar sonuçta

    var SVG = {
        yenile: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10a6 6 0 1 1-1.8-4.3"/><path d="M16 3.8v3.6h-3.6"/></svg>',
        klasor: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.5l2 2H16a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5z"/></svg>',
        tamam: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10.5 3 3 7-7"/></svg>',
        uyari: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3.5 2.5 16.5h15z"/><path d="M10 8.5v3.5M10 14.2v.1"/></svg>',
        kilit: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 9V7a3.5 3.5 0 0 1 7 0v2M5 9h10v7.5H5z"/></svg>',
        arti: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.5v11M4.5 10h11"/></svg>',
        carpi: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9M14.5 5.5l-9 9"/></svg>',
        ara: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5"/><path d="m13 13 3.5 3.5"/></svg>',
        ok: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg>',
        etiket: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3.5h6.5l7.5 7.5-6 6-7.5-7.5z"/><circle cx="7" cy="7.5" r="1.2"/></svg>',
        kutu: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 6.5 10 3l6.5 3.5v7L10 17l-6.5-3.5z"/><path d="M3.5 6.5 10 10l6.5-3.5M10 10v7"/></svg>',
        indir: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3.5v9M6 9l4 4 4-4M4 16.5h12"/></svg>'
    };

    var d = {
        kullanici: null,
        asistan: { kurulu: false, surum: null },
        asistanBekle: true,
        gun: { okundu: false, destek: false, bagli: false, izin: '', klasor: '', klasorSurum: '', son: null, calisiyor: false, ilerleme: '', sonuc: null },
        tanim: null,
        taslak: { etiketler: [] },
        kirli: false,
        tanimHata: null,
        secili: null,
        liste: null,
        listeDurum: 'okunuyor',   // okunuyor | yok | hazir | aliniyor | hata
        listeHata: '',
        ilerleme: null,
        dizinSon: null,
        kayitDurum: '',
        kaydediliyor: false,
        altAcik: false,
        altAra: '',
        urunAra: '',
        uyeAra: '',
        haricAcik: false,
        sonuclar: [],
        urunGoster: 100,
        uyeGoster: 100,
        panelAcik: false,
        aktif: -1
    };
    var urunHar = new Map();     // id → ürün
    var altDizini = {};          // alt kategori → [id]
    var altlar = [];             // [{id, ad, ust, n}]
    var D = global.JBEtiketDizin;

    function el(id) { return document.getElementById(id); }
    function kacis(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function sayi(n) { return Number(n || 0).toLocaleString('tr-TR'); }
    function bildir(metin, tur) { if (global.JBDiyalog && global.JBDiyalog.bildir) global.JBDiyalog.bildir(metin, tur || 'bilgi', 5200); }
    function goreli(t) {
        var fark = Math.max(0, Date.now() - t);
        var dk = Math.round(fark / 60000);
        if (dk < 1) return 'az önce';
        if (dk < 60) return dk + ' dk önce';
        var sa = Math.round(dk / 60);
        if (sa < 24) return sa + ' sa önce';
        var gun = Math.round(sa / 24);
        return gun === 1 ? 'dün' : gun + ' gün önce';
    }
    function kopya(o) { return JSON.parse(JSON.stringify(o)); }
    function yeniKimlik() {
        var a = new Uint8Array(6);
        global.crypto.getRandomValues(a);
        return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    }

    function bolum(id) {
        ['asGiris', 'asYetkiYok', 'asIcerik'].forEach(function (x) { el(x).hidden = x !== id; });
    }

    /* =============================================================== güncelleme */

    var G = global.JBAsistanGuncelle;

    async function gunOku() {
        var gn = d.gun;
        gn.destek = !!(G && G.destekVar());
        if (gn.destek) {
            var s = await G.durum();
            gn.bagli = s.bagli; gn.izin = s.izin; gn.klasor = s.klasor; gn.klasorSurum = s.klasorSurum;
        }
        if (!gn.son && G) {
            try { gn.son = await G.sonSurum(); } catch (e) { gn.son = null; }
        }
        gn.okundu = true;
        gunCiz();
    }

    function gunCiz() {
        var gn = d.gun;
        var serit = el('asSerit');
        var baslik = '', alt = '', eylem = '', durum = '';
        var calisan = d.asistan.kurulu ? d.asistan.surum : '';
        var son = gn.son ? gn.son.surum : '';
        var adimlar = false;

        if (!gn.okundu || (d.asistanBekle && !d.asistan.kurulu)) {
            baslik = 'Asistan durumu okunuyor';
            alt = '&nbsp;';
            durum = 'is-calisiyor';
        } else if (gn.calisiyor) {
            baslik = 'Asistan güncelleniyor';
            alt = kacis(gn.ilerleme || 'Hazırlanıyor');
            durum = 'is-calisiyor';
        } else if (!gn.destek) {
            baslik = 'Bu tarayıcıda otomatik güncelleme yok';
            alt = 'Klasöre yazma yalnız bilgisayardaki Google Chrome\'da çalışıyor. Bu sayfayı orada aç.';
        } else if (gn.sonuc && gn.sonuc.durum === 'hata') {
            baslik = 'Asistan güncellenemedi';
            alt = kacis(gn.sonuc.metin || 'Birazdan yeniden dene.');
            eylem = dugme('guncelle', 'Yeniden Dene', 'ana', SVG.yenile);
            durum = 'is-hata';
        } else if (gn.sonuc && gn.sonuc.durum === 'yazildi' && gn.sonuc.yanlisKlasor) {
            baslik = 'Asistan başka klasörden çalışıyor';
            alt = 'Yeni sürüm seçilen klasöre yazıldı ama Chrome Asistan\'ı başka bir klasörden yüklüyor. <code>chrome://extensions</code> sayfasındaki <em>Şuradan yüklendi</em> klasörünü seç.';
            eylem = dugme('sec', 'Klasörü Değiştir', 'ana', SVG.klasor);
            durum = 'is-hata';
            adimlar = true;
        } else if (!gn.bagli) {
            baslik = d.asistan.kurulu ? 'Asistan klasörü seçilmedi' : 'Asistan bu tarayıcıda görünmüyor';
            alt = d.asistan.kurulu
                ? 'Klasörü bir kez seç; yeni sürüm çıkınca Jet Barkod açıkken kendiliğinden yüklenir. Ayarlar silinmez.'
                : 'Asistan kurulu değilse ZIP\'i indir, bir klasöre aç ve Chrome\'a yükle. Sonra o klasörü burada seç.';
            eylem = (d.asistan.kurulu ? '' : '<a class="as-dugme" href="' + ZIP + '" download>' + SVG.indir + '<span>ZIP\'i İndir</span></a>') +
                dugme('sec', 'Klasörü Seç', 'ana', SVG.klasor);
            adimlar = true;
        } else if (gn.izin !== 'granted') {
            baslik = gn.izin === 'denied' ? 'Klasöre yazma izni verilmedi' : 'Klasöre yazma izni gerekiyor';
            alt = 'Klasör: <em>' + kacis(gn.klasor) + '</em>. Chrome sorunca <em>Her ziyarette izin ver</em>\'i seç; bir daha sormaz.';
            eylem = dugme('sec', 'Klasörü Değiştir', 'sade') + dugme('izin', 'İzin Ver', 'ana', SVG.kilit);
        } else if (son && G.buyuk(son, gn.klasorSurum)) {
            baslik = 'Yeni sürüm hazır: ' + son;
            alt = 'Klasördeki sürüm ' + kacis(gn.klasorSurum || '?') + (calisan ? ', çalışan ' + kacis(calisan) : '') + '. Yalnız değişen dosyalar indirilir; ayarlar yerinde kalır.';
            eylem = dugme('guncelle', 'Şimdi Güncelle', 'ana', SVG.indir);
        } else if (calisan && gn.klasorSurum && G.buyuk(gn.klasorSurum, calisan)) {
            baslik = 'Klasör güncel, Asistan yenilenmeli';
            alt = 'Klasörde ' + kacis(gn.klasorSurum) + ' var, çalışan ' + kacis(calisan) + '. Eski Asistan kendini yenileyemez: <code>chrome://extensions</code> sayfasında Asistan\'ın yenile düğmesine bir kez bas. Sonraki sürümler kendiliğinden.';
            eylem = dugme('guncelle', 'Asistan\'ı Yenile', 'ana', SVG.yenile);
            durum = 'is-hata';
        } else {
            baslik = 'Asistan güncel' + (calisan || gn.klasorSurum ? ' · ' + (calisan || gn.klasorSurum) : '');
            alt = 'Klasör: <em>' + kacis(gn.klasor) + '</em>. Yeni sürüm çıkınca Jet Barkod\'un herhangi bir sayfası açıkken kendiliğinden yüklenir.';
            eylem = dugme('sec', 'Klasörü Değiştir', 'sade') + dugme('kontrol', 'Kontrol Et', '', SVG.yenile);
            durum = 'is-tamam';
        }

        serit.className = 'as-serit ' + durum;
        el('asGuncelleBaslik').textContent = baslik;
        el('asGuncelleAlt').innerHTML = alt;
        el('asGuncelleEylem').innerHTML = eylem;
        el('asAdimlar').hidden = !adimlar;
        var ikon = serit.querySelector('.as-serit__ikon');
        var yeniIkon = durum === 'is-tamam' ? SVG.tamam : durum === 'is-hata' ? SVG.uyari : SVG.yenile;
        if (ikon.__ikon !== yeniIkon) { ikon.innerHTML = yeniIkon; ikon.__ikon = yeniIkon; }
    }

    function dugme(eylem, metin, tur, ikon) {
        return '<button type="button" class="as-dugme' + (tur ? ' as-dugme--' + tur : '') + '" data-gun="' + eylem + '">' + (ikon || '') + '<span>' + kacis(metin) + '</span></button>';
    }

    var SEC_HATA = {
        destek: 'Bu tarayıcı klasöre yazamıyor.',
        izin: 'Klasöre yazma izni verilmedi.',
        'manifest-yok': 'Bu klasörde manifest.json yok. İçinde manifest.json olan Asistan klasörünü seç.',
        'baska-eklenti': 'Seçilen klasör Jet Barkod Asistan değil.',
        secilemedi: 'Klasör seçilemedi.'
    };

    async function gunEylem(e) {
        var gn = d.gun;
        if (e === 'sec') {
            var r = await G.klasorSec();
            if (!r.ok) {
                if (r.sebep !== 'vazgecti') bildir(SEC_HATA[r.sebep] || 'Klasör seçilemedi.', 'hata');
                return;
            }
            gn.sonuc = null;
            bildir('Asistan klasörü bağlandı (sürüm ' + r.surum + ').', 'basari');
            await gunOku();
            if (gn.son && G.buyuk(gn.son.surum, gn.klasorSurum)) await gunEylem('guncelle');
            return;
        }
        if (e === 'kontrol') {
            gn.son = null; gn.sonuc = null;
            gn.okundu = false; gunCiz();
            await gunOku();
            return;
        }
        if (e === 'izin' || e === 'guncelle') {
            gn.calisiyor = true; gn.ilerleme = ''; gn.sonuc = null;
            gunCiz();
            var s = await G.guncelle({ izinIste: true, ilerleme: function (m) { gn.ilerleme = m; gunCiz(); } });
            gn.calisiyor = false;
            gn.sonuc = s;
            if (s.durum === 'izin') bildir('Klasöre yazma izni verilmedi.', 'hata');
            else if (s.durum === 'mesgul') bildir('Başka bir sekme şu an güncelliyor. Biraz sonra yeniden dene.', 'bilgi');
            else if (s.durum === 'yazildi' && !s.yanlisKlasor) {
                bildir(s.yenilendi ? 'Asistan ' + s.surum + ' yüklendi. Ayarlar yerinde.' : 'Asistan ' + s.surum + ' klasöre yazıldı.', 'basari');
            }
            await gunOku();
        }
    }

    /* =============================================================== depo listesi */

    function listeKur(l) {
        d.liste = l;
        urunHar = new Map();
        altDizini = {};
        var har = {};
        (l && l.urunler || []).forEach(function (u) {
            u._s = D.sade(u.ad + ' ' + (u.kisa || ''));
            urunHar.set(u.id, u);
            if (u.alt) {
                (altDizini[u.alt] = altDizini[u.alt] || []).push(u.id);
                if (!har[u.alt]) har[u.alt] = { id: u.alt, ad: u.altAd || 'Adsız', ust: u.ust || 'Diğer', n: 0 };
                har[u.alt].n++;
            }
        });
        altlar = Object.keys(har).map(function (k) { return har[k]; }).sort(function (a, b) {
            return a.ust.localeCompare(b.ust, 'tr') || a.ad.localeCompare(b.ad, 'tr');
        });
    }

    async function listeOku() {
        try {
            var l = await global.JBHbEtiket.depoListesi({ yalnizEldeki: true });
            if (l) { listeKur(l); d.listeDurum = 'hazir'; }
            else d.listeDurum = 'yok';
        } catch (e) { d.listeDurum = 'yok'; }
    }

    async function listeAl() {
        if (d.listeDurum === 'aliniyor') return;
        var oncekiDurum = d.listeDurum;
        d.listeDurum = 'aliniyor';
        d.ilerleme = { sayfa: 0, toplamSayfa: 0, urun: 0 };
        d.listeHata = '';
        depoCiz();
        if (oncekiDurum !== 'hazir') ciz();
        try {
            var l = await global.JBHbEtiket.depoListesi({
                zorla: true,
                ilerleme: function (p) { d.ilerleme = p; ilerlemeCiz(); }
            });
            listeKur(l);
            d.listeDurum = 'hazir';
            bildir('Depo listesi alındı: ' + sayi(l.urunler.length) + ' ürün.', 'basari');
            // Kayıtlı tanım varsa dizin bu listeyle yeniden kurulsun
            if (d.tanim && !d.kirli) {
                try { d.dizinSon = await global.JBHbEtiket.dizinYaz(d.tanim, d.liste); } catch (e) { /* kaydetmede yine denenir */ }
            }
        } catch (e) {
            d.listeHata = (e && e.message) || 'Depo listesi alınamadı.';
            d.listeDurum = d.liste ? 'hazir' : 'hata';
            bildir(d.listeHata, 'hata');
        }
        depoCiz();
        ciz();
    }

    function depoCiz() {
        var k = el('asDepo');
        if (d.listeDurum === 'aliniyor') {
            var p = d.ilerleme || {};
            var y = p.toplamSayfa ? Math.round((p.sayfa / p.toplamSayfa) * 100) : 0;
            k.innerHTML = '<span>Depo listesi alınıyor · <b id="asDepoYuzde">%' + y + '</b></span>';
            return;
        }
        if (d.liste) {
            k.innerHTML = '<span>Depo listesi · <b>' + sayi(d.liste.urunler.length) + ' ürün</b> · ' + goreli(d.liste.zaman) + '</span>' +
                '<button type="button" class="as-dugme as-dugme--sade as-dugme--kucuk" data-as="liste-al">' + SVG.yenile + '<span>Yenile</span></button>';
            return;
        }
        k.innerHTML = '';
    }

    function ilerlemeCiz() {
        var p = d.ilerleme || {};
        var oran = p.toplamSayfa ? Math.min(1, p.sayfa / p.toplamSayfa) : 0;
        var yz = el('asDepoYuzde');
        if (yz) yz.textContent = '%' + Math.round(oran * 100);
        var c = el('asIlerleme');
        if (c) c.style.transform = 'scaleX(' + oran + ')';
        var m = el('asIlerlemeMetin');
        if (m) m.textContent = sayi(p.urun) + ' ürün okundu' + (p.toplamSayfa ? ' · sayfa ' + p.sayfa + '/' + p.toplamSayfa : '');
    }

    /* =============================================================== etiketler: veri */

    function seciliEtiket() {
        return d.taslak.etiketler.find(function (e) { return e.id === d.secili; }) || null;
    }

    function kirlet() {
        d.kirli = true;
        d.kayitDurum = '';
        barCiz();
    }

    function etiketUyeleri(e) {
        return D.uyeler(e, altDizini);
    }

    function etiketSayisi(e) {
        if (!d.liste) return null;
        var n = 0;
        etiketUyeleri(e).forEach(function (id) { if (urunHar.has(id)) n++; });
        return n;
    }

    function yeniEtiket(ad, renk) {
        var kullanilan = d.taslak.etiketler.map(function (e) { return e.renk; });
        return {
            id: yeniKimlik(),
            ad: ad || 'Yeni Etiket',
            renk: renk || RENKLER.find(function (r) { return kullanilan.indexOf(r) < 0; }) || RENKLER[0],
            acik: true, urunler: [], alt: [], haric: []
        };
    }

    function idListesi(l) { return (l || []).map(function (x) { return D.kimlikOf(x); }).filter(Boolean); }

    function urunAdi(id, yedek) {
        var u = urunHar.get(id);
        return u ? u.ad : (yedek || 'Ürün');
    }

    /** Eski kelime kategorilerinden (Hızlı Bul) ürün kümesi kurar; tam kapsanan alt kategori kategoriyle alınır */
    function eskidenEtiket(k) {
        var kelimeler = function (l) { return (Array.isArray(l) ? l : []).map(function (x) { return D.sade(x).split(' ').filter(Boolean); }).filter(function (x) { return x.length; }); };
        var dahil = kelimeler(k.includes), haric = kelimeler(k.excludes);
        var tutar = function (u, kl) { return kl.some(function (ws) { return ws.every(function (w) { return u._s.indexOf(w) >= 0; }); }); };
        var bulunan = d.liste.urunler.filter(function (u) { return tutar(u, dahil) && !tutar(u, haric); });
        var e = yeniEtiket(String(k.name || 'Etiket').slice(0, 40), /^#[0-9a-f]{6}$/i.test(String(k.color || '')) ? String(k.color).toLowerCase() : null);
        var altSay = {};
        bulunan.forEach(function (u) { if (u.alt) (altSay[u.alt] = altSay[u.alt] || []).push(u.id); });
        var altla = new Set();
        Object.keys(altSay).forEach(function (a) {
            var toplam = (altDizini[a] || []).length;
            if (toplam >= 3 && altSay[a].length / toplam >= 0.8) {
                altla.add(a);
                var ornek = urunHar.get(altSay[a][0]);
                e.alt.push({ id: a, ad: ornek ? ornek.altAd : '', ust: ornek ? ornek.ust : '' });
                var icinde = new Set(altSay[a]);
                (altDizini[a] || []).forEach(function (id) { if (!icinde.has(id)) e.haric.push({ id: id, ad: urunAdi(id) }); });
            }
        });
        bulunan.forEach(function (u) { if (!u.alt || !altla.has(u.alt)) e.urunler.push({ id: u.id, ad: u.ad }); });
        return e;
    }

    async function eskidenBasla() {
        if (!d.liste) { bildir('Önce depo listesini al.', 'bilgi'); return; }
        var eski = await global.JBHbEtiket.eskiKategoriler();
        var kaynak = eski.length ? eski : ESKI_VARSAYILAN;
        var yeni = kaynak.filter(function (k) { return k && k.name; }).slice(0, 20).map(eskidenEtiket);
        if (!yeni.length) { bildir('Eski kategori bulunamadı.', 'bilgi'); return; }
        d.taslak.etiketler = d.taslak.etiketler.concat(yeni);
        d.secili = yeni[0].id;
        kirlet();
        ciz();
        bildir(yeni.length + ' etiket eski kategorilerden kuruldu. Gözden geçirip Kaydet\'e bas.', 'bilgi');
    }

    /* =============================================================== etiketler: çizim */

    function ciz() {
        var k = el('asEtiketGovde');
        depoCiz();
        if (d.tanimHata) {
            k.innerHTML = bos('sari', SVG.uyari, 'Etiketler okunamadı', kacis(d.tanimHata), '<button type="button" class="as-dugme as-dugme--ana" data-as="tanim-yenile">' + SVG.yenile + '<span>Yeniden Dene</span></button>');
            return;
        }
        if (d.tanim === undefined || d.listeDurum === 'okunuyor') {
            k.innerHTML = '<div class="as-iskelet" aria-hidden="true"><span></span><span></span><span></span></div>';
            return;
        }
        if (d.listeDurum === 'aliniyor' && !d.liste) {
            k.innerHTML = bos('', SVG.kutu, 'Depo listesi alınıyor',
                'Franchise panelinin Mevcut Stok listesi sayfa sayfa okunuyor (stoğu 0 olanlar dahil). Bir dakika kadar sürer.',
                '<div class="as-ilerleme" aria-hidden="true"><span id="asIlerleme"></span></div><span class="as-bos-not" id="asIlerlemeMetin">Başlıyor</span>');
            ilerlemeCiz();
            return;
        }
        if (!d.liste) {
            var hataVar = d.listeDurum === 'hata';
            k.innerHTML = bos(hataVar ? 'sari' : '', hataVar ? SVG.uyari : SVG.kutu,
                hataVar ? 'Depo listesi alınamadı' : 'Önce depo listesi gerekiyor',
                hataVar ? kacis(d.listeHata) : 'Etiketler depodaki ürünlerle kurulur. Liste bu bilgisayarda saklanır, günde bir kez kendiliğinden tazelenir. Franchise paneli bu bilgisayarda açık olmalı.',
                '<button type="button" class="as-dugme as-dugme--ana" data-as="liste-al">' + SVG.indir + '<span>Depo Listesini Al</span></button>');
            return;
        }
        if (!d.taslak.etiketler.length) {
            k.innerHTML = bos('', SVG.etiket, 'Henüz etiket yok',
                'Su, Fırın, Dondurma, Donuk gibi etiketleri ürün ve alt kategori seçerek kur. Eski kelime kategorilerin varsa onlardan başlayabilirsin.',
                '<button type="button" class="as-dugme" data-as="eskiden">' + SVG.yenile + '<span>Eski Kategorilerden Başla</span></button>' +
                '<button type="button" class="as-dugme as-dugme--ana" data-as="yeni">' + SVG.arti + '<span>Etiket Ekle</span></button>');
            // Bütün etiketler silindiyse silme kaydedilebilsin
            if (d.kirli) { k.insertAdjacentHTML('beforeend', '<div class="as-bar as-bar--tam" id="asBar"></div>'); barCiz(); }
            return;
        }
        if (!seciliEtiket()) d.secili = d.taslak.etiketler[0].id;
        k.innerHTML = '<nav class="as-liste" id="asListe" aria-label="Etiketler"></nav><div class="as-duzen" id="asDuzen"></div>';
        listeCiz();
        duzenKur();
    }

    function bos(tur, ikon, baslik, metin, eylem) {
        return '<div class="as-bos"><span class="as-bos__ikon ' + tur + '">' + ikon + '</span><strong>' + kacis(baslik) + '</strong><p>' + metin + '</p>' +
            (eylem ? '<div class="as-bos__eylem">' + eylem + '</div>' : '') + '</div>';
    }

    function listeCiz() {
        var k = el('asListe');
        if (!k) return;
        k.innerHTML = d.taslak.etiketler.map(function (e) {
            var n = etiketSayisi(e);
            return '<button type="button" class="as-satir' + (e.acik === false ? ' is-kapali' : '') + '" data-as="sec" data-id="' + kacis(e.id) + '" aria-current="' + (e.id === d.secili) + '" style="--etk:' + kacis(e.renk) + '">' +
                '<span class="as-nokta" style="background:' + kacis(e.renk) + '"></span>' +
                '<span class="as-satir__metin"><span class="as-satir__ad">' + kacis(e.ad || 'Adsız') + '</span>' +
                '<span class="as-satir__sayi">' + (e.acik === false ? 'Kapalı · ' : '') + (n === null ? '' : sayi(n) + ' ürün') + '</span></span></button>';
        }).join('') + '<button type="button" class="as-yeni" data-as="yeni">' + SVG.arti + '<span>Yeni Etiket</span></button>';
    }

    function duzenKur() {
        var e = seciliEtiket();
        var k = el('asDuzen');
        if (!e || !k) return;
        k.innerHTML =
            '<div class="as-duzen__ic">' +
                '<div class="as-ust">' +
                    '<label class="as-girdi"><span>Etiket Adı</span><input type="text" id="asAd" maxlength="40" autocomplete="off" value="' + kacis(e.ad) + '"></label>' +
                    '<button type="button" class="as-anahtar" role="switch" id="asAcik" data-as="acik" aria-checked="' + (e.acik !== false) + '"><span class="as-anahtar__ray"></span><span id="asAcikMetin">' + (e.acik !== false ? 'Açık' : 'Kapalı') + '</span></button>' +
                '</div>' +
                '<div class="as-bolum"><h3 id="asRenkBaslik">Renk</h3><div class="as-renkler" role="radiogroup" aria-labelledby="asRenkBaslik" id="asRenkler"></div>' +
                    '<div class="as-onizleme" id="asOnizleme" aria-hidden="true"><span class="as-onizleme__kod">BNK.07</span><span class="as-onizleme__ad" id="asOnizlemeAd"></span><span class="as-onizleme__not">Sipariş kartı panelde böyle boyanır</span><span class="as-onizleme__rozet">×3</span></div>' +
                '</div>' +
                '<div class="as-bolum">' +
                    '<div class="as-bolum__bas"><h3>Alt Kategoriler</h3><span class="as-bolum__not">Alt kategoriye depoya sonradan giren ürünler de kendiliğinden katılır.</span></div>' +
                    '<div class="as-cipler" id="asAltCipler"></div>' +
                    '<div><button type="button" class="as-acilir" data-as="alt-ac" id="asAltAc" aria-expanded="' + d.altAcik + '">' + SVG.ok + '<span>Alt Kategori Seç</span></button></div>' +
                    '<div class="as-secici" id="asSecici"' + (d.altAcik ? '' : ' hidden') + '>' +
                        '<div class="as-secici__bas"><div class="as-ara">' + SVG.ara + '<input type="search" id="asAltAra" placeholder="Alt kategori ara" autocomplete="off" value="' + kacis(d.altAra) + '"></div></div>' +
                        '<div class="as-secici__liste" id="asAltListe" role="group" aria-label="Alt kategoriler"></div>' +
                    '</div>' +
                '</div>' +
                '<div class="as-bolum">' +
                    '<div class="as-bolum__bas"><h3 id="asUrunBaslik">Tek Tek Ürün Ekle</h3><span class="as-bolum__not">Satıra dokun, eklensin. Yeniden dokun, çıksın.</span></div>' +
                    '<div class="as-acilan" id="asAcilan">' +
                        '<div class="as-ara as-ara--buyuk">' + SVG.ara +
                            '<input type="search" id="asUrunAra" role="combobox" aria-labelledby="asUrunBaslik" aria-expanded="false" aria-controls="asUrunListe" aria-autocomplete="list" placeholder="Ürün adı ya da barkod yaz" autocomplete="off" spellcheck="false" value="' + kacis(d.urunAra) + '">' +
                            '<button type="button" class="as-ara__temizle" id="asUrunTemizle" data-as="temizle" aria-label="Aramayı temizle"' + (d.urunAra ? '' : ' hidden') + '>' + SVG.carpi + '</button>' +
                        '</div>' +
                        '<div class="as-panel" id="asUrunPanel">' +
                            '<div class="as-panel__bas" id="asPanelBas" hidden></div>' +
                            '<div class="as-panel__liste" id="asUrunListe" role="listbox" aria-multiselectable="true" aria-labelledby="asUrunBaslik"></div>' +
                            '<div class="as-panel__alt" id="asPanelAlt" hidden></div>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="as-bolum">' +
                    '<div class="as-bolum__bas"><h3 id="asUyeBaslik">Etiketteki Ürünler</h3><span class="as-bolum__not">Alt kategoriden gelen istemediğin ürünü çıkar.</span></div>' +
                    '<div class="as-ara">' + SVG.ara + '<input type="search" id="asUyeAra" placeholder="Etiketteki ürünlerde ara" autocomplete="off" value="' + kacis(d.uyeAra) + '"></div>' +
                    '<div class="as-urunler as-urunler--kaydir" id="asUyeler"></div>' +
                    '<div id="asHaric"></div>' +
                '</div>' +
            '</div>' +
            '<div class="as-bar" id="asBar"></div>';
        renkCiz();
        altCiz();
        sonucHesapla();
        panelCiz();
        uyeCiz();
        barCiz();
    }

    function renkCiz() {
        var e = seciliEtiket();
        var k = el('asRenkler');
        if (!e || !k) return;
        var on = el('asOnizleme');
        if (on) { on.style.setProperty('--etk', e.renk); el('asOnizlemeAd').textContent = e.ad || 'Etiket'; }
        var ozel = RENKLER.indexOf(e.renk) < 0;
        k.innerHTML = RENKLER.map(function (r) {
            return '<button type="button" class="as-renk" role="radio" data-as="renk" data-renk="' + r + '" aria-checked="' + (e.renk === r) + '" aria-label="Renk ' + r + '" style="color:' + r + '"><span></span></button>';
        }).join('') +
            '<label class="as-renk as-renk--ozel" aria-checked="' + ozel + '" style="color:' + (ozel ? kacis(e.renk) : 'var(--cizgi-sert)') + '" title="Özel renk">' +
            '<span' + (ozel ? ' style="background:' + kacis(e.renk) + '"' : '') + '></span><input type="color" id="asOzelRenk" value="' + kacis(e.renk) + '" aria-label="Özel renk"></label>';
    }

    function altCiz() {
        var e = seciliEtiket();
        if (!e) return;
        var c = el('asAltCipler');
        if (c) {
            c.innerHTML = e.alt.length ? e.alt.map(function (a) {
                var n = (altDizini[a.id] || []).length;
                return '<span class="as-cip"><span class="as-cip__ad">' + kacis(a.ad || 'Alt kategori') + '</span><span class="as-cip__sayi">' + sayi(n) + '</span>' +
                    '<button type="button" data-as="alt-sil" data-id="' + kacis(a.id) + '" aria-label="' + kacis(a.ad) + ' alt kategorisini çıkar">' + SVG.carpi + '</button></span>';
            }).join('') : '<span class="as-bos-not">Alt kategori seçilmedi.</span>';
        }
        var l = el('asAltListe');
        if (!l || !d.altAcik) return;
        var q = D.sade(d.altAra);
        var secili = new Set(e.alt.map(function (a) { return a.id; }));
        var html = '', ust = null, adet = 0;
        altlar.forEach(function (a) {
            if (q && D.sade(a.ad + ' ' + a.ust).indexOf(q) < 0) return;
            if (a.ust !== ust) { ust = a.ust; html += '<div class="as-grup__ad">' + kacis(ust) + '</div>'; }
            adet++;
            html += '<button type="button" class="as-secenek" role="checkbox" data-as="alt" data-id="' + kacis(a.id) + '" aria-checked="' + secili.has(a.id) + '">' +
                '<span class="as-tik">' + SVG.tamam + '</span><span class="as-secenek__ad">' + kacis(a.ad) + '</span><span class="as-secenek__sayi">' + sayi(a.n) + ' ürün</span></button>';
        });
        l.innerHTML = adet ? html : '<div class="as-daha">Eşleşen alt kategori yok.</div>';
    }

    function urunSatiri(u, alt, eylem, sinif) {
        var g = u && u.gorsel ? '<img src="' + kacis(u.gorsel) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" width="36" height="36">' : SVG.kutu;
        return '<div class="as-urun' + (sinif ? ' ' + sinif : '') + '"><span class="as-gorsel">' + g + '</span>' +
            '<span class="as-urun__metin"><span class="as-urun__ad">' + kacis(u ? u.ad : '') + '</span><span class="as-urun__alt">' + alt + '</span></span>' + eylem + '</div>';
    }

    function urunAra(q) {
        var s = D.sade(q);
        if (!s) return [];
        var ws = s.split(' ');
        var rakam = /^\d{4,}$/.test(String(q).trim()) ? String(q).trim() : '';
        var sonuc = [];
        for (var i = 0; i < d.liste.urunler.length; i++) {
            var u = d.liste.urunler[i];
            var tut = rakam ? u.barkodlar.some(function (b) { return b.indexOf(rakam) >= 0; }) : ws.every(function (w) { return u._s.indexOf(w) >= 0; });
            if (tut) sonuc.push(u);
        }
        return sonuc;
    }

    /* ---------- ürün arama: açılır liste ---------- */

    var HARF_RE = { i: '[iıİI]', g: '[gğGĞ]', u: '[uüUÜ]', s: '[sşSŞ]', o: '[oöOÖ]', c: '[cçCÇ]' };

    /** Arama sözcüklerini adın içinde koyulaştırır (Türkçe harf farkı gözetmez) */
    function vurgula(metin, kelimeler) {
        metin = String(metin || '');
        if (!kelimeler.length) return kacis(metin);
        var re = new RegExp('(' + kelimeler.slice().sort(function (a, b) { return b.length - a.length; }).map(function (w) {
            return w.split('').map(function (h) { return HARF_RE[h] || h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('');
        }).join('|') + ')', 'gi');
        var cikti = '', son = 0;
        metin.replace(re, function (m) {
            var i = arguments[arguments.length - 2];
            cikti += kacis(metin.slice(son, i)) + '<mark>' + kacis(m) + '</mark>';
            son = i + m.length;
            return m;
        });
        return cikti + kacis(metin.slice(son));
    }

    function hareketAz() { return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches); }

    /** Etiketin üyelik kümeleri: alt kategoriden gelen, elle eklenen, çıkarılan */
    function kapsam(e) {
        var alt = new Set();
        e.alt.forEach(function (a) { (altDizini[a.id] || []).forEach(function (id) { alt.add(id); }); });
        return { alt: alt, elle: new Set(idListesi(e.urunler)), haric: new Set(idListesi(e.haric)) };
    }
    function uyeMi(k, id) { return !k.haric.has(id) && (k.elle.has(id) || k.alt.has(id)); }

    /** Ürünü etikete katar ya da çıkarır; alt kategoriden geliyorsa çıkarılanlara yazar */
    function ayarla(e, id, ekle, k) {
        var ad = urunAdi(id);
        if (ekle) {
            if (k.haric.has(id)) { e.haric = e.haric.filter(function (x) { return D.kimlikOf(x) !== id; }); k.haric.delete(id); }
            if (!k.alt.has(id) && !k.elle.has(id)) { e.urunler.push({ id: id, ad: ad }); k.elle.add(id); }
        } else {
            if (k.elle.has(id)) { e.urunler = e.urunler.filter(function (x) { return D.kimlikOf(x) !== id; }); k.elle.delete(id); }
            if (k.alt.has(id) && !k.haric.has(id)) { e.haric.push({ id: id, ad: ad }); k.haric.add(id); }
        }
    }

    function aramaKelimeleri() {
        return D.sade(d.urunAra).split(' ').filter(function (w) { return w.length >= 2 || /\d/.test(w); });
    }
    function rakamAramasi() { var q = String(d.urunAra || '').trim(); return /^\d{4,}$/.test(q) ? q : ''; }

    function sonucHesapla() {
        d.sonuclar = D.sade(d.urunAra) ? urunAra(d.urunAra) : [];
        d.urunGoster = SAYFA_BOY;
        d.aktif = -1;
    }

    function secimSatiri(u, k, i, kelimeler, rakam, gecikme) {
        var g = u.gorsel ? '<img src="' + kacis(u.gorsel) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" width="36" height="36">' : SVG.kutu;
        var barkod = rakam ? (u.barkodlar.find(function (b) { return b.indexOf(rakam) >= 0; }) || '') : (u.barkodlar[0] || '');
        var bHtml = '';
        if (barkod && rakam) {
            var bi = barkod.indexOf(rakam);
            bHtml = kacis(barkod.slice(0, bi)) + '<mark>' + kacis(rakam) + '</mark>' + kacis(barkod.slice(bi + rakam.length));
        } else if (barkod) bHtml = kacis(barkod);
        var alt = [u.altAd ? kacis(u.altAd) : '', bHtml].filter(Boolean).join(' · ');
        return '<div class="as-secim' + (gecikme != null ? ' is-gir' : '') + '" role="option" id="asOpt' + i + '" data-as="sec-urun" data-id="' + u.id + '" aria-selected="' + uyeMi(k, u.id) + '"' +
            (gecikme != null ? ' style="--i:' + gecikme + '"' : '') + '>' +
            '<span class="as-gorsel">' + g + '</span>' +
            '<span class="as-urun__metin"><span class="as-urun__ad">' + vurgula(u.ad, rakam ? [] : kelimeler) + '</span>' +
            '<span class="as-urun__alt">' + (k.alt.has(u.id) ? '<span class="as-etk-kaynak">Alt kategoriden</span>' : '') + alt + '</span></span>' +
            '<span class="as-isaret" aria-hidden="true">' + SVG.arti + SVG.tamam + '</span></div>';
    }

    function panelCiz() {
        var e = seciliEtiket();
        var liste = el('asUrunListe');
        if (!e || !liste) return;
        var k = kapsam(e);
        var kel = aramaKelimeleri(), rakam = rakamAramasi();
        if (!d.sonuclar.length) {
            liste.innerHTML = '<div class="as-panel__bos">' + SVG.ara + '<strong>Depoda eşleşen ürün yok</strong><span>Adın bir kısmını ya da barkodun en az 4 hanesini yaz.</span></div>';
        } else {
            liste.innerHTML = d.sonuclar.slice(0, d.urunGoster).map(function (u, i) { return secimSatiri(u, k, i, kel, rakam, null); }).join('');
        }
        liste.scrollTop = 0;
        ozetCiz(k);
        devamCiz();
    }

    /** "Devamını Göster": sonraki 100 satır listenin sonuna eklenir, liste yeniden çizilmez */
    function panelEkle() {
        var e = seciliEtiket();
        var liste = el('asUrunListe');
        if (!e || !liste) return;
        var k = kapsam(e), kel = aramaKelimeleri(), rakam = rakamAramasi();
        var bas = d.urunGoster;
        d.urunGoster = Math.min(d.sonuclar.length, d.urunGoster + SAYFA_BOY);
        liste.insertAdjacentHTML('beforeend', d.sonuclar.slice(bas, d.urunGoster).map(function (u, j) {
            return secimSatiri(u, k, bas + j, kel, rakam, Math.min(j, 8));
        }).join(''));
        devamCiz();
        var ilk = el('asOpt' + bas);
        if (ilk) liste.scrollTo({ top: ilk.offsetTop - 4, behavior: hareketAz() ? 'auto' : 'smooth' });
    }

    function ozetCiz(k) {
        var b = el('asPanelBas');
        var e = seciliEtiket();
        if (!b || !e) return;
        var n = d.sonuclar.length;
        b.hidden = !n;
        if (!n) { b.innerHTML = ''; return; }
        k = k || kapsam(e);
        var ekli = 0;
        d.sonuclar.forEach(function (u) { if (uyeMi(k, u.id)) ekli++; });
        var toplu = n <= TOPLU_SINIR
            ? '<button type="button" class="as-metin-dugme" data-as="toplu" data-ekle="' + (ekli < n) + '">' + (ekli < n ? 'Tümünü Ekle' : 'Tümünü Çıkar') + '</button>'
            : '<span class="as-panel__ipucu">Çok sonuç; alt kategori seçmek daha kalıcı</span>';
        b.innerHTML = '<span class="as-panel__sayi"><b>' + sayi(n) + '</b> ürün' +
            (ekli ? '<span class="as-panel__ekli"><i></i>' + sayi(ekli) + ' etikette</span>' : '') + '</span>' + toplu;
    }

    function devamCiz() {
        var a = el('asPanelAlt');
        if (!a) return;
        var kalan = d.sonuclar.length - d.urunGoster;
        a.hidden = kalan <= 0;
        a.innerHTML = kalan > 0 ? '<button type="button" class="as-devam" data-as="devam">Devamını Göster<span>' + sayi(kalan) + ' ürün daha</span></button>' : '';
    }

    function panelAc() {
        var p = el('asUrunPanel'), g = el('asUrunAra');
        if (!p || !g || !D.sade(d.urunAra)) return;
        d.panelAcik = true;
        p.classList.add('is-acik');
        g.setAttribute('aria-expanded', 'true');
    }

    function panelKapat() {
        var p = el('asUrunPanel'), g = el('asUrunAra');
        d.panelAcik = false;
        d.aktif = -1;
        if (p) {
            p.classList.remove('is-acik');
            var a = p.querySelector('.as-secim.is-aktif');
            if (a) a.classList.remove('is-aktif');
        }
        if (g) { g.setAttribute('aria-expanded', 'false'); g.removeAttribute('aria-activedescendant'); }
    }

    function aktifCiz(yeni) {
        var liste = el('asUrunListe'), g = el('asUrunAra');
        var satirlar = liste ? liste.querySelectorAll('.as-secim') : [];
        if (!satirlar.length) return;
        d.aktif = Math.max(0, Math.min(satirlar.length - 1, yeni));
        var onceki = liste.querySelector('.as-secim.is-aktif');
        if (onceki) onceki.classList.remove('is-aktif');
        var s = satirlar[d.aktif];
        s.classList.add('is-aktif');
        g.setAttribute('aria-activedescendant', s.id);
        s.scrollIntoView({ block: 'nearest' });
    }

    /** Üyelik başka yerden değişti (alt kategori, Çıkar, Geri Al): açık listedeki işaretler tazelenir */
    function sonucDurumGuncelle() {
        var e = seciliEtiket();
        var liste = el('asUrunListe');
        if (!e || !liste || !d.sonuclar.length) return;
        var k = kapsam(e);
        liste.querySelectorAll('.as-secim').forEach(function (r) { r.setAttribute('aria-selected', String(uyeMi(k, r.getAttribute('data-id')))); });
        ozetCiz(k);
    }

    function urunSecimi(id) {
        var e = seciliEtiket();
        var liste = el('asUrunListe');
        if (!e || !urunHar.has(id)) return;
        var k = kapsam(e);
        ayarla(e, id, !uyeMi(k, id), k);
        var r = liste && liste.querySelector('[data-id="' + id + '"]');
        if (r) r.setAttribute('aria-selected', String(uyeMi(k, id)));
        kirlet(); ozetCiz(k); uyeCiz(); listeCiz();
    }

    function topluSecim(ekle) {
        var e = seciliEtiket();
        if (!e) return;
        var k = kapsam(e);
        d.sonuclar.forEach(function (u) { if (uyeMi(k, u.id) !== ekle) ayarla(e, u.id, ekle, k); });
        kirlet(); sonucDurumGuncelle(); uyeCiz(); listeCiz();
    }

    function uyeCiz(basaDon) {
        var e = seciliEtiket();
        var k = el('asUyeler');
        if (!e || !k) return;
        var kaydir = basaDon ? 0 : k.scrollTop;
        var uye = etiketUyeleri(e);
        var elle = new Set(idListesi(e.urunler));
        var adlar = {};
        e.urunler.forEach(function (x) { if (x && typeof x === 'object') adlar[D.kimlikOf(x)] = x.ad; });
        var altAd = {};
        e.alt.forEach(function (a) { altAd[a.id] = a.ad; });
        var q = D.sade(d.uyeAra);
        var liste = [];
        uye.forEach(function (id) {
            var u = urunHar.get(id) || { id: id, ad: adlar[id] || 'Ürün', gorsel: '', _s: D.sade(adlar[id] || ''), yok: true };
            if (q && q.split(' ').some(function (w) { return u._s.indexOf(w) < 0; })) return;
            liste.push(u);
        });
        liste.sort(function (a, b) { return a.ad.localeCompare(b.ad, 'tr'); });
        el('asUyeBaslik').textContent = 'Etiketteki Ürünler (' + sayi(uye.size) + ')';
        if (!uye.size) {
            k.innerHTML = '<div class="as-daha">Etikette ürün yok. Alt kategori seç ya da ürün ekle.</div>';
        } else if (!liste.length) {
            k.innerHTML = '<div class="as-daha">Aramayla eşleşen ürün yok.</div>';
        } else {
            var goster = Math.min(liste.length, d.uyeGoster);
            k.innerHTML = liste.slice(0, goster).map(function (u) {
                var kaynak = u.yok ? 'Depoda yok' : elle.has(u.id) ? 'Elle eklendi' : 'Alt kategori: ' + kacis(altAd[u.alt] || u.altAd || '');
                var eylem = elle.has(u.id) && !(u.alt && altAd[u.alt] !== undefined)
                    ? '<button type="button" class="as-dugme as-dugme--sade as-dugme--kucuk" data-as="kaldir" data-id="' + u.id + '">Kaldır</button>'
                    : '<button type="button" class="as-dugme as-dugme--sade as-dugme--kucuk" data-as="cikar" data-id="' + u.id + '">Çıkar</button>';
                return urunSatiri(u, kaynak, eylem, u.yok ? 'is-yok' : '');
            }).join('') + (liste.length > goster ? '<div class="as-urunler__alt"><button type="button" class="as-devam" data-as="uye-devam">Devamını Göster<span>' + sayi(liste.length - goster) + ' ürün daha</span></button></div>' : '');
        }
        k.scrollTop = kaydir;
        var h = el('asHaric');
        var haric = idListesi(e.haric);
        if (!haric.length) { h.innerHTML = ''; return; }
        var hAd = {};
        e.haric.forEach(function (x) { if (x && typeof x === 'object') hAd[D.kimlikOf(x)] = x.ad; });
        h.innerHTML = '<button type="button" class="as-acilir" data-as="haric-ac" aria-expanded="' + d.haricAcik + '">' + SVG.ok + '<span>Çıkarılanlar (' + sayi(haric.length) + ')</span></button>' +
            (d.haricAcik ? '<div class="as-urunler">' + haric.map(function (id) {
                var u = urunHar.get(id) || { id: id, ad: hAd[id] || 'Ürün', gorsel: '' };
                return urunSatiri(u, 'Çıkarıldı', '<button type="button" class="as-dugme as-dugme--kucuk" data-as="geri" data-id="' + id + '">Geri Al</button>', 'is-haric');
            }).join('') + '</div>' : '');
    }

    function barCiz() {
        var k = el('asBar');
        if (!k) return;
        var durum, sinif = '';
        if (d.kaydediliyor) durum = 'Kaydediliyor';
        else if (d.kirli) { durum = 'Kaydedilmemiş değişiklik var'; sinif = 'is-kirli'; }
        else if (d.kayitDurum) { durum = d.kayitDurum; sinif = 'is-tamam'; }
        else durum = d.tanim && d.tanim.zaman ? 'Son kayıt ' + goreli(d.tanim.zaman) : '';
        var belirsiz = '';
        var e = seciliEtiket();
        if (e && d.dizinSon && !d.kirli) {
            var x = d.dizinSon.etiketler.find(function (y) { return y.id === e.id; });
            if (x && x.belirsiz) belirsiz = ' · ' + sayi(x.belirsiz) + ' ürün başka ürünle aynı görseli ya da adı taşıyor; siparişte boyanmayabilir';
        }
        k.innerHTML = '<span class="as-bar__durum ' + sinif + '" aria-live="polite">' + kacis(durum + belirsiz) + '</span>' +
            (e ? '<button type="button" class="as-dugme as-dugme--tehlike" data-as="sil">Etiketi Sil</button>' : '') +
            '<button type="button" class="as-dugme as-dugme--ana" data-as="kaydet"' + (d.kirli && !d.kaydediliyor ? '' : ' disabled') + '>' + SVG.tamam + '<span>Kaydet</span></button>';
    }

    /* =============================================================== etiketler: olaylar */

    async function kaydet() {
        if (d.kaydediliyor || !d.kirli) return;
        d.kaydediliyor = true;
        barCiz();
        try {
            var tanim = kopya(d.taslak);
            tanim.etiketler.forEach(function (e) { e.ad = String(e.ad || '').trim() || 'Etiket'; });
            tanim = await global.JBHbEtiket.tanimYaz(tanim);
            d.tanim = tanim;
            d.taslak = kopya(tanim);
            d.kirli = false;
            if (d.liste) {
                d.dizinSon = await global.JBHbEtiket.dizinYaz(tanim, d.liste);
                d.kayitDurum = 'Kaydedildi';
                asistanCevabiBekle();
            } else {
                d.kayitDurum = 'Kaydedildi; depo listesi alınınca Asistan\'a gönderilecek';
            }
        } catch (e) {
            bildir((e && e.message) || 'Kaydedilemedi.', 'hata');
        }
        d.kaydediliyor = false;
        listeCiz();
        barCiz();
    }

    var cevapZaman = null;
    function asistanCevabiBekle() {
        clearTimeout(cevapZaman);
        cevapZaman = setTimeout(function () {
            if (!d.kirli && d.kayitDurum === 'Kaydedildi') {
                d.kayitDurum = d.asistan.kurulu ? 'Kaydedildi · Asistan birkaç dakika içinde alır' : 'Kaydedildi · Asistan açılınca alır';
                barCiz();
            }
        }, 4000);
    }

    function olaylar() {
        el('asGuncelleEylem').addEventListener('click', function (ev) {
            var b = ev.target.closest('[data-gun]');
            if (!b || b.disabled) return;
            b.disabled = true;
            gunEylem(b.getAttribute('data-gun')).catch(function () { /* sessiz */ }).then(function () { b.disabled = false; });
        });

        el('asDepo').addEventListener('click', function (ev) {
            if (ev.target.closest('[data-as="liste-al"]')) listeAl();
        });

        var govde = el('asEtiketGovde');
        govde.addEventListener('click', function (ev) {
            var b = ev.target.closest('[data-as]');
            if (!b || b.disabled) return;
            var ne = b.getAttribute('data-as');
            var id = b.getAttribute('data-id');
            var e = seciliEtiket();
            if (ne === 'liste-al') { listeAl(); return; }
            if (ne === 'tanim-yenile') { tanimYukle(); return; }
            if (ne === 'eskiden') { eskidenBasla(); return; }
            if (ne === 'yeni') {
                var y = yeniEtiket();
                d.taslak.etiketler.push(y);
                d.secili = y.id;
                d.urunAra = ''; d.uyeAra = ''; d.altAra = ''; d.panelAcik = false; d.uyeGoster = SAYFA_BOY;
                kirlet(); ciz();
                var ad = el('asAd'); if (ad) { ad.focus(); ad.select(); }
                return;
            }
            if (ne === 'sec') {
                if (id === d.secili) return;
                d.secili = id;
                d.urunAra = ''; d.uyeAra = ''; d.altAra = ''; d.haricAcik = false; d.panelAcik = false; d.uyeGoster = SAYFA_BOY;
                listeCiz(); duzenKur();
                return;
            }
            if (ne === 'kaydet') { kaydet(); return; }
            if (!e) return;
            if (ne === 'sil') {
                var onay = global.JBDiyalog && global.JBDiyalog.onay
                    ? global.JBDiyalog.onay('"' + e.ad + '" etiketi silinsin mi? Kaydet\'e basınca Asistan\'dan da kalkar.', { baslik: 'Etiketi sil', tehlikeli: true, onayYazi: 'Sil' })
                    : Promise.resolve(true);
                onay.then(function (evet) {
                    if (!evet) return;
                    d.taslak.etiketler = d.taslak.etiketler.filter(function (x) { return x.id !== e.id; });
                    d.secili = d.taslak.etiketler[0] ? d.taslak.etiketler[0].id : null;
                    kirlet(); ciz();
                });
                return;
            }
            if (ne === 'acik') {
                e.acik = e.acik === false;
                b.setAttribute('aria-checked', String(e.acik));
                el('asAcikMetin').textContent = e.acik ? 'Açık' : 'Kapalı';
                kirlet(); listeCiz();
                return;
            }
            if (ne === 'renk') {
                e.renk = b.getAttribute('data-renk');
                kirlet(); renkCiz(); listeCiz();
                return;
            }
            if (ne === 'alt-ac') {
                d.altAcik = !d.altAcik;
                b.setAttribute('aria-expanded', String(d.altAcik));
                el('asSecici').hidden = !d.altAcik;
                altCiz();
                if (d.altAcik) el('asAltAra').focus({ preventScroll: true });
                return;
            }
            if (ne === 'alt') {
                var var_ = e.alt.some(function (a) { return a.id === id; });
                if (var_) e.alt = e.alt.filter(function (a) { return a.id !== id; });
                else {
                    var a = altlar.find(function (x) { return x.id === id; });
                    if (a) e.alt.push({ id: a.id, ad: a.ad, ust: a.ust });
                }
                b.setAttribute('aria-checked', String(!var_));
                kirlet(); altCiz(); uyeCiz(); sonucDurumGuncelle(); listeCiz();
                return;
            }
            if (ne === 'alt-sil') {
                e.alt = e.alt.filter(function (a) { return a.id !== id; });
                kirlet(); altCiz(); uyeCiz(); sonucDurumGuncelle(); listeCiz();
                return;
            }
            if (ne === 'sec-urun') { urunSecimi(id); return; }
            if (ne === 'devam') { panelEkle(); return; }
            if (ne === 'toplu') { topluSecim(b.getAttribute('data-ekle') === 'true'); return; }
            if (ne === 'uye-devam') { d.uyeGoster += SAYFA_BOY; uyeCiz(); return; }
            if (ne === 'temizle') {
                var g = el('asUrunAra');
                d.urunAra = ''; g.value = ''; b.hidden = true;
                panelKapat(); sonucHesapla(); panelCiz();
                g.focus();
                return;
            }
            if (ne === 'kaldir') {
                e.urunler = e.urunler.filter(function (x) { return D.kimlikOf(x) !== id; });
                kirlet(); uyeCiz(); sonucDurumGuncelle(); listeCiz();
                return;
            }
            if (ne === 'cikar') {
                e.urunler = e.urunler.filter(function (x) { return D.kimlikOf(x) !== id; });
                if (etiketUyeleri(e).has(id)) e.haric.push({ id: id, ad: urunAdi(id) });
                kirlet(); uyeCiz(); sonucDurumGuncelle(); listeCiz();
                return;
            }
            if (ne === 'geri') {
                e.haric = e.haric.filter(function (x) { return D.kimlikOf(x) !== id; });
                kirlet(); uyeCiz(); sonucDurumGuncelle(); listeCiz();
                return;
            }
            if (ne === 'haric-ac') {
                d.haricAcik = !d.haricAcik;
                uyeCiz();
            }
        });

        var zaman = {};
        function geciktir(ad, fn) { clearTimeout(zaman[ad]); zaman[ad] = setTimeout(fn, 120); }
        govde.addEventListener('input', function (ev) {
            var t = ev.target;
            var e = seciliEtiket();
            if (!e) return;
            if (t.id === 'asAd') {
                e.ad = t.value.slice(0, 40);
                if (el('asOnizlemeAd')) el('asOnizlemeAd').textContent = e.ad || 'Etiket';
                kirlet();
                geciktir('ad', listeCiz);
            } else if (t.id === 'asOzelRenk') {
                if (/^#[0-9a-f]{6}$/i.test(t.value)) { e.renk = t.value.toLowerCase(); kirlet(); geciktir('renk', function () { renkCiz(); listeCiz(); }); }
            } else if (t.id === 'asAltAra') {
                d.altAra = t.value; geciktir('alt', altCiz);
            } else if (t.id === 'asUrunAra') {
                d.urunAra = t.value;
                el('asUrunTemizle').hidden = !t.value;
                geciktir('urun', function () {
                    sonucHesapla(); panelCiz();
                    if (D.sade(d.urunAra)) panelAc(); else panelKapat();
                });
            } else if (t.id === 'asUyeAra') {
                d.uyeAra = t.value;
                geciktir('uye', function () { d.uyeGoster = SAYFA_BOY; uyeCiz(true); });
            }
        });

        // Açılır liste: odakta açılır, dışarı dokununca kapanır, klavyeyle gezilir
        govde.addEventListener('focusin', function (ev) {
            if (ev.target.id === 'asUrunAra' && D.sade(d.urunAra)) panelAc();
        });
        // Odak zaten girdideyken (liste dışarı dokunarak kapandıysa) girdiye dokunmak yeniden açar
        govde.addEventListener('click', function (ev) {
            if (ev.target.id === 'asUrunAra' && !d.panelAcik && D.sade(d.urunAra)) panelAc();
        });
        govde.addEventListener('pointerdown', function (ev) {
            // Fareyle satıra basınca odak girdide kalsın (klavye gezintisi sürsün); dokunmatikte klavye kapansın
            if (ev.pointerType === 'mouse' && ev.target.closest('#asUrunPanel')) ev.preventDefault();
        });
        document.addEventListener('pointerdown', function (ev) {
            if (!d.panelAcik) return;
            var a = el('asAcilan');
            if (!a || !a.contains(ev.target)) panelKapat();
        });
        govde.addEventListener('keydown', function (ev) {
            if (ev.target.id !== 'asUrunAra') return;
            if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
                if (!d.panelAcik) panelAc();
                if (!d.panelAcik) return;
                ev.preventDefault();
                aktifCiz(d.aktif < 0 ? 0 : d.aktif + (ev.key === 'ArrowDown' ? 1 : -1));
            } else if (ev.key === 'Enter') {
                var r = d.panelAcik && d.aktif >= 0 ? el('asOpt' + d.aktif) : null;
                if (r) { ev.preventDefault(); urunSecimi(r.getAttribute('data-id')); }
            } else if (ev.key === 'Escape') {
                if (d.panelAcik) { ev.preventDefault(); panelKapat(); }
            }
        });

        global.addEventListener('beforeunload', function (ev) {
            if (d.kirli) { ev.preventDefault(); ev.returnValue = ''; }
        });

        // Asistan dizini indirdi
        global.addEventListener('message', function (ev) {
            if (ev.source !== global || ev.origin !== location.origin) return;
            var m = ev.data;
            if (m && m.type === 'JB_ETIKET_GUNCELLENDI_TAMAM' && m.ok && !d.kirli && d.kayitDurum.indexOf('Kaydedildi') === 0) {
                clearTimeout(cevapZaman);
                d.kayitDurum = 'Kaydedildi · Asistan\'a ulaştı';
                barCiz();
            }
        });
    }

    async function tanimYukle() {
        d.tanimHata = null;
        d.tanim = undefined;
        ciz();
        try {
            var t = await global.JBHbEtiket.tanimOku();
            d.tanim = t;
            if (!d.kirli) {
                d.taslak = t ? kopya(t) : { etiketler: [] };
                d.taslak.etiketler.forEach(function (e) {
                    e.urunler = Array.isArray(e.urunler) ? e.urunler : [];
                    e.alt = Array.isArray(e.alt) ? e.alt : [];
                    e.haric = Array.isArray(e.haric) ? e.haric : [];
                });
            }
        } catch (e) {
            d.tanim = null;
            d.tanimHata = (e && e.message) || 'Hesap okunamadı.';
        }
        ciz();
    }

    /* =============================================================== açılış */

    async function haklariYukle() {
        var p = global.premiumFeatures;
        if (!p) return null;
        try {
            if (typeof p.init === 'function') await p.init();
            if (typeof p.loadPremiumFeatures === 'function') await p.loadPremiumFeatures();
        } catch (e) { /* sessiz */ }
        return p;
    }

    async function basla() {
        var o = null;
        try { o = (global.authUtils && global.authUtils.checkAuth()) || null; } catch (e) { o = null; }
        if (!o || !o.username) { bolum('asGiris'); return; }
        d.kullanici = o.username;
        var ad = el('headerUserName');
        if (ad) ad.textContent = o.username;
        var p = await haklariYukle();
        var acik = p && HAKLAR.some(function (h) { return p.checkPremiumFeature(h); });
        if (!acik) { bolum('asYetkiYok'); return; }
        bolum('asIcerik');
        olaylar();
        gunCiz();
        ciz();
        if (location.hash === '#etiketler') el('etiketler').scrollIntoView({ block: 'start' });

        if (global.JetBarkodAsistan && global.JetBarkodAsistan.dinle) {
            global.JetBarkodAsistan.dinle(function (dr) {
                var degisti = d.asistan.kurulu !== !!dr.kurulu || d.asistan.surum !== dr.surum;
                d.asistan = { kurulu: !!dr.kurulu, surum: dr.surum };
                if (dr.kurulu) d.asistanBekle = false;
                if (degisti && d.gun.okundu && !d.gun.calisiyor) gunOku();
                else if (degisti) gunCiz();
            });
        }
        setTimeout(function () { d.asistanBekle = false; gunCiz(); }, 1500);
        gunOku();
        await listeOku();
        await tanimYukle();
        // Liste bayatsa sessizce tazele (oturum yoksa eldeki kalır)
        if (d.liste && Date.now() - d.liste.zaman > 20 * 60 * 60 * 1000) listeAl();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', basla);
    else basla();
})(window);
