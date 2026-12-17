/**
 * Katalog dışı ve kararsız satırlar için raf etiketi araması (site tarafı).
 * ============================================================================
 *
 * js/getir-urun-eslestir.js bir satırı kesin bağlayamazsa (katalogda yok,
 * görsel ile ad farklı ürünü gösteriyor, katalogda aynı adla iki kayıt var)
 * satır buraya gelir. Bu bilgisayardaki Jet Barkod Asistan, açık depo
 * paneli sekmesinden raf etiketinin ürün aramasını yapar ve ürünün Getir
 * kimliğini, adını, görselini ve barkodlarını döner
 * (site-koprusu.js → arka-plan/getir-urun.js → sayfa köprüsü).
 *
 * Sonuç bu tarayıcıda 30 gün, bulunamayan 2 saat saklanır; aynı ürün ikinci
 * kez sorulmaz. Sorular 150 ms toplanıp 12'lik paketlerle, sırayla gider
 * (Asistan da tek tek soruyor; paketler aynı anda yola çıkınca sondakiler
 * cevap gelmeden zaman aşımına düşüyordu).
 *
 * Cevap alınamayan satır (depo paneli kapalı, oturum yok, zaman aşımı)
 * kendiliğinden yeniden sorulur: 1, 2, 4 dk, sonra 5 dakikada bir. Sayfaya
 * dönülünce (odak) beklemeden sorulur. Eskiden "Tekrar denenecek" yazıp hiç
 * denemiyordu; satır sayfa yenilenene kadar barkodsuz kalıyordu.
 *
 * Katalogdaki ürünün barkodu yoksa ya da Getir'de fazladan barkodu varsa
 * raf etiketinin barkodları ürüne eklenir (kart kopyası; katalog değişmez).
 *
 * Sayfalar `JBGetirUrun.dinle(fn)` ile haber alır: sonuç gelince yalnız
 * etkilenen satırlar yeniden çizilir.
 *
 * EMİN OLMADAN TAHMİN GÖSTERİLMEZ
 * Görsel ya da görsel + kısa ad ürünü buluyorsa o gösterilir (güvenli).
 * Yalnız adla ya da yalnız görselle bulunan tahmin (Erikli 5 L mi 1,5 L mi
 * belli değil) raf etiketi sorulurken gösterilmez: satır kısa süre hayalet
 * "Barkod aranıyor" olur, cevap gelince doğru ürün yerine oturur. Soru
 * sorulamıyorsa (Asistan yok, panel kapalı) tahmin gösterilir.
 *
 * ÖĞRENİLEN GÖRSELLER HESAPTA
 * Raf etiketinin ya da franchise sipariş detayının bağladığı satır
 * (görsel + ad → ürün) hesaba da yazılır (asistan_ayar.getirUrunOgren).
 * Başka cihaz ve sonraki açılış aynı satırı sormadan, beklemeden bulur.
 * Siparişler sayfası öğrenilmiş satırı sipariş detayıyla yine doğrular;
 * Getir görseli başka boyuta verdiyse kayıt kendiliğinden düzelir.
 * ============================================================================
 */
(function (global) {
    'use strict';

    var E = global.JBUrunEslestir;
    if (!E) return;

    var ANAHTAR = 'jb_getir_urun_v1';
    var VAR_MS = 30 * 24 * 60 * 60 * 1000;
    var YOK_MS = 2 * 60 * 60 * 1000;
    var EN_COK = 800;
    var PAKET = 12;
    var YENIDEN_MS = 60 * 1000;
    var YENIDEN_EN_COK = 5 * 60 * 1000;
    var ODAK_ARA_MS = 5000;
    var SURUM = 2;                // bundan eski "bulunamadı" kayıtları geçersiz
    var ASISTAN_EN_AZ = [0, 61, 0];
    var HESAP_ANAHTAR = 'getirUrunOgren';   // asistan_ayar.anahtar
    var HESAP_SINIR = 40000;                 // bayt; satır 64 KB (pg_column_size, jsonb başlıkları payı)
    var HESAP_GECIKME = 4000;

    var harita = yukle();
    var bekleyen = new Map();     // anahtar → satır (yola çıkacak)
    var ucusta = new Set();       // anahtar
    var sonDeneme = new Map();    // anahtar → zaman (başarısız deneme)
    var cevapBekleyen = new Map(); // no → { anahtarlar, zaman }
    var zamanlayici = null;
    var no = 0;
    var dinleyiciler = [];
    var sebep = '';               // son başarısızlığın sebebi
    var denemeSayisi = new Map(); // anahtar → art arda başarısız deneme
    var sorulanSatir = new Map(); // anahtar → satır (yeniden sormak için)
    var yenidenZaman = null;

    function yukle() {
        try {
            var o = JSON.parse(localStorage.getItem(ANAHTAR) || '{}');
            return o && typeof o === 'object' ? o : {};
        } catch (e) { return {}; }
    }

    function kaydet() {
        try {
            var l = Object.keys(harita);
            if (l.length > EN_COK) {
                l.sort(function (a, b) { return (harita[a].t || 0) - (harita[b].t || 0); });
                l.slice(0, l.length - EN_COK).forEach(function (k) { delete harita[k]; });
            }
            localStorage.setItem(ANAHTAR, JSON.stringify(harita));
        } catch (e) { /* kota dolu: bellekte kalır */ }
    }

    function haberVer(anahtarlar) {
        dinleyiciler.forEach(function (f) {
            try { f({ anahtarlar: anahtarlar }); } catch (e) { console.warn('JBGetirUrun dinleyicisi:', e); }
        });
    }

    function surumYeterli(s) {
        var p = String(s || '').split('.').map(function (x) { return parseInt(x, 10) || 0; });
        for (var i = 0; i < 3; i++) {
            if ((p[i] || 0) > ASISTAN_EN_AZ[i]) return true;
            if ((p[i] || 0) < ASISTAN_EN_AZ[i]) return false;
        }
        return true;
    }

    /** 'var' | 'yok' | 'eski' | 'bekle' (sayfa yeni açıldı, selam gelmedi) */
    var acilis = Date.now();
    function asistanDurumu() {
        var A = global.JetBarkodAsistan && global.JetBarkodAsistan.durum;
        if (A && A.kurulu) return surumYeterli(A.surum) ? 'var' : 'eski';
        return Date.now() - acilis < 4000 ? 'bekle' : 'yok';
    }

    /**
     * Önbellekteki sonuç.
     * @returns {undefined|null|{id, ad, gorsel, barkodlar}} undefined: sorulmadı,
     *   null: arandı ve bulunamadı, nesne: bulundu
     */
    function bul(satir) {
        var k = E.satirAnahtari(satir);
        var g = harita[k];
        if (!g) return undefined;
        var yas = Date.now() - (g.t || 0);
        if (g.u) return yas < VAR_MS ? g.u : undefined;
        // Eski sürümün "bulunamadı"sı daha dar seçimle yazıldı: yeniden sorulur
        return yas < YOK_MS && g.v === SURUM ? null : undefined;
    }

    /** Satırın arama durumu: 'araniyor' | 'bulunamadi' | 'asistan' | 'eski' | 'panel' | 'oturum' | 'bekliyor' */
    function durumu(satir) {
        var k = E.satirAnahtari(satir);
        var g = bul(satir);
        if (g === null) return 'bulunamadi';
        if (g) return 'bulundu';
        if (bekleyen.has(k) || ucusta.has(k)) return 'araniyor';
        var a = asistanDurumu();
        if (a === 'yok') return 'asistan';
        if (a === 'eski') return 'eski';
        if (a === 'bekle') return 'araniyor';
        if (sonDeneme.has(k)) return sebep === 'oturum' ? 'oturum' : (sebep === 'panel' ? 'panel' : 'bekliyor');
        return 'araniyor';
    }

    // Bulunamayan satırın katalogda olup olmadığı bilinmiyor: "Katalogda yok"
    // denmez. O söz yalnız Getir'den gelip kataloğumuzda olmayan üründe.
    var METIN = {
        araniyor: 'Barkod aranıyor',
        bulunamadi: 'Barkod bulunamadı',
        asistan: 'Barkod bulunamadı · Bu cihazda Asistan yok',
        eski: 'Barkod bulunamadı · Asistan\'ı güncelle',
        panel: 'Barkod bulunamadı · Depo paneli açık değil',
        oturum: 'Barkod bulunamadı · Panel oturumu bekleniyor',
        bekliyor: 'Barkod bulunamadı · Tekrar denenecek',
        bulundu: ''
    };

    function durumMetni(satir) { return METIN[durumu(satir)] || ''; }

    /** Satır için raf etiketi şu an soruluyor ya da sırada mı (cevap gelince değişecek) */
    function soruluyor(satir) {
        var k = E.satirAnahtari(satir);
        return bekleyen.has(k) || ucusta.has(k);
    }

    /* Eşleşme gösterilecek kadar güvenli mi: ad ve görsel kesin bağladı ya da
       görsel ile kısa ad aynı ürünü gösteriyor. Yalnız adla ya da yalnız
       görselle bulunan tahmin güvenli değil. */
    function guvenliMi(r) {
        return !!(r && r.urun && (r.kesin || (r.yol === 'kisa' && r.gorselde && !r.cakisma)));
    }

    function iste(satirlar) {
        var eklendi = false;
        var simdi = Date.now();
        (Array.isArray(satirlar) ? satirlar : [satirlar]).forEach(function (s) {
            if (!s || !s.ad || String(s.ad).trim().length < 2) return;
            var k = E.satirAnahtari(s);
            if (bul(s) !== undefined || bekleyen.has(k) || ucusta.has(k)) return;
            if (!zamaniGeldi(k, simdi)) return;
            sorulanSatir.set(k, { ad: s.ad, gorsel: s.gorsel || '' });
            bekleyen.set(k, { anahtar: k, ad: String(s.ad).trim(), gorsel: s.gorsel || '' });
            eklendi = true;
        });
        if (eklendi && !zamanlayici) zamanlayici = setTimeout(yolla, 150);
    }

    function bekleme(k) {
        var n = denemeSayisi.get(k) || 1;
        return Math.min(YENIDEN_EN_COK, YENIDEN_MS * Math.pow(2, n - 1));
    }

    function zamaniGeldi(k, simdi) {
        var son = sonDeneme.get(k);
        return !son || simdi - son >= bekleme(k);
    }

    /** Cevapsız kalan satırları vakti gelince yeniden sorar. */
    function yenidenKur() {
        if (yenidenZaman || !sonDeneme.size) return;
        var simdi = Date.now();
        var en = Infinity;
        sonDeneme.forEach(function (t, k) { en = Math.min(en, t + bekleme(k) - simdi); });
        yenidenZaman = setTimeout(yenidenDene, Math.max(1000, en));
    }

    function yenidenDene(odak) {
        clearTimeout(yenidenZaman);
        yenidenZaman = null;
        var simdi = Date.now();
        var l = [];
        sonDeneme.forEach(function (t, k) {
            var s = sorulanSatir.get(k);
            if (!s) return;
            if (odak ? simdi - t >= ODAK_ARA_MS : zamaniGeldi(k, simdi)) { sonDeneme.delete(k); l.push(s); }
        });
        if (l.length) {
            iste(l);
            haberVer(l.map(function (s) { return E.satirAnahtari(s); }));
        }
        yenidenKur();
    }

    function yolla() {
        zamanlayici = null;
        if (!bekleyen.size) return;
        // Bir paket cevap beklerken ikincisi yola çıkmaz (bitti() sıradakini yollar)
        if (cevapBekleyen.size) return;
        var a = asistanDurumu();
        if (a === 'bekle') { zamanlayici = setTimeout(yolla, 600); return; }
        if (a !== 'var') {
            var reddedilen = Array.from(bekleyen.keys());
            var t = Date.now();
            // Asistan yok ya da eski: selam gelince (dinle) yeniden sorulur, arada 5 dk
            reddedilen.forEach(function (k) { sonDeneme.set(k, t); denemeSayisi.set(k, 9); });
            bekleyen.clear();
            haberVer(reddedilen);
            return;
        }
        var paket = Array.from(bekleyen.values()).slice(0, PAKET);
        paket.forEach(function (s) { bekleyen.delete(s.anahtar); ucusta.add(s.anahtar); });
        var n = 'gu' + Date.now() + '-' + (++no);
        cevapBekleyen.set(n, {
            anahtarlar: paket.map(function (s) { return s.anahtar; }),
            zaman: setTimeout(function () { bitti(n, { ok: false, sebep: 'asistan', sonuclar: [] }); }, 15000 + paket.length * 4000)
        });
        try {
            global.postMessage({ type: 'JB_GETIR_URUN_ARA', no: n, satirlar: paket }, location.origin);
        } catch (e) {
            bitti(n, { ok: false, sebep: 'asistan', sonuclar: [] });
        }
    }

    function bitti(n, m) {
        var b = cevapBekleyen.get(n);
        if (!b) return;
        cevapBekleyen.delete(n);
        clearTimeout(b.zaman);
        var simdi = Date.now();
        var gelen = {};
        (Array.isArray(m.sonuclar) ? m.sonuclar : []).forEach(function (r) {
            if (!r || !r.anahtar || b.anahtarlar.indexOf(r.anahtar) === -1) return;
            var u = r.urun && /^[a-f0-9]{24}$/.test(String(r.urun.id || '')) ? {
                id: String(r.urun.id),
                ad: String(r.urun.ad || '').slice(0, 200),
                gorsel: /^https:\/\//.test(String(r.urun.gorsel || '')) ? String(r.urun.gorsel) : '',
                barkodlar: (Array.isArray(r.urun.barkodlar) ? r.urun.barkodlar : []).map(String).slice(0, 16)
            } : null;
            harita[r.anahtar] = { u: u, t: simdi, v: SURUM };
            gelen[r.anahtar] = true;
            if (u) hesapPlanla();
        });
        b.anahtarlar.forEach(function (k) {
            ucusta.delete(k);
            if (gelen[k]) { denemeSayisi.delete(k); sonDeneme.delete(k); sorulanSatir.delete(k); return; }
            sonDeneme.set(k, simdi);
            denemeSayisi.set(k, (denemeSayisi.get(k) || 0) + 1);
        });
        if (!m.ok) sebep = String(m.sebep || 'asistan');
        if (Object.keys(gelen).length) kaydet();
        haberVer(b.anahtarlar);
        yenidenKur();
        if (bekleyen.size && !zamanlayici) zamanlayici = setTimeout(yolla, 150);
    }

    global.addEventListener('message', function (e) {
        if (e.source !== global || e.origin !== location.origin) return;
        var d = e.data;
        if (!d || d.type !== 'JB_GETIR_URUN_SONUC' || typeof d.no !== 'string') return;
        bitti(d.no, d);
    });

    // Başka sekme (Siparişler ↔ Ürün Arama) sonuç yazdıysa burada da görünsün
    global.addEventListener('storage', function (e) {
        if (!e || e.key !== ANAHTAR) return;
        harita = yukle();
        haberVer(null);
    });

    // Asistan geç selam verdiyse "Asistan yok" diye bekleyen satırlar yeniden sorulsun
    if (global.JetBarkodAsistan && global.JetBarkodAsistan.dinle) {
        global.JetBarkodAsistan.dinle(function (d) {
            if (!d || !d.kurulu) return;
            sonDeneme.clear();
            denemeSayisi.clear();
            haberVer(null);
        });
    }

    // Depo paneline gidip oturum açan kullanıcı geri dönünce beklemeden sorulur
    global.addEventListener('focus', function () { if (sonDeneme.size) yenidenDene(true); });

    function kodlar(urun) {
        return ((urun && urun.barcodes) || []).map(function (b) { return b && b.code ? String(b.code).trim() : ''; }).filter(Boolean);
    }

    /* Raf etiketinin barkodları katalog ürününe eklenir: katalogda barkod
       yoksa ya da Getir'e sonradan barkod eklendiyse. Katalogdaki sıra
       korunur (kartın ana barkodu değişmez). Katalog nesnesine dokunulmaz,
       kopya döner; aynı girdi aynı kopyayı alır. */
    var ekliKopya = typeof WeakMap === 'function' ? new WeakMap() : null;
    function barkodEkle(urun, barkodlar) {
        var var_ = kodlar(urun);
        var eksik = (barkodlar || []).map(String).filter(function (b) { return b && var_.indexOf(b) === -1; });
        if (!eksik.length) return urun;
        var imza = eksik.join(',');
        var h = ekliKopya && ekliKopya.get(urun);
        if (h && h.imza === imza) return h.kopya;
        var kopya = {};
        Object.keys(urun).forEach(function (a) { kopya[a] = urun[a]; });
        kopya.barcodes = (urun.barcodes || []).concat(eksik.map(function (b) { return { code: b }; }));
        if (ekliKopya) ekliKopya.set(urun, { imza: imza, kopya: kopya });
        return kopya;
    }

    /** Getir sonucundan katalog ürünü biçiminde geçici kayıt (katalog dışı). */
    function geciciUrun(u, satir) {
        return {
            id: u.id,
            name: u.ad || (satir && satir.ad) || '',
            image: u.gorsel || (satir && satir.gorsel) || '',
            brand: '',
            category: '',
            shelf: '-',
            barcodes: (u.barkodlar || []).map(function (b) { return { code: b }; }),
            getirDisi: true
        };
    }

    /**
     * Satırın son hâli: katalog eşleşmesi + gerekirse raf etiketi.
     * @param {{ad, gorsel, urunId}} satir
     * @param {object} d  JBUrunEslestir.dizin(katalog)
     * @param {boolean} [sorma]  true: raf etiketine soru açma (yalnız önbellek)
     * @returns {{durum: 'katalog'|'getir'|'hayalet', urun: object|null, getir: object|null, metin: string, raf?: boolean}}
     *   katalog: kataloğumuzdaki ürün; getir: katalogda yok, raf etiketinden
     *   bulundu; hayalet: henüz bulunamadı (metin neden). raf: sonuç raf
     *   etiketinden geldi; kesin: ad ve görsel yetti; gecici: kararsız eşleşme,
 *   raf etiketi cevabı bekleniyor (ya da sorulamıyor)
     */
    function coz(satir, d, sorma) {
        var r = E.eslestir(satir, d);
        // Kesin eşleşme yeter; barkodu yoksa raf etiketine de sorulur
        if (r.kesin && kodlar(r.urun).length) return { durum: 'katalog', urun: r.urun, getir: null, metin: '', kesin: true };
        var guvenli = guvenliMi(r);
        var g = bul(satir);
        if (g) {
            var k = d.byId.get(String(g.id).toLowerCase());
            if (r.kesin) {
                // Katalogda aynı ürün iki kayıtla: barkodlu olan gösterilir
                if (k && k !== r.urun && kodlar(k).length) return { durum: 'katalog', urun: barkodEkle(k, g.barkodlar), getir: null, metin: '', kesin: true, raf: true };
                return { durum: 'katalog', urun: barkodEkle(r.urun, g.barkodlar), getir: null, metin: '', kesin: true, raf: true };
            }
            if (k) return { durum: 'katalog', urun: barkodEkle(k, g.barkodlar), getir: null, metin: '', raf: true };
            return { durum: 'getir', urun: null, getir: g, metin: '', raf: true };
        }
        if (g === undefined && !sorma) iste(satir);
        if (r.kesin) return { durum: 'katalog', urun: r.urun, getir: null, metin: '', kesin: true };
        // Görsel + kısa ad aynı ürünü gösteriyor: o gösterilir, raf etiketi arkada doğrular
        if (r.urun && guvenli) return { durum: 'katalog', urun: r.urun, getir: null, metin: '', gecici: true, guvenli: true };
        // Yalnız adla ya da görselle tahmin: raf etiketi sorulurken tahmin gösterilmez
        if (r.urun && g === undefined && soruluyor(satir)) {
            return { durum: 'hayalet', urun: null, getir: null, metin: METIN.araniyor, tahmin: r.urun };
        }
        // Sorulamıyor ya da Getir bulamadı: tahmin gösterilir (başka dayanak yok)
        if (r.urun) return { durum: 'katalog', urun: r.urun, getir: null, metin: '', gecici: true };
        return { durum: 'hayalet', urun: null, getir: null, metin: durumMetni(satir) };
    }

    /* ------------------------------------------------------------ öğrenme */

    /**
     * Başka kaynağın (franchise sipariş detayı) kesin bağladığı satırı önbelleğe
     * ve hesaba yazar: aynı görsel + ad bir dahaki sefer beklemeden bulunur.
     * @param {{ad, gorsel}} satir
     * @param {{id, ad?, barkodlar?}} urun
     */
    function ogren(satir, urun) {
        if (!satir || !satir.ad || !urun || !/^[a-f0-9]{24}$/i.test(String(urun.id || ''))) return false;
        var k = E.satirAnahtari(satir);
        var id = String(urun.id).toLowerCase();
        var var_ = harita[k] && harita[k].u;
        var barkodlar = (Array.isArray(urun.barkodlar) ? urun.barkodlar : []).map(String).filter(Boolean).slice(0, 16);
        if (var_ && var_.id === id && Date.now() - (harita[k].t || 0) < VAR_MS / 2 &&
            barkodlar.every(function (b) { return var_.barkodlar.indexOf(b) !== -1; })) return false;
        harita[k] = {
            u: { id: id, ad: String(urun.ad || satir.ad || '').slice(0, 200), gorsel: '', barkodlar: barkodlar },
            t: Date.now(), v: SURUM
        };
        kaydet();
        hesapPlanla();
        return true;
    }

    function kullanici() {
        try {
            var o = global.authUtils && global.authUtils.checkAuth();
            return o && o.username && !o.isGuest ? o.username : null;
        } catch (e) { return null; }
    }

    /* Hesap biçimi: { s: 1, l: { anahtar: [id, zaman, ad, barkodlar] } } */
    function hesapBirlestir(v) {
        if (!v || !v.l || typeof v.l !== 'object') return false;
        var degisti = false;
        var simdi = Date.now();
        Object.keys(v.l).forEach(function (k) {
            var x = v.l[k];
            if (!Array.isArray(x) || !/^[a-f0-9]{24}$/.test(String(x[0] || '')) || typeof k !== 'string' || k.length > 400) return;
            var t = Number(x[1]) || 0;
            if (simdi - t >= VAR_MS) return;
            var h = harita[k];
            if (h && (h.t || 0) >= t) return;
            harita[k] = {
                u: { id: String(x[0]), ad: String(x[2] || '').slice(0, 200), gorsel: '', barkodlar: (Array.isArray(x[3]) ? x[3] : []).map(String).slice(0, 16) },
                t: t, v: SURUM
            };
            degisti = true;
        });
        return degisti;
    }

    function bayt(m) { return unescape(encodeURIComponent(m)).length; }

    function hesapMetni() {
        var simdi = Date.now();
        var l = Object.keys(harita).filter(function (k) {
            var h = harita[k];
            return h && h.u && simdi - (h.t || 0) < VAR_MS;
        }).sort(function (a, b) { return (harita[b].t || 0) - (harita[a].t || 0); });
        var cikti = { s: 1, l: {} };
        var boy = 20;
        for (var i = 0; i < l.length; i++) {
            var h = harita[l[i]];
            var deger = [h.u.id, h.t, String(h.u.ad || '').slice(0, 80), (h.u.barkodlar || []).slice(0, 8)];
            var ek = bayt(JSON.stringify(l[i])) + bayt(JSON.stringify(deger)) + 2;
            if (boy + ek > HESAP_SINIR) break;
            cikti.l[l[i]] = deger;
            boy += ek;
        }
        return cikti;
    }

    var hesapZaman = null;
    var hesapOkundu = false;
    function hesapPlanla() {
        if (!kullanici()) return;
        clearTimeout(hesapZaman);
        hesapZaman = setTimeout(hesapYaz, HESAP_GECIKME);
    }

    async function hesapOku() {
        var kim = kullanici();
        if (!kim || !global.jbDb) return null;
        var r = await global.jbDb.from('asistan_ayar').select('veri').eq('username', kim).eq('anahtar', HESAP_ANAHTAR).maybeSingle();
        if (r.error) throw r.error;
        return r.data ? r.data.veri : null;
    }

    /* Önce hesaptakini okur ve birleştirir (başka cihazın öğrendiği kaybolmaz), sonra yazar */
    async function hesapYaz() {
        hesapZaman = null;
        var kim = kullanici();
        if (!kim || !global.jbDb) return;
        try {
            if (hesapBirlestir(await hesapOku())) kaydet();
            var r = await global.jbDb.from('asistan_ayar').upsert(
                { username: kim, anahtar: HESAP_ANAHTAR, veri: hesapMetni(), guncellendi_at: new Date().toISOString() },
                { onConflict: 'username,anahtar' });
            if (r && r.error) throw r.error;
        } catch (e) { /* çevrimdışı ya da oturum yok: önbellekte kalır, sonraki öğrenmede yeniden denenir */ }
    }

    /* Açılışta hesaptakini al: telefonda ya da yeni tarayıcıda da öğrenilmiş satır beklemeden bulunur */
    function hesapAl() {
        if (hesapOkundu) return;
        if (!kullanici() || !global.jbDb) return;
        hesapOkundu = true;
        hesapOku().then(function (v) {
            if (hesapBirlestir(v)) { kaydet(); haberVer(null); }
        }).catch(function () { hesapOkundu = false; });
    }
    setTimeout(hesapAl, 0);
    global.addEventListener('focus', hesapAl);

    global.JBGetirUrun = {
        coz: coz,
        ogren: ogren,
        guvenliMi: guvenliMi,
        soruluyor: soruluyor,
        bul: bul,
        iste: iste,
        durumu: durumu,
        durumMetni: durumMetni,
        geciciUrun: geciciUrun,
        anahtar: function (s) { return E.satirAnahtari(s); },
        dinle: function (f) {
            dinleyiciler.push(f);
            return function () {
                var i = dinleyiciler.indexOf(f);
                if (i > -1) dinleyiciler.splice(i, 1);
            };
        }
    };
})(window);
