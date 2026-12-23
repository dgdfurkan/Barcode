/**
 * Depo paneli jetonunu arka plana iletir (görünmez, her zaman açık)
 * ============================================================================
 *
 * Sayfa köprüsü (sayfa-koprusu.js) panelin kendi isteklerinden yakaladığı
 * jetonu `JB_JETON` olarak yayınlıyor. Burası onu, adresteki depo kimliğiyle
 * birlikte arka plana verir; arka plan (arka-plan/depo-jeton.js) Jet Barkod
 * hesabına yazar. Ürün aramadaki Ürün Hareketi penceresi telefonda da bu
 * jetonla çalışır.
 *
 * Getir'e kendisi istek atmaz; Mal Kabul ürün sorusunu sayfa köprüsüne aktarır.
 * ============================================================================
 */
(function (global) {
    'use strict';

    if (global.__jbaDepoJeton) return;
    global.__jbaDepoJeton = true;

    function depo() {
        var m = /^\/r\/([a-f0-9]{24})(?:\/|$)/i.exec(location.pathname);
        return m ? m[1].toLowerCase() : null;
    }

    global.addEventListener('message', function (e) {
        if (e.source !== global || e.origin !== location.origin) return;
        var d = e.data;
        if (!d || d.type !== 'JB_JETON' || typeof d.jeton !== 'string') return;
        var k = depo();
        if (!k) return;
        try {
            chrome.runtime.sendMessage({ type: 'JBA_DEPO_JETON', jeton: d.jeton, depo: k }, function () { void chrome.runtime.lastError; });
        } catch (err) { /* yetim bağlam */ }
    });

    /* Siteden oturum tazeleme (arka-plan/depo-jeton.js djTazele): köprü
       yakaladığı son jetonu yeniden duyurur, yukarıdaki dinleyici gönderir. */
    try {
        chrome.runtime.onMessage.addListener(function (m) {
            if (!m || m.type !== 'JBA_DEPO_JETON_ISTE') return false;
            try { global.postMessage({ type: 'JB_JETON_SOR' }, location.origin); } catch (e) { /* sessiz */ }
            return false;
        });
    } catch (e) { /* yetim bağlam */ }

    /* Mal Kabul Talepleri: arka plan (arka-plan/talep-formu.js) katalogda olmayan
       ürünlerin adını açık panel sekmesine soruyor; soru sayfa köprüsüne gider. */
    var urunNo = 0;
    function urunBilgisiSor(idler) {
        return new Promise(function (coz) {
            var no = 'u' + Date.now() + '-' + (++urunNo);
            var bitti = false;
            function dinle(e) {
                if (e.source !== global || e.origin !== location.origin) return;
                var d = e.data;
                if (!d || d.type !== 'JB_URUN_BILGI' || d.no !== no) return;
                bitir(d.sonuc || { ok: false });
            }
            function bitir(v) {
                if (bitti) return;
                bitti = true;
                global.removeEventListener('message', dinle);
                coz(v);
            }
            global.addEventListener('message', dinle);
            setTimeout(function () { bitir({ ok: false, sebep: 'zaman aşımı' }); }, 15000);
            global.postMessage({ type: 'JB_URUN_BILGI_SOR', no: no, idler: idler }, location.origin);
        });
    }
    try {
        chrome.runtime.onMessage.addListener(function (m, gonderen, cevapla) {
            if (!m || m.type !== 'JBA_URUN_BILGI_SOR') return false;
            urunBilgisiSor(Array.isArray(m.idler) ? m.idler.slice(0, 100) : []).then(cevapla);
            return true;
        });
    } catch (e) { /* yetim bağlam */ }

    /* Mal Kabul: hasar talebinin araç plakası, o günün Merkez Depoya İade
       Teslimatı kaydından (sayfa köprüsü panelin kendi iki isteğini atar) */
    var plakaNo = 0;
    function iadePlakasiSor(gun) {
        return new Promise(function (coz) {
            var no = 'p' + Date.now() + '-' + (++plakaNo);
            var bitti = false;
            function dinle(e) {
                if (e.source !== global || e.origin !== location.origin) return;
                var d = e.data;
                if (!d || d.type !== 'JB_IADE_PLAKA' || d.no !== no) return;
                bitir(d.sonuc || { ok: false });
            }
            function bitir(v) {
                if (bitti) return;
                bitti = true;
                global.removeEventListener('message', dinle);
                coz(v);
            }
            global.addEventListener('message', dinle);
            setTimeout(function () { bitir({ ok: false, sebep: 'zaman aşımı' }); }, 15000);
            global.postMessage({ type: 'JB_IADE_PLAKA_SOR', no: no, gun: gun }, location.origin);
        });
    }
    try {
        chrome.runtime.onMessage.addListener(function (m, gonderen, cevapla) {
            if (!m || m.type !== 'JBA_IADE_PLAKA_SOR') return false;
            iadePlakasiSor(String(m.gun || '').slice(0, 10)).then(cevapla);
            return true;
        });
    } catch (e) { /* yetim bağlam */ }

    /* Siparişte katalog dışı ürün (arka-plan/getir-urun.js): satırlar sayfa
       köprüsüne gider, köprü raf etiketinin ürün aramasını panelin kendi
       başlıklarıyla atar. Arama 1,1 sn arayla; süre satır sayısına göre. */
    var aramaNo = 0;
    function getirUrunSor(satirlar) {
        return new Promise(function (coz) {
            var no = 'g' + Date.now() + '-' + (++aramaNo);
            var bitti = false;
            function dinle(e) {
                if (e.source !== global || e.origin !== location.origin) return;
                var d = e.data;
                if (!d || d.type !== 'JB_GETIR_URUN' || d.no !== no) return;
                bitir(d.sonuc || { ok: false });
            }
            function bitir(v) {
                if (bitti) return;
                bitti = true;
                global.removeEventListener('message', dinle);
                coz(v);
            }
            global.addEventListener('message', dinle);
            setTimeout(function () { bitir({ ok: false, sebep: 'zaman aşımı' }); }, 10000 + satirlar.length * 5000);
            global.postMessage({ type: 'JB_GETIR_URUN_SOR', no: no, satirlar: satirlar }, location.origin);
        });
    }
    try {
        chrome.runtime.onMessage.addListener(function (m, gonderen, cevapla) {
            if (!m || m.type !== 'JBA_GETIR_URUN_SOR') return false;
            getirUrunSor(Array.isArray(m.satirlar) ? m.satirlar.slice(0, 12) : []).then(cevapla);
            return true;
        });
    } catch (e) { /* yetim bağlam */ }

    // Köprü jetonu biz dinlemeye başlamadan yayınlamış olabilir
    try { global.postMessage({ type: 'JB_JETON_SOR' }, location.origin); } catch (e) { /* sessiz */ }
})(window);
