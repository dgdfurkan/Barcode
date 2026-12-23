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
    var KOPRU_SURUM = '1.4.0';   // bu sayfayla gelen köprü
    // Telefonda köprü yok: yalnız durum görünür ve uzaktan kapatılır
    var MOBIL = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    var uzak = null;          // hesaptaki terminalDurum (yöneten bilgisayarın nabzı)
    var uzakZaman = 0;
    var kapatiliyor = 0;      // uzaktan kapatma gönderildi, bilgisayarın durması bekleniyor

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

    var IZIN_ADIM = 'Terminalin ekranında izin sorusu var: "Bu bilgisayara her zaman izin ver" kutusunu işaretle, sonra Tamam\'a bas. Soru görünmüyorsa kabloyu çıkarıp tak.';

    /** Köprü sayfanın beklediğinden eski mi */
    function eskiMi(surum) {
        var a = String(surum || '0').split('.').map(Number), b = KOPRU_SURUM.split('.').map(Number);
        for (var i = 0; i < 3; i++) { if ((a[i] || 0) !== b[i]) return (a[i] || 0) < b[i]; }
        return false;
    }

    /** Wi-Fi ile bağlıyken kablo neden kullanılmıyor */
    function kabloNotu(d) {
        if (d.kablo === 'unauthorized') return 'Kablo şu an yalnız şarj ediyor, okutma Wi-Fi ile sürüyor; bu bir sorun değil. Kabloyla da bağlansın istersen kabloyu çıkarıp tak, terminalde soru çıkarsa "her zaman izin ver"i işaretle.';
        if (d.kablo) return 'Kablo bağlantısı kurulamadı, okutma Wi-Fi ile sürüyor. Kabloyla bağlansın istersen kabloyu çıkarıp yeniden tak.';
        if (d.cihaz.usbGuc) return 'Kablo şu an yalnız şarj ediyor, bilgisayar terminali kablodan göremiyor. Terminalde bildirimlerden USB\'ye dokunup Dosya Aktarımı\'nı seç; olmazsa kabloyu çıkarıp yeniden tak ya da başka kablo dene. Wi-Fi ile çalışmaya devam eder.';
        return '';
    }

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
        el('trsKopruNot').textContent = eskiMi(d.surum)
            ? 'Köprünün yeni sürümü var: bağlantı koparsa kendisi toparlıyor. Siyah köprü penceresini kapat, masaüstündeki Jet Barkod Köprüsü\'ne çift tıkla.'
            : 'Köprü bu bilgisayarda çalışıyor. Penceresi açık kalmalı.';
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
            var izin = /izin/.test(d.hata || ''), kapali = /kablosuz kapalı/.test(d.hata || '');
            not.textContent = izin ? IZIN_ADIM
                : kapali ? 'Terminal yeniden başlamış, kablosuz bağlantısı kapalı. Kabloyu tak, sonra burada çıkan Kablosuza Geç\'e bas.'
                : onek
                    ? yer + ' Adres ' + onek + '… diye başlar; yalnız sondaki sayıyı yaz.'
                    : yer + ' Adresi aşağıya yaz.';
            if (d.kayitliIp && !izin && !kapali) not.textContent += ' Son bağlanılan ' + d.kayitliIp + '; terminal açık ve aynı Wi-Fi\'daysa kendiliğinden bağlanır.';
            return;
        }
        // Kablo sürerken Wi-Fi da hazırsa yapılacak bir şey yok
        eylem.hidden = c.baglanti === 'wifi' || d.wifi === 'hazir';
        el('trsKablosuz').hidden = false;
        el('trsIpAlan').hidden = true;
        el('trsBaglan').hidden = true;
        rozet('trsCihazRozet', 'iyi', c.baglanti === 'wifi' ? 'Wi-Fi ile bağlı' : 'Kabloyla bağlı');
        tablo.hidden = false;
        tablo.innerHTML =
            satir('Cihaz', ((c.uretici || '') + ' ' + (c.model || '')).trim()) +
            satir('Android', c.android) +
            satir('Bağlantı', c.baglanti === 'wifi' ? 'Wi-Fi · ' + c.ip : 'Kablo' + (c.ip ? ' · Wi-Fi adresi ' + c.ip : '')) +
            (c.baglanti === 'wifi' || d.wifi == null ? '' : satir('Yedek Bağlantı', d.wifi === 'hazir' ? 'Wi-Fi hazır' : 'Wi-Fi hazır değil')) +
            satir('Pil', c.pil != null ? '%' + c.pil + (c.sarj ? ' · şarj oluyor' : '') : '') +
            satir('Getir Terminal', c.uygulama || 'kurulu değil');
        not.textContent = c.baglanti === 'wifi'
            ? kabloNotu(d) || 'Kabloyu çıkarabilirsin. Cihaz yeniden başlarsa bir kez kabloyla bağlayıp Kablosuza Geç.'
            : d.wifi === 'hazir' ? 'Kablo koparsa okutma kendiliğinden Wi-Fi ile sürer.'
            : d.wifi === 'izin' ? 'Kablo koparsa okutma durur, Wi-Fi izin bekliyor. Kablosuza Geç\'e bas; terminalde çıkan soruda "her zaman izin ver"i işaretleyip Tamam de.'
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
        if (r && r.tamam) { bildir('Wi-Fi hazır: ' + r.ip); T.kayitEkle('Kablosuza geçildi'); }
        else if (r && r.izin) uyari(IZIN_ADIM);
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
        var r = await T.kopru('/baglan', { ip: ip }, 30000);
        // Eski köprü izinsiz bağlantıya da "bağlandı" diyor: cihaz gerçekten cevap veriyor mu
        var d = r && r.tamam ? await T.kopru('/durum', null, 12000) : null;
        el('trsBaglan').disabled = false;
        if ((r && r.izin) || (d && !d.cihaz && /izin/.test(d.hata || ''))) uyari(IZIN_ADIM);
        else if (d && d.cihaz) { bildir('Wi-Fi ile bağlandı: ' + ip); el('trsIp').value = ''; }
        else uyari(ip + ' adresine bağlanılamadı. Terminal açık ve bu bilgisayarla aynı Wi-Fi\'da mı, adres doğru mu? Terminalde izin sorusu çıktıysa onayla.');
        durumSon = null;
        kopruBak();
    }

    // ----------------------------------------------------------------------
    // Ayarlar
    // ----------------------------------------------------------------------

    function haplar(kok, liste, secili, yaz) {
        kok.innerHTML = liste.map(function (n) {
            return '<button type="button" class="trs-hap" aria-pressed="' + (n === secili) + '" data-n="' + n + '">' + (n ? String(n).replace('.', ',') + ' sn' : 'Hemen') + '</button>';
        }).join('');
        kok.onclick = function (e) {
            var b = e.target.closest('.trs-hap');
            if (!b) return;
            yaz(Number(b.getAttribute('data-n')));
            ayarCiz();
        };
    }

    /** Başka bir cihaz (iş yeri bilgisayarı) terminali şu an yönetiyor mu */
    function uzakAcik() {
        return !!(uzak && T.tazeMi(uzak) && uzak.sahip && uzak.sahip !== T.ayar().kimlik);
    }

    function anaCiz() {
        var a = T.ayar();
        var u = uzakAcik();
        if (kapatiliyor && (!u || Date.now() - kapatiliyor > 30000)) {
            if (u) uyari('Bilgisayar kapatma komutuna cevap vermedi. Orada Siparişler sayfası açık mı? Gerekirse köprü penceresini kapat.');
            kapatiliyor = 0;
        }
        var acik = (a.acik || u) && !kapatiliyor;
        el('trsAnahtar').setAttribute('aria-checked', acik ? 'true' : 'false');
        var not;
        if (kapatiliyor) not = 'Kapatılıyor. Bilgisayar birkaç saniye içinde durur.';
        else if (a.acik) not = 'Açık. Bu bilgisayar terminali yönetiyor; Siparişler sayfası açık kalmalı. Sorun olursa kapat, terminale hiçbir şey gönderilmez.';
        else if (u) not = 'Açık, başka bir bilgisayar yönetiyor: ' + (uzak.metin || 'çalışıyor') + (uzak.ayrinti ? ' · ' + uzak.ayrinti : '') + '. Kapatırsan birkaç saniyede durur.';
        else if (MOBIL) not = 'Kapalı. Açmak için terminalin bağlı olduğu bilgisayarda bu sayfayı aç.';
        else not = 'Kapalı. Terminale hiçbir şey gönderilmez, Siparişler sayfası eskisi gibi çalışır. Açınca köprü, cihaz ve ayarlar görünür.';
        el('trsOtoNot').textContent = not;
        el('trsAyrinti').hidden = MOBIL || !a.acik;
        el('trsKayitKart').hidden = MOBIL;
    }

    async function uzakBak(zorla) {
        var aralik = (MOBIL || kapatiliyor) ? 4000 : 15000;
        if (!zorla && Date.now() - uzakZaman < aralik) return;
        uzakZaman = Date.now();
        uzak = await T.hesapOku();
        anaCiz();
    }

    function ayarCiz() {
        var a = T.ayar();
        anaCiz();
        haplar(el('trsGordum'), T.GORDUM_SECENEK, a.gordumBek, function (n) { T.ayarYaz({ gordumBek: n }); });
        haplar(el('trsAralik'), T.ARALIK_SECENEK, a.urunSn, function (n) { T.ayarYaz({ urunSn: n }); });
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

    /* Ana anahtar. Kapatmak her zaman ve hemen olur, köprü açık olsa bile:
       bu bilgisayardaki beyin terminale başka eylem göndermez, başka cihaz
       yönetiyorsa ona kapatma komutu gider. */
    async function anahtar() {
        var a = T.ayar();
        var acikGorunuyor = el('trsAnahtar').getAttribute('aria-checked') === 'true';
        if (acikGorunuyor) {
            if (a.acik) {
                T.ayarYaz({ acik: false });
                T.kayitEkle('Otomatik okutma kapatıldı');
                T.hesapKapat();
            }
            if (uzakAcik()) {
                kapatiliyor = Date.now();
                T.komutGonder('kapat');
                bildir('Kapatma komutu gönderildi');
            }
            ayarCiz();
            nabizYaz();
            return;
        }
        if (MOBIL) { uyari('Açmak için terminalin bağlı olduğu bilgisayarda Yardımcılar > Otomatik Terminal sayfasını aç.'); return; }
        var c = durumSon && durumSon.cihaz;
        var evet = D ? await D.onay(
            (c ? 'Cihaz bağlı: ' + ((c.uretici || '') + ' ' + (c.model || '')).trim() + '. ' : 'Köprü ve terminal bağlanınca başlar. ') +
            'Sipariş gelince Siparişi Gördüm, boş banko ve ürün barkodları bu bilgisayardan okutulur. Tartılı ve barkodu kesin olmayan ürünleri sen okutursun. Sorun olursa bu anahtarı kapat.',
            { baslik: 'Otomatik sipariş okutmayı onaylıyor musun?', onayYazi: 'Onaylıyorum', vazgecYazi: 'Vazgeç' }) : true;
        if (!evet) return;
        kapatiliyor = 0;
        T.ayarYaz({ acik: true, acikZ: new Date().toISOString() });
        T.kayitEkle('Otomatik okutma açıldı');
        ayarCiz();
        nabizYaz();
        kopruBak();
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
        if (!MOBIL && T.ayar().acik) kopruBak();
        uzakBak(true);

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
        setInterval(function () { if (!document.hidden) { nabizYaz(); kayitYaz(); uzakBak(false); } }, 4000);
        // Köprü yokken sık bakılır: kurulum biter bitmez kart Çalışıyor olur.
        // Anahtar kapalıyken (ya da telefonda) köprüye hiç sorulmaz.
        (function yokla() {
            setTimeout(async function () {
                if (!document.hidden && !MOBIL && T.ayar().acik) await kopruBak();
                yokla();
            }, durumSon ? 15000 : 4000);
        })();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', basla);
    else basla();
})(window);
