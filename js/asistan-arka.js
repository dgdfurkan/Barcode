/**
 * Jet Barkod. Asistan'lı bilgisayarda sayfa açılışındaki sessiz işler
 * ============================================================================
 *
 * js/asistan-koprusu.js, Asistan selam verince bunu yükler (telefonda ve
 * Asistan'sız bilgisayarda hiç yüklenmez). İki iş:
 *
 *   1. Asistan güncellemesi (js/asistan-guncelle.js): klasör bağlıysa ve
 *      izin varsa yeni sürümü yazar, Asistan kendini yeniler.
 *   2. Hızlı Bul etiketleri (js/hb-etiket.js): etiket tanımlıysa depo
 *      listesini günde bir kez tazeler, dizini hesaba yazar.
 *
 * İkisi de sayfanın kendi işinden sonra, boşta çalışır.
 * ============================================================================
 */
(function (global) {
    'use strict';

    if (global.__jbAsistanArka) return;
    global.__jbAsistanArka = true;

    var V = '20261206a';
    var GUNCELLE_SON = 'jb_asistan_guncelle_son';
    var ETIKET_SON = 'jb_hb_gunluk_son';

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

    /** Aynı iş bütün sekmelerde en çok `ms`'de bir */
    function vakti(anahtar, ms) {
        try {
            var son = Number(localStorage.getItem(anahtar)) || 0;
            if (Date.now() - son < ms) return false;
            localStorage.setItem(anahtar, String(Date.now()));
        } catch (e) { /* özel pencere */ }
        return true;
    }

    async function guncelleme() {
        if (!global.isSecureContext || typeof global.showDirectoryPicker !== 'function') return;
        if (!global.JBKv) await betik('/js/jb-kv.js?v=' + V);
        if (!global.JBAsistanGuncelle) await betik('/js/asistan-guncelle.js?v=' + V);
        // Klasör bağlı değilse hiçbir şey yapma (ağ isteği de yok)
        var d = await global.JBAsistanGuncelle.durum();
        if (!d.bagli) return;
        if (d.izin === 'granted' && !vakti(GUNCELLE_SON, 10 * 60 * 1000)) return;
        await global.JBAsistanGuncelle.otomatik();
    }

    async function etiketler() {
        if (!global.jbDb || !global.authUtils) return;
        if (!vakti(ETIKET_SON, 60 * 60 * 1000)) return;
        if (!global.JBKv) await betik('/js/jb-kv.js?v=' + V);
        if (!global.franchiseOturum) await betik('/js/franchise-oturum.js?v=20261205d');
        if (!global.JBEtiketDizin) await betik('/jet-barkod-asistan/ortak/etiket-dizin.js?v=' + V);
        if (!global.JBHbEtiket) await betik('/js/hb-etiket.js?v=' + V);
        await global.JBHbEtiket.gunluk();
    }

    function basla() {
        guncelleme().catch(function () { /* sessiz */ }).then(function () {
            return etiketler();
        }).catch(function () { /* sessiz */ });
    }

    var bosta = global.requestIdleCallback || function (f) { return setTimeout(f, 1); };
    setTimeout(function () { bosta(basla, { timeout: 5000 }); }, 3000);
})(window);
