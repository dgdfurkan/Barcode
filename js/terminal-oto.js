/**
 * Otomatik Terminal
 * ============================================================================
 *
 * NE YAPAR
 * Depocu siparişi telefondaki Siparişler sayfasıyla fiziksel olarak toplar.
 * Bu modül aynı anda el terminalinde (Getir Terminal) "Siparişi Gördüm"e
 * basar, boş bir bankonun karekodunu ve siparişin ürün barkodlarını okutur.
 * Telefon ile terminal arasında gidip gelmek gerekmez.
 *
 * ÜÇ HAL
 * - Kapalı: Bu bilgisayarda Yardımcılar > Otomatik Terminal açılmadıysa
 *   modül sayfaya hiçbir şey eklemez. Telefon ve diğer cihazlar yalnız
 *   hesaptaki durumu dakikada bir sorar; açık bir terminal yoksa ekranda
 *   hiçbir şey değişmez.
 * - Yönetici: Özellik bu bilgisayarda açık ve Terminal Köprüsü çalışıyor.
 *   Kararlar burada verilir, köprü yalnız ekranı okur, dokunur, okutur.
 *   Aynı anda tek sekme yönetir (Web Locks), hesapta tek bilgisayar.
 * - İzleyici: Telefondaki Siparişler sayfasının üstünde durum şeridi
 *   ("Okutuluyor 3/5", "Baget bekliyor"). Şerit yalnız yönetici açıkken.
 *
 * GÜVENLİ DURMA
 * Her adımdan önce ve sonra ekran okunur. Beklenen ekran gelmezse, terminal
 * bir hata yazarsa ya da sipariş eşleşmezse o sipariş için durulur, ses
 * çalar, sebep şeride yazılır. Tanınmayan ekranda hiçbir yere basılmaz.
 * Terminal ana ekrana dönünce (sipariş elle bitirildi) yeni siparişte
 * kendiliğinden devam edilir. Kullanıcının Durdur'u ise Devam'a kadar sürer.
 *
 * SÜRELER
 * "Siparişi Gördüm" bekleme ve ürünler arası okutma aralığı ayardan,
 * sabittir. Rastgele süre yoktur. Bekleme köprüde yapılır (`/bekle`):
 * arka plandaki sekmede tarayıcı sayaçları yavaşlatıyor, ağ isteği değil.
 *
 * TARTILI ÜRÜN
 * Kilo ile satılan ürün (birim dolu, Erpiliç gibi) asla okutulmaz. Ses çalar,
 * şeritte "... bekliyor" yazar, depocu terminalden kendisi okutur. Barkodu
 * güvenle bilinmeyen ürün de aynı yoldan gider.
 * ============================================================================
 */
(function (global) {
    'use strict';

    var KOPRU = 'http://127.0.0.1:47123';
    var YEREL = 'jb_terminal_oto';
    var KAYIT = 'jb_terminal_kayit';
    var DEFTER = 'jb_terminal_defter';
    var NABIZ = 'jb_terminal_nabiz';
    var HESAP_DURUM = 'terminalDurum';
    var HESAP_KOMUT = 'terminalKomut';
    var GORDUM_SECENEK = [3, 5, 8, 10];
    var ARALIK_SECENEK = [2, 3, 5];
    var TAZE_MS = 90 * 1000;
    var KILIT = 'jb-terminal-yonetici';

    // ======================================================================
    // Yerel ayar ve kayıt
    // ======================================================================

    function ayar() {
        var a = { acik: false, gordumSn: 3, aralikSn: 3, bankoOnay: false, depocu: '', kimlik: '' };
        try { Object.assign(a, JSON.parse(localStorage.getItem(YEREL) || '{}')); } catch (e) { /* bozuksa varsayılan */ }
        if (GORDUM_SECENEK.indexOf(a.gordumSn) === -1) a.gordumSn = 3;
        if (ARALIK_SECENEK.indexOf(a.aralikSn) === -1) a.aralikSn = 3;
        if (!a.kimlik) {
            a.kimlik = 'b' + Math.random().toString(36).slice(2, 10);
            try { localStorage.setItem(YEREL, JSON.stringify(a)); } catch (e) { /* yoksay */ }
        }
        return a;
    }

    function ayarYaz(yeni) {
        var a = Object.assign(ayar(), yeni);
        try { localStorage.setItem(YEREL, JSON.stringify(a)); } catch (e) { /* yoksay */ }
        return a;
    }

    function kayitlar() {
        try { var l = JSON.parse(localStorage.getItem(KAYIT) || '[]'); return Array.isArray(l) ? l : []; } catch (e) { return []; }
    }

    function kayitEkle(metin, tur) {
        var l = kayitlar();
        l.unshift({ z: Date.now(), m: String(metin).slice(0, 240), t: tur || '' });
        if (l.length > 150) l.length = 150;
        try { localStorage.setItem(KAYIT, JSON.stringify(l)); } catch (e) { /* yoksay */ }
        kopru('/kayit', { metin: metin }, 4000);
    }

    function defter() {
        try { var d = JSON.parse(localStorage.getItem(DEFTER) || '{}'); return d && typeof d === 'object' ? d : {}; } catch (e) { return {}; }
    }

    function defterYaz(d) {
        var sinir = Date.now() - 2 * 864e5;
        Object.keys(d).forEach(function (k) { if (!d[k] || d[k].z < sinir) delete d[k]; });
        try { localStorage.setItem(DEFTER, JSON.stringify(d)); } catch (e) { /* yoksay */ }
    }

    // ======================================================================
    // Köprü
    // ======================================================================

    function kopru(yol, govde, sure) {
        var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var zaman = ctl ? setTimeout(function () { ctl.abort(); }, sure || 30000) : null;
        var istek = govde
            ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde) }
            : { method: 'GET' };
        if (ctl) istek.signal = ctl.signal;
        return fetch(KOPRU + yol, istek)
            .then(function (r) { return r.ok ? r.json() : null; })
            .catch(function () { return null; })
            .then(function (v) { if (zaman) clearTimeout(zaman); return v; });
    }

    function uyku(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

    /* Bekleme köprüde: sekme arkadayken setTimeout yavaşlıyor, ağ cevabı değil */
    async function bekle(ms) {
        if (ms <= 0) return;
        var r = await kopru('/bekle?ms=' + Math.round(ms), null, ms + 8000);
        if (!r) await uyku(ms);
    }

    // ======================================================================
    // Ekranı tanıma
    // ======================================================================

    function sade(t) {
        return String(t || '').toLocaleLowerCase('tr')
            .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
            .replace(/\s+/g, ' ').trim();
    }

    var RE_GORDUM = /siparis\w* gordum/;
    var RE_BES = /(\b5\b|\bbes\b).{0,8}fazla/;
    var RE_BANKO = /banko/;
    var RE_HATA = /\bhata|gecersiz|bulunamad|bulunmuyor|kullanimda|\bdolu\b|\bzaten\b|yanlis|eslesmed|basarisiz|okutulamad|\byok\b|ait degil|uyumsuz|tanimsiz|izin verilm/;
    var RE_KAPAT_DUGME = /^(tamam|kapat|anladim|tekrar dene)$/;
    var RE_TAMAMLA = /^(siparisi )?(tamamla|bitir)$|hazirligi tamamla|toplamayi (tamamla|bitir)/;

    function ogeler(e) { return (e && e.ogeler) || []; }

    function ogeBul(e, re, yalniz) {
        var l = ogeler(e);
        for (var i = 0; i < l.length; i++) {
            var o = l[i];
            if (yalniz && !yalniz(o)) continue;
            if (re.test(sade(o.t)) || (o.d && !/^T\d{4}_/.test(o.d) && re.test(sade(o.d)))) return o;
        }
        return null;
    }

    function etiketVar(e, on) {
        return ogeler(e).some(function (o) { return o.d && o.d.indexOf(on) === 0; });
    }

    function metinler(e) {
        return ogeler(e).map(function (o) { return sade(o.t); }).filter(Boolean);
    }

    function imza(e) { return metinler(e).join('|'); }

    /* Eylemden sonra beliren metin: önceki ekranda olmayanlar. Ürün adındaki
       "dolu" gibi sözcükler önceden ekranda olduğu için hata sayılmıyor. */
    function yeniMetin(once, sonra) {
        var eski = {};
        metinler(once).forEach(function (m) { eski[m] = 1; });
        return ogeler(sonra).filter(function (o) { var m = sade(o.t); return m && !eski[m]; })
            .map(function (o) { return String(o.t).replace(/\s+/g, ' ').trim(); }).join(' · ');
    }

    /* Eylemden sonra beliren "Tamam / Kapat" düğmesi: sözcüğünü bilmediğimiz
       bir uyarı penceresi de olsa durulur */
    function yeniUyari(once, sonra) {
        var eski = {};
        ogeler(once).forEach(function (o) { var t = sade(o.t); if (RE_KAPAT_DUGME.test(t)) eski[t] = 1; });
        return ogeler(sonra).some(function (o) { var t = sade(o.t); return RE_KAPAT_DUGME.test(t) && !eski[t]; });
    }

    /** Dokunulacak nokta: öğenin ortasını içeren en küçük tıklanabilir kutu */
    function hedefNokta(e, o) {
        var x = (o.s[0] + o.s[2]) / 2, y = (o.s[1] + o.s[3]) / 2;
        var en = null, alan = Infinity;
        ogeler(e).forEach(function (k) {
            if (!k.c || !k.e) return;
            if (x < k.s[0] || x > k.s[2] || y < k.s[1] || y > k.s[3]) return;
            var a = (k.s[2] - k.s[0]) * (k.s[3] - k.s[1]);
            if (a < alan) { alan = a; en = k; }
        });
        var h = en || o;
        return { x: Math.round((h.s[0] + h.s[2]) / 2), y: Math.round((h.s[1] + h.s[3]) / 2) };
    }

    function sinifla(e) {
        if (!e) return { tur: 'kopru' };
        if (!e.tamam) return { tur: 'cihaz', hata: e.hata || '' };
        if (e.paket && e.paket !== 'com.getir.terminal') return { tur: 'disari' };
        var m = metinler(e);
        var var_ = function (re) { return m.some(function (x) { return re.test(x); }); };
        var ana = etiketVar(e, 'T8000_') || etiketVar(e, 'T8005_');
        if (ogeler(e).some(function (o) { return o.p; }) || (var_(/^giris( yap)?$/) && var_(/sifre|parola/))) return { tur: 'giris' };
        // Yalnız iptal bildirimi: "İptal / Tamam" düğmeli sıradan bir onay penceresi iptal sayılmaz
        if (!ana && var_(/iptal (edil|ol)/)) return { tur: 'iptal' };
        var gordum = ogeBul(e, RE_GORDUM);
        if (gordum) return { tur: 'siparis', hedef: gordum };
        var evet = ogeBul(e, /^evet$/);
        if (evet && var_(RE_BES)) return { tur: 'bes', hedef: evet };
        if (var_(RE_BANKO) && var_(/okut|tara/) && !var_(/bnk\.\d/)) return { tur: 'banko' };
        if (ana) return { tur: 'ana' };
        return { tur: 'diger' };
    }

    function depocuAdi(e) {
        var o = ogeler(e).find(function (k) { return k.d === 'T8000_PickerName'; });
        return o ? String(o.t || '').replace(/\s+/g, ' ').trim() : '';
    }

    // ======================================================================
    // Ses
    // ======================================================================

    var sesBaglam = null;
    function sesHazirla() {
        try {
            if (!sesBaglam) sesBaglam = new (global.AudioContext || global.webkitAudioContext)();
            if (sesBaglam.state === 'suspended') sesBaglam.resume();
        } catch (e) { sesBaglam = null; }
    }
    function sesAcikMi() { return !!sesBaglam && sesBaglam.state === 'running'; }

    var SESLER = {
        siparis: [[880, 0.12], [0, 0.08], [1175, 0.16]],
        uyari: [[660, 0.18], [0, 0.1], [660, 0.18], [0, 0.1], [660, 0.18]],
        hata: [[330, 0.45], [0, 0.15], [330, 0.45]]
    };

    function ses(tur) {
        sesHazirla();
        if (!sesBaglam) return;
        try {
            var t = sesBaglam.currentTime + 0.02;
            (SESLER[tur] || SESLER.uyari).forEach(function (p) {
                if (p[0]) {
                    var o = sesBaglam.createOscillator(), g = sesBaglam.createGain();
                    o.type = 'square';
                    o.frequency.value = p[0];
                    g.gain.setValueAtTime(0.0001, t);
                    g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
                    g.gain.exponentialRampToValueAtTime(0.0001, t + p[1]);
                    o.connect(g); g.connect(sesBaglam.destination);
                    o.start(t); o.stop(t + p[1] + 0.02);
                }
                t += p[1];
            });
        } catch (e) { /* ses çalmasa da iş sürer */ }
    }

    // ======================================================================
    // Hesap (telefondaki şerit ve Durdur)
    // ======================================================================

    function kullanici() {
        try {
            var o = global.authUtils && global.authUtils.checkAuth();
            return o && o.username && !o.isGuest ? o.username : null;
        } catch (e) { return null; }
    }

    async function hesapOku(anahtar) {
        var kim = kullanici();
        if (!kim || !global.jbDb) return null;
        try {
            var r = await global.jbDb.from('asistan_ayar').select('veri').eq('username', kim).eq('anahtar', anahtar).maybeSingle();
            return r && !r.error && r.data ? r.data.veri : null;
        } catch (e) { return null; }
    }

    async function hesapYazHam(anahtar, veri) {
        var kim = kullanici();
        if (!kim || !global.jbDb) return false;
        try {
            var r = await global.jbDb.from('asistan_ayar').upsert(
                { username: kim, anahtar: anahtar, veri: veri, guncellendi_at: new Date().toISOString() },
                { onConflict: 'username,anahtar' });
            return !(r && r.error);
        } catch (e) { return false; }
    }

    function tazeMi(v) {
        return !!(v && v.acik && v.z && Date.now() - new Date(v.z).getTime() < TAZE_MS);
    }

    /** Telefondan ya da ayar sayfasından Durdur / Devam */
    function komutGonder(k) {
        return hesapYazHam(HESAP_KOMUT, { k: k, z: new Date().toISOString(), n: Math.random().toString(36).slice(2, 8) });
    }

    // ======================================================================
    // Yönetici
    // ======================================================================

    var B = {
        calisiyor: false,
        duraklat: false,     // kullanıcı Durdur dedi: Devam'a kadar
        bekleme: '',         // bu sipariş elle: terminal ana ekrana dönünce biter
        tur: 'hazir', metin: '', ayrinti: '',
        sonEkran: null,
        siparis: null,
        sonKomutZ: '',
        komutZaman: 0,
        hesapImza: '', hesapZaman: 0,
        sonTur: ''
    };

    function durumAyarla(tur, metin, ayrinti) {
        var degisti = tur !== B.tur || metin !== B.metin || (ayrinti || '') !== B.ayrinti;
        B.tur = tur; B.metin = metin; B.ayrinti = ayrinti || '';
        if (!degisti) return;
        var v = { acik: true, sahip: ayar().kimlik, z: new Date().toISOString(), tur: tur, metin: metin, ayrinti: B.ayrinti, yonetici: true };
        try { localStorage.setItem(NABIZ, JSON.stringify(v)); } catch (e) { /* yoksay */ }
        seritCiz(v);
        hesapNabiz(true);
    }

    async function hesapNabiz(zorla) {
        var im = B.tur + '|' + B.metin + '|' + B.ayrinti + '|' + B.duraklat;
        var simdi = Date.now();
        if (!zorla && im === B.hesapImza && simdi - B.hesapZaman < 20000) return;
        if (!zorla && simdi - B.hesapZaman < 1000) return;
        B.hesapImza = im; B.hesapZaman = simdi;
        var v = { acik: true, sahip: ayar().kimlik, z: new Date().toISOString(), tur: B.tur, metin: B.metin, ayrinti: B.ayrinti, duraklat: B.duraklat };
        try { localStorage.setItem(NABIZ, JSON.stringify(v)); } catch (e) { /* yoksay */ }
        await hesapYazHam(HESAP_DURUM, v);
    }

    async function komutOku(zorla) {
        if (!zorla && Date.now() - B.komutZaman < 4000) return;
        B.komutZaman = Date.now();
        var v = await hesapOku(HESAP_KOMUT);
        if (!v || !v.z || v.z <= B.sonKomutZ) return;
        var ilk = !B.sonKomutZ;
        B.sonKomutZ = v.z;
        // Açılıştan önce kalmış komut uygulanmaz
        if (ilk && Date.now() - new Date(v.z).getTime() > 60000) return;
        if (v.k === 'durdur' && !B.duraklat) {
            B.duraklat = true;
            kayitEkle('Durduruldu');
        } else if (v.k === 'devam' && (B.duraklat || B.bekleme)) {
            B.duraklat = false;
            B.bekleme = '';
            kayitEkle('Devam ediliyor');
        } else if (v.k === 'kapat' && ayar().acik && v.z > (ayar().acikZ || '')) {
            // Telefondan ya da başka bilgisayardan ana anahtar kapatıldı
            ayarYaz({ acik: false });
            kayitEkle('Otomatik okutma uzaktan kapatıldı', 'uyari');
        }
    }

    async function ekranOku(once) {
        var e = await kopru('/ekran?once=' + Math.round(once || 0), null, 40000);
        if (e) B.sonEkran = e;
        return e;
    }

    /* Terminale giden her eylem buradan: ana anahtar kapandıysa hiçbir şey gönderilmez */
    function eylem(yol, govde, sure) {
        if (!ayar().acik) return Promise.resolve(null);
        return kopru(yol, govde, sure);
    }

    async function dokunOge(e, o, neden) {
        var n = hedefNokta(e, o);
        return eylem('/dokun', { x: n.x, y: n.y, neden: neden }, 15000);
    }

    function kisalt(s, n) { s = String(s || ''); n = n || 70; return s.length > n ? s.slice(0, n - 1) + '…' : s; }

    /** O sipariş için dur: ses, sebep, terminal ana ekrana dönünce biter */
    function beklet(sebep) {
        B.siparis = null;
        if (!ayar().acik) return false;   // kapatıldı: ses ve kayıt yok
        B.bekleme = sebep;
        durumAyarla('durdu', 'Durdu', sebep);
        ses('hata');
        var son = B.sonEkran && B.sonEkran.ogeler ? metinler(B.sonEkran).slice(0, 25).join(' | ') : '';
        kayitEkle('Durdu: ' + sebep + (son ? ' · ekran: ' + kisalt(son, 180) : ''), 'hata');
        return false;
    }

    function siparisVerisi() {
        var S = global.JBSiparisler;
        return S && S.durum && Array.isArray(S.durum.siparisler) ? S.durum.siparisler : [];
    }

    function bankoNo(metin) {
        var m = /(\d{1,3})\s*$/.exec(String(metin || '').trim());
        if (!m) return null;
        var n = parseInt(m[1], 10);
        return n >= 1 && n <= 120 ? n : null;
    }

    function bant(s) {
        var S = global.JBSiparisler;
        return S && S.bant ? S.bant(s) : '';
    }

    async function bankoSec() {
        var K = global.JBBanko;
        if (!K) { beklet('Banko modülü yüklenmedi'); return null; }
        if (!ayar().bankoOnay) { beklet('Banko aralığı onaylanmadı (Yardımcılar > Otomatik Terminal)'); return null; }
        var S = global.JBSiparisler;
        if (!S || !S.durum || !S.durum.sonYenileme || Date.now() - S.durum.sonYenileme > 120000) {
            beklet('Sipariş listesi güncel değil; banko seçilmedi');
            return null;
        }
        try { await K.doluYukle(true); } catch (e) { beklet('Dolu bankolar okunamadı'); return null; }
        // Siparişler sayfasının bildiği bankolar da dolu sayılır
        var dolu = {};
        siparisVerisi().forEach(function (s) {
            var b = bant(s);
            if (b === 'yolda' || b === 'bitti') return;
            var no = bankoNo(s.banko);
            if (no) dolu[no] = 1;
        });
        for (var i = 0; i < 6; i++) {
            var no = K.rastgele();
            if (no == null) break;
            if (!dolu[no] && !K.doluMu(no)) return no;
            if (K.kullanildi) K.kullanildi(no);
        }
        beklet('Boş banko bulunamadı');
        return null;
    }

    /** Okutulan bankoyu alan sipariş: Siparişler panelden bankoyu görünce */
    async function siparisEsle(no) {
        var S = global.JBSiparisler;
        var bitis = Date.now() + 45000;
        var tur = 0;
        var d = defter();
        while (Date.now() < bitis) {
            var adaylar = siparisVerisi().filter(function (s) {
                var b = bant(s);
                return bankoNo(s.banko) === no && b !== 'yolda' && b !== 'bitti' && !(d[s.id] && d[s.id].bitti);
            });
            if (adaylar.length === 1 && adaylar[0].urunler && adaylar[0].urunler.length) return adaylar[0];
            if (adaylar.length > 1) { beklet('Banko ' + no + ' iki siparişte görünüyor'); return null; }
            if (tur++ % 3 === 0 && S && S.tazele) { try { S.tazele(true); } catch (e) { /* sessiz */ } }
            await bekle(2000);
            await komutOku();
            if (B.duraklat || !ayar().acik) return null;
        }
        beklet('Banko ' + no + ' Siparişler\'de görünmedi; ürünleri elle okut');
        return null;
    }

    function urunAdi(u, b) {
        var S = global.JBSiparisler;
        if (S && S.baslik && b) { try { return S.baslik(u, b); } catch (e) { /* sessiz */ } }
        return (b && b.katalogAdi) || u.tamAd || u.ad || 'Ürün';
    }

    function planKur(sip) {
        var S = global.JBSiparisler;
        var oto = [], elle = [];
        (sip.urunler || []).forEach(function (u) {
            var n = S && S.adet ? S.adet(u) : Math.max(1, Math.round(Number(u.adet) || 1));
            var b = null;
            try { b = S && S.barkod ? S.barkod(u) : null; } catch (e) { b = null; }
            var ad = urunAdi(u, b);
            if (u.birim) { elle.push({ ad: ad, n: n, tartili: true }); return; }
            /* Yalnız Getir kaydıyla ya da ad + görselle bağlanan ürün; tahmin
               (yalnız ad ya da yalnız görsel) okutulmaz, tartılı gibi sona kalır */
            var guvenli = b && b.barkodlar && b.barkodlar.length &&
                (b.kesinlik === 'kesin' || b.kesinlik === 'guvenli');
            if (!guvenli) { elle.push({ ad: ad, n: n, tartili: false }); return; }
            oto.push({ sira: u.sira, ad: ad, n: n, kod: String(b.barkodlar[0]) });
        });
        return { oto: oto, elle: elle };
    }

    /** Okutma sırasında: Durdur, kapatma ya da Siparişler'de iptal */
    async function kesildiMi(sipId) {
        await komutOku();
        if (B.duraklat) { beklet('Durduruldu; siparişi elle tamamla'); return true; }
        if (!ayar().acik) return true;
        var s = siparisVerisi().find(function (x) { return x.id === sipId; });
        if (s && /iptal/.test(sade(s.kolon))) { await iptalToparla(B.sonEkran); return true; }
        return false;
    }

    async function iptalToparla(e) {
        B.siparis = null;
        durumAyarla('durdu', 'Sipariş iptal oldu', 'Terminal yeniden açılıyor');
        ses('uyari');
        kayitEkle('Sipariş iptal oldu; terminal yeniden açılıyor', 'uyari');
        var tamam = e && ogeBul(e, /^tamam$/);
        if (tamam) await dokunOge(e, tamam, 'İptal: Tamam');
        for (var i = 0; i < 2; i++) {
            await eylem('/yeniden-ac', { neden: 'iptal ' + (i + 1) }, 30000);
            var e2 = await ekranOku(3000);
            var s2 = sinifla(e2);
            if (s2.tur === 'iptal') {
                var t2 = ogeBul(e2, /^tamam$/);
                if (t2) await dokunOge(e2, t2, 'İptal: Tamam');
            }
        }
        var e3 = await ekranOku(2000);
        var s3 = sinifla(e3);
        if (s3.tur === 'ana' || s3.tur === 'siparis') {
            B.bekleme = '';
            durumAyarla('hazir', 'Sipariş bekleniyor', 'İptal toparlandı');
            kayitEkle('İptal sonrası terminal hazır');
        } else {
            beklet('İptalden sonra ekran tanınmadı; terminale bak');
        }
    }

    async function siparisIsle() {
        var a = ayar();
        var t0 = Date.now();
        B.siparis = null;
        durumAyarla('geldi', 'Yeni sipariş', 'Siparişi Gördüm ' + a.gordumSn + ' sn sonra');
        ses('siparis');
        kayitEkle('Yeni sipariş geldi');

        await bekle(a.gordumSn * 1000 - (Date.now() - t0));
        var e = await ekranOku(0);
        var s = sinifla(e);
        if (s.tur !== 'siparis') return;

        // Siparişi Gördüm: iki deneme, sonra uygulamayı yeniden aç
        var gecti = false;
        for (var deneme = 0; deneme < 3 && !gecti; deneme++) {
            if (deneme === 2) {
                kayitEkle('Siparişi Gördüm tepki vermedi; uygulama yeniden açılıyor', 'uyari');
                await eylem('/yeniden-ac', { neden: 'Siparişi Gördüm dondu' }, 30000);
                e = await ekranOku(3000); s = sinifla(e);
                if (s.tur === 'banko') { gecti = true; break; }
                if (s.tur !== 'siparis') return;
            }
            await dokunOge(e, s.hedef, 'Siparişi Gördüm');
            e = await ekranOku(800); s = sinifla(e);
            if (s.tur !== 'siparis') gecti = true;
        }
        if (!gecti) return beklet('Siparişi Gördüm çalışmıyor; elle devam et');
        kayitEkle('Siparişi Gördüm');

        for (var i = 0; i < 3 && s.tur !== 'banko'; i++) {
            if (s.tur === 'iptal' || s.tur === 'giris' || s.tur === 'kopru' || s.tur === 'cihaz') return;
            e = await ekranOku(800); s = sinifla(e);
        }
        if (s.tur !== 'banko') return beklet('Banko ekranı gelmedi; elle devam et');

        var no = await bankoSec();
        if (!no) return;
        var once = e;
        var r = await eylem('/okut', { veri: global.JBBanko.karekodIcerigi(no), neden: 'Banko ' + no }, 15000);
        if (!r || !r.tamam) return beklet('Banko okutulamadı');
        if (global.JBBanko.kullanildi) global.JBBanko.kullanildi(no);
        e = await ekranOku(800); s = sinifla(e);
        var yeni = yeniMetin(once, e);
        if (RE_HATA.test(sade(yeni)) || yeniUyari(once, e)) return beklet('Terminal bankoyu kabul etmedi: ' + kisalt(yeni, 60));
        if (imza(e) === imza(once)) {
            e = await ekranOku(1500); s = sinifla(e);
            if (imza(e) === imza(once)) return beklet('Banko ' + no + ' okutuldu ama terminal ilerlemedi');
        }
        if (s.tur === 'iptal') return iptalToparla(e);
        if (s.tur === 'giris' || s.tur === 'banko') return beklet('Banko ' + no + ' kabul edilmedi');
        durumAyarla('geldi', 'Banko ' + no, 'Sipariş eşleştiriliyor');
        kayitEkle('Banko ' + no + ' okutuldu');

        var sip = await siparisEsle(no);
        if (!sip) return;
        B.siparis = sip.id;
        var plan = planKur(sip);
        var d = defter();
        if (!d[sip.id]) d[sip.id] = { z: Date.now(), banko: no, okunan: {} };
        defterYaz(d);

        var toplam = plan.oto.reduce(function (t, x) { return t + x.n; }, 0);
        var yapilan = 0;
        kayitEkle('Sipariş eşleşti: ' + plan.oto.length + ' ürün okutulacak' +
            (plan.elle.length ? ', ' + plan.elle.length + ' ürün elle' : ''));
        /* Tartılı (Erpiliç gibi) ya da barkodu kesin olmayan ürün: baştan
           haber ver, diğerleri okutulurken depocu onu getirsin; sona kalır */
        var sonda = plan.elle.length
            ? kisalt(plan.elle[0].ad, 22) + (plan.elle.length > 1 ? ' +' + (plan.elle.length - 1) : '')
            : '';
        var ilerleme = function () {
            return 'Okutuluyor ' + yapilan + '/' + toplam + (sonda ? ' · ' + sonda + ' sonda' : '');
        };
        if (sonda) {
            ses('uyari');
            durumAyarla('okutuluyor', ilerleme(), 'Banko ' + no + ' · ' + (plan.elle[0].tartili ? 'tartılı ürünü sen okut' : 'bu ürünü sen okut'));
            kayitEkle(plan.elle.map(function (y) { return y.ad + (y.tartili ? ' (tartılı)' : ''); }).join(', ') + ': sona kaldı, terminalden okutulacak', 'uyari');
        }

        for (var j = 0; j < plan.oto.length; j++) {
            var x = plan.oto[j];
            var kayit = defter()[sip.id] || { okunan: {} };
            var okunmus = kayit.okunan[x.sira] || 0;
            yapilan += okunmus;
            for (var k = okunmus; k < x.n; k++) {
                if (await kesildiMi(sip.id)) return;
                var t = Date.now();
                var oncesi = B.sonEkran;
                var ok = await eylem('/okut', { veri: x.kod, neden: x.ad }, 15000);
                if (!ok || !ok.tamam) return beklet('Barkod gönderilemedi: ' + kisalt(x.ad, 40));
                var dd = defter();
                if (dd[sip.id]) { dd[sip.id].okunan[x.sira] = k + 1; defterYaz(dd); }
                yapilan++;
                durumAyarla('okutuluyor', ilerleme(), 'Banko ' + no + ' · ' + kisalt(x.ad, 40));

                var e2 = await ekranOku(300);
                var s2 = sinifla(e2);
                if (s2.tur === 'iptal') return iptalToparla(e2);
                if (s2.tur === 'giris' || s2.tur === 'kopru' || s2.tur === 'cihaz') return beklet('Okutma yarıda kaldı; siparişi elle tamamla');
                if (s2.tur === 'bes') {
                    if (x.n < 5) return beklet('Terminal 5\'ten fazla onayı istedi, siparişte ' + x.n + ' adet var');
                    await dokunOge(e2, s2.hedef, '5\'ten fazla: Evet');
                    var e3 = await ekranOku(600);
                    if (sinifla(e3).tur === 'bes') return beklet('5\'ten fazla onayı geçmedi');
                    kayitEkle(x.ad + ': 5\'ten fazla onaylandı (' + x.n + ' adet)');
                    yapilan += x.n - (k + 1);
                    var d3 = defter();
                    if (d3[sip.id]) { d3[sip.id].okunan[x.sira] = x.n; defterYaz(d3); }
                    durumAyarla('okutuluyor', ilerleme(), 'Banko ' + no + ' · ' + kisalt(x.ad, 40));
                    break;
                }
                var yeni2 = yeniMetin(oncesi, e2);
                if (RE_HATA.test(sade(yeni2)) || yeniUyari(oncesi, e2)) return beklet('Terminal kabul etmedi: ' + kisalt(x.ad, 30) + ' (' + kisalt(yeni2, 40) + ')');
                if (s2.tur === 'ana' || s2.tur === 'siparis') return beklet('Terminal siparişten çıktı; ' + kisalt(x.ad, 30) + ' sırasında');
                await bekle(ayar().aralikSn * 1000 - (Date.now() - t));
            }
        }
        kayitEkle('Okutma bitti: ' + yapilan + '/' + toplam);

        if (plan.elle.length) {
            var ilk = plan.elle[0];
            var metin = kisalt(ilk.ad, 34) + (plan.elle.length > 1 ? ' +' + (plan.elle.length - 1) : '') + ' bekliyor';
            durumAyarla('bekliyor', metin, (ilk.tartili ? 'Tartılı: ' : '') + 'terminalden okut · Banko ' + no);
            ses('uyari');
            kayitEkle('Diğer ürünler bitti; ' + metin, 'uyari');
            var hatirlat = Date.now();
            for (;;) {
                await komutOku();
                if (B.duraklat || !ayar().acik) return;
                var e4 = await ekranOku(1500);
                var s4 = sinifla(e4);
                if (s4.tur === 'ana' || s4.tur === 'siparis') break;
                if (s4.tur === 'iptal') return iptalToparla(e4);
                if (s4.tur === 'giris') return beklet('Terminalde oturum düştü');
                if (Date.now() - hatirlat > 120000) { ses('uyari'); hatirlat = Date.now(); }
            }
            return bitir(sip, no);
        }

        // Hepsi okundu: terminal kendisi kapatmazsa Tamamla
        var basti = false;
        for (var m = 0; m < 6; m++) {
            var e5 = await ekranOku(m ? 1200 : 600);
            var s5 = sinifla(e5);
            if (s5.tur === 'ana' || s5.tur === 'siparis') return bitir(sip, no);
            if (s5.tur === 'iptal') return iptalToparla(e5);
            if (s5.tur === 'giris') return beklet('Terminalde oturum düştü');
            var tm = ogeBul(e5, RE_TAMAMLA, function (o) { return o.e; });
            if (tm && !basti) {
                await dokunOge(e5, tm, 'Tamamla');
                kayitEkle('Tamamla\'ya basıldı');
                basti = true;
            }
        }
        return beklet('Terminal siparişi kapatmadı; elle bitir');
    }

    function bitir(sip, no) {
        var d = defter();
        if (d[sip.id]) { d[sip.id].bitti = true; defterYaz(d); }
        B.siparis = null;
        durumAyarla('tamam', 'Tamamlandı', 'Banko ' + no);
        kayitEkle('Sipariş tamamlandı · Banko ' + no);
    }

    function depocuKontrol(e) {
        var ad = depocuAdi(e);
        if (!ad) return true;
        var a = ayar();
        if (!a.depocu) { ayarYaz({ depocu: ad }); kayitEkle('Onaylı depocu kaydedildi'); return true; }
        if (a.depocu !== ad) {
            if (!B.duraklat) {
                B.duraklat = true;
                ses('hata');
                kayitEkle('Terminalde başka depocu oturumda; durduruldu', 'hata');
            }
            durumAyarla('durdu', 'Başka depocu oturumda', 'Onaylı depocu değil; Yardımcılar\'dan sıfırla');
            return false;
        }
        return true;
    }

    async function dongu() {
        B.calisiyor = true;
        kayitEkle('Otomatik terminal başladı');
        durumAyarla('hazir', 'Bağlanıyor', '');
        var sonTur = '';
        while (B.calisiyor && ayar().acik) {
            await komutOku();
            await hesapNabiz(false);
            if (B.duraklat) {
                durumAyarla('duraklatildi', 'Duraklatıldı', 'Devam\'a basınca sürer');
                await bekle(2000);
                continue;
            }
            var e = await ekranOku(500);
            var s = sinifla(e);
            if (s.tur !== sonTur && (s.tur === 'kopru' || s.tur === 'cihaz' || s.tur === 'giris')) ses('hata');
            sonTur = s.tur;
            if (s.tur === 'kopru') { durumAyarla('baglanti', 'Köprü çalışmıyor', 'Bilgisayarda Terminal Köprüsü\'nü başlat'); await uyku(4000); continue; }
            if (s.tur === 'cihaz') { durumAyarla('baglanti', 'Terminal bağlı değil', kisalt(s.hata, 60)); await bekle(3000); continue; }
            if (s.tur === 'giris') {
                if (B.siparis) { B.bekleme = 'Oturum düştü; siparişi elle tamamla'; B.siparis = null; }
                durumAyarla('durdu', 'Terminalde oturum düştü', 'Giriş yap; sonra kendiliğinden sürer');
                continue;
            }
            if (s.tur === 'disari') {
                durumAyarla('durdu', 'Getir Terminal önde değil', 'Terminalde uygulamayı aç');
                continue;
            }
            if (!ayar().bankoOnay) {
                durumAyarla('durdu', 'Banko aralığı onaylanmadı', 'Yardımcılar > Otomatik Terminal');
                await bekle(3000);
                continue;
            }
            if (B.bekleme) {
                if (s.tur === 'ana' || s.tur === 'siparis') {
                    kayitEkle('Terminal ana ekranda; otomatik devam');
                    B.bekleme = '';
                } else {
                    durumAyarla('durdu', 'Durdu', B.bekleme);
                    continue;
                }
            }
            if (s.tur === 'iptal') { await iptalToparla(e); continue; }
            if (s.tur === 'siparis') { await siparisIsle(); continue; }
            if (s.tur === 'ana') {
                if (!depocuKontrol(e)) continue;
                if (B.tur !== 'tamam' || Date.now() - B.hesapZaman > 30000) durumAyarla('hazir', 'Sipariş bekleniyor', sesAcikMi() ? '' : 'Ses için bu sayfaya bir kez tıkla');
                continue;
            }
            // Başka bir ekran: depocu elle bir iş yapıyor olabilir, dokunulmaz
            if (B.tur !== 'tamam') durumAyarla('hazir', 'Sipariş bekleniyor', 'Terminal başka bir ekranda');
        }
        B.calisiyor = false;
        kayitEkle('Otomatik terminal kapandı');
        await hesapYazHam(HESAP_DURUM, { acik: false, sahip: ayar().kimlik, z: new Date().toISOString() });
        seritKaldir();
    }

    function yoneticiBaslat() {
        if (B.calisiyor) return;
        var calis = async function () {
            // Hesapta başka bilgisayar sürüyorsa bekle
            for (;;) {
                if (!ayar().acik) return;
                var v = await hesapOku(HESAP_DURUM);
                if (!(tazeMi(v) && v.sahip && v.sahip !== ayar().kimlik)) break;
                seritCiz({ acik: true, tur: 'durdu', metin: 'Başka bilgisayar sürüyor', ayrinti: 'Terminal o bilgisayardan yönetiliyor' });
                await uyku(30000);
            }
            await dongu();
        };
        if (global.navigator && navigator.locks && navigator.locks.request) {
            navigator.locks.request(KILIT, { ifAvailable: true }, function (kilit) {
                if (!kilit) { izleyiciBaslat(); return null; }
                return calis();
            });
        } else {
            calis();
        }
    }

    // ======================================================================
    // Şerit (Siparişler sayfasının üstü)
    // ======================================================================

    var serit = null;
    var IKON = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="5.5" y="2.5" width="9" height="15" rx="1.8"/><path d="M8 5.5h4M8.5 14.5h3"/></svg>';

    function seritCiz(v) {
        var kok = document.getElementById('siparisIcerik');
        if (!kok) return;
        if (!serit) {
            serit = document.createElement('div');
            serit.className = 'tro';
            serit.setAttribute('role', 'status');
            serit.setAttribute('aria-live', 'polite');
            serit.innerHTML = '<span class="tro__ikon">' + IKON + '</span>' +
                '<span class="tro__metin"><strong></strong><small></small></span>' +
                '<button type="button" class="tro__dugme"></button>';
            serit.querySelector('button').addEventListener('click', seritDugme);
            kok.insertBefore(serit, kok.firstChild);
        }
        var durmus = v.duraklat || v.tur === 'duraklatildi' || v.tur === 'durdu';
        serit.className = 'tro tro--' + (v.tur || 'hazir');
        serit.querySelector('strong').textContent = v.metin || 'Otomatik terminal';
        serit.querySelector('small').textContent = v.ayrinti || 'Otomatik terminal açık';
        var dugme = serit.querySelector('button');
        dugme.textContent = durmus ? 'Devam' : 'Durdur';
        dugme.setAttribute('data-k', durmus ? 'devam' : 'durdur');
        dugme.hidden = v.tur === 'baglanti';
        if (!v.yonetici && v.tur !== B.sonTur && (v.tur === 'bekliyor' || v.tur === 'durdu')) {
            try { if (navigator.vibrate) navigator.vibrate([180, 90, 180]); } catch (e) { /* yoksay */ }
        }
        B.sonTur = v.tur;
    }

    function seritKaldir() {
        if (serit && serit.parentNode) serit.parentNode.removeChild(serit);
        serit = null;
    }

    function seritDugme(ev) {
        var k = ev.currentTarget.getAttribute('data-k');
        if (B.calisiyor) {
            if (k === 'durdur') { B.duraklat = true; kayitEkle('Durduruldu (bu bilgisayar)'); }
            else { B.duraklat = false; B.bekleme = ''; kayitEkle('Devam ediliyor (bu bilgisayar)'); }
            durumAyarla(k === 'durdur' ? 'duraklatildi' : 'hazir', k === 'durdur' ? 'Duraklatıldı' : 'Sipariş bekleniyor', '');
        }
        komutGonder(k);
        ev.currentTarget.textContent = k === 'durdur' ? 'Devam' : 'Durdur';
        ev.currentTarget.setAttribute('data-k', k === 'durdur' ? 'devam' : 'durdur');
    }

    // ======================================================================
    // İzleyici (telefon ve diğer cihazlar)
    // ======================================================================

    var izleniyor = false;
    function izleyiciBaslat() {
        if (izleniyor) return;
        izleniyor = true;
        var hizli = false;
        var tur = async function () {
            if (B.calisiyor) { izleniyor = false; return; }
            if (!document.hidden && kullanici()) {
                var v = await hesapOku(HESAP_DURUM);
                if (tazeMi(v)) { seritCiz(v); hizli = true; }
                else { seritKaldir(); hizli = false; }
            }
            setTimeout(tur, hizli ? 4000 : 60000);
        };
        setTimeout(tur, 1500);
    }

    // ======================================================================
    // Açılış
    // ======================================================================

    function siparisSayfasiMi() { return !!document.getElementById('siparisIcerik') && !!global.JBSiparisler; }

    function baslat() {
        if (!siparisSayfasiMi()) return;
        if (ayar().acik) {
            document.addEventListener('pointerdown', sesHazirla, { passive: true });
            yoneticiBaslat();
        } else {
            izleyiciBaslat();
        }
        // Ayar sayfası bu bilgisayarda aç/kapa yapınca
        global.addEventListener('storage', function (ev) {
            if (ev.key !== YEREL) return;
            if (ayar().acik && !B.calisiyor) { document.addEventListener('pointerdown', sesHazirla, { passive: true }); yoneticiBaslat(); }
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', baslat);
    else baslat();

    global.JBTerminalOto = {
        KOPRU: KOPRU,
        GORDUM_SECENEK: GORDUM_SECENEK,
        ARALIK_SECENEK: ARALIK_SECENEK,
        ayar: ayar,
        ayarYaz: ayarYaz,
        kayitlar: kayitlar,
        kayitEkle: kayitEkle,
        kopru: kopru,
        hesapOku: function () { return hesapOku(HESAP_DURUM); },
        hesapKapat: function () { return hesapYazHam(HESAP_DURUM, { acik: false, sahip: ayar().kimlik, z: new Date().toISOString() }); },
        komutGonder: komutGonder,
        tazeMi: tazeMi,
        nabiz: function () { try { return JSON.parse(localStorage.getItem(NABIZ) || 'null'); } catch (e) { return null; } },
        // Deneme için: ekran sınıflama saf işlev
        _sinifla: sinifla,
        _yeniMetin: yeniMetin,
        _hedefNokta: hedefNokta
    };
})(window);
