/**
 * Yardımcılar > Otomatik Terminal sayfası.
 * Köprü ve cihaz durumu, aç/kapa, süreler, banko aralığı, son işlemler.
 * Asıl iş Siparişler sayfasında (js/terminal-oto.js); bu sayfa yalnız ayar
 * yazar. Ayarlar bu bilgisayara özel (localStorage): telefonda açılmaz.
 */
(function (global) {
    'use strict';

    var T = global.JBTerminalOto;
    var D = global.JBDiyalog;
    var durumSon = null;
    var bakiliyor = false;
    var onek = '';

    function el(id) { return document.getElementById(id); }

    function kacis(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function rozet(id, tur, metin) {
        var r = el(id);
        r.className = 'trs-rozet' + (tur ? ' trs-rozet--' + tur : '');
        r.innerHTML = '<i></i>' + kacis(metin);
    }

    function uyari(metin) { if (D) D.uyari(metin, { tur: 'uyari' }); }
    function bildir(metin, tur) { if (D && D.bildir) D.bildir(metin, tur || 'basari'); }

    function satir(ad, deger) { return '<dt>' + kacis(ad) + '</dt><dd>' + kacis(deger || '-') + '</dd>'; }

    // ----------------------------------------------------------------------
    // Köprü ve cihaz
    // ----------------------------------------------------------------------

    async function kopruBak() {
        if (bakiliyor) return;
        bakiliyor = true;
        var d = await T.kopru('/durum', null, 8000);
        bakiliyor = false;
        durumSon = d;
        if (!d) {
            rozet('trsKopruRozet', 'kotu', 'Çalışmıyor');
            el('trsKopruNot').textContent = 'Bu bilgisayarda köprü çalışmıyor ya da tarayıcı yerel ağ iznini vermedi.';
            el('trsKopruKurulum').hidden = false;
            cihazYaz(null);
            return;
        }
        rozet('trsKopruRozet', 'iyi', 'Çalışıyor · ' + d.surum);
        el('trsKopruNot').textContent = 'Köprü bu bilgisayarda çalışıyor. Penceresi açık kalmalı.';
        el('trsKopruKurulum').hidden = true;
        cihazYaz(d);
    }

    function cihazYaz(d) {
        var tablo = el('trsCihazTablo');
        var not = el('trsCihazNot');
        var eylem = el('trsCihazEylem');
        if (!d) {
            rozet('trsCihazRozet', '', 'Köprü yok');
            tablo.hidden = true;
            not.textContent = 'Önce köprüyü başlat.';
            eylem.hidden = true;
            return;
        }
        var c = d.cihaz;
        onek = (d.bilgisayar && d.bilgisayar.onek) || '';
        if (!c) {
            rozet('trsCihazRozet', 'kotu', 'Bağlı değil');
            tablo.hidden = true;
            eylem.hidden = false;
            el('trsKablosuz').hidden = true;
            el('trsIpAlan').hidden = false;
            el('trsBaglan').hidden = false;
            var o = el('trsIpOnek'), g = el('trsIp');
            o.hidden = !onek;
            o.textContent = onek;
            g.className = 'trs-girdi' + (onek ? '' : ' trs-girdi--genis');
            g.placeholder = onek ? 'Son sayı' : 'Terminalin IP adresi';
            var yer = 'Terminalde Ayarlar > Telefon hakkında > Durum > IP adresi.';
            not.textContent = /izin/.test(d.hata || '')
                ? d.hata + '.'
                : onek
                    ? yer + ' Adres ' + onek + '… diye başlar; yalnız sondaki sayıyı yaz.'
                    : yer + ' Adresi aşağıya yaz.';
            if (d.kayitliIp) not.textContent += ' Son bağlanılan ' + d.kayitliIp + '; terminal açık ve aynı Wi-Fi\'daysa kendiliğinden bağlanır.';
            return;
        }
        eylem.hidden = c.baglanti === 'wifi';
        el('trsKablosuz').hidden = false;
        el('trsIpAlan').hidden = true;
        el('trsBaglan').hidden = true;
        rozet('trsCihazRozet', 'iyi', c.baglanti === 'wifi' ? 'Wi-Fi ile bağlı' : 'Kabloyla bağlı');
        tablo.hidden = false;
        tablo.innerHTML =
            satir('Cihaz', ((c.uretici || '') + ' ' + (c.model || '')).trim()) +
            satir('Android', c.android) +
            satir('Bağlantı', c.baglanti === 'wifi' ? 'Wi-Fi · ' + c.ip : 'Kablo' + (c.ip ? ' · Wi-Fi adresi ' + c.ip : '')) +
            satir('Pil', c.pil != null ? '%' + c.pil + (c.sarj ? ' · şarj oluyor' : '') : '') +
            satir('Getir Terminal', c.uygulama || 'kurulu değil');
        not.textContent = c.baglanti === 'wifi'
            ? 'Kabloyu çıkarabilirsin. Cihaz yeniden başlarsa bir kez kabloyla bağlayıp Kablosuza Geç.'
            : 'Kablo gevşekse Kablosuza Geç; sonra kabloyu çıkarabilirsin.';
        el('trsKablosuz').disabled = false;
    }

    /* Windows tek dosyayla kurulur; Mac'te ZIP ve Node gerekir */
    function kurulumHazirla() {
        if (/Windows/i.test(navigator.userAgent)) return;
        el('trsAdimWin').hidden = true;
        el('trsAdimMac').hidden = false;
        el('trsKopruIndir').setAttribute('href', '../eklentiler/Jet%20Barkod%20-%20Terminal%20K%C3%B6pr%C3%BCs%C3%BC.zip');
    }

    async function kablosuz() {
        var b = el('trsKablosuz');
        b.disabled = true;
        var r = await T.kopru('/kablosuz', {}, 40000);
        if (r && r.tamam) { bildir('Kablosuza geçildi: ' + r.ip); T.kayitEkle('Kablosuza geçildi'); }
        else uyari('Kablosuza geçilemedi: ' + ((r && r.hata) || 'köprü cevap vermedi'));
        kopruBak();
    }

    async function baglan() {
        var v = el('trsIp').value.trim().replace(/,/g, '.');
        var ip = (onek && /^\d{1,3}$/.test(v)) ? onek + v : v;
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
            uyari(onek ? 'Terminaldeki IP adresinin yalnız son sayısını yaz.' : 'Terminalin IP adresini yaz (örnek 192.168.1.20).');
            return;
        }
        el('trsBaglan').disabled = true;
        var r = await T.kopru('/baglan', { ip: ip }, 20000);
        el('trsBaglan').disabled = false;
        if (r && r.tamam) { bildir('Wi-Fi ile bağlandı: ' + ip); el('trsIp').value = ''; }
        else uyari(ip + ' adresine bağlanılamadı. Terminal açık ve bu bilgisayarla aynı Wi-Fi\'da mı, adres doğru mu? Terminalde izin sorusu çıktıysa onayla.');
        durumSon = null;
        kopruBak();
    }

    // ----------------------------------------------------------------------
    // Ayarlar
    // ----------------------------------------------------------------------

    function haplar(kok, liste, secili, yaz) {
        kok.innerHTML = liste.map(function (n) {
            return '<button type="button" class="trs-hap" aria-pressed="' + (n === secili) + '" data-n="' + n + '">' + n + ' sn</button>';
        }).join('');
        kok.onclick = function (e) {
            var b = e.target.closest('.trs-hap');
            if (!b) return;
            yaz(Number(b.getAttribute('data-n')));
            ayarCiz();
        };
    }

    function ayarCiz() {
        var a = T.ayar();
        el('trsAnahtar').setAttribute('aria-checked', a.acik ? 'true' : 'false');
        el('trsOtoNot').textContent = a.acik
            ? 'Açık. Sipariş gelince bu bilgisayardaki Siparişler sayfası terminali yönetir.'
            : 'Kapalıyken Siparişler sayfası eskisi gibi çalışır.';
        haplar(el('trsGordum'), T.GORDUM_SECENEK, a.gordumSn, function (n) { T.ayarYaz({ gordumSn: n }); });
        haplar(el('trsAralik'), T.ARALIK_SECENEK, a.aralikSn, function (n) { T.ayarYaz({ aralikSn: n }); });
        var s = global.JBBanko ? global.JBBanko.secenekler() : { altSinir: 1, ustSinir: 120 };
        if (document.activeElement !== el('trsBankoAlt')) el('trsBankoAlt').value = s.altSinir;
        if (document.activeElement !== el('trsBankoUst')) el('trsBankoUst').value = s.ustSinir;
        el('trsBankoNot').textContent = a.bankoOnay
            ? 'Onaylı: ' + s.altSinir + '-' + s.ustSinir + '. Yalnız bu aralıktaki boş bankolar okutulur.'
            : 'Depodaki bankoların aralığını yaz ve onayla. Onaylanmadan banko okutulmaz.';
        el('trsBankoOnay').textContent = a.bankoOnay ? 'Güncelle' : 'Onayla';
        el('trsDepocu').textContent = a.depocu
            ? a.depocu + '. Başka depocu giriş yaparsa durur.'
            : 'İlk açılışta terminaldeki depocu kaydedilir; başkası giriş yaparsa durur.';
    }

    function bankoOnayla() {
        var alt = parseInt(el('trsBankoAlt').value, 10);
        var ust = parseInt(el('trsBankoUst').value, 10);
        if (!(alt >= 1 && ust <= 120 && alt <= ust)) { uyari('Banko aralığı 1 ile 120 arasında olmalı, ilk sayı son sayıdan büyük olamaz.'); return; }
        if (!global.JBBanko) { uyari('Banko modülü yüklenmedi.'); return; }
        global.JBBanko.secenekYaz({ altSinir: alt, ustSinir: ust });
        T.ayarYaz({ bankoOnay: true });
        T.kayitEkle('Banko aralığı onaylandı: ' + alt + '-' + ust);
        bildir('Banko aralığı ' + alt + '-' + ust);
        ayarCiz();
    }

    async function anahtar() {
        var a = T.ayar();
        if (a.acik) {
            T.ayarYaz({ acik: false });
            T.kayitEkle('Otomatik okutma kapatıldı');
            T.hesapKapat();
            ayarCiz();
            return;
        }
        if (!durumSon) await kopruBak();
        if (!durumSon) { uyari('Önce Terminal Köprüsü\'nü başlat.'); return; }
        if (!durumSon.cihaz) { uyari('Terminal bağlı değil. Kabloyu tak ya da Wi-Fi ile bağlan.'); return; }
        if (!a.bankoOnay) { uyari('Önce banko aralığını onayla.'); return; }
        var c = durumSon.cihaz;
        var evet = D ? await D.onay(
            'Cihaz bağlı: ' + ((c.uretici || '') + ' ' + (c.model || '')).trim() + '. Sipariş gelince Siparişi Gördüm, boş banko ve ürün barkodları bu bilgisayardan okutulur. Tartılı ürünleri sen okutursun.',
            { baslik: 'Otomatik sipariş okutmayı onaylıyor musun?', onayYazi: 'Onaylıyorum', vazgecYazi: 'Vazgeç' }) : true;
        if (!evet) return;
        T.ayarYaz({ acik: true });
        T.kayitEkle('Otomatik okutma açıldı');
        ayarCiz();
        nabizYaz();
    }

    function depocuSifirla() {
        T.ayarYaz({ depocu: '' });
        T.kayitEkle('Onaylı depocu sıfırlandı');
        T.komutGonder('devam');
        ayarCiz();
    }

    // ----------------------------------------------------------------------
    // Nabız ve kayıt
    // ----------------------------------------------------------------------

    function nabizYaz() {
        var a = T.ayar();
        var n = T.nabiz();
        var taze = n && n.z && Date.now() - new Date(n.z).getTime() < 60000;
        var hedef = el('trsNabiz');
        if (!a.acik) { hedef.textContent = 'Kapalı.'; return; }
        if (taze && n.acik !== false) hedef.textContent = 'Siparişler açık · ' + (n.metin || '') + (n.ayrinti ? ' · ' + n.ayrinti : '');
        else hedef.textContent = 'Siparişler sayfası açık değil. Bu bilgisayarda aç ve açık bırak.';
    }

    function ikiHane(n) { return String(n).padStart(2, '0'); }

    function kayitYaz() {
        var l = T.kayitlar().slice(0, 60);
        el('trsKayitBos').hidden = l.length > 0;
        el('trsKayit').innerHTML = l.map(function (k) {
            var d = new Date(k.z);
            var s = ikiHane(d.getHours()) + ':' + ikiHane(d.getMinutes()) + ':' + ikiHane(d.getSeconds());
            return '<li><time>' + s + '</time><span class="' + (k.t ? 'is-' + k.t : '') + '">' + kacis(k.m) + '</span></li>';
        }).join('');
    }

    // ----------------------------------------------------------------------
    // Açılış
    // ----------------------------------------------------------------------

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
        if (!o || !o.username || o.isGuest) { el('trsGiris').hidden = false; return; }
        var ad = el('headerUserName');
        if (ad) ad.textContent = o.username;
        var p = await haklariYukle();
        if (!p || !p.checkPremiumFeature('jetBarkodAsistan')) { el('trsKapali').hidden = false; return; }
        el('trsIcerik').hidden = false;

        ayarCiz();
        kayitYaz();
        nabizYaz();
        kurulumHazirla();
        kopruBak();

        el('trsAnahtar').addEventListener('click', anahtar);
        el('trsBankoOnay').addEventListener('click', bankoOnayla);
        el('trsDepocuSifirla').addEventListener('click', depocuSifirla);
        el('trsKablosuz').addEventListener('click', kablosuz);
        el('trsBaglan').addEventListener('click', baglan);
        el('trsIp').addEventListener('keydown', function (e) { if (e.key === 'Enter') baglan(); });
        el('trsKopruDene').addEventListener('click', kopruBak);

        global.addEventListener('storage', function (e) {
            if (e.key === 'jb_terminal_kayit') kayitYaz();
            if (e.key === 'jb_terminal_nabiz') nabizYaz();
            if (e.key === 'jb_terminal_oto') ayarCiz();
        });
        setInterval(function () { if (!document.hidden) { nabizYaz(); kayitYaz(); } }, 5000);
        // Köprü yokken sık bakılır: kurulum biter bitmez kart Çalışıyor olur
        (function yokla() {
            setTimeout(async function () {
                if (!document.hidden) await kopruBak();
                yokla();
            }, durumSon ? 15000 : 4000);
        })();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', basla);
    else basla();
})(window);
