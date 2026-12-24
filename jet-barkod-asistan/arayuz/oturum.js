/**
 * Asistan penceresi > Durum > Oturumlar
 * ============================================================================
 *
 * Bilgi arka plandan gelir (arka-plan/oturum-durum.js); jetonun kendisi bu
 * pencereye hiç gelmez, yalnız saatleri gelir. Pencere açıkken oturum bilgisi
 * değişirse ve her 5 sn'de bir yeniden okunur. Yenile yalnız basınca çalışır.
 * ============================================================================
 */
(function () {
    'use strict';

    var kart = document.getElementById('oturumlar');
    if (!kart) return;
    var menuOzet = document.getElementById('durumOzet');
    var mesgul = {};     // tur → true: yenileniyor, satır metni ezilmesin
    var mesaj = {};      // tur → { metin, bitis } yenilemenin sonucu
    var eksikIzin = [];

    function iki(n) { return (n < 10 ? '0' : '') + n; }
    function saat(ms) { var d = new Date(ms); return iki(d.getHours()) + ':' + iki(d.getMinutes()); }
    function gunFarki(ms) {
        var a = new Date(ms), b = new Date();
        return Math.round((new Date(a.getFullYear(), a.getMonth(), a.getDate()) - new Date(b.getFullYear(), b.getMonth(), b.getDate())) / 86400000);
    }
    function an(ms) {
        var f = gunFarki(ms);
        if (f === 0) return 'bugün ' + saat(ms);
        if (f === 1) return 'yarın ' + saat(ms);
        if (f === -1) return 'dün ' + saat(ms);
        var d = new Date(ms);
        return iki(d.getDate()) + '.' + iki(d.getMonth() + 1) + ' ' + saat(ms);
    }

    /* Her satır: { sinif: acik | bekliyor | bozuk, rozet, detay, kisa } ; kisa menüde görünür */
    function franchise(v) {
        var f = v.franchise, bayi = v.sekme.bayi > 0;
        if (!f) return { sinif: 'bozuk', rozet: 'Yok', detay: bayi ? 'Bayi paneli açık ama oturumu daha görülmedi. Yenile\'ye bas.' : 'Bayi paneli açık değil. Yenile\'ye bas, açılsın.', kisa: 'Bayi oturumu yok' };
        if (f.exp && f.exp * 1000 < Date.now() + 30000) {
            return { sinif: 'bozuk', rozet: 'Süresi Doldu', detay: 'Bitiş ' + an(f.exp * 1000) + '. ' + (bayi ? 'Bayi paneli açık ama o zamandan beri istek atmadı. Yenile\'ye bas.' : 'Bayi paneli açık değil. Yenile\'ye bas, açılsın.'), kisa: 'Bayi oturumu doldu' };
        }
        if (v.sonuc && v.sonuc.ok === false && v.sonuc.iat === f.iat) {
            return { sinif: 'bozuk', rozet: 'Reddedildi', detay: 'Getir bu oturumu kabul etmedi (' + an(v.sonuc.z) + '). Bayi paneline yeniden giriş yap, sonra Yenile\'ye bas.', kisa: 'Bayi oturumu reddedildi' };
        }
        var kabul = v.sonuc && v.sonuc.ok && v.sonuc.iat === f.iat ? ' Getir kabul etti: ' + an(v.sonuc.z) + '.' : '';
        return { sinif: 'acik', rozet: 'Aktif', detay: 'Kurye ve stok bunu kullanır. ' + (f.exp ? 'Bitiş ' + an(f.exp * 1000) + '.' : '') + (f.kaynak === 'hesap' ? ' Hesaptan alındı.' : '') + kabul };
    }
    function depo(v) {
        var d = v.depo, gecerli = d && d.exp && d.exp * 1000 > Date.now();
        var firinYeni = v.firin && v.firin.zaman && Date.now() - v.firin.zaman < 3 * 60000;
        if (!v.sekme.depo) return { sinif: 'bekliyor', rozet: 'Kapalı', detay: 'Depo paneli açık değil. Fırın ve kurye bildirimi için Siparişler ekranını aç.' };
        if (firinYeni && v.firin.sorun) return { sinif: 'bozuk', rozet: 'Sorun Var', detay: 'Fırın: ' + v.firin.metin, kisa: 'Depo paneli sorunlu' };
        if (gecerli || (firinYeni && !v.firin.sorun)) {
            return { sinif: 'acik', rozet: 'Aktif', detay: 'Fırın bunu kullanır. Panel açıkken kendini yeniler' + (d && d.z ? ', son ' + an(d.z) : '') + '.' };
        }
        return { sinif: 'bekliyor', rozet: 'Bekliyor', detay: d && d.exp ? 'Bitiş ' + an(d.exp * 1000) + '. Panel istek atınca kendiliğinden yenilenir.' : 'Panel daha istek atmadı. Birkaç saniye bekle ya da Yenile\'ye bas.' };
    }
    function hesap(v) {
        if (!v.hesap) return { sinif: 'bozuk', rozet: 'Yok', detay: 'Bu bilgisayarda jetbarkod.com.tr\'yi aç ve giriş yap.', kisa: 'Jet Barkod girişi yok' };
        var g = v.gonderim;
        if (v.izin.indexOf('https://api.flowcobalt.com/*') > -1) {
            return { sinif: 'bozuk', rozet: 'Aktarılamıyor', detay: 'Chrome izni kapalı, telefona güncel oturum gitmiyor. Aşağıdan İzin Ver\'e bas.', kisa: 'Site izni kapalı' };
        }
        if (g && g.sonuc && !/^(yazıldı|hesaptaki)/.test(g.sonuc)) {
            return { sinif: 'bozuk', rozet: 'Aktarılamıyor', detay: 'Oturum telefona aktarılamadı: ' + g.sonuc + ' (' + an(g.z) + '). Dakikada bir yeniden denenir.', kisa: 'Hesaba aktarılamıyor' };
        }
        return { sinif: 'acik', rozet: 'Aktif', detay: 'Bayi oturumunu telefona ve diğer bilgisayarlara taşır.' + (g && g.z ? ' Son aktarım ' + an(g.z) + '.' : '') };
    }
    function izin(v) {
        if (!v.izin.length) return { sinif: 'acik', rozet: 'Tam', detay: 'Chrome, Asistan\'ın gerekli sitelere erişmesine izin veriyor.', dugme: false };
        var adlar = v.izin.map(function (h) { return h.replace(/^https:\/\//, '').replace(/\/\*$/, ''); });
        return { sinif: 'bozuk', rozet: 'Eksik', detay: 'Kapalı: ' + adlar.slice(0, 2).join(', ') + (adlar.length > 2 ? ' ve ' + (adlar.length - 2) + ' site daha' : '') + '. İzin Ver\'e bas, çıkan soruyu onayla.', kisa: 'Site izni kapalı', dugme: true };
    }

    function yaz(tur, s) {
        var el = kart.querySelector('[data-oturum="' + tur + '"]');
        var nokta = el.querySelector('.nokta'), rozet = el.querySelector('.oturum__rozet'), detay = el.querySelector('.oturum__detay'), d = el.querySelector('button');
        nokta.className = 'nokta ' + s.sinif;
        rozet.className = 'modul__durum oturum__rozet ' + s.sinif;
        rozet.textContent = s.rozet;
        var m = mesaj[tur];
        if (m && m.bitis < Date.now()) m = mesaj[tur] = null;
        var metin = mesgul[tur] ? 'Yenileniyor, 20 saniye sürebilir...' : m ? m.metin : s.detay;
        if (detay.textContent !== metin) detay.textContent = metin;
        detay.title = metin;
        d.disabled = !!mesgul[tur] || s.dugme === false;
    }

    function ciz(v) {
        if (!v) return;
        eksikIzin = v.izin;
        var s = { franchise: franchise(v), depo: depo(v), hesap: hesap(v), izin: izin(v) };
        Object.keys(s).forEach(function (t) { yaz(t, s[t]); });
        var ilk = ['izin', 'franchise', 'hesap', 'depo'].map(function (t) { return s[t]; }).filter(function (x) { return x.kisa; })[0];
        if (menuOzet) {
            if (ilk) { menuOzet.classList.add('is-sorun'); menuOzet.textContent = ilk.kisa; }
            else if (menuOzet.classList.contains('is-sorun')) { menuOzet.classList.remove('is-sorun'); menuOzet.textContent = 'Oturumlar tamam'; }
        }
    }

    function oku() {
        chrome.runtime.sendMessage({ type: 'JBA_OTURUM_SOR' }, function (v) { void chrome.runtime.lastError; ciz(v); });
    }

    function izinIste() {
        if (!eksikIzin.length) return;
        // Chrome'un kendi sorusu çıkar; kullanıcı onaylar
        chrome.permissions.request({ origins: eksikIzin }, function (verildi) {
            var hata = chrome.runtime.lastError;
            if (hata || !verildi) {
                mesaj.izin = { metin: 'İzin verilmedi. Chrome > Uzantılar > Jet Barkod Asistan > Ayrıntılar > Site erişimi: "Tüm sitelerde" seç.', bitis: Date.now() + 30000 };
            }
            oku();
        });
    }

    kart.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-yenile]');
        if (!b || b.disabled) return;
        var tur = b.getAttribute('data-yenile');
        if (tur === 'izin') { izinIste(); return; }
        mesgul[tur] = true;
        b.disabled = true;
        kart.querySelector('[data-oturum="' + tur + '"] .oturum__detay').textContent = 'Yenileniyor, 20 saniye sürebilir...';
        chrome.runtime.sendMessage({ type: 'JBA_OTURUM_YENILE', tur: tur }, function (c) {
            void chrome.runtime.lastError;
            mesgul[tur] = false;
            mesaj[tur] = { metin: (c && c.metin) || 'Yenilenemedi, sekmeyi elle yenile.', bitis: Date.now() + (c && c.ok ? 4000 : 15000) };
            oku();
        });
    });

    var bekleyen = null;
    chrome.storage.onChanged.addListener(function (d, alan) {
        if (alan !== 'local' || !(d.getir_api_info || d.jbaFranchiseSonuc || d.jbaDepoYakalama || d.jbaFranchiseGonderim || d.jbaFirinDurum)) return;
        clearTimeout(bekleyen);
        bekleyen = setTimeout(oku, 200);
    });
    setInterval(oku, 5000);
    oku();
})();
