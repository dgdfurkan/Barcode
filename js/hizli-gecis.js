/**
 * Jet Barkod: sayfalar arası hızlı geçiş
 *
 * <head>'in ilk betiği. Üç iş yapar:
 *  1) Bu sekmede daha önce bir sayfa açıldıysa <html>'e `jb-gecis` koyar:
 *     açılış perdesi yalnız ilk açılışta görünür, geçişte araya girmez
 *     (css/app-boot.css, js/app-boot.js).
 *  2) Sayfa oturunca kök dizindeki sw.js'e öbür ana sayfaları hazırlatır.
 *     Sonraki geçişte sayfa sunucu beklenmeden açılır.
 *  3) Yeni Görünüm'de sayfayı kabuğa çevirir (js/kabuk.js): sekmeler açık
 *     kalır. Çerçevedeki sayfada `window.JBSekme` hazırdır.
 *
 * Başka sayfaya giden betik `location.replace` yerine `JBGit(adres)` çağırır.
 */
(function () {
    'use strict';

    /* YENİ GÖRÜNÜM (deneme). Yalnız bu tarayıcıda açıldıysa sayfaya giydirilir:
       css/yeni-gorunum.css + js/yeni-gorunum.js. Kapalıyken hiçbir şey yüklenmez.
       Açan düğme: `data-yeni-gorunum`. Ekran bozulursa adres sonuna ?yg=0 kapatır.
       YG aynı zamanda sitenin sürümüdür (hesap menüsünde "Sürüm 29.12.7": gün, ay,
       o günün kaçıncı yayını, a = 1). Her yayında `araclar/surum-artir.py` artırır. */
    var YG = '20261229h';
    var YG_ANAHTAR = 'jb_yeni_gorunum';
    var YG_SAYFA = /^\/(siparisler|arama|sayim|ajanda|yardimcilar|kaldirma|terminal|asistan|itiraz|telegram|hesaplama|mal-kabul|sifirlanan|dusuk-stok|eksikler)\/(index\.html)?$|^\/admin(\.html)?$/;
    var ygAcik = false;
    try {
        var ygAdres = /[?&]yg=([01])/.exec(location.search);
        if (ygAdres) ygAdres[1] === '1' ? localStorage.setItem(YG_ANAHTAR, '1') : localStorage.removeItem(YG_ANAHTAR);
        ygAcik = localStorage.getItem(YG_ANAHTAR) === '1';
    } catch (e) { /* gizli pencere: eski görünüm */ }

    // Kabuğun içinde miyiz (js/kabuk.js)
    var sekme = null;
    try { if (window.parent !== window && window.parent.JBKabuk) sekme = window.parent.JBKabuk.baglan(window); } catch (e) { /* başka site */ }
    window.JBSekme = sekme;
    var pencere = sekme ? window.parent : window;

    window.JBYeniGorunum = {
        acik: ygAcik,
        ac: function (adres) { try { localStorage.setItem(YG_ANAHTAR, '1'); } catch (e) { return; } adres ? pencere.location.assign(adres) : pencere.location.reload(); },
        kapat: function () { try { localStorage.removeItem(YG_ANAHTAR); } catch (e) { /* zaten kapalı */ } pencere.location.replace(location.pathname + location.hash); if (location.hash || sekme) pencere.location.reload(); }
    };

    window.JBYenidenAc = function () { pencere.location.replace(pencere.location.pathname + pencere.location.search); };

    /** Yeni sürümü indirir, sonra yeniler: önce yenilense eski kopya açılırdı. */
    window.JBGuncelle = function (yol) {
        var bitti = false, s = navigator.serviceWorker && navigator.serviceWorker.controller;
        // İndiyse kopyadan açılır (ağ beklenmez), inmediyse sunucudan istenir
        function yenile(e) {
            if (bitti) return;
            bitti = true;
            e && e.data ? window.JBYenidenAc() : pencere.location.reload();
        }
        if (!s) { yenile(); return; }
        var k = new MessageChannel();
        k.port1.onmessage = yenile;
        s.postMessage({ tur: 'jb-guncelle', yol: yol || location.pathname }, [k.port2]);
        setTimeout(yenile, 8000);
    };

    /** Başka sayfaya geçiş. Kabukta sekme değişir, dışında sayfa açılır. */
    window.JBGit = function (adres) { sekme ? sekme.git(new URL(adres, location.href).href) : location.replace(adres); };
    if (sekme) sekmeyiKur();

    function sekmeyiKur() {
        /* Arkadaki sekme kendini gizli sanır: kayıtlarını yazar, yoklamayı durdurur */
        var son = sekme.gorunur();
        Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return !sekme.gorunur(); } });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return sekme.gorunur() ? 'visible' : 'hidden'; } });
        window.addEventListener('visibilitychange', function (e) {
            var g = sekme.gorunur();
            if (g === son) e.stopImmediatePropagation();
            son = g;
        }, true);
        function arkada() { document.documentElement.classList.toggle('jb-arkada', !sekme.onde()); }
        arkada();
        document.documentElement.classList.add('jb-kabukta');
        sekme.gorunurlukDinle(function () {
            arkada();
            if (sekme.gorunur() !== son) document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
        });

        /* Seyrek yoklamalar arkada durur (telefon arkadaki sekmeyi zaten donduruyor);
           sayfa öne gelince visibilitychange ile tazeleniyor. */
        var kur = window.setInterval;
        window.setInterval = function (is, ms) {
            if (typeof is !== 'function' || !(ms >= 2000)) return kur.apply(window, arguments);
            var ek = Array.prototype.slice.call(arguments, 2);
            return kur.call(window, function () { if (sekme.gorunur()) is.apply(window, ek); }, ms);
        };

        window.addEventListener('click', function (e) {
            if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            var a = e.target && e.target.closest && e.target.closest('a[href]');
            if (!a || a.hasAttribute('download') || (a.target && a.target !== '_self')) return;
            var u; try { u = new URL(a.getAttribute('href'), location.href); } catch (x) { return; }
            if (u.origin !== location.origin || !/(\/|\.html)$/.test(u.pathname)) return;
            if (u.pathname === location.pathname && u.search === location.search) return;   // sayfa içi bağlantı
            e.preventDefault();
            sekme.git(u.href);
        });
    }
    document.addEventListener('click', function (e) {
        var d = e.target && e.target.closest && e.target.closest('[data-yeni-gorunum]');
        if (!d) return;
        e.preventDefault();
        ygAcik ? window.JBYeniGorunum.kapat() : window.JBYeniGorunum.ac(d.getAttribute('data-yeni-gorunum') || '');
    });

    /* KABUK: en üstteki pencerede, giriş yapılmışken. Asistan'ın 1.0.32'den eski
       sürümü çerçevelerin içine giremiyor; o bilgisayarda sayfalar tek tek açılır. */
    function kabukOlur() {
        if (!ygAcik || window.parent !== window || document.readyState !== 'loading') return false;
        if (!YG_SAYFA.test(location.pathname) || /^\/admin/.test(location.pathname)) return false;
        try {
            if (window.getirExtensionHelper && !window.getirExtensionHelper.cerceve) return false;
            return !!localStorage.getItem('userSession') && !sessionStorage.getItem('jb_kabuk_yok') && CSS.supports('inset', '0');
        } catch (e) { return false; }
    }
    var kabuk = kabukOlur();
    if (kabuk) {
        /* Sayfanın kalanı <plaintext> içinde yazı olarak kalır, çalışmaz; aynı
           sayfa çerçevede açılır. Kabuk inmezse sayfa eski yolla açılır. */
        /* Android, alttaki tuşların payını yalnız dış pencereye bildiriyor;
           çerçevedeki sayfa 0 sanıp çubuğunu tuşların altına çiziyordu. Orada
           ekranın altına uzanılmaz: tarayıcı sayfayı tuşların üstünde bitirir.
           Yine de pay bildirirse kabuk o kadar kısalır (jb-pay, js/kabuk.js). */
        var android = /Android/i.test(navigator.userAgent);
        if (android) document.documentElement.classList.add('jb-pay');
        document.write('<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no' + (android ? '' : ', viewport-fit=cover') + '">' +
            '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">' +
            '<meta name="apple-mobile-web-app-title" content="Jet Barkod"><meta name="theme-color" content="#1e293b"><link rel="manifest" href="/manifest.json"><title>Jet Barkod</title>' +
            '<link rel="icon" type="image/png" href="/assets/logo.png?v=2"><link rel="apple-touch-icon" sizes="180x180" href="/assets/logo.png?v=2">' +
            '<style>html,body{margin:0;height:100%;overflow:hidden;overscroll-behavior:none;background:#f3f5f8}#kabuk{position:absolute;top:0;left:0;width:100%;height:100vh;height:100dvh}' +
            /* iPhone'da ana ekrandan açılınca 100% ve dvh, durum çubuğu kadar kısa ölçülüyor; altta boş şerit kalıyordu */
            '@supports (-webkit-touch-callout:none){@media (display-mode:standalone){html,body,#kabuk{height:100vh}}}' +
            'html.jb-pay,html.jb-pay body{background:#fff}html.jb-pay #kabuk{height:calc(100vh - env(safe-area-inset-bottom,0px))}' +
            /* env() içeren satır çözülemezse yok sayılmaz, yükseklik 0 olur: dvh bilmeyen tarayıcıya hiç verilmez */
            '@supports (height:100dvh){html.jb-pay #kabuk{height:calc(100dvh - env(safe-area-inset-bottom,0px))}}' +
            '#kabuk iframe{position:absolute;inset:0;width:100%;height:100%;border:0;visibility:hidden;pointer-events:none}#kabuk iframe.acik{visibility:visible;pointer-events:auto}' +
            '#kabukUyari{position:fixed;z-index:2;left:16px;right:16px;bottom:calc(88px + env(safe-area-inset-bottom));margin:auto;max-width:360px;box-sizing:border-box;padding:12px 16px;border-radius:12px;background:#101828;color:#fff;font:600 13px/20px "DM Sans",system-ui,sans-serif;text-align:center;opacity:0;visibility:hidden;transition:opacity 140ms}#kabukUyari.acik{opacity:1;visibility:visible}</style>' +
            '<script src="/js/kabuk.js?v=' + YG + '" onerror="sessionStorage.setItem(\'jb_kabuk_yok\',1);location.reload()"><\/script>' +
            '</head><body><div id="kabuk"></div><div id="kabukUyari" role="status"></div><script>JBKabukBasla()<\/script><plaintext hidden>');
    } else if (ygAcik && document.readyState === 'loading' && YG_SAYFA.test(location.pathname)) {
        document.documentElement.classList.add('yg');
        document.write('<link rel="stylesheet" href="/css/yeni-gorunum.css?v=' + YG + '"><script src="/js/yeni-gorunum.js?v=' + YG + '"><\/script>');
    }

    var ANA_SAYFALAR = ['/siparisler/', '/arama/', '/sayim/', '/ajanda/', '/yardimcilar/'];

    if (!kabuk) try {
        if (sessionStorage.getItem('jb_acik')) document.documentElement.classList.add('jb-gecis');
        sessionStorage.setItem('jb_acik', '1');
    } catch (e) { /* gizli pencere: perde her sayfada görünür, zararı yok */ }

    // Kopyaları kabuk hazırlatır, çerçeveler değil
    if (sekme || !('serviceWorker' in navigator) ||
        !/(^|\.)jetbarkod\.com\.tr$|^localhost$/.test(location.hostname)) return;

    /* Yenile'ye basan yeni sürümü ister. Chrome bunu sw.js'e kendisi söylüyor;
       söylemeyen tarayıcıda sayfa eski çıktıysa bir kez daha yenilenir. */
    function yenilendiMi() {
        try { return performance.getEntriesByType('navigation')[0].type === 'reload'; } catch (e) { return false; }
    }

    // Ekrana dokunulduysa işin ortasında yenilenmez; yeni sürüm sonraki açılışta gelir
    var dokunuldu = false;
    ['pointerdown', 'keydown'].forEach(function (t) {
        window.addEventListener(t, function () { dokunuldu = true; }, { capture: true, passive: true });
    });

    navigator.serviceWorker.addEventListener('message', function (e) {
        if (!kabuk && !dokunuldu && e.data && e.data.tur === 'jb-sayfa-yenilendi' && e.data.yol === location.pathname && yenilendiMi()) {
            location.reload();
        }
    });

    window.addEventListener('load', function () {
        navigator.serviceWorker.register('/sw.js').then(function () {
            return navigator.serviceWorker.ready;
        }).then(function (kayit) {
            var tutumlu = navigator.connection && navigator.connection.saveData;
            setTimeout(function () {
                if (!kayit.active) return;
                kayit.active.postMessage({
                    tur: 'jb-hazirla',
                    sayfalar: tutumlu ? [] : ANA_SAYFALAR,
                    yenilendi: !kabuk && yenilendiMi() ? location.pathname : ''
                });
            }, 2500);
        }).catch(function () { /* hızlandırma şart değil */ });
    });
})();
