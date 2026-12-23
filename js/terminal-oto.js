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
 * HIZ
 * Terminalin ekranını okumak yaklaşık 2,5 sn sürüyor. Bu yüzden her üründen
 * sonra değil, peş peşe okutulan her gruptan sonra bir kez okunur. Doğrulama
 * terminalin kendi sayacıyla: "Kasalanan" okutulan kadar artmadıysa eksik
 * kalan ürün ekrandaki satırından bulunur, yalnız o bir kez daha okutulur.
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
    var HESAP_TANI = 'terminalTani';
    var GORDUM_SECENEK = [3, 5, 8, 10];
    var ARALIK_SECENEK = [0.5, 1, 2, 3];
    var SERI_ADET = 4;      // aynı üründen bu kadara kadar: hepsi peş peşe okutulur
    var GRUP_ADET = 8;      // tek ekran kontrolüyle peş peşe giden okutma sayısı (en çok)
    var TAZE_MS = 90 * 1000;
    var KILIT = 'jb-terminal-yonetici';

    // ======================================================================
    // Yerel ayar ve kayıt
    // ======================================================================

    function ayar() {
        var a = { acik: false, gordumSn: 3, urunSn: 0.5, bankoOnay: false, depocu: '', kimlik: '' };
        try { Object.assign(a, JSON.parse(localStorage.getItem(YEREL) || '{}')); } catch (e) { /* bozuksa varsayılan */ }
        if (GORDUM_SECENEK.indexOf(a.gordumSn) === -1) a.gordumSn = 3;
        if (ARALIK_SECENEK.indexOf(a.urunSn) === -1) a.urunSn = 0.5;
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

    function satirKutulari(e) {
        return ogeler(e).filter(function (o) { return o.d === 'T7103_OrderProduct_Row'; });
    }

    function kutuIcinde(o, k) {
        var x = (o.s[0] + o.s[2]) / 2, y = (o.s[1] + o.s[3]) / 2;
        return x >= k.s[0] && x <= k.s[2] && y >= k.s[1] && y <= k.s[3];
    }

    /* Eylemden sonra beliren metin: önceki ekranda olmayanlar. Ürün satırları
       sayılmaz: okutulan ürün listeden düşünce alttan yeni satır geliyor ve
       adındaki "dolu", "hatay" gibi bir sözcük hata sanılmamalı. */
    function yeniMetin(once, sonra) {
        var eski = {};
        metinler(once).forEach(function (m) { eski[m] = 1; });
        var satirlar = satirKutulari(sonra);
        return ogeler(sonra).filter(function (o) {
            var m = sade(o.t);
            return m && !eski[m] && !satirlar.some(function (k) { return kutuIcinde(o, k); });
        })
            .map(function (o) { return String(o.t).replace(/\s+/g, ' ').trim(); }).join(' · ');
    }

    /* Sebep yazısında saat, sayaç ve düğme adı kalabalığı olmasın */
    function uyariMetni(yeni) {
        return String(yeni).split(' · ').filter(function (m) {
            var t = sade(m);
            return !/^[\d\s:.,]+$/.test(t) && !/^(okutulacak|kasalanan) ?\(/.test(t) && !RE_KAPAT_DUGME.test(t);
        }).join(' · ') || 'terminalde uyarı var';
    }

    /* Eylemden sonra beliren "Tamam / Kapat" düğmesi: sözcüğünü bilmediğimiz
       bir uyarı penceresi de olsa durulur */
    function yeniUyari(once, sonra) {
        var eski = {};
        ogeler(once).forEach(function (o) { var t = sade(o.t); if (RE_KAPAT_DUGME.test(t)) eski[t] = 1; });
        return ogeler(sonra).some(function (o) { var t = sade(o.t); return RE_KAPAT_DUGME.test(t) && !eski[t]; });
    }

    /** Terminalin kendi sayacı: "Okutulacak (3.0)" ve "Kasalanan (1.0)" */
    function sayac(e) {
        var kalan = null, kasa = null;
        metinler(e).forEach(function (m) {
            var k = /^(okutulacak|kasalanan) ?\((\d+(?:[.,]\d+)?)\)$/.exec(m);
            if (!k) return;
            var n = parseFloat(k[2].replace(',', '.'));
            if (k[1] === 'kasalanan') kasa = n; else kalan = n;
        });
        return kasa === null || kalan === null ? null : { kalan: kalan, kasa: kasa };
    }

    /** Okutulacak listesinde görünen satırlar: ad ve kalan adet */
    function kalanSatirlar(e) {
        return satirKutulari(e).map(function (k) {
            var ad = '', n = null;
            ogeler(e).forEach(function (o) {
                if (!o.t || !kutuIcinde(o, k)) return;
                var t = sade(o.t);
                if (/^\d+$/.test(t) && o.s[0] > (k.s[0] + k.s[2]) / 2) n = Number(t);
                else if (!ad) ad = t;
            });
            return ad && n ? { ad: ad, n: n } : null;
        }).filter(Boolean);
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
    // Tanı: son ekranlar ve eylemler yalnız bu hesabın kaydına yazılır.
    // Bir sorun olunca neyin görüldüğü ve nereye basıldığı buradan okunur.
    // ======================================================================

    var T = { ekranlar: [], olaylar: [], imza: '', gonderim: 0, degisti: false };

    function taniEkran(e) {
        if (!e) return;
        if (!e.tamam) { taniOlay({ o: 'ekran-hata', h: kisalt(e.hata, 120), sure: e.sure || 0 }); return; }
        var tur = sinifla(e).tur;
        var im = tur + '#' + imzaSabit(e);
        if (im === T.imza) return;
        T.imza = im;
        var kayit = {
            z: Date.now(), sure: e.sure || 0, tur: tur,
            o: ogeler(e).filter(function (x) { return x.t || x.d; }).slice(0, 90).map(function (x) {
                return [String(x.t || '').slice(0, 90), x.d || '', x.s.join(','), x.c ? 1 : 0];
            })
        };
        // Ana ekran üst üste birikmesin: sonuncusunun yerine yazılır
        if (tur === 'ana' && T.ekranlar[0] && T.ekranlar[0].tur === 'ana') T.ekranlar[0] = kayit;
        else T.ekranlar.unshift(kayit);
        if (T.ekranlar.length > 16) T.ekranlar.length = 16;
        T.degisti = true;
    }

    function taniOlay(v) {
        v.z = Date.now();
        T.olaylar.unshift(v);
        if (T.olaylar.length > 80) T.olaylar.length = 80;
        T.degisti = true;
    }

    async function taniGonder(zorla) {
        if (!zorla && (!T.degisti || Date.now() - T.gonderim < 60000)) return;
        T.gonderim = Date.now(); T.degisti = false;
        var kk = await kopru('/kayitlar', null, 4000);
        await hesapYazHam(HESAP_TANI, {
            z: new Date().toISOString(), sahip: ayar().kimlik,
            kayit: kayitlar().slice(0, 80), ekranlar: T.ekranlar, olaylar: T.olaylar,
            kopru: kk && Array.isArray(kk.satirlar) ? kk.satirlar.slice(-150) : null
        });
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
        sonTur: '',
        depocuDurum: '', durumZaman: 0, mesgulUyari: false,
        ekAralik: 0          // okutma terminale geçmediyse aralık bu kadar açılır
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
        if (e && e.tamam) B.sonEkran = e;
        taniEkran(e);
        return e;
    }

    /* Tek bir okuma boş dönebiliyor (ekran tam değişirken). Siparişin
       ortasında buna bakıp durulmaz, üç kez denenir. */
    async function ekranSaglam(once) {
        var e = null;
        for (var i = 0; i < 3; i++) {
            e = await ekranOku(i ? 500 : once);
            var t = sinifla(e).tur;
            if (t !== 'kopru' && t !== 'cihaz') break;
            if (!ayar().acik) break;
            if (t === 'kopru') await uyku(1000);
        }
        return e;
    }

    function okutGonder(veri, neden) {
        taniOlay({ o: 'okut', n: neden });
        return eylem('/okut', { veri: veri, neden: neden }, 15000);
    }

    function yenidenAc(neden) {
        taniOlay({ o: 'yeniden-ac', n: neden });
        return eylem('/yeniden-ac', { neden: neden }, 30000);
    }

    /* Terminale giden her eylem buradan: ana anahtar kapandıysa hiçbir şey gönderilmez */
    function eylem(yol, govde, sure) {
        if (!ayar().acik) return Promise.resolve(null);
        return kopru(yol, govde, sure);
    }

    async function dokunOge(e, o, neden) {
        var n = hedefNokta(e, o);
        taniOlay({ o: 'dokun', n: neden, x: n.x, y: n.y });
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
        taniGonder(true);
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
            oto.push({ sira: u.sira, ad: ad, n: n, kod: String(b.barkodlar[0]), adlar: [ad, u.tamAd, u.ad].filter(Boolean).map(sade) });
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
            await yenidenAc('iptal ' + (i + 1));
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

    /* Siparişi Gördüm: tek dokunuş, sonra ekranın değişmesi beklenir. Ekran
       geç değişirken ikinci kez basmak bir sonraki ekranda başka bir yere
       dokunur. Bu yüzden 15 sn hiç değişmezse yeniden basılmaz, uygulama
       yeniden açılır ve ancak o zaman bir kez daha basılır. */
    async function gordumBas(e, s) {
        for (var tur = 0; tur < 2; tur++) {
            await dokunOge(e, s.hedef, 'Siparişi Gördüm');
            var bas = Date.now();
            while (Date.now() - bas < 15000) {
                if (!ayar().acik) return null;
                var e2 = await ekranOku(200), s2 = sinifla(e2);
                if (s2.tur === 'kopru') { await uyku(1000); continue; }
                if (s2.tur === 'cihaz') continue;
                if (s2.tur !== 'siparis') return { e: e2, s: s2 };
            }
            if (tur) break;
            kayitEkle('Siparişi Gördüm 15 sn tepki vermedi; uygulama yeniden açılıyor', 'uyari');
            await yenidenAc('Siparişi Gördüm dondu');
            e = await ekranOku(3000); s = sinifla(e);
            if (s.tur !== 'siparis') return { e: e, s: s };
        }
        return null;
    }

    function kelimeler(m) {
        return sade(m).replace(/[^a-z0-9 ]+/g, ' ').split(' ')
            .filter(function (k) { return k.length >= 3 && !/^\d+$/.test(k); });
    }

    /* Terminaldeki sipariş: bankosu henüz okutulmamış, bitmemiş siparişler
       içinden. Önce terminalin gösterdiği kısa kod (kimliğin son 4 hanesi).
       Kod yoksa ürünler: "ilk sipariş" ya da "daha önce sorun yaşadı" yazısı
       ekranı sıkıştırınca ürünlerin yalnız bir kısmı görünür, o yüzden
       oran değil eşleşen ürün sayısı esas. İki sipariş eşitse karar verilmez. */
    function ekrandakiSiparis(e) {
        var m = metinler(e);
        var kodlar = {};
        m.forEach(function (x) { var k = /^#?([0-9a-f]{4})$/.exec(x); if (k) kodlar[k[1]] = 1; });
        var d = defter();
        var adaylar = siparisVerisi().filter(function (sp) {
            var b = bant(sp);
            return b !== 'yolda' && b !== 'bitti' && !(d[sp.id] && d[sp.id].bitti) && !bankoNo(sp.banko) && (sp.urunler || []).length;
        });
        var kodla = adaylar.filter(function (sp) {
            var o = String(sp.order_id || '').toLowerCase().slice(-4);
            return o.length === 4 && kodlar[o];
        });
        if (kodla.length === 1) return kodla[0];

        var satirlar = m.map(kelimeler).filter(function (k) { return k.length; });
        var puan = [];
        adaylar.forEach(function (sp) {
            var u = sp.urunler, bulunan = 0;
            u.forEach(function (x) {
                var k = kelimeler(x.tamAd || x.ad || '');
                if (!k.length) return;
                var tut = satirlar.some(function (sk) {
                    var ortak = k.filter(function (w) { return sk.indexOf(w) !== -1; }).length;
                    return ortak >= Math.min(2, k.length) && ortak / Math.min(k.length, sk.length) >= 0.6;
                });
                if (tut) bulunan++;
            });
            if (bulunan) puan.push({ s: sp, n: bulunan, oran: bulunan / u.length });
        });
        puan.sort(function (a, b) { return b.n - a.n || b.oran - a.oran; });
        var en = puan[0];
        if (!en || (puan[1] && puan[1].n >= en.n)) return null;
        return en.n >= 2 || en.oran >= 0.5 || adaylar.length === 1 ? en.s : null;
    }

    /* Saat, sayaç gibi kendi kendine değişen yazılar hariç ekran imzası */
    function imzaSabit(e) {
        return metinler(e).filter(function (m) { return !/^[\d\s:.,/%-]+$/.test(m); }).join('|');
    }

    function bankoGorundu(yeni, no) {
        var t = sade(yeni);
        return new RegExp('bnk\\.?0*' + no + '\\b').test(t) || new RegExp('banko\\D{0,4}0*' + no + '\\b').test(t);
    }

    /* Okutma grupları. 4 adede kadar olan ürünler art arda gider, grup bitince
       ekran bir kez okunur. 5 ve üstü tek başına: terminal onay soruyor. */
    function grupla(oto, okunan, hizli) {
        var l = [], g = null;
        oto.forEach(function (x) {
            var kalan = x.n - (okunan[x.sira] || 0);
            if (kalan <= 0) return;
            if (x.n > SERI_ADET) { g = null; l.push({ cok: x }); return; }
            if (!hizli || !g || g.adet + kalan > GRUP_ADET) { g = { adet: 0, liste: [] }; l.push(g); }
            g.adet += kalan;
            for (var i = 0; i < kalan; i++) g.liste.push(x);
        });
        return l;
    }

    /* Terminale geçmeyen okutmalar: gruptaki ürünlerden hâlâ Okutulacak'ta
       duranlar. Kalan adetlerin toplamı eksik sayısını tam tutmuyorsa (liste
       ekrana sığmamış olabilir) tahmin edilmez, null döner. */
    function eksikBul(e, liste, eksik) {
        var l = [], toplam = 0, bakilan = {};
        var satirlar = kalanSatirlar(e);
        liste.forEach(function (x) {
            if (bakilan[x.sira]) return;
            bakilan[x.sira] = 1;
            var r = satirlar.filter(function (k) { return x.adlar.indexOf(k.ad) !== -1; });
            if (r.length !== 1) return;
            toplam += r[0].n;
            for (var i = 0; i < r[0].n; i++) l.push(x);
        });
        return toplam === eksik ? l : null;
    }

    async function siparisIsle() {
        var a = ayar();
        var ilk = B.sonEkran;
        var t0 = ilk && ilk.zaman ? Math.min(ilk.zaman, Date.now()) : Date.now();
        B.siparis = null;
        durumAyarla('geldi', 'Yeni sipariş', 'Siparişi Gördüm ' + a.gordumSn + ' sn sonra');
        ses('siparis');
        kayitEkle('Yeni sipariş geldi');
        taniOlay({ o: 'siparis' });

        // Dokunuş ayardaki süreye denk gelsin: ekran okuması kadar erken oku
        var okumaSuresi = Math.min((ilk && ilk.sure) || 0, 6000);
        await bekle(a.gordumSn * 1000 - (Date.now() - t0) - okumaSuresi);
        var e = await ekranOku(0);
        var s = sinifla(e);
        if (s.tur !== 'siparis') return;

        var g = await gordumBas(e, s);
        if (!g) return beklet('Siparişi Gördüm çalışmıyor; elle devam et');
        e = g.e; s = g.s;
        kayitEkle('Siparişi Gördüm');

        /* Sipariş ekranı: bankoyu isteyen yazı ya da Siparişler'deki yeni bir
           siparişin ürünleri ekranda. İkisi de yoksa hiçbir şey okutulmaz. */
        var aday = null, anaSay = 0, tazele = 0, bitis = Date.now() + 30000;
        for (;;) {
            if (!ayar().acik) return;
            if (s.tur === 'iptal') return iptalToparla(e);
            if (s.tur === 'giris') return beklet('Terminalde oturum düştü');
            if (s.tur === 'disari') return beklet('Getir Terminal önden çıktı');
            if (s.tur === 'siparis') return;
            if (s.tur === 'ana') {
                if (++anaSay >= 2) return beklet('Siparişi Gördüm\'den sonra terminal ana ekrana döndü');
            } else if (s.tur !== 'cihaz' && s.tur !== 'kopru') {
                anaSay = 0;
                aday = ekrandakiSiparis(e);
                if (aday || s.tur === 'banko') break;
            }
            if (Date.now() > bitis) return beklet('Sipariş ekranı tanınmadı; elle devam et');
            if (tazele++ % 4 === 0 && global.JBSiparisler && global.JBSiparisler.tazele) {
                try { global.JBSiparisler.tazele(true); } catch (x) { /* sessiz */ }
            }
            e = await ekranOku(300); s = sinifla(e);
        }
        durumAyarla('geldi', 'Banko okutuluyor', aday ? 'Ürünler terminalde görüldü' : '');

        var no = await bankoSec();
        if (!no) return;
        var once = e;
        var r = await okutGonder(global.JBBanko.karekodIcerigi(no), 'Banko ' + no);
        if (!r || !r.tamam) return beklet('Banko okutulamadı');
        if (global.JBBanko.kullanildi) global.JBBanko.kullanildi(no);
        /* Kabul: bankonun kodu ekrana geldi, banko isteyen yazı gitti ya da
           ekran değişti. Hata yazısı ya da yeni bir Tamam penceresi durdurur. */
        var kabul = false;
        for (var bi = 0; bi < 6 && !kabul; bi++) {
            e = await ekranOku(bi ? 800 : 200); s = sinifla(e);
            if (s.tur === 'cihaz' || s.tur === 'kopru') continue;
            var yeni = yeniMetin(once, e);
            if (RE_HATA.test(sade(yeni)) || yeniUyari(once, e)) return beklet('Terminal bankoyu kabul etmedi: ' + kisalt(uyariMetni(yeni), 60));
            if (s.tur === 'iptal') return iptalToparla(e);
            if (s.tur === 'giris') return beklet('Terminalde oturum düştü');
            if (s.tur === 'ana' || s.tur === 'siparis') return beklet('Banko okutulurken terminal siparişten çıktı');
            if (bankoGorundu(yeni, no) || (sinifla(once).tur === 'banko' && s.tur !== 'banko') || imzaSabit(e) !== imzaSabit(once)) kabul = true;
        }
        if (!kabul) return beklet('Banko ' + no + ' okutuldu ama terminal ilerlemedi');
        durumAyarla('geldi', 'Banko ' + no, 'Sipariş eşleştiriliyor');
        kayitEkle('Banko ' + no + ' okutuldu');

        var sip = aday && aday.urunler && aday.urunler.length ? aday : await siparisEsle(no);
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

        var isaretle = function (y, n) {
            var dq = defter();
            if (dq[sip.id]) { dq[sip.id].okunan[y.sira] = n || (dq[sip.id].okunan[y.sira] || 0) + 1; defterYaz(dq); }
        };
        var okunan0 = (defter()[sip.id] || { okunan: {} }).okunan;
        plan.oto.forEach(function (y) { yapilan += Math.min(y.n, okunan0[y.sira] || 0); });
        var aralik = ayar().urunSn * 1000;
        var gruplar = grupla(plan.oto, okunan0, aralik < 2000);

        var hatali = null;
        var gonder = function (y) {
            return okutGonder(y.kod, y.ad).then(function (r) { if (!r || !r.tamam) hatali = hatali || y; });
        };

        for (var j = 0; j < gruplar.length; j++) {
            var x = gruplar[j].cok;
            var sonGrup = j === gruplar.length - 1;
            if (await kesildiMi(sip.id)) return;
            var t = Date.now();

            if (!x) {
                var liste = gruplar[j].liste, oncesi = B.sonEkran;
                var ilkSayac = sayac(oncesi);
                var hedef = (ilkSayac ? ilkSayac.kasa : yapilan) + liste.length;
                var isler = [], tq = 0;
                hatali = null;
                for (var q = 0; q < liste.length; q++) {
                    // Her okutma cihazda 1 sn'yi geçiyor: en çok üçü aynı anda yolda
                    if (isler.length >= 3) await isler[isler.length - 3];
                    if (tq) await bekle((liste[q] === liste[q - 1] ? Math.min(aralik, 500) : aralik) + B.ekAralik - (Date.now() - tq));
                    if (B.duraklat || !ayar().acik) break;
                    tq = Date.now();
                    isler.push(gonder(liste[q]));
                    isaretle(liste[q]);
                    yapilan++;
                    durumAyarla('okutuluyor', ilerleme(), 'Banko ' + no + ' · ' + kisalt(liste[q].ad, 40));
                }
                await Promise.all(isler);
                if (await kesildiMi(sip.id)) return;
                if (hatali && !ilkSayac) return beklet('Barkod gönderilemedi: ' + kisalt(hatali.ad, 40));

                var onceki = null, tekrar = false;
                for (var w = 0; ; w++) {
                    var e6 = await ekranSaglam(w ? 500 : 150);
                    var s6 = sinifla(e6);
                    if (s6.tur === 'iptal') return iptalToparla(e6);
                    if (s6.tur === 'giris' || s6.tur === 'kopru' || s6.tur === 'cihaz') return beklet('Okutma yarıda kaldı; siparişi elle tamamla');
                    if (s6.tur === 'disari') return beklet('Getir Terminal önden çıktı');
                    // Son ürünle terminal siparişi kendisi kapatır: ana ekran bitiştir
                    if (s6.tur === 'ana' || s6.tur === 'siparis') {
                        if (sonGrup && !plan.elle.length) return bitir(sip, no);
                        return beklet('Terminal siparişten çıktı; ' + kisalt(liste[0].ad, 30) + ' sırasında');
                    }
                    if (s6.tur === 'bes') return beklet('Terminal 5\'ten fazla onayı istedi; adede bak');
                    var yeni6 = yeniMetin(oncesi, e6);
                    if (RE_HATA.test(sade(yeni6)) || yeniUyari(oncesi, e6)) return beklet('Terminal kabul etmedi: ' + kisalt(uyariMetni(yeni6), 60));
                    var sy = sayac(e6);
                    if (!sy || sy.kasa >= hedef) break;

                    // Sayaç geride: iki okumada da aynıysa gerçekten geçmemiştir
                    if (await kesildiMi(sip.id)) return;
                    if (sy.kasa !== onceki) { onceki = sy.kasa; if (w < 8) continue; }
                    var eksik = hedef - sy.kasa;
                    var gecmeyen = tekrar ? null : eksikBul(e6, liste, eksik);
                    if (!gecmeyen) return beklet(eksik + ' okutma terminale geçmedi; kalanı elle okut');
                    tekrar = true; onceki = null;
                    B.ekAralik = Math.min(1000, B.ekAralik + 250);
                    kayitEkle(eksik + ' okutma geçmedi, yeniden okutuluyor: ' + gecmeyen.map(function (y) { return kisalt(y.ad, 24); }).join(', '), 'uyari');
                    taniOlay({ o: 'eksik', n: eksik + '/' + liste.length + ' aralik ' + (aralik + B.ekAralik) });
                    for (var g2 = 0; g2 < gecmeyen.length; g2++) {
                        if (!ayar().acik) return;
                        await okutGonder(gecmeyen[g2].kod, gecmeyen[g2].ad + ' (yeniden)');
                        await bekle(500);
                    }
                }
            } else {
                /* 5 ve üstü: ilki okutulur, terminal "5'ten fazla" sorarsa Evet */
                var bas = Math.min(x.n, okunan0[x.sira] || 0);
                for (var k = bas; k < x.n; k++) {
                    if (k > bas) { if (await kesildiMi(sip.id)) return; t = Date.now(); }
                    var oncesi5 = B.sonEkran;
                    var ok = await okutGonder(x.kod, x.ad);
                    if (!ok || !ok.tamam) return beklet('Barkod gönderilemedi: ' + kisalt(x.ad, 40));
                    isaretle(x, k + 1);
                    yapilan++;
                    durumAyarla('okutuluyor', ilerleme(), 'Banko ' + no + ' · ' + kisalt(x.ad, 40));

                    var e2 = await ekranSaglam(150);
                    var s2 = sinifla(e2);
                    if (s2.tur === 'iptal') return iptalToparla(e2);
                    if (s2.tur === 'giris' || s2.tur === 'kopru' || s2.tur === 'cihaz') return beklet('Okutma yarıda kaldı; siparişi elle tamamla');
                    if (s2.tur === 'bes') {
                        await dokunOge(e2, s2.hedef, '5\'ten fazla: Evet');
                        var e3 = await ekranSaglam(300);
                        if (sinifla(e3).tur === 'bes') return beklet('5\'ten fazla onayı geçmedi');
                        kayitEkle(x.ad + ': 5\'ten fazla onaylandı (' + x.n + ' adet)');
                        yapilan += x.n - (k + 1);
                        isaretle(x, x.n);
                        durumAyarla('okutuluyor', ilerleme(), 'Banko ' + no + ' · ' + kisalt(x.ad, 40));
                        break;
                    }
                    if (s2.tur === 'ana' || s2.tur === 'siparis') {
                        if (sonGrup && k === x.n - 1 && !plan.elle.length) return bitir(sip, no);
                        return beklet('Terminal siparişten çıktı; ' + kisalt(x.ad, 30) + ' sırasında');
                    }
                    var yeni2 = yeniMetin(oncesi5, e2);
                    if (RE_HATA.test(sade(yeni2)) || yeniUyari(oncesi5, e2)) return beklet('Terminal kabul etmedi: ' + kisalt(x.ad, 30) + ' (' + kisalt(uyariMetni(yeni2), 40) + ')');
                    if (k + 1 < x.n) await bekle(aralik - (Date.now() - t));
                }
            }
            if (!sonGrup) await bekle(aralik - (Date.now() - t));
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
        for (var m = 0; m < 8; m++) {
            var e5 = await ekranOku(m ? 800 : 200);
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
        taniGonder(true);
    }

    /* Ana ekrandaki depocu durumu (Müsait, Meşgul, Mola). Otomatik terminal
       bunu asla değiştirmez; yalnız gösterir, Meşgul uzun sürerse uyarır. */
    function depocuDurumu(e) {
        var o = ogeler(e).find(function (k) { return k.d === 'T8002_PickerStatus_Text'; });
        return o ? String(o.t || '').replace(/\s+/g, ' ').trim() : '';
    }

    function durumIzle(e) {
        var dd = depocuDurumu(e);
        if (dd !== B.depocuDurum) {
            if (B.depocuDurum || dd) { kayitEkle('Terminal durumu: ' + (dd || 'okunamadı')); taniOlay({ o: 'durum', d: dd }); }
            B.depocuDurum = dd; B.durumZaman = Date.now(); B.mesgulUyari = false;
        }
        var mesgul = /^mesgul/.test(sade(dd));
        if (mesgul && !B.mesgulUyari && Date.now() - B.durumZaman > 60000) { B.mesgulUyari = true; ses('uyari'); }
        if (mesgul) return 'Terminal Meşgul durumda: sipariş gelmez';
        if (dd && !/^musait/.test(sade(dd))) return 'Terminal durumu: ' + dd;
        return '';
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
        taniGonder(true);
        var sonTur = '';
        while (B.calisiyor && ayar().acik) {
            await komutOku();
            await hesapNabiz(false);
            taniGonder(false);
            if (B.duraklat) {
                durumAyarla('duraklatildi', 'Duraklatıldı', 'Devam\'a basınca sürer');
                await bekle(2000);
                continue;
            }
            var e = await ekranOku(300);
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
                var dn = durumIzle(e);
                if (B.tur !== 'tamam' || Date.now() - B.hesapZaman > 30000) durumAyarla('hazir', 'Sipariş bekleniyor', dn || (sesAcikMi() ? '' : 'Ses için bu sayfaya bir kez tıkla'));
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
        _hedefNokta: hedefNokta,
        _sayac: sayac,
        _kalanSatirlar: kalanSatirlar
    };
})(window);
