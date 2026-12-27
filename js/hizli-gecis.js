/**
 * Jet Barkod: sayfalar arası hızlı geçiş
 *
 * <head>'in ilk betiği. İki iş yapar:
 *  1) Bu sekmede daha önce bir sayfa açıldıysa <html>'e `jb-gecis` koyar:
 *     açılış perdesi yalnız ilk açılışta görünür, geçişte araya girmez
 *     (css/app-boot.css, js/app-boot.js).
 *  2) Sayfa oturunca kök dizindeki sw.js'e öbür ana sayfaları hazırlatır.
 *     Sonraki geçişte sayfa sunucu beklenmeden açılır.
 */
(function () {
    'use strict';

    /* YENİ GÖRÜNÜM (deneme). Yalnız bu tarayıcıda açıldıysa sayfaya giydirilir:
       css/yeni-gorunum.css + js/yeni-gorunum.js. Kapalıyken hiçbir şey yüklenmez.
       Açan düğme: `data-yeni-gorunum`. Ekran bozulursa adres sonuna ?yg=0 kapatır.
       İki dosyadan biri değişince YG artırılır; admin.html'de de aynı satır var. */
    var YG = '20261227a';
    var YG_ANAHTAR = 'jb_yeni_gorunum';
    var YG_SAYFA = /^\/(siparisler|arama|sayim|ajanda|yardimcilar|kaldirma|terminal|asistan|itiraz|telegram|hesaplama|mal-kabul|sifirlanan|dusuk-stok|eksikler)\/(index\.html)?$|^\/admin(\.html)?$/;
    var ygAcik = false;
    try {
        var ygAdres = /[?&]yg=([01])/.exec(location.search);
        if (ygAdres) ygAdres[1] === '1' ? localStorage.setItem(YG_ANAHTAR, '1') : localStorage.removeItem(YG_ANAHTAR);
        ygAcik = localStorage.getItem(YG_ANAHTAR) === '1';
    } catch (e) { /* gizli pencere: eski görünüm */ }
    window.JBYeniGorunum = {
        acik: ygAcik,
        ac: function (adres) { try { localStorage.setItem(YG_ANAHTAR, '1'); } catch (e) { return; } adres ? location.assign(adres) : location.reload(); },
        kapat: function () { try { localStorage.removeItem(YG_ANAHTAR); } catch (e) { /* zaten kapalı */ } location.replace(location.pathname + location.hash); if (location.hash) location.reload(); }
    };
    document.addEventListener('click', function (e) {
        var d = e.target && e.target.closest && e.target.closest('[data-yeni-gorunum]');
        if (!d) return;
        e.preventDefault();
        ygAcik ? window.JBYeniGorunum.kapat() : window.JBYeniGorunum.ac(d.getAttribute('data-yeni-gorunum') || '');
    });
    if (ygAcik && document.readyState === 'loading' && YG_SAYFA.test(location.pathname)) {
        document.documentElement.classList.add('yg');
        document.write('<link rel="stylesheet" href="/css/yeni-gorunum.css?v=' + YG + '"><script src="/js/yeni-gorunum.js?v=' + YG + '"><\/script>');
    }

    var ANA_SAYFALAR = ['/siparisler/', '/arama/', '/sayim/', '/ajanda/', '/yardimcilar/'];

    try {
        if (sessionStorage.getItem('jb_acik')) document.documentElement.classList.add('jb-gecis');
        sessionStorage.setItem('jb_acik', '1');
    } catch (e) { /* gizli pencere: perde her sayfada görünür, zararı yok */ }

    if (!('serviceWorker' in navigator) ||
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
        if (!dokunuldu && e.data && e.data.tur === 'jb-sayfa-yenilendi' && e.data.yol === location.pathname && yenilendiMi()) {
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
                    yenilendi: yenilendiMi() ? location.pathname : ''
                });
            }, 2500);
        }).catch(function () { /* hızlandırma şart değil */ });
    });
})();
