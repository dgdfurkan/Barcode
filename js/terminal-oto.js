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
 * Siparişi Gördüm'den sonra ekran okunmadan banko gönderilir, ikisi tek
 * okumayla doğrulanır (banko kodu ekranda). Ekran geç açıldıysa banko boşa
 * düşer: aynı banko yeniden okutulur ve bekleme bir sonraki sipariş için uzar.
 * Terminalin ekranını okumak yaklaşık 2,5 sn sürüyor. Bu yüzden her üründen
 * sonra değil, peş peşe okutulan her gruptan sonra bir kez okunur. Bütün
 * gruplar gidince terminalin Okutulacak listesine bakılır: listede kalan ürün
 * geçmemiştir. Yalnız o yeniden okutulur, olmazsa sıradaki barkodu denenir.
 * Hiçbir barkodu geçmeyen ürün siparişi durdurmaz, tartılı gibi sona kalır.
 * Barkodu hazır olmayan ürün diğerleri okutulurken raf etiketinden aranır
 * (JBGetirUrun.acele), bulununca okutulur; bulunamazsa adıyla katalogda
 * bulunan barkodlar denenir. "Terminalden okut" ancak hepsi tükenince çıkar,
 * o sırada da aranır. 5 ve üstü istenen ürün en sona kalır: terminal adet
 * penceresi (T7110) açar, sayı tutuyorsa yeri sabitlenince Tamam'a basılır.
 *
 * EKSİK ÜRÜN BİLDİR
 * Terminalde bu düğme ekranın ortasında, Siparişi Gördüm'ün olduğu yükseklikte
 * çıkıyor. Ona hiçbir koşulda basılmaz; geniş düğmelere ortasından değil sol
 * ucundan dokunulur, ekran o anda değişse bile altına denk gelmez.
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
    var SURUM = (/[?&]v=([0-9a-z]+)/.exec((document.currentScript && document.currentScript.src) || '') || [])[1] || '';
    var KAYIT = 'jb_terminal_kayit';
    var DEFTER = 'jb_terminal_defter';
    var NABIZ = 'jb_terminal_nabiz';
    var HESAP_DURUM = 'terminalDurum';
    var HESAP_KOMUT = 'terminalKomut';
    var HESAP_TANI = 'terminalTani';
    var GORDUM_SECENEK = [0, 1, 3, 5];
    var ARALIK_SECENEK = [0.5, 1, 2, 3];
    var SERI_ADET = 4;      // aynı üründen bu kadara kadar: hepsi peş peşe okutulur
    var GRUP_ADET = 8;      // tek ekran kontrolüyle peş peşe giden okutma sayısı (en çok)
    var TAZE_MS = 90 * 1000;
    var LISTE_BAYAT_MS = 120 * 1000;   // bundan eski listeyle banko seçilmez
    var LISTE_YENILE_MS = 45 * 1000;   // sipariş beklerken liste bu aralıkla yenilenir (sekme arkada da olsa)
    var KILIT = 'jb-terminal-yonetici';
    var BANKO_MS = 'jb_terminal_banko_ms';   // Gördüm'den bankoya bekleme, cihazın hızına göre öğrenilir

    // ======================================================================
    // Yerel ayar ve kayıt
    // ======================================================================

    function ayar() {
        var a = { acik: false, gordumBek: 0, urunSn: 0.5, bankoOnay: false, depocu: '', kimlik: '' };
        try { Object.assign(a, JSON.parse(localStorage.getItem(YEREL) || '{}')); } catch (e) { /* bozuksa varsayılan */ }
        if (GORDUM_SECENEK.indexOf(a.gordumBek) === -1) a.gordumBek = 0;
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

    /* Müşteri uyarıları ("bir önceki siparişinde sorun yaşadı", "ilk siparişi"):
       biri, öteki ya da ikisi birden sipariş ekranının herhangi bir yerinde
       çıkabiliyor. Karara hiç karışmasın diye ekran okunur okunmaz ayrılır;
       içindeki "hata", "iptal" gibi bir sözcük ekranı başka ekran sandırmaz.
       Bu siparişin iptal bildirimi not sayılmaz. */
    var RE_MUSTERI = /\bmusteri|ozenli|\bilk siparis|hos ?geldin/;
    var RE_GECMIS = /onceki|gecen|daha once|son siparis/;
    function notlariAyir(e) {
        if (!e || !e.tamam || e.notlar) return e;
        e.notlar = [];
        if (!siparisEkraniMi(e) && !gordumDugmesi(e)) return e;
        var satirlar = satirKutulari(e);
        e.ogeler = ogeler(e).filter(function (o) {
            var t = sade(o.t);
            var not = RE_MUSTERI.test(t) && !o.d && !RE_GORDUM.test(t) && (!/iptal/.test(t) || RE_GECMIS.test(t)) &&
                !satirlar.some(function (k) { return kutuIcinde(o, k); });
            if (not) e.notlar.push(String(o.t).replace(/\s+/g, ' ').trim());
            return !not;
        });
        return e;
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

    /** Okutulacak listesinde görünen satırlar: ad ve kalan adet. Müşteri uyarısı
        ekranı daraltınca satır kırpılıyor ve adedi görünmüyor: listede duruyorsa
        en az bir tane kalmıştır. */
    function kalanSatirlar(e) {
        return satirKutulari(e).map(function (k) {
            var ad = '', n = null;
            ogeler(e).forEach(function (o) {
                if (!o.t || !kutuIcinde(o, k)) return;
                var t = sade(o.t);
                if (/^\d+$/.test(t) && o.s[0] > (k.s[0] + k.s[2]) / 2) n = Number(t);
                else if (!ad) ad = t;
            });
            return ad ? { ad: ad, n: n || 1 } : null;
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
        var g = h.s[2] - h.s[0];
        var n = {
            x: Math.round(en && g >= 360 ? h.s[0] + g * 0.1 : (h.s[0] + h.s[2]) / 2),
            y: Math.round((h.s[1] + h.s[3]) / 2)
        };
        if (eksikDugmesi(o) || ogeler(e).some(function (k) {
            return eksikDugmesi(k) && n.x >= k.s[0] && n.x <= k.s[2] && n.y >= k.s[1] && n.y <= k.s[3];
        })) return null;
        return n;
    }

    function eksikDugmesi(o) { return /^T7109_/.test(o.d || '') || /eksik urun|urun(u)? bildir/.test(sade(o.t)); }

    /* "Ürün adedi girin" penceresi: 5 ve üstü istenen ürün okutulunca açılır,
       adet kutusu siparişteki adetle dolu gelir, altında İptal ve Tamam. Az
       sonra klavye açılır ve pencere yukarı kayar. */
    function adetPenceresi(e) {
        var kutu = ogeler(e).find(function (o) { return /^T7110_ProductQuantityDialog/.test(o.d || ''); });
        if (!kutu && !metinler(e).some(function (m) { return /^urun adedi girin/.test(m); })) return null;
        var tamam = ogeler(e).find(function (o) { return sade(o.t) === 'tamam'; });
        var deger = null, ad = '';
        ogeler(e).forEach(function (o) {
            var t = sade(o.t);
            if (!t) return;
            if (/^\d+([.,]0+)?$/.test(t) && (!kutu || kutuIcinde(o, kutu))) deger = parseFloat(t.replace(',', '.'));
            else if (!ad && !/^(urun adedi girin|iptal$|tamam$|\d)/.test(t)) ad = t;
        });
        return { tamam: tamam || null, deger: deger, ad: ad };
    }

    function gordumDugmesi(e) {
        var o = ogeBul(e, RE_GORDUM);
        if (o) return o;
        var d = ogeler(e).find(function (k) { return k.d === 'T7000_VerifyButton' && k.e; });
        if (!d) return null;
        var baska = ogeler(e).some(function (k) { return k.t && kutuIcinde(k, d) && /^(tamam|kapat|iptal|vazgec|evet|hayir|geri)/.test(sade(k.t)); });
        return baska ? null : d;
    }

    function sinifla(e) {
        if (!e) return { tur: 'kopru' };
        if (!e.tamam) return { tur: 'cihaz', hata: e.hata || '' };
        if (e.paket && e.paket !== 'com.getir.terminal') return { tur: 'disari' };
        var m = metinler(e);
        var var_ = function (re) { return m.some(function (x) { return re.test(x); }); };
        var ana = etiketVar(e, 'T8000_') || etiketVar(e, 'T8005_');
        if (ogeler(e).some(function (o) { return o.p; }) || (var_(/^giris( yap)?$/) && var_(/sifre|parola/))) return { tur: 'giris' };
        /* İlk müşteride bu ekran mor geliyor ve yazı ekleniyor: yazıdan önce
           düğmenin kendi etiketine bakılır, başka hiçbir yazı önüne geçmez */
        var gordum = gordumDugmesi(e);
        if (gordum) return { tur: 'siparis', hedef: gordum };
        // Yalnız iptal bildirimi: "İptal / Tamam" düğmeli sıradan bir onay penceresi iptal sayılmaz
        if (!ana && var_(/iptal (edil|ol)/)) return { tur: 'iptal' };
        var evet = ogeBul(e, /^evet$/);
        if (evet && var_(RE_BES)) return { tur: 'bes', hedef: evet };
        if (adetPenceresi(e)) return { tur: 'adet' };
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

    /* ayrim: okunamadıysa undefined, kayıt yoksa null */
    async function hesapOku(anahtar, ayrim) {
        var kim = kullanici();
        if (!kim || !global.jbDb) return null;
        try {
            var r = await global.jbDb.from('asistan_ayar').select('veri').eq('username', kim).eq('anahtar', anahtar).maybeSingle();
            if (ayrim && (!r || r.error)) return undefined;
            return r && !r.error && r.data ? r.data.veri : null;
        } catch (e) { return ayrim ? undefined : null; }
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

    function baskasiSuruyor(v) { return !!(tazeMi(v) && v.sahip && v.sahip !== ayar().kimlik); }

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
            z: Date.now(), sure: e.sure || 0, tur: tur, not: (e.notlar || []).join(' · ').slice(0, 200),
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
        if (B.baskasi || (!zorla && (!T.degisti || Date.now() - T.gonderim < 60000))) return;
        T.gonderim = Date.now(); T.degisti = false;
        var kk = await kopru('/kayitlar', null, 4000);
        await hesapYazHam(HESAP_TANI, {
            z: new Date().toISOString(), sahip: ayar().kimlik, surum: SURUM,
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
        eldeki: null,        // sipariş biterken okunan ekran
        siparis: null,
        sonKomut: null,      // hesaptaki son komutun kimliği; null: daha okunmadı
        kilitSira: false,
        baskasi: false,      // terminal burada bağlı değil, öbür bilgisayar sürüyor
        koptu: false,        // bağlantı yeni geldi: başkası sürüyor mu diye bir kez bakılır
        ilkDurZ: 0, alarmZ: 0, alarmSay: 0,   // bu sipariş ilk ne zaman durdu, kaç kez hatırlatıldı
        pil: null, pilZ: 0, pilUyari: 100,
        komutZaman: 0,
        hesapImza: '', hesapZaman: 0,
        sonTur: '',
        depocuDurum: '', durumZaman: 0, mesgulUyari: false,
        surdur: false,       // Devam'a basıldı: açık siparişe kaldığı yerden dönülür
        gecici: false, durduZ: 0, geciciSay: 0, // durunca sipariş ekranı açıksa kendiliğinden yeniden denenir
        acikImza: '', acikZ: 0,  // sahipsiz açık sipariş ekranı ne zamandır aynı
        listeZaman: 0,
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
        /* Bu bilgisayara terminal bağlı değilse, terminali süren öbür
           bilgisayarın kaydının üstüne yazılmaz */
        if (B.tur === 'baglanti' || B.baskasi) {
            var o = await hesapOku(HESAP_DURUM);
            if (baskasiSuruyor(o) && o.tur !== 'baglanti') { B.baskasi = true; return; }
        }
        await hesapYazHam(HESAP_DURUM, v);
    }

    async function komutOku(zorla) {
        if (!zorla && Date.now() - B.komutZaman < 4000) return;
        B.komutZaman = Date.now();
        var v = await hesapOku(HESAP_KOMUT, true);
        if (v === undefined) return;      // okunamadı
        /* Yeni komut saatinden değil kimliğinden anlaşılır: telefonun saati bu
           bilgisayardan geriyse Durdur ve Kapat yok sayılıyordu. Açılışta
           hesapta duran komut eskidir, yalnız öğrenilir; sayfa yenilenirken
           gelmiş taze komut ise uygulanır. */
        var kim = v ? String(v.n || '') + '|' + v.z : '';
        var ilk = B.sonKomut === null;
        if (kim === B.sonKomut) return;
        B.sonKomut = kim;
        if (!v || !v.z) return;
        if (ilk && (Math.abs(Date.now() - new Date(v.z).getTime()) > 60000 || v.z <= (ayar().acikZ || ''))) return;
        if (v.k === 'durdur' && !B.duraklat) {
            B.duraklat = true;
            kayitEkle('Durduruldu');
        } else if (v.k === 'devam' && (B.duraklat || B.bekleme)) {
            B.duraklat = false;
            B.bekleme = '';
            B.surdur = true;
            kayitEkle('Devam ediliyor');
        } else if (v.k === 'kapat' && ayar().acik) {
            // Telefondan ya da başka bilgisayardan ana anahtar kapatıldı
            ayarYaz({ acik: false });
            kayitEkle('Otomatik okutma uzaktan kapatıldı', 'uyari');
        }
    }

    async function ekranOku(once) {
        var e = notlariAyir(await kopru('/ekran?once=' + Math.round(once || 0), null, 40000));
        if (e && e.tamam) B.sonEkran = e;
        taniEkran(e);
        if (B.calisiyor) hesapNabiz(false);   // ürün beklerken de telefon canlı görsün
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

    /* ortasina: düğmenin tam ortası (pencere düğmesi; tıklanabilir kutusu dökümde yok) */
    async function dokunOge(e, o, neden, ortasina) {
        var n = ortasina ? { x: Math.round((o.s[0] + o.s[2]) / 2), y: Math.round((o.s[1] + o.s[3]) / 2) } : hedefNokta(e, o);
        if (ortasina && ogeler(e).some(eksikDugmesi)) n = null;
        if (!n) { kayitEkle('Dokunulmadı: "' + neden + '" Eksik Ürün Bildir\'in üstüne geliyor', 'uyari'); return null; }
        taniOlay({ o: 'dokun', n: neden, x: n.x, y: n.y });
        return eylem('/dokun', { x: n.x, y: n.y, neden: neden }, 15000);
    }

    function kisalt(s, n) { s = String(s || ''); n = n || 70; return s.length > n ? s.slice(0, n - 1) + '…' : s; }

    /* O sipariş için dur: ses, sebep, terminal ana ekrana dönünce biter.
       Sipariş ekranı açık durdukça kendiliğinden yeniden denenir (donguTuru):
       15 sn arayla 3 kez; gecici (sebep bağlantı) 5 sn arayla 20 kez, sessiz. */
    function beklet(sebep, gecici) {
        B.siparis = null;
        if (!ayar().acik) return false;   // kapatıldı: ses ve kayıt yok
        B.bekleme = sebep;
        B.gecici = !!gecici; B.durduZ = Date.now(); if (!B.ilkDurZ) B.ilkDurZ = B.durduZ;
        durumAyarla('durdu', 'Durdu', sebep);
        if (!gecici || !B.geciciSay) ses('hata');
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
        /* Siparişler sekmesi arkadayken liste kendini yenilemiyor. Bayatsa
           durulmaz: yenilenir, cevap beklenir (en çok 12 sn). */
        for (var z = Date.now(), y = 0; listeYasi() > LISTE_BAYAT_MS; y++) {
            if (Date.now() - z > 12000) { beklet('Sipariş listesi yenilenemedi; internet gelince sürer', true); return null; }
            if (y % 10 === 0) listeTazele();
            await bekle(300);
        }
        try { await K.doluYukle(true); } catch (e) { beklet('Dolu bankolar okunamadı; yeniden denenecek', true); return null; }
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

    function listeYasi() {
        var S = global.JBSiparisler, z = S && S.durum && S.durum.sonYenileme;
        return z ? Date.now() - z : Infinity;
    }

    function listeTazele() {
        B.listeZaman = Date.now();
        var S = global.JBSiparisler;
        if (S && S.tazele) { try { S.tazele(true); } catch (e) { /* sessiz */ } }
    }

    /* Terminaldeki siparişin Siparişler'deki karşılığı. Terminal ekranı
       değişmiyor, beklenen yalnız listeye düşmesi: ekran yeniden okunmadan
       liste sık sık tazelenir. Ürünler eksik gelmişse (terminaldeki adetle
       tutmuyorsa) birkaç saniye daha beklenir. */
    async function siparisBul(e, no) {
        var bas = Date.now(), sy = sayac(e), eksikZ = 0;
        for (var tur = 0; Date.now() - bas < 45000; tur++) {
            var sp = ekrandakiSiparis(e, no);
            if (!sp) {
                var d = defter();
                var l = siparisVerisi().filter(function (x) {
                    var b = bant(x);
                    return bankoNo(x.banko) === no && b !== 'yolda' && b !== 'bitti' && !(d[x.id] && d[x.id].bitti) && (x.urunler || []).length;
                });
                if (l.length === 1) sp = l[0];
                else if (l.length > 1) { beklet('Banko ' + no + ' iki siparişte görünüyor'); return null; }
            }
            if (sp) {
                var S = global.JBSiparisler, tartili = false;
                var adet = sp.urunler.reduce(function (t, u) {
                    if (u.birim) tartili = true;
                    return t + (S && S.adet ? S.adet(u) : Math.max(1, Math.round(Number(u.adet) || 1)));
                }, 0);
                if (tartili || !sy || adet >= Math.round(sy.kalan + sy.kasa)) return sp;
                if (!eksikZ) eksikZ = Date.now();
                if (Date.now() - eksikZ > 6000) return sp;
            }
            if (tur % 2 === 0) listeTazele();
            await bekle(600);
            await komutOku();
            if (B.duraklat || !ayar().acik) return null;
            if (tur && tur % 10 === 0) {
                var e2 = await ekranSaglam(0), s2 = sinifla(e2);
                if (s2.tur === 'iptal') { await iptalToparla(e2); return null; }
                if (s2.tur === 'ana' || s2.tur === 'siparis') { beklet('Sipariş eşleşmeden terminal siparişten çıktı'); return null; }
            }
        }
        beklet('Sipariş, Siparişler\'de görünmedi; gelince sürer', true);
        return null;
    }

    function urunAdi(u, b) {
        var S = global.JBSiparisler;
        if (S && S.baslik && b) { try { return S.baslik(u, b); } catch (e) { /* sessiz */ } }
        return (b && b.katalogAdi) || u.tamAd || u.ad || 'Ürün';
    }

    /* Satırın okutulabilir barkodları: yalnız Getir kaydıyla ya da ad + görselle
       bağlanan ürün. Tahmin (yalnız ad ya da yalnız görsel) burada sayılmaz. */
    function guvenliBarkod(u) {
        var S = global.JBSiparisler, b = null;
        try { b = S && S.barkod ? S.barkod(u) : null; } catch (e) { b = null; }
        var guvenli = b && b.barkodlar && b.barkodlar.length && (b.kesinlik === 'kesin' || b.kesinlik === 'guvenli');
        return { b: b, kodlar: guvenli ? b.barkodlar.slice(0, 5).map(String) : null };
    }

    function satirAdedi(u) {
        var S = global.JBSiparisler;
        return S && S.adet ? S.adet(u) : Math.max(1, Math.round(Number(u.adet) || 1));
    }

    function urunKaydi(u, g) {
        var ad = urunAdi(u, g.b);
        return {
            sira: u.sira, siralar: [u.sira], u: u, ad: ad,
            n: satirAdedi(u), parcalar: [satirAdedi(u)],
            kod: g.kodlar ? g.kodlar[0] : '', kodlar: g.kodlar || [],
            adlar: [ad, u.tamAd, u.ad].filter(Boolean).map(sade)
        };
    }

    /* Kampanyalı ürün siparişte iki ayrı satır gelebiliyor (5 + 5 ya da 5 + 2);
       terminal onu tek ürün sayıp toplamı soruyor (10, 7). Aynı barkod tek
       üründür; birinin barkodu henüz bulunmadıysa Getir kaydına, ad + görsele ya
       da tam ada bakılır. Kesik ad ("Sütlü …") tek başına yetmez: 60 g ile 100 g
       aynı görünür. */
    function ayniUrun(a, b) {
        if (a.kod && b.kod) return a.kodlar.indexOf(b.kod) !== -1 || b.kodlar.indexOf(a.kod) !== -1;
        var p = a.u, q = b.u, tp = sade(p.tamAd), tq = sade(q.tamAd);
        if (p.urunId && p.urunId === q.urunId) return true;
        if (p.gorsel && p.gorsel === q.gorsel && sade(p.ad) === sade(q.ad)) return true;
        return !!tp && tp === tq && !/(…|\.\.\.)$/.test(tp);
    }
    function topla(l) {
        var c = [];
        l.forEach(function (x) {
            var y = c.find(function (z) { return ayniUrun(z, x); });
            if (!y) { c.push(x); return; }
            y.n += x.n;
            y.parcalar = y.parcalar.concat(x.parcalar);
            y.siralar = y.siralar.concat(x.siralar);
            y.adlar = y.adlar.concat(x.adlar.filter(function (a) { return y.adlar.indexOf(a) === -1; }));
            if (!y.kod && x.kod) { y.kod = x.kod; y.kodlar = x.kodlar; y.ad = x.ad; y.u = x.u; }
        });
        return c;
    }

    /* oto: barkodu hazır. ara: barkodu raf etiketinden aranıyor, bulununca
       okutulur. elle: tartılı ürün. 5 ve üstü istenen ürün sona kalır: adet
       penceresi ve klavye açılıyor, diğerlerini bekletmesin. */
    function planKur(sip) {
        var hepsi = [], elle = [];
        (sip.urunler || []).forEach(function (u) {
            var x = urunKaydi(u, guvenliBarkod(u));
            if (u.birim) { x.tartili = true; elle.push(x); } else hepsi.push(x);
        });
        hepsi = topla(hepsi);
        var oto = hepsi.filter(function (x) { return x.kod; }), ara = hepsi.filter(function (x) { return !x.kod; });
        oto = oto.filter(function (x) { return x.n <= SERI_ADET; }).concat(oto.filter(function (x) { return x.n > SERI_ADET; }));
        return { oto: oto, ara: ara, elle: elle };
    }

    /** Aranan ürünün satırı ve barkodu taze mi: başka cihaz ya da raf etiketi bulmuş olabilir. */
    function barkodAra(sipId, x) {
        var sp = siparisVerisi().find(function (y) { return y.id === sipId; });
        var satirlar = ((sp && sp.urunler) || []).filter(function (y) { return x.siralar.indexOf(y.sira) !== -1; });
        var u = satirlar.find(function (y) { return guvenliBarkod(y).kodlar; }) || satirlar[0] || x.u;
        var g = guvenliBarkod(u);
        if (g.kodlar) {
            var b = urunKaydi(u, g);
            b.sira = x.sira; b.siralar = x.siralar; b.n = x.n; b.parcalar = x.parcalar;
            b.adlar = b.adlar.concat(x.adlar);
            return b;
        }
        x.u = u;
        var GU = global.JBGetirUrun;
        try { if (GU && GU.acele) GU.acele({ ad: u.ad, gorsel: u.gorsel }); } catch (e) { /* sessiz */ }
        return null;
    }

    function aramaDurumu(x) {
        try { return global.JBGetirUrun.durumu({ ad: x.u.ad, gorsel: x.u.gorsel }); } catch (e) { return 'yok'; }
    }

    /* Raf etiketi cevap veremediyse adıyla ya da görseliyle katalogda bulunan
       olası barkodlar. Siparişteki başka ürünün barkodu asla girmez; geri
       kalanı terminal denetler: siparişte olmayan barkodu kabul etmez. */
    function olasiKodlar(sip, x) {
        var S = global.JBSiparisler, l = [];
        try { l = S && S.adaylar ? S.adaylar(x.u) : []; } catch (e) { l = []; }
        var baska = {};
        (sip.urunler || []).forEach(function (u) {
            if (x.siralar.indexOf(u.sira) !== -1) return;
            try { S.barkod(u).barkodlar.forEach(function (k) { baska[String(k)] = 1; }); } catch (e) { /* sessiz */ }
        });
        return l.map(String).filter(function (k) { return !baska[k]; }).slice(0, 5);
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

    function kelimeler(m) {
        return sade(m).replace(/[^a-z0-9 ]+/g, ' ').split(' ')
            .filter(function (k) { return k.length >= 3 && !/^\d+$/.test(k); });
    }

    /* Terminaldeki sipariş: bankosu henüz okutulmamış, bitmemiş siparişler
       içinden. Önce terminalin gösterdiği kısa kod (kimliğin son 4 hanesi).
       Kod yoksa ürünler: "ilk sipariş" ya da "daha önce sorun yaşadı" yazısı
       ekranı sıkıştırınca ürünlerin yalnız bir kısmı görünür, o yüzden
       oran değil eşleşen ürün sayısı esas. İki sipariş eşitse karar verilmez. */
    function ekrandakiSiparis(e, no) {
        var m = metinler(e);
        var kodlar = {};
        m.forEach(function (x) { var k = /^#?([0-9a-f]{4})$/.exec(x); if (k) kodlar[k[1]] = 1; });
        var d = defter();
        var adaylar = siparisVerisi().filter(function (sp) {
            var b = bant(sp), bn = bankoNo(sp.banko);
            return b !== 'yolda' && b !== 'bitti' && (!bn || bn === no) && (sp.urunler || []).length;
        });
        // Kısa kod kesin: kayıtta "bitti" görünse de sipariş terminalde açık
        var kodla = adaylar.filter(function (sp) {
            var o = String(sp.order_id || '').toLowerCase().slice(-4);
            return o.length === 4 && kodlar[o];
        });
        if (kodla.length === 1) return kodla[0];
        adaylar = adaylar.filter(function (sp) { return !(d[sp.id] && d[sp.id].bitti); });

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

    /** Sipariş ekranının başlığındaki banko: numarası, yoksa null */
    function ekranBankosu(e) {
        var o = ogeler(e).find(function (k) { return k.d === 'T7104_Header_Case' && /\d/.test(k.t); }) ||
            ogeler(e).find(function (k) { return /^bnk\.?\d+$/.test(sade(k.t)); });
        return o ? parseInt(String(o.t).replace(/\D/g, ''), 10) : null;
    }

    function bankoMs() {
        var n = Number(localStorage.getItem(BANKO_MS));
        return n >= 1000 && n <= 3500 ? n : 1600;
    }

    /* Siparişi Gördüm ve banko. Gördüm'e bir kez dokunulur, banko ekran
       okunmadan arkasından gönderilir. 15 sn hiç değişmeyen ekranda uygulama
       yeniden açılır ve ancak o zaman bir kez daha dokunulur.
       @returns {{e, no}} ya da null (duruldu ya da gereği yapıldı) */
    /* gorulmus: sipariş ekranı zaten açık (kaldığı yerden devam), yalnız banko okutulur */
    async function gordumBanko(e, s, bankoSoz, gorulmus) {
        var once = e, no = null, dokZ = 0, okutZ = 0, kor = true, gonderim = 0, acildi = false, anaSay = 0, bankoDeg = 0, uyariSay = 0;
        var bas = Date.now();
        var bankoGonder = async function () {
            okutZ = Date.now(); gonderim++;
            var r = await okutGonder(global.JBBanko.karekodIcerigi(no), 'Banko ' + no);
            if (global.JBBanko.kullanildi) global.JBBanko.kullanildi(no);
            return !!(r && r.tamam);
        };
        var gordum = async function (ek, hedef) {
            dokZ = Date.now();
            var dok = dokunOge(ek, hedef, 'Siparişi Gördüm');
            no = no || await bankoSoz;
            if (!no) { await dok; return false; }
            await bekle(bankoMs() - (Date.now() - dokZ));
            if (B.duraklat || !ayar().acik) { await dok; return false; }
            durumAyarla('geldi', 'Banko okutuluyor', 'Banko ' + no);
            await bankoGonder();
            await dok;
            return true;
        };
        if (gorulmus) {
            no = await bankoSoz;
            if (!no || B.duraklat || !ayar().acik) return null;
            dokZ = Date.now(); kor = false;
            durumAyarla('geldi', 'Banko okutuluyor', 'Banko ' + no);
            await bankoGonder();
        } else if (!(await gordum(e, s.hedef))) {
            if (B.duraklat && ayar().acik) beklet('Durduruldu; siparişi elle tamamla');
            return null;
        }

        while (Date.now() - bas < 60000) {
            e = await ekranSaglam(150); s = sinifla(e);
            await komutOku();
            if (!ayar().acik) return null;
            if (B.duraklat) { beklet('Durduruldu; siparişi elle tamamla'); return null; }
            if (s.tur === 'cihaz' || s.tur === 'kopru') continue;
            if (s.tur === 'iptal') { await iptalToparla(e); return null; }
            if (s.tur === 'giris') { beklet('Terminalde oturum düştü'); return null; }
            if (s.tur === 'disari') { beklet('Getir Terminal önden çıktı'); return null; }
            if (s.tur === 'ana') {
                if (++anaSay >= 2) { beklet('Siparişi Gördüm\'den sonra terminal ana ekrana döndü'); return null; }
                continue;
            }
            anaSay = 0;
            if (s.tur === 'siparis') {
                if (Date.now() - dokZ < 15000) continue;
                if (acildi) { beklet('Siparişi Gördüm çalışmıyor; elle devam et'); return null; }
                acildi = true;
                kayitEkle('Siparişi Gördüm 15 sn tepki vermedi; uygulama yeniden açılıyor', 'uyari');
                await yenidenAc('Siparişi Gördüm dondu');
                e = await ekranSaglam(3000); s = sinifla(e);
                if (s.tur === 'siparis' && !(await gordum(e, s.hedef))) return null;
                continue;
            }

            // Banko kodu başlıkta ya da Okutulacak / Kasalanan sekmeleri açıldı
            var gor = ekranBankosu(e);
            if (gor || sayac(e)) {
                if (gor && gor !== no) { kayitEkle('Terminalde banko ' + gor + ' okutulmuş; onunla sürüyor', 'uyari'); no = gor; }
                taniOlay({ o: 'banko-sure', n: ((Date.now() - bas) / 1000).toFixed(1) + ' sn, ' + gonderim + '. gönderim, ara ' + bankoMs() });
                return { e: e, no: no };
            }

            var yeni = yeniMetin(once, e);
            if (yeniUyari(once, e)) {
                var metin = uyariMetni(yeni);
                kayitEkle('Terminal uyarısı: ' + kisalt(metin, 80), 'uyari');
                if (!(await uyariKapat(once, e))) { beklet('Terminal bankoyu kabul etmedi: ' + kisalt(metin, 60)); return null; }
                if (++uyariSay > 4) { beklet('Terminal bankoyu kabul etmedi: ' + kisalt(metin, 60)); return null; }
                /* Banko dolu çıktıysa başka boş banko okutulur. Başka bir
                   uyarıysa önce ekrana bakılır: banko çoktan okunmuş olabilir. */
                if (/\bdolu\b|kullanim|baska siparis|musait degil/.test(sade(metin))) {
                    if (++bankoDeg > 3) { beklet('Banko kabul edilmedi: ' + kisalt(metin, 60)); return null; }
                    no = await bankoSec();
                    if (!no) return null;
                    gonderim = 0;
                    await bankoGonder();
                }
                continue;
            } else if (!ogeler(e).some(function (o) { return /^T71\d\d_/.test(o.d); }) && s.tur !== 'banko' && !ekrandakiSiparis(e, no)) {
                continue;   // yükleniyor ya da tanınmayan ekran: okutulmaz, beklenir
            }
            if (kor) {
                // İlk gönderim ekrandan önce gitmiş: sıradaki siparişte biraz daha bekle
                kor = false;
                try { localStorage.setItem(BANKO_MS, String(Math.min(3500, bankoMs() + 500))); } catch (x) { /* yoksay */ }
            }
            if (gonderim >= 4) { beklet('Banko ' + no + ' okutuldu ama terminal ilerlemedi'); return null; }
            await bankoGonder();
        }
        beklet('Sipariş ekranı tanınmadı; elle devam et');
        return null;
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

    /* Terminaldeki satır hangi ürün: önce ad birebir, olmazsa sözcüklerin
       çoğu tutan tek ürün */
    function satirUrunu(oto, ad) {
        var tam = oto.filter(function (x) { return x.adlar.indexOf(ad) !== -1; });
        if (tam.length) return tam.length === 1 ? tam[0] : null;
        var k = kelimeler(ad);
        if (!k.length) return null;
        var yakin = oto.filter(function (x) {
            return x.adlar.some(function (a) {
                var y = kelimeler(a);
                var ortak = k.filter(function (w) { return y.indexOf(w) !== -1; }).length;
                return ortak && ortak / Math.max(k.length, y.length) >= 0.75;
            });
        });
        return yakin.length === 1 ? yakin[0] : null;
    }

    /* Bilgi penceresi (barkod tanınmadı gibi) kapatılır. Soru soran ya da
       eksik, iptal, çıkış geçen pencereye dokunulmaz: false döner. */
    async function uyariKapat(once, e) {
        var eski = {};
        metinler(once).forEach(function (m) { eski[m] = 1; });
        var yeni = ogeler(e).filter(function (o) { var m = sade(o.t); return m && !eski[m]; });
        var soru = yeni.some(function (o) {
            var m = sade(o.t);
            return /^(evet|hayir|vazgec|iptal|iptal et|geri|geri don|onayla|gonder|bildir|devam|devam et)$/.test(m) ||
                /eksik|iptal|cikis|guncelle|emin misin|onayl/.test(m);
        });
        var d = yeni.filter(function (o) { return o.e && RE_KAPAT_DUGME.test(sade(o.t)); });
        if (soru || d.length !== 1) return false;
        var r = await dokunOge(e, d[0], 'Uyarı: ' + String(d[0].t).trim());
        return !!(r && r.tamam);
    }

    async function siparisIsle() {
        var a = ayar();
        var ilk = B.sonEkran, e = ilk, s = sinifla(e);
        var t0 = ilk && ilk.zaman ? Math.min(ilk.zaman, Date.now()) : Date.now();
        B.siparis = null;
        durumAyarla('geldi', 'Yeni sipariş', a.gordumBek ? 'Siparişi Gördüm ' + a.gordumBek + ' sn sonra' : '');
        ses('siparis');
        kayitEkle('Yeni sipariş geldi');
        taniOlay({ o: 'siparis' });

        // Banko seçimi ve liste şimdiden: dokunuş beklerken hazır olsun
        listeTazele();
        var bankoSoz = bankoSec();
        if (a.gordumBek) {
            // Dokunuş ayardaki süreye denk gelsin: ekran okuması kadar erken oku
            await bekle(a.gordumBek * 1000 - (Date.now() - t0) - Math.min((ilk && ilk.sure) || 0, 6000));
            e = await ekranSaglam(0); s = sinifla(e);
        }
        if (s.tur !== 'siparis') return;

        var g = await gordumBanko(e, s, bankoSoz);
        if (!g) return;
        e = g.e;
        var no = g.no;
        kayitEkle('Siparişi Gördüm ve banko ' + no + ' tamam');
        return siparisOkut(e, no, false);
    }

    function siparisEkraniMi(e) { return ogeler(e).some(function (o) { return /^T710[0-6]_/.test(o.d || ''); }); }

    /* Yarıda kalmış sipariş: Devam'a basılınca ya da bağlantı dönünce sipariş
       ekranı hâlâ açıksa. Banko yoksa okutulur; ürünlerde söz terminalin
       Okutulacak listesinindir, orada kalanlar okutulur. */
    async function siparisSurdur(e) {
        B.surdur = false; B.gecici = false; B.bekleme = ''; B.acikImza = '';
        kayitEkle('Siparişe kaldığı yerden devam ediliyor');
        durumAyarla('geldi', 'Kaldığı yerden devam', '');
        listeTazele();
        var no = ekranBankosu(e);
        if (!no) {
            var g = await gordumBanko(e, sinifla(e), bankoSec(), true);
            if (!g) return;
            e = g.e; no = g.no;
            kayitEkle('Banko ' + no + ' tamam');
        }
        return siparisOkut(e, no, true);
    }

    async function siparisOkut(e, no, yarim) {
        durumAyarla('geldi', 'Banko ' + no, 'Sipariş eşleştiriliyor');

        var sip = await siparisBul(e, no);
        if (!sip) return;
        B.siparis = sip.id;
        var plan = planKur(sip);
        var eslesme = Date.now();
        var d = defter();
        if (!d[sip.id]) d[sip.id] = { z: Date.now(), banko: no, okunan: {} };
        defterYaz(d);

        var toplam = plan.oto.reduce(function (t, x) { return t + x.n; }, 0);
        var yapilan = 0;
        kayitEkle('Sipariş eşleşti: ' + plan.oto.length + ' ürün okutulacak' +
            (plan.ara.length ? ', ' + plan.ara.length + ' ürünün barkodu aranıyor' : '') +
            (plan.elle.length ? ', ' + plan.elle.length + ' ürün elle' : ''));
        var sonda = function () {
            var l = plan.elle.length ? plan.elle : plan.ara;
            if (!l.length) return '';
            return ' · ' + kisalt(l[0].ad, 22) + (l.length > 1 ? ' +' + (l.length - 1) : '') + (l === plan.elle ? ' sonda' : ' aranıyor');
        };
        var ilerleme = function () { return 'Okutuluyor ' + yapilan + '/' + toplam + sonda(); };
        /* Tartılı ürün (Erpiliç gibi): baştan haber ver, diğerleri okutulurken
           depocu onu getirsin; sona kalır */
        if (plan.elle.length) {
            ses('uyari');
            durumAyarla('okutuluyor', ilerleme(), 'Banko ' + no + ' · tartılı ürünü sen okut');
            kayitEkle(plan.elle.map(function (y) { return y.ad + ' (tartılı)'; }).join(', ') + ': sona kaldı, terminalden okutulacak', 'uyari');
        }
        var AS = global.JetBarkodAsistan && global.JetBarkodAsistan.durum;
        plan.ara.forEach(function (x) {
            taniOlay({ o: 'barkodsuz', n: kisalt(x.ad, 40) + ' | ' + aramaDurumu(x) + ' | asistan ' + (AS && AS.kurulu ? AS.surum : 'yok') });
            barkodAra(sip.id, x);
        });

        var isaretle = function (y, n) {
            var dq = defter();
            if (dq[sip.id]) { dq[sip.id].okunan[y.sira] = (dq[sip.id].okunan[y.sira] || 0) + n; defterYaz(dq); }
        };
        var okunan0 = (defter()[sip.id] || { okunan: {} }).okunan;
        var sy0 = sayac(e);
        if (yarim) {
            // Kasaya giren varsa ilk geçiş atlanır, terminalin listesinde kalanlar okutulur
            okunan0 = {};
            if (sy0 && sy0.kasa > 0) plan.oto.concat(plan.ara).forEach(function (y) { okunan0[y.sira] = y.n; });
            yapilan = Math.min(toplam, sy0 ? sy0.kasa : 0);
        } else plan.oto.forEach(function (y) { yapilan += Math.min(y.n, okunan0[y.sira] || 0); });
        var aralik = ayar().urunSn * 1000;
        var sayacVar = !!sayac(B.sonEkran);
        var hepsiGitti = false;     // bütün otomatik ürünler en az bir kez okutuldu

        /* Barkodlar art arda gider. Her yayın cihazda 1 sn'yi geçiyor, en çok
           üçü aynı anda yolda. Gönderilemeyen varsa false. */
        var gonder = async function (liste, not) {
            var isler = [], tq = 0;
            for (var q = 0; q < liste.length; q++) {
                if (isler.length >= 3) await isler[isler.length - 3];
                if (tq) await bekle((liste[q].x === liste[q - 1].x ? Math.min(aralik, 500) : aralik) + B.ekAralik - (Date.now() - tq));
                if (B.duraklat || !ayar().acik) break;
                tq = Date.now();
                isler.push(okutGonder(liste[q].kod, liste[q].x.ad));
                if (!not) { isaretle(liste[q].x, 1); yapilan++; }
                durumAyarla('okutuluyor', not || ilerleme(), 'Banko ' + no + ' · ' + kisalt(liste[q].x.ad, 40));
            }
            return (await Promise.all(isler)).every(function (r) { return r && r.tamam; });
        };

        /* Okutmadan sonra ekran. Sipariş bittiyse ya da durulduysa null döner
           (gereği burada yapılır). hata: terminal bir barkodu geri çevirdi. */
        var bak = async function (once, sure, eldeki) {
            var hata = false, bekleniyor = 0, kapatma = 0;
            for (;;) {
                if (await kesildiMi(sip.id)) return null;
                var e = eldeki || await ekranSaglam(sure), s = sinifla(e);
                eldeki = null;
                sure = 200;
                if (s.tur === 'iptal') { await iptalToparla(e); return null; }
                if (s.tur === 'giris') { beklet('Terminalde oturum düştü'); return null; }
                if (s.tur === 'kopru' || s.tur === 'cihaz') { beklet('Terminal bağlantısı koptu; gelince kaldığı yerden sürer', true); return null; }
                if (s.tur === 'disari') { beklet('Getir Terminal önden çıktı'); return null; }
                // Son ürünle terminal siparişi kendisi kapatır: ana ekran bitiştir
                if (s.tur === 'ana' || s.tur === 'siparis') {
                    B.eldeki = e;
                    if (hepsiGitti) bitir(sip, no); else beklet('Terminal siparişten çıktı');
                    return null;
                }
                if (s.tur === 'bes') return { e: e, s: s, bes: true, hata: hata };
                if (s.tur === 'adet') return { e: e, s: s, adet: true, hata: hata };
                var yeni = yeniMetin(once, e), pencere = yeniUyari(once, e);
                if (pencere || RE_HATA.test(sade(yeni))) {
                    hata = true;
                    kayitEkle('Terminal uyarısı: ' + kisalt(uyariMetni(yeni), 80), 'uyari');
                    if (pencere && kapatma++ < 4 && await uyariKapat(once, e)) continue;
                }
                if (sayac(e)) { sayacVar = true; return { e: e, s: s, hata: hata }; }
                if (!sayacVar && !pencere) return { e: e, s: s, hata: hata };
                /* Sipariş ekranı önde değil (biri Eksik Ürün'e dokunmuş
                   olabilir): dokunulmaz, okutulmaz; ekran dönünce sürer */
                if (!bekleniyor) {
                    bekleniyor = Date.now();
                    ses('uyari');
                    kayitEkle('Terminalde başka ekran açıldı: ' + kisalt(metinler(e).slice(0, 8).join(' | '), 120), 'uyari');
                }
                if (Date.now() - bekleniyor > 180000) { beklet('Terminalde başka ekran açık kaldı'); return null; }
                durumAyarla('bekliyor', 'Terminalde başka ekran açık', 'Sipariş ekranına dön, kendiliğinden sürer');
                sure = 1000;
            }
        };

        /* Adet penceresi: kutudaki sayı siparişteki adetse Tamam. Klavye geç
           açılıp pencereyi kaydırıyor; Tamam'ın yeri 1 sn arayla iki okumada
           aynı kalmadan dokunulmaz, yoksa dokunuş klavyedeki bir rakama düşer.
           Kapanmazsa üç kez denenir, olmazsa pencere kapanana kadar beklenir. */
        var adetOnay = async function (r, x, once) {
            var e = r.e, basildi = 0, uyarildi = false, bas = Date.now();
            for (;;) {
                var w = adetPenceresi(e);
                if (!w) return bak(once, 100);
                var y = satirUrunu(plan.oto, w.ad) || x;
                /* Toplam (5 + 2 = 7), terminal ayrı satır tuttuysa parçalardan
                   biri (5) ya da listede kalan adet */
                var dogru = !!y && w.deger !== null && (w.deger === y.n || w.deger === y.beklenen || y.parcalar.indexOf(w.deger) !== -1);
                await bekle(1000);
                if (await kesildiMi(sip.id)) return null;
                var e2 = await ekranSaglam(0), w2 = adetPenceresi(e2);
                var sabit = w2 && w.tamam && w2.tamam && w2.deger === w.deger && w2.tamam.s.join() === w.tamam.s.join();
                e = e2;
                if (!sabit) continue;
                if (dogru && basildi < 3) {
                    basildi++;
                    await dokunOge(e2, w2.tamam, 'Adet ' + w2.deger + ': Tamam', true);
                    e = await ekranSaglam(400);
                    if (adetPenceresi(e)) continue;
                    kayitEkle(y.ad + ': adet onaylandı (' + w2.deger + ' adet' + (y.parcalar.length > 1 ? ', ' + y.parcalar.join(' + ') : '') + ')');
                    return bak(once, 100, e);
                }
                if (!uyarildi) {
                    uyarildi = true;
                    ses('uyari');
                    kayitEkle('Adet penceresi: ' + (dogru ? 'Tamam geçmedi' : 'terminalde ' + w.deger + ', siparişte ' + (y ? y.n : '?')), 'uyari');
                }
                if (Date.now() - bas > 180000) { beklet('Terminalde adet penceresi açık kaldı'); return null; }
                durumAyarla('bekliyor', 'Terminalde adet penceresi açık', dogru ? 'Tamam\'a sen bas, kendiliğinden sürer' : 'Adede bak, kendiliğinden sürer');
            }
        };

        /* "5'ten fazla ürün aldım" sorusu: yalnız siparişte 5 ve üstü istenen üründe */
        var besOnay = async function (r, x, once) {
            for (var k = 0; r && k < 4; k++) {
                if (r.adet) { r = await adetOnay(r, x, once); continue; }
                if (!r.bes) break;
                if (!x || x.n <= SERI_ADET) { beklet('Terminal 5\'ten fazla onayı istedi; adede bak'); return null; }
                if (k > 2) { beklet('5\'ten fazla onayı geçmedi'); return null; }
                await dokunOge(r.e, r.s.hedef, '5\'ten fazla: Evet');
                kayitEkle(x.ad + ': 5\'ten fazla onaylandı (' + x.n + ' adet)');
                r = await bak(once, 300);
            }
            return r;
        };

        /* Bir üründen 5 ve üstü: terminal "5'ten fazla" sorarsa Evet, adedi
           kendisi tamamlar. false: sipariş bitti ya da duruldu */
        var cokOkut = async function (x, kod, adet, not) {
            for (var k = 0; k < adet; k++) {
                var once = B.sonEkran, t = Date.now();
                await gonder([{ x: x, kod: kod }], not);
                var r = await bak(once, 150);
                if (!r) return null;
                if (r.bes || r.adet) {
                    if (!not) { yapilan += adet - (k + 1); isaretle(x, adet - (k + 1)); }
                    return besOnay(r, x, once);
                }
                if (r.hata) return r;
                if (k + 1 < adet && x.parcalar.length > 1 && Math.max.apply(null, x.parcalar) <= SERI_ADET) {
                    // Terminal parçaları ayrı satır tutmuş, adet sormuyor
                    var l = [], once5 = B.sonEkran;
                    while (++k < adet) l.push({ x: x, kod: kod });
                    await gonder(l, not);
                    r = await bak(once5, 150);
                    return r && (r.bes || r.adet) ? besOnay(r, x, once5) : r;
                }
                if (k + 1 < adet) await bekle(aralik - (Date.now() - t));
            }
            return r;
        };

        /* Barkodu bulunan aranan ürün okutulacaklara geçer */
        var bulunanlar = function () {
            var yeni = [];
            plan.ara = plan.ara.filter(function (x) {
                var y = barkodAra(sip.id, x);
                if (!y) return true;
                yeni.push(y); plan.oto.push(y); toplam += y.n;
                kayitEkle(kisalt(y.ad, 50) + ': barkodu bulundu');
                taniOlay({ o: 'barkod-bulundu', n: kisalt(y.ad, 40) + ' ' + ((Date.now() - eslesme) / 1000).toFixed(1) + ' sn' });
                return false;
            });
            return yeni;
        };

        /* Verilen grupları okutur, sonra terminalin listesiyle uzlaşır.
           false: sipariş bitti ya da duruldu (gereği yapıldı) */
        var son = { e: B.sonEkran, hata: false };
        var okutTur = async function (gruplar) {
        var uyarili = [];
        for (var j = 0; j < gruplar.length || plan.ara.length; j++) {
            // Barkodu yeni bulunan ürün, 5 ve üstü istenen (en sondaki) üründen önce gider
            if (plan.ara.length) grupla(bulunanlar(), okunan0, true).forEach(function (y) {
                var yer = gruplar.findIndex(function (g, i) { return i >= j && g.cok; });
                gruplar.splice(yer === -1 || y.cok ? gruplar.length : yer, 0, y);
            });
            if (j >= gruplar.length) break;
            if (await kesildiMi(sip.id)) return false;
            var t = Date.now(), once2 = B.sonEkran, cok = gruplar[j].cok;
            if (j === gruplar.length - 1 && !cok) hepsiGitti = true;
            if (cok) {
                if (j === gruplar.length - 1) hepsiGitti = true;
                son = await cokOkut(cok, cok.kod, cok.n - (okunan0[cok.sira] || 0), '');
            } else {
                var gitti = await gonder(gruplar[j].liste.map(function (y) { return { x: y, kod: y.kod }; }), '');
                if (!gitti && !sayacVar && !B.duraklat && ayar().acik) { beklet('Barkod gönderilemedi: ' + kisalt(gruplar[j].liste[0].ad, 40)); return false; }
                son = await bak(once2, 150);
                if (son && (son.bes || son.adet)) son = await besOnay(son, null, once2);
            }
            if (!son) return false;
            if (son.hata) uyarili.push(cok ? [cok] : gruplar[j].liste);
            if (j < gruplar.length - 1) await bekle(aralik - (Date.now() - t));
        }

        /* Uzlaşma: terminalin Okutulacak listesinde hâlâ duran ürün geçmemiştir.
           Önce aynı barkod (yalnızca kaçmış olabilir), sonra sıradaki barkodları.
           Uyarı çıkan grupta suçlu, gönderilenlerden hâlâ duran ilk üründür
           (sonrakiler pencere açıkken düştü): o ayrılır, sıradaki barkoduyla
           tek başına ve en son denenir; diğerleri yine topluca gider.
           Sayaç iki okumada aynı kalmadan yeniden okutulmaz: gecikmiş bir kabul
           fazla okutmaya dönmesin. */
        var sonKalan = null, yavasladi = false;
        for (var tur = 0; tur < 60; tur++) {
            var sy = sayac(son.e);
            if (!sy || sy.kalan <= 0) break;
            var satirlar = kalanSatirlar(son.e);
            var gorunen = satirlar.reduce(function (n, k) { return n + k.n; }, 0);
            var kalanlar = [], bekleyen = plan.ara.concat(plan.elle);
            satirlar.forEach(function (k) {
                // Aranan ya da elle okutulacak ürün: adı benzeyen başka ürün sanılmasın
                if (bekleyen.some(function (y) { return y.adlar.indexOf(k.ad) !== -1; })) return;
                var x = satirUrunu(plan.oto, k.ad);
                if (x && !x.birakildi) kalanlar.push({ x: x, n: gorunen === sy.kalan ? k.n : 1, satir: k.n });
            });
            if (!kalanlar.length) break;
            if (sy.kalan !== sonKalan) {
                sonKalan = sy.kalan;
                son = await bak(son.e, 300);
                if (son && (son.bes || son.adet)) son = await besOnay(son, null, son.e);
                if (!son) return false;
                continue;
            }

            // Önceki denemesi sonuçsuz kalan ürün sıradaki barkoda geçer
            var kalanVar = false;
            kalanlar.forEach(function (k) {
                k.x.sira2 = k.x.sira2 || 0;
                k.x.dizi = k.x.dizi || (k.x.kodlar.length > 1 ? k.x.kodlar : [k.x.kod, k.x.kod]);
            });
            uyarili.forEach(function (l) {
                var x = l.find(function (y) { return kalanlar.some(function (k) { return k.x === y; }); });
                if (!x || x.supheli) return;
                x.supheli = true;
                x.denendi = null;
                if (x.kodlar.length > 1) x.sira2 = Math.max(1, x.sira2);
            });
            var uyariVardi = uyarili.length > 0;
            uyarili = [];
            kalanlar.forEach(function (k) {
                var x = k.x;
                var d = x.denendi;
                if (d && k.satir >= d.satir && (gorunen === sy.kalan || sy.kalan >= d.kalan)) x.sira2++;
                x.denendi = null;
                if (x.sira2 >= x.dizi.length) x.birakildi = true; else kalanVar = true;
            });
            if (!kalanVar) break;
            kalanlar = kalanlar.filter(function (k) { return !k.x.birakildi; });
            if (!uyariVardi && !yavasladi && !kalanlar[0].x.supheli) { yavasladi = true; B.ekAralik = Math.min(1000, B.ekAralik + 250); }

            var secilen = [], adet = 0;
            var temiz = kalanlar.filter(function (k) { return !k.x.supheli; });
            (temiz.length ? temiz : kalanlar.slice(0, 1)).forEach(function (k) {
                if (secilen.length && (k.n > SERI_ADET || secilen[0].n > SERI_ADET || adet + k.n > GRUP_ADET)) return;
                secilen.push(k); adet += k.n;
            });
            var not = 'Yeniden okutuluyor · ' + sy.kalan + ' kaldı';
            secilen.forEach(function (k) {
                k.x.denendi = { satir: k.satir, kalan: sy.kalan };
                k.x.beklenen = k.satir;
                kayitEkle('Geçmedi, yeniden: ' + kisalt(k.x.ad, 40) + (k.x.dizi[k.x.sira2] !== k.x.kod ? ' (' + (k.x.sira2 + 1) + '. barkod)' : ''), 'uyari');
            });
            taniOlay({ o: 'yeniden', n: secilen.length + '/' + sy.kalan + ' supheli:' + (temiz.length ? 0 : 1) + ' aralik:' + (aralik + B.ekAralik) });
            var once3 = son.e;
            if (secilen[0].n > SERI_ADET) {
                son = await cokOkut(secilen[0].x, secilen[0].x.dizi[secilen[0].x.sira2], secilen[0].n, not);
            } else {
                var l3 = [];
                secilen.forEach(function (k) { for (var i3 = 0; i3 < k.n; i3++) l3.push({ x: k.x, kod: k.x.dizi[k.x.sira2] }); });
                await gonder(l3, not);
                son = await bak(once3, 150);
                if (son && (son.bes || son.adet)) son = await besOnay(son, secilen.length === 1 ? secilen[0].x : null, once3);
            }
            if (!son) return false;
            if (son.hata && secilen.length > 1) {
                uyarili.push(secilen.map(function (k) { return k.x; }));
                secilen.forEach(function (k) { k.x.denendi = null; });
            }
            sonKalan = null;    // yeni okutma: sayaç yeniden otursun
        }

        return true;
        };

        /* Beklerken sen okutmuş olabilirsin: ekrana yeniden bakılır. false:
           sipariş bitti ya da duruldu. x terminalin listesinden düştüyse x.bitti */
        var tazeBak = async function (l) {
            son = await bak(B.sonEkran, 0);
            if (son && (son.bes || son.adet)) son = await besOnay(son, null, son.e);
            if (!son) return false;
            var sy = sayac(son.e), sl = kalanSatirlar(son.e);
            var tam = !!sy && sl.reduce(function (n, k) { return n + k.n; }, 0) === sy.kalan;
            l.forEach(function (x) { x.bitti = tam && !sl.some(function (k) { return satirUrunu([x], k.ad) === x; }); });
            return true;
        };

        var ilkGruplar = grupla(plan.oto, okunan0, aralik < 2000);
        hepsiGitti = !ilkGruplar.length;
        if (!await okutTur(ilkGruplar)) return;

        /* Barkodu hâlâ aranan ürün: raf etiketi cevabı beklenir (eşleşmeden 15 sn,
           en az 5 sn daha). Getir "yok" dediyse beklenmez. */
        var sinir = Math.max(eslesme + 15000, Date.now() + 5000), listeZ = 0;
        while (plan.ara.length && Date.now() < sinir) {
            if (await kesildiMi(sip.id)) return;
            var yeniler = bulunanlar();
            if (yeniler.length) {
                if (!await tazeBak(yeniler)) return;
                yeniler = yeniler.filter(function (x) { return !x.bitti; });
                if (!await okutTur(grupla(yeniler, okunan0, true))) return;
                continue;
            }
            if (plan.ara.every(function (x) { return aramaDurumu(x) === 'bulunamadi'; })) break;
            durumAyarla('okutuluyor', ilerleme(), 'Banko ' + no + ' · raf etiketinden barkod aranıyor');
            if (Date.now() - listeZ > 3000) { listeZ = Date.now(); listeTazele(); }
            await bekle(600);
        }

        /* Raf etiketi bulamadı: adıyla katalogda bulunan barkodlar sırayla denenir */
        var denenecek = plan.ara;
        plan.ara = [];
        for (var q1 = 0; q1 < denenecek.length; q1++) {
            var x1 = denenecek[q1], olasi = olasiKodlar(sip, x1);
            taniOlay({ o: 'barkod-yok', n: kisalt(x1.ad, 40) + ' | ' + aramaDurumu(x1) + ' | olası ' + olasi.length });
            if (!olasi.length) { plan.elle.push(x1); continue; }
            if (!await tazeBak([x1])) return;
            if (x1.bitti) continue;
            x1.kod = olasi[0]; x1.kodlar = olasi;
            if (olasi.length > 1) x1.dizi = olasi;
            plan.oto.push(x1); toplam += x1.n;
            kayitEkle(kisalt(x1.ad, 50) + ': adından bulunan ' + olasi.length + ' barkod deneniyor');
            var diger = denenecek.slice(q1 + 1);
            plan.ara = [];
            plan.elle = plan.elle.concat(diger);        // sırası gelmeyen, benzer ad sanılmasın
            var surdu = await okutTur(grupla([x1], okunan0, false));
            plan.elle = plan.elle.filter(function (y) { return diger.indexOf(y) === -1; });
            if (!surdu) return;
        }

        plan.oto.forEach(function (x) {
            if (!x.birakildi) return;
            plan.elle.push(x);
            kayitEkle(x.ad + ': hiçbir barkodu geçmedi, sona kaldı', 'uyari');
        });
        kayitEkle('Okutma bitti: ' + yapilan + '/' + toplam);

        if (plan.elle.length) {
            ses('uyari');
            kayitEkle('Diğer ürünler bitti; ' + plan.elle.map(function (y) { return kisalt(y.ad, 40); }).join(', ') + ' bekliyor', 'uyari');
            var hatirlat = Date.now();
            while (plan.elle.length) {
                var ilk = plan.elle[0];
                durumAyarla('bekliyor', kisalt(ilk.ad, 34) + (plan.elle.length > 1 ? ' +' + (plan.elle.length - 1) : '') + ' bekliyor',
                    (ilk.tartili ? 'Tartılı: ' : '') + 'terminalden okut · Banko ' + no);
                await komutOku();
                if (B.duraklat || !ayar().acik) return;
                var e4 = await ekranOku(1500);
                var s4 = sinifla(e4);
                if (s4.tur === 'ana' || s4.tur === 'siparis') { B.eldeki = e4; return bitir(sip, no); }
                if (s4.tur === 'iptal') return iptalToparla(e4);
                if (s4.tur === 'giris') return beklet('Terminalde oturum düştü');
                if (Date.now() - hatirlat > 120000) { ses('uyari'); hatirlat = Date.now(); }
                /* Barkodu sonradan bulunan ürün, terminalin listesinde hâlâ
                   duruyorsa (sen okutmadıysan) kendiliğinden okutulur */
                if (!sayac(e4) || adetPenceresi(e4)) continue;
                var satirlar4 = kalanSatirlar(e4), gelen = null;
                plan.elle.some(function (x) {
                    if (x.tartili || x.birakildi) return false;
                    var satir = satirlar4.find(function (k) { return x.adlar.indexOf(k.ad) !== -1; });
                    var y = satir && barkodAra(sip.id, x);
                    if (!y) return false;
                    y.n = Math.min(y.n, satir.n);
                    gelen = { eski: x, yeni: y };
                    return true;
                });
                if (!gelen) continue;
                kayitEkle(kisalt(gelen.yeni.ad, 50) + ': barkodu bulundu');
                plan.elle = plan.elle.filter(function (x) { return x !== gelen.eski; });
                plan.oto.push(gelen.yeni); toplam += gelen.yeni.n;
                son = { e: e4, hata: false };
                if (!await okutTur(grupla([gelen.yeni], {}, false))) return;
                if (gelen.yeni.birakildi) plan.elle.push(gelen.yeni);
            }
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

    /* Kablosuz kullanımda terminalin pili bitmeden haber verilir. Yalnız sipariş
       beklerken, 5 dakikada bir sorulur; her 5 puanda bir seslenir. Cevap
       beklenmez, sipariş gelişi gecikmesin. */
    function pilBak() {
        if (Date.now() - B.pilZ > 300000) {
            B.pilZ = Date.now();
            kopru('/durum', null, 12000).then(function (d) {
                var p = d && d.cihaz ? { n: d.cihaz.pil, sarj: !!d.cihaz.sarj } : null;
                B.pil = p;
                if (!p || !p.n) return;
                if (p.sarj || p.n > 25) B.pilUyari = 100;
                else if (p.n <= B.pilUyari - 5) {
                    B.pilUyari = p.n;
                    ses('uyari');
                    kayitEkle('Terminalin pili %' + p.n + ', şarj olmuyor', 'uyari');
                }
            });
        }
        return B.pil && B.pil.n && !B.pil.sarj && B.pil.n <= 25 ? 'Terminalin pili %' + B.pil.n + ', şarja tak' : '';
    }

    async function donguTuru() {
        // Beklenmez: sipariş gelişi bir saniye bile geç görülmesin
        komutOku();
        hesapNabiz(false);
        taniGonder(false);
        if (B.duraklat) {
            durumAyarla('duraklatildi', 'Duraklatıldı', 'Devam\'a basınca sürer');
            await bekle(2000);
            return;
        }
        // Sipariş biterken okunan ekranda yeni sipariş ötüyorsa hemen ona geçilir
        var e = B.eldeki && B.eldeki === B.sonEkran && Date.now() - B.eldeki.zaman < 1500 && sinifla(B.eldeki).tur === 'siparis' ? B.eldeki : await ekranOku(0);
        B.eldeki = null;
        var s = sinifla(e);
        if (s.tur !== B.sonTur && (s.tur === 'kopru' || s.tur === 'cihaz' || s.tur === 'giris')) ses('hata');
        B.sonTur = s.tur;
        if (s.tur === 'kopru' || s.tur === 'cihaz') B.koptu = true;
        if (s.tur === 'kopru') { durumAyarla('baglanti', 'Köprü çalışmıyor', 'Bilgisayarda Terminal Köprüsü\'nü başlat'); await uyku(4000); return; }
        if (s.tur === 'cihaz') { durumAyarla('baglanti', 'Terminal bağlı değil', kisalt(s.hata, 60)); await bekle(3000); return; }
        if (B.koptu || B.baskasi) {
            /* Terminal buraya şimdi bağlandı ama öbür bilgisayar da sürüyor
               olabilir: ikisi birden basmasın, o bırakana kadar beklenir */
            var bv = await hesapOku(HESAP_DURUM, true);
            if ((bv === undefined && B.baskasi) || (baskasiSuruyor(bv) && bv.tur !== 'baglanti')) {
                B.baskasi = true;
                seritCiz({ acik: true, tur: 'durdu', metin: 'Başka bilgisayar sürüyor', ayrinti: 'Terminal o bilgisayardan yönetiliyor', yonetici: true });
                await bekle(5000);
                return;
            }
            B.koptu = B.baskasi = false;
        }
        if (s.tur === 'giris') {
            if (B.siparis) { B.bekleme = 'Oturum düştü; siparişi elle tamamla'; B.siparis = null; }
            durumAyarla('durdu', 'Terminalde oturum düştü', 'Giriş yap; sonra kendiliğinden sürer');
            return;
        }
        if (s.tur === 'disari') {
            durumAyarla('durdu', 'Getir Terminal önde değil', 'Terminalde uygulamayı aç');
            return;
        }
        if (!ayar().bankoOnay) {
            durumAyarla('durdu', 'Banko aralığı onaylanmadı', 'Yardımcılar > Otomatik Terminal');
            await bekle(3000);
            return;
        }
        if (B.bekleme) {
            /* Açık sipariş duruyor. Kendiliğinden yeniden denense de (o sessiz)
               dakikada bir, en çok beş kez seslenir; depocu fark etsin. */
            if (siparisEkraniMi(e) && B.alarmSay < 5 && Date.now() - Math.max(B.ilkDurZ, B.alarmZ) > 60000) {
                B.alarmZ = Date.now(); B.alarmSay++;
                ses('hata');
            }
            if (s.tur === 'ana' || s.tur === 'siparis') {
                kayitEkle('Terminal ana ekranda; otomatik devam');
                B.bekleme = '';
            } else if (Date.now() - B.durduZ > (B.gecici ? 5000 : 15000) && B.geciciSay < (B.gecici ? 20 : 3) && siparisEkraniMi(e)) {
                B.geciciSay++;
                await siparisSurdur(e);
                return;
            } else {
                durumAyarla('durdu', 'Durdu', B.bekleme);
                return;
            }
        }
        if (s.tur === 'iptal') { await iptalToparla(e); return; }
        if (s.tur === 'siparis' || s.tur === 'ana') { B.alarmSay = 0; B.ilkDurZ = 0; B.surdur = false; B.gecici = false; B.geciciSay = 0; B.acikImza = ''; }
        else if (B.surdur && siparisEkraniMi(e)) { await siparisSurdur(e); return; }
        if (s.tur === 'siparis') { await siparisIsle(); return; }
        if (s.tur === 'ana') {
            if (listeYasi() > LISTE_YENILE_MS && Date.now() - B.listeZaman > 15000) listeTazele();
            if (!depocuKontrol(e)) return;
            var dn = durumIzle(e);
            var pu = pilBak();
            if (pu) dn = pu;
            if (B.tur !== 'tamam' || Date.now() - B.hesapZaman > 30000) durumAyarla('hazir', 'Sipariş bekleniyor', dn || (sesAcikMi() ? '' : 'Ses için bu sayfaya bir kez tıkla'));
            return;
        }
        /* Sipariş ekranı açık ama kimse sürmüyor (sayfa sipariş ortasında
           yenilendi, Gördüm'e elle basıldı): 10 sn hiç değişmezse devralınır */
        if (siparisEkraniMi(e)) {
            var ai = imzaSabit(e);
            if (ai !== B.acikImza) { B.acikImza = ai; B.acikZ = Date.now(); }
            else if (Date.now() - B.acikZ > 10000 && B.geciciSay < 3) { B.geciciSay++; await siparisSurdur(e); return; }
            durumAyarla('bekliyor', 'Terminalde sipariş açık', 'Dokunan olmazsa birazdan kendiliğinden sürer');
            return;
        }
        // Başka bir ekran: depocu elle bir iş yapıyor olabilir, dokunulmaz
        if (B.tur !== 'tamam') durumAyarla('hazir', 'Sipariş bekleniyor', 'Terminal başka bir ekranda');
    }

    async function dongu() {
        B.calisiyor = true;
        B.sonKomut = null;   // kapalıyken verilmiş komutlar yeniden açılışta uygulanmaz
        B.baskasi = false;
        kayitEkle('Otomatik terminal başladı');
        durumAyarla('hazir', 'Bağlanıyor', '');
        taniGonder(true);
        while (B.calisiyor && ayar().acik) {
            try {
                await donguTuru();
            } catch (x) {
                /* Beklenmeyen tek bir hata terminali dondurmasın: yazılır,
                   sipariş ekranı açıksa kaldığı yerden yeniden denenir */
                var im = String((x && x.message) || x).slice(0, 120);
                taniOlay({ o: 'hata', h: im + ' | ' + String((x && x.stack) || '').split('\n').slice(1, 3).join(' ').slice(0, 160) });
                beklet('Beklenmeyen hata, yeniden denenecek: ' + kisalt(im, 60), true);
                await uyku(1500);
            }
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
                if (!baskasiSuruyor(v)) break;
                // Öbürünün terminali bağlı değil, bizimki bağlı: devral
                if (v.tur === 'baglanti') { var dk = await kopru('/durum', null, 12000); if (dk && dk.cihaz) break; }
                seritCiz({ acik: true, tur: 'durdu', metin: 'Başka bilgisayar sürüyor', ayrinti: 'Terminal o bilgisayardan yönetiliyor' });
                await uyku(30000);
            }
            await dongu();
        };
        if (global.navigator && navigator.locks && navigator.locks.request) {
            navigator.locks.request(KILIT, { ifAvailable: true }, function (kilit) {
                if (kilit) return calis();
                /* Başka sekme sürüyor. O kapanırsa ya da yenilenirse terminal
                   sahipsiz kalmasın: sırada beklenir, kilit boşalınca devralınır. */
                izleyiciBaslat();
                if (B.kilitSira) return null;
                B.kilitSira = true;
                navigator.locks.request(KILIT, function () {
                    B.kilitSira = false;
                    return ayar().acik && !B.calisiyor ? calis() : null;
                });
                return null;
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
        if (!v.yonetici && v.tur !== B.sonTur && (v.tur === 'bekliyor' || v.tur === 'durdu' || v.tur === 'baglanti')) {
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
            else { B.duraklat = false; B.bekleme = ''; B.surdur = true; kayitEkle('Devam ediliyor (bu bilgisayar)'); }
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
        var hizli = false, gz = '', gorZ = 0, canli = false, saymaZ = 0;
        /* Bilgisayardaki sayfa kapanır ya da donarsa şerit sessizce kaybolmaz,
           "cevap vermiyor" yazar. Cihazların saati farklı olabilir: saate değil,
           kaydın bu cihazda en son ne zaman değiştiğine bakılır. */
        var tur = async function () {
            if (B.calisiyor) { izleniyor = false; return; }
            var simdi = Date.now();
            // Telefon uyuduysa geçen süre sayılmaz
            if (saymaZ && simdi - saymaZ > 30000) gorZ = simdi;
            saymaZ = simdi;
            if (!document.hidden && kullanici()) {
                var v = await hesapOku(HESAP_DURUM, true);
                if (v && v.acik && v.z) {
                    if (v.z !== gz) { canli = !!gz || tazeMi(v); gz = v.z; gorZ = Date.now(); }
                    var sustu = Date.now() - gorZ;
                    var yas = Date.now() - new Date(v.z).getTime();
                    if (canli && sustu < 100000) { seritCiz(v); hizli = true; }
                    else if (sustu >= 100000 && yas < 3600e3) {
                        canli = false; hizli = true;
                        seritCiz({ acik: true, tur: 'baglanti', metin: 'Bilgisayar cevap vermiyor', ayrinti: 'Bilgisayarda Siparişler sekmesini aç; siparişi elle okut' });
                    } else if (yas >= 3600e3) { seritKaldir(); hizli = false; }
                    else hizli = true;
                } else if (v !== undefined) { seritKaldir(); hizli = false; gz = ''; canli = false; }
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
