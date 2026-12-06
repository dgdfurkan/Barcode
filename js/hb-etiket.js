/**
 * Hızlı Bul etiketleri: site tarafı (tanım, depo listesi, dizin)
 * ============================================================================
 *
 * TANIM (hesapta, asistan_ayar.anahtar = "hbEtiketler")
 *   { surum: 1, zaman, etiketler: [{ id, ad, renk, acik,
 *       urunler: [{id, ad}],          elle seçilen ürünler
 *       alt:     [{id, ad, ust}],     Getir alt kategorileri (birden çok)
 *       haric:   [{id, ad}] }] }      alt kategoriden gelip istenmeyenler
 *
 * DEPO LİSTESİ (bu tarayıcıda, IndexedDB "hbDepo_<depo>")
 *   Franchise panelinin Mevcut Stok isteği; sayfa sayfa, 1 sn arayla,
 *   stoğu 0 olanlar dahil. Günde bir kez tazelenir.
 *   Ürün: { id, ad, kisa, gorsel, g: [görsel anahtarı], alt, altAd, ust, barkodlar }
 *
 * DİZİN (hesapta, etiket başına "hbEtiketDizin_<id>")
 *   Asistan sipariş satırını (ad + görsel) bununla etikete bağlar.
 *   Kurulumu: jet-barkod-asistan/ortak/etiket-dizin.js (ortak çekirdek).
 *
 * window.JBHbEtiket
 *   .tanimOku() → tanım | null           .tanimYaz(tanim)
 *   .depoListesi({zorla, ilerleme, sinyal}) → { urunler, zaman, depo }
 *   .dizinYaz(tanim, liste) → { yazilan, silinen, etiketler }
 *   .gunluk() → arka planda: liste bayatsa tazele, dizini yeniden yaz
 *   .eskiKategoriler() → Hızlı Bul'un kelime kategorileri (ilk kurulum için)
 * ============================================================================
 */
(function (global) {
    'use strict';

    if (global.JBHbEtiket) return;

    var TANIM = 'hbEtiketler';
    var DIZIN_ONEK = 'hbEtiketDizin_';
    var ESKI = 'hizliBulKategoriler';
    var SAYFA = 100;
    var SAYFA_ARASI_MS = 1000;
    var AZAMI_SAYFA = 150;
    var BAYAT_MS = 20 * 60 * 60 * 1000;   // günlük tazeleme (gün içinde saat kaymasın diye 20 sa)
    var KILIT = 'jb_hb_tarama_kilit';
    var IMZA = 'jb_hb_dizin_imza';
    var SATIR_SINIR = 60000;               // asistan_ayar satırı 64 KB
    var KIMLIK = /^[0-9a-f]{24}$/;
    var SON_DEPO = 'hbDepoSon';

    function hata(kod, metin) { var h = new Error(metin || kod); h.kod = kod; return h; }
    function bekle(ms) { return new Promise(function (c) { setTimeout(c, ms); }); }

    function kullanici() {
        try {
            var o = global.authUtils && global.authUtils.checkAuth();
            return o && o.username ? o.username : null;
        } catch (e) { return null; }
    }

    /* ------------------------------------------------------------ hesap */

    async function hesapOku(anahtar) {
        var kim = kullanici();
        if (!kim || !global.jbDb) throw hata('oturum', 'Jet Barkod oturumu yok.');
        var r = await global.jbDb.from('asistan_ayar').select('veri').eq('username', kim).eq('anahtar', anahtar).maybeSingle();
        if (r.error) throw hata('sunucu', 'Hesap okunamadı.');
        return r.data ? r.data.veri : null;
    }

    async function tanimOku() {
        var v = await hesapOku(TANIM);
        if (!v || !Array.isArray(v.etiketler)) return null;
        return v;
    }

    async function tanimYaz(tanim) {
        var kim = kullanici();
        if (!kim) throw hata('oturum', 'Jet Barkod oturumu yok.');
        tanim.surum = 1;
        tanim.zaman = Date.now();
        var govde = JSON.stringify(tanim);
        if (govde.length > SATIR_SINIR) throw hata('buyuk', 'Etiket tanımı çok büyük. Tek tek ürün yerine alt kategori seçin.');
        var r = await global.jbDb.from('asistan_ayar').upsert({ username: kim, anahtar: TANIM, veri: tanim, guncellendi_at: new Date().toISOString() }, { onConflict: 'username,anahtar' });
        if (r.error) throw hata('sunucu', 'Etiketler kaydedilemedi.');
        return tanim;
    }

    async function eskiKategoriler() {
        try {
            var v = await hesapOku(ESKI);
            var l = v && Array.isArray(v.veri) ? v.veri : (Array.isArray(v) ? v : null);
            return l || [];
        } catch (e) { return []; }
    }

    /* ------------------------------------------------------------ depo listesi */

    function metin(n) { return n ? String(n.tr || n.en || '').replace(/\s+/g, ' ').trim() : ''; }

    function urunCoz(row) {
        var id = String(row && (row.id || row._id || row.product) || '').toLowerCase();
        if (!KIMLIK.test(id)) return null;
        var D = global.JBEtiketDizin;
        var gorsel = (row.picURL && (row.picURL.tr || row.picURL.en)) || '';
        var g = [];
        [gorsel].concat(row.picURLs && Array.isArray(row.picURLs.tr) ? row.picURLs.tr : [])
            .concat(row.squareThumbnailURL ? [row.squareThumbnailURL.tr || ''] : [])
            .forEach(function (adres) { var k = D.gorselAnahtari(adres); if (k && g.indexOf(k) < 0) g.push(k); });
        var sc = row.subCategory && typeof row.subCategory === 'object' ? row.subCategory : null;
        var barkodlar = [];
        var pi = row.packagingInfo || {};
        ['1', '2', '3', '4'].forEach(function (k) {
            (pi[k] && Array.isArray(pi[k].barcodes) ? pi[k].barcodes : []).forEach(function (b) {
                var c = String(b).trim();
                if (c && barkodlar.indexOf(c) < 0) barkodlar.push(c);
            });
        });
        return {
            id: id,
            ad: (metin(row.fullName) || metin(row.name) || metin(row.shortName) || 'Adsız ürün').slice(0, 160),
            kisa: metin(row.shortName).slice(0, 160),
            gorsel: /^https:\/\/[a-z0-9.-]+\.getir\.com\//i.test(gorsel) ? gorsel.split('?')[0] : '',
            g: g,
            alt: sc ? String(sc._id || sc.id || '') : '',
            altAd: sc ? metin(sc.name) : '',
            ust: row.category && row.category.name ? metin(row.category.name) : '',
            barkodlar: barkodlar.slice(0, 12)
        };
    }

    function kilitAl() {
        try {
            var k = Number(localStorage.getItem(KILIT)) || 0;
            if (Date.now() - k < 3 * 60 * 1000) return false;
            localStorage.setItem(KILIT, String(Date.now()));
        } catch (e) { /* özel pencere */ }
        return true;
    }
    function kilitTazele() { try { localStorage.setItem(KILIT, String(Date.now())); } catch (e) { /* sessiz */ } }
    function kilitBirak() { try { localStorage.removeItem(KILIT); } catch (e) { /* sessiz */ } }

    async function oturum() {
        if (!global.franchiseOturum) throw hata('oturum', 'Franchise oturumu okunamadı.');
        try { return await global.franchiseOturum.al(false); } catch (e) {
            if (e && e.kod === 'depo') throw hata('depo', 'Depo bilgisi yok. Franchise panelini bir kez açın.');
            throw hata('oturum', 'Franchise oturumu yok. Franchise panelini açın, Asistan oturumu yakalasın.');
        }
    }

    /**
     * @param {{zorla?: boolean, yalnizEldeki?: boolean, ilerleme?: function({sayfa, toplamSayfa, urun}), sinyal?: AbortSignal}} sec
     */
    async function depoListesi(sec) {
        sec = sec || {};
        var o = null, oHata = null;
        try { o = await oturum(); } catch (e) { oHata = e; }
        // Oturum yokken de son taranan depo listesi okunabilsin (düzenleme için)
        var anahtar = o ? 'hbDepo_' + o.depo : await global.JBKv.al(SON_DEPO);
        var eldeki = anahtar ? await global.JBKv.al(anahtar) : null;
        if (!eldeki || !Array.isArray(eldeki.urunler)) eldeki = null;
        if (sec.yalnizEldeki) return eldeki;
        if (!sec.zorla && eldeki && Date.now() - eldeki.zaman < BAYAT_MS) return eldeki;
        if (!o) { if (eldeki && !sec.zorla) return eldeki; throw oHata; }
        if (!kilitAl()) {
            if (eldeki) return eldeki;
            throw hata('mesgul', 'Başka bir sekme depo listesini güncelliyor. Biraz sonra yeniden deneyin.');
        }
        try {
            var urunler = [];
            var gorulen = new Set();
            var toplamSayfa = 0;
            for (var s = 0; s < AZAMI_SAYFA; s++) {
                if (s) await bekle(SAYFA_ARASI_MS);
                if (sec.sinyal && sec.sinyal.aborted) throw hata('iptal', 'Durduruldu.');
                kilitTazele();
                var r = await global.franchiseOturum.istek('/stocks?limit=' + SAYFA + '&offset=' + (s * SAYFA), {
                    method: 'POST', govde: { warehouseIds: [o.depo], sort: { available: -1 } }
                });
                if (!r.ok) throw hata('getir', 'Getir cevap vermedi (' + r.status + ').');
                var j = await r.json().catch(function () { return null; });
                if (!j || !Array.isArray(j.data)) throw hata('getir', 'Getir cevabı okunamadı.');
                j.data.forEach(function (row) {
                    var u = urunCoz(row);
                    if (u && !gorulen.has(u.id)) { gorulen.add(u.id); urunler.push(u); }
                });
                var toplam = Number(j.total) || 0;
                toplamSayfa = Math.max(s + 1, Math.ceil(toplam / SAYFA));
                if (sec.ilerleme) sec.ilerleme({ sayfa: s + 1, toplamSayfa: toplamSayfa, urun: urunler.length });
                if (j.data.length < SAYFA || (s + 1) * SAYFA >= toplam) break;
            }
            if (!urunler.length) throw hata('bos', 'Depoda ürün bulunamadı.');
            var kayit = { depo: o.depo, zaman: Date.now(), urunler: urunler };
            await global.JBKv.koy(anahtar, kayit);
            await global.JBKv.koy(SON_DEPO, anahtar);
            return kayit;
        } finally {
            kilitBirak();
        }
    }

    /* ------------------------------------------------------------ dizin */

    function gorselGecmisi() {
        if (global.JB_GORSEL_GECMISI) return Promise.resolve(global.JB_GORSEL_GECMISI);
        return betik('/veri/gorsel-gecmisi.js?v=' + (global.JB_GORSEL_GECMISI_V || '1')).then(function () {
            return global.JB_GORSEL_GECMISI || {};
        }, function () { return {}; });
    }

    function betik(adres) {
        return new Promise(function (coz, red) {
            var s = document.createElement('script');
            s.src = adres;
            s.async = true;
            s.onload = function () { coz(); };
            s.onerror = function () { red(new Error(adres)); };
            document.head.appendChild(s);
        });
    }

    function sigdir(e) {
        // Satır sınırını aşarsa anahtarlar kısaltılır (çok nadir: binlerce ürünlük etiket)
        var v = { surum: 1, ad: e.ad, renk: e.renk, sira: e.sira, urun: e.urun, g: e.g, a: e.a, belirsiz: e.belirsiz, zaman: Date.now() };
        while (JSON.stringify(v).length > SATIR_SINIR && (v.g.length || v.a.length)) {
            v.g = v.g.slice(0, Math.floor(v.g.length * 0.8));
            v.a = v.a.slice(0, Math.floor(v.a.length * 0.8));
            v.kesik = true;
        }
        return v;
    }

    /** @param {{urunler: Array, zaman: number}} liste  depoListesi() sonucu */
    async function dizinYaz(tanim, liste) {
        var urunler = liste && Array.isArray(liste.urunler) ? liste.urunler : [];
        var kim = kullanici();
        if (!kim) throw hata('oturum', 'Jet Barkod oturumu yok.');
        var gecmis = await gorselGecmisi();
        var dizin = global.JBEtiketDizin.kur(tanim, urunler, gecmis);
        var satirlar = dizin.etiketler.map(function (e) {
            return { username: kim, anahtar: DIZIN_ONEK + e.id, veri: sigdir(e), guncellendi_at: new Date().toISOString() };
        });
        if (satirlar.length) {
            var r = await global.jbDb.from('asistan_ayar').upsert(satirlar, { onConflict: 'username,anahtar' });
            if (r.error) throw hata('sunucu', 'Etiket dizini yazılamadı.');
        }
        // Silinen ya da kapatılan etiketin satırı kalmasın
        var var_ = await global.jbDb.from('asistan_ayar').select('anahtar').eq('username', kim).like('anahtar', DIZIN_ONEK + '*');
        var silinecek = (var_.data || []).map(function (x) { return x.anahtar; }).filter(function (a) {
            return !satirlar.some(function (s) { return s.anahtar === a; });
        });
        if (silinecek.length) await global.jbDb.from('asistan_ayar').delete().eq('username', kim).in('anahtar', silinecek);
        try { localStorage.setItem(IMZA, imza(tanim, liste)); } catch (e) { /* sessiz */ }
        asistanaHaber();
        return { yazilan: satirlar.length, silinen: silinecek.length, etiketler: dizin.etiketler };
    }

    function imza(tanim, liste) {
        return String(tanim && tanim.zaman || 0) + ':' + (liste && liste.urunler ? liste.urunler.length : 0) + ':' + (liste && liste.zaman || 0);
    }

    function asistanaHaber() {
        try { global.postMessage({ type: 'JB_ETIKET_GUNCELLENDI' }, location.origin); } catch (e) { /* sessiz */ }
    }

    /** Sayfa açılışında sessizce: tanım varsa ve depo listesi bayatsa tazele, dizini yeniden yaz */
    async function gunluk() {
        try {
            var tanim = await tanimOku();
            if (!tanim || !tanim.etiketler.some(function (e) { return e && e.acik !== false; })) return;
            var liste = await depoListesi({});
            var eski = '';
            try { eski = localStorage.getItem(IMZA) || ''; } catch (e) { /* sessiz */ }
            if (eski === imza(tanim, liste)) return;
            await dizinYaz(tanim, liste);
        } catch (e) { /* oturum yok, Getir kapalı: yarın yine */ }
    }

    global.JBHbEtiket = {
        tanimOku: tanimOku, tanimYaz: tanimYaz, depoListesi: depoListesi, dizinYaz: dizinYaz,
        gunluk: gunluk, eskiKategoriler: eskiKategoriler, urunCoz: urunCoz
    };
})(window);
