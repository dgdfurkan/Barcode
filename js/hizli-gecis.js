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
