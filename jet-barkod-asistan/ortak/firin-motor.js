/**
 * Fırın motoru (yeni yöntem): parti defteri, raf ömrü, dilim hazırlığı, ek pişirme
 * ============================================================================
 *
 * Aynı dosya üç yerde çalışır, hesap hiç ayrışmaz:
 *   - Asistan, kontrol paneli bildirimi (moduller/firin-uyari.js)
 *   - Asistan, fırın sayfasındaki pişirme paneli (moduller/firin-hesap.js)
 *   - jetbarkod.com.tr/asistan/ Fırın Pişirme simülatörü (js/firin-sim.js)
 * Tarayıcı API'si kullanmaz; saat dışarıdan verilir (simülatör kendi saatini yürütür).
 *
 * KURALLAR (Fırın Standartları Kılavuzu + saha)
 *   1. Her dilimin önerisi kadar, dilim başlamadan önce pişirilir (hazırlık).
 *      Hazırlık penceresinde girilen pişirme önce gelecek dilimin önerisine sayılır.
 *   2. Pişen ürünün raf ömrü ayardan (4 / 4,5 / 5 saat, varsayılan 4,5). Panelde
 *      pişirme girildiği an saat başlar; süre dolunca o partiden kalan atığa çıkılır.
 *      Ama partinin dilimi bitmeden asla: 07:35'te 08:00 dilimi için pişen parti
 *      en erken 12:00'de çıkar. 11:35'te çıkılsa 12:00 partisi fırındayken raf boşalır.
 *   3. Satış ilk giren ilk çıkar: raftan düşen adet önce en eski partiden düşer.
 *      Eski parti satılıp bittiyse hatırlatma da kalkar.
 *   4. Öneri pişti ve raf boşaldıysa tek adet pişirilir (ACİL PİŞİR, bulunurluk).
 *      Rafta ürün varken ek pişirme istenmez. Raf doluyken öneri üstü pişen,
 *      öneri × tolerans kadar ek, üstü fazla sayılır (fazlası gelecek dilimin
 *      öneri kadar pişirmesini atığa çevirir).
 *   5. Kılavuz: dilim içinde hiç satışı olmayan ürün dilim sonunda atığa çıkılır
 *      (ayar, varsayılan açık). Ömrün dolmasını beklemez.
 *
 * DEFTER (gün başına; chrome.storage ya da simülatör belleği)
 *   { gun, son, u: { [ürün adı]: { ph, p: [parti], at[4], ek[4], ck{}, atik } } }
 *   parti: { z: pişirme anı ms, a: adet, k: kalan, d: dilim 0-3, e: ek mi, t: saat tahmini, b: açıklanamayan artış,
 *            m: saat Ürün Hareketleri'nden (kesin), g: partinin görüldüğü an }
 *   ph: panelin bugün pişirildi dediği toplam (bütün dilimler, 04-08 dahil).
 *   Artış görülünce parti açılır; raf düşünce FIFO ile kalandan düşülür.
 *   pm: { [ürün adı]: [[z, adet, hareket kimliği]] } depo panelinin Ürün Hareketleri'ndeki "Donuk > Toplama"
 *   (FromFrozenToPicking, Ürün Isıtma) kayıtları. Pişirme saati buradan gelir, saniyesiyle; partiler bu
 *   saatlerle baştan kurulur (kesinlestir). pmSon: hareketlerin okunduğu son an.
 *   sh: { [ürün adı]: [[satış anı, adet, hareket kimliği, toplama anı]] } satış anı siparişin rezervasyonu
 *   (StockReservation, panelde raf o an düşer), raftan toplama (FromPickingToPickingBasket) doğrular.
 *   rz: rezervasyonlar [[z, adet, eşleşmemiş adet, kimlik]]. hv: hareket kaydı sürümü.
 * ============================================================================
 */
(function (kok) {
    'use strict';

    var DK = 60000;
    var DILIM = [{ bas: 8, son: 12 }, { bas: 12, son: 16 }, { bas: 16, son: 20 }, { bas: 20, son: 24 }];
    var OMUR_DK = 270;                // varsayılan raf ömrü; ayar.omur 240 / 270 / 300
    var EK_SON_DK = 23 * 60;          // 23:00 sonrası ek pişirme yok: gün sonunda atık olur
    var TAHMIN_ESIK_MS = 10 * DK;     // iki gözlem arası bundan uzunsa pişirme saati tahmini
    var EN_COK_PARTI = 40;
    var EN_COK_OLAY = 120;            // ürün başına olay kaydı (Pişirme ve Satış Saatleri)
    var SATIS_BIRLESTIR_MS = 10 * DK; // bu aralıktaki raf düşüşleri tek satış satırı
    var SATIS_EN_UZUN_MS = 30 * DK;   // birleşen satış satırı en çok bu kadar sürer
    var CIKIS_ESLE_MS = 30 * DK;      // atığa çıkış, bu süre içindeki raf düşüşüyle eşleşir
    var HAREKET_SURUM = 2;            // 2: satış anı rezervasyon (1.0.13); öncesi teslim saatiydi, gün başından yeniden okunur
    var REZERV_ESLE_MS = 15 * DK;     // raftan toplama, bu kadar önceki rezervasyonla eşleşir

    var VARSAYILAN = { ad: 'eski', s: 2, tolerans: 20, ileri: 20, esik: 1, hazirlik: 20, dilimSonu: true, omur: OMUR_DK };
    var SECENEK = {
        omur: [240, 270, 300],
        tolerans: [0, 10, 20, 30],
        ileri: [15, 20, 30],
        esik: [0, 1, 2],
        hazirlik: [10, 20, 30]
    };

    /* Kılavuz 1.4 pişirme talimatları ve 1.2 tepsi dizilimi. Sıra önemli: özel olan önce. */
    var PROGRAMLAR = [
        { re: /sokak\s+simi|simit|gevrek/i, ad: 'Simit', p: 'P1-P2', dk: 5, coz: 0, tepsi: 8 },
        { re: /po[ğg]a[çc]a|a[çc]ma/i, ad: 'Poğaça', p: 'P3-P4', dk: 5, coz: 5, tepsi: 20 },
        { re: /ciabatta/i, ad: 'Ciabatta', p: 'P5', dk: 6, coz: 5, tepsi: 8 },
        { re: /taze\s+baget/i, ad: 'Taze Baget', p: 'P7', dk: 14, coz: 5, tepsi: 8 },
        { re: /baget/i, ad: 'Baget', p: 'P6', dk: 12, coz: 5, tepsi: 8 },
        { re: /b[öo]rek/i, ad: 'Rulo Börek', p: 'P9', dk: 22, coz: 0, tepsi: 14 },
        { re: /kruvasan|croissant|[çc][öo]re[kğg]|milf[öo]y/i, ad: 'Kruvasan ve Çörek', p: 'P8', dk: 17, coz: 5, tepsi: 12 },
        { re: /ekme[kğ]|tombul|rustik|ek[şs]i\s+mayal/i, ad: 'Büyük Ekmek', p: 'P7', dk: 14, coz: 5, tepsi: 4 }
    ];

    function program(ad) {
        for (var i = 0; i < PROGRAMLAR.length; i++) if (PROGRAMLAR[i].re.test(ad || '')) return PROGRAMLAR[i];
        return { ad: '', p: '', dk: 15, coz: 5, tepsi: 0 };
    }

    function secimden(deger, liste, varsayilan) {
        var n = Number(deger);
        return liste.indexOf(n) > -1 ? n : varsayilan;
    }

    /** Ayar: eski kayıtlar (hesap/cikar alanlı) yeni yöntem seçiliyse yeni kurallarla açılır */
    function temiz(a) {
        a = a || {};
        return {
            ad: a.ad === 'yeni' ? 'yeni' : 'eski',
            s: 2,
            tolerans: secimden(a.tolerans, SECENEK.tolerans, VARSAYILAN.tolerans),
            ileri: secimden(a.ileri, SECENEK.ileri, VARSAYILAN.ileri),
            esik: secimden(a.esik, SECENEK.esik, VARSAYILAN.esik),
            hazirlik: secimden(a.hazirlik, SECENEK.hazirlik, VARSAYILAN.hazirlik),
            dilimSonu: a.dilimSonu !== false,
            omur: secimden(a.omur, SECENEK.omur, VARSAYILAN.omur)
        };
    }

    /** 240 → "4 saat", 270 → "4,5 saat" */
    function omurYazi(dk) {
        var s = (Number(dk) || OMUR_DK) / 60;
        return String(Math.round(s * 10) / 10).replace('.', ',') + ' saat';
    }

    // ------------------------------------------------------------------
    // Saat yardımcıları (yerel saat: Türkiye)
    // ------------------------------------------------------------------

    function gunBasi(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
    function gun(ms) {
        var d = new Date(ms);
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function dakika(ms) { var d = new Date(ms); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; }
    // Depo paneli gibi dakikası kesilerek: 08:01:54 → 08:01 (Ürün Hareketleri'yle aynı görünsün)
    function saatYazi(ms) { var d = new Date(Math.floor(ms / DK) * DK); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
    function dkYazi(dk) { dk = Math.round(dk); return String(Math.floor(dk / 60) % 24).padStart(2, '0') + ':' + String(dk % 60).padStart(2, '0'); }
    /* Saatten sonra bulunma eki, okunuşun son kelimesine göre: 07:35'te (beş), 12:00'de (iki), 07:30'da (otuz), 07:40'ta (kırk) */
    var EK_BIRLER = ['da', 'de', 'de', 'te', 'te', 'te', 'da', 'de', 'de', 'da'];   // sıfır bir iki üç dört beş altı yedi sekiz dokuz
    var EK_ONLAR = ['da', 'da', 'de', 'da', 'ta', 'de'];                          // sıfır on yirmi otuz kırk elli
    function saatEki(ms) {
        var y = saatYazi(ms), h = Number(y.slice(0, 2)), m = Number(y.slice(3));
        var n = m || h;
        return y + "'" + (n % 10 ? EK_BIRLER[n % 10] : EK_ONLAR[Math.floor(n / 10) % 6]);
    }

    /** Dakikanın dilimi: 08:00 öncesi -1, 24:00 ve sonrası 4 */
    /** 0 → "08-12" */
    function dilimKisa(d) {
        return d >= 0 && d <= 3 ? ('0' + DILIM[d].bas).slice(-2) + '-' + ('0' + DILIM[d].son).slice(-2) : '';
    }
    /** "12-16, 16-20 ve 20-24" */
    function dilimListesi(l) {
        var a = l.map(dilimKisa);
        return a.length > 1 ? a.slice(0, -1).join(', ') + ' ve ' + a[a.length - 1] : (a[0] || '');
    }
    function ekSiniri(oneri, ayar) { return Math.ceil(sayi(oneri) * ayar.tolerans / 100); }

    function dilimNo(dk) {
        if (dk < 480) return -1;
        if (dk >= 1440) return 4;
        return Math.min(3, Math.floor((dk - 480) / 240));
    }

    /* Hazırlık penceresi ürüne göre: uzun pişen (börek 22 dk) fırına koyma saatinden 5 dk önce açılır */
    function onceDk(ad, ayar) {
        var pr = program(ad);
        return Math.max(ayar.hazirlik, pr.coz + pr.dk + 8);
    }
    function hazirlikta(dk, j, ayar, ad) {
        return j >= 0 && j <= 3 && dk >= DILIM[j].bas * 60 - onceDk(ad, ayar) && dk < DILIM[j].bas * 60;
    }

    function sayi(v) { var n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }
    function dort(l) { return [0, 1, 2, 3].map(function (i) { return sayi(l && l[i]); }); }
    function topla(l) { return (l || []).reduce(function (t, x) { return t + sayi(x); }, 0); }

    // ------------------------------------------------------------------
    // Defter
    // ------------------------------------------------------------------

    function yeniDefter(simdi) { return { gun: gun(simdi), son: 0, u: {}, hv: HAREKET_SURUM }; }

    /*
     * Olay kaydı (k.ol): "Pişirme ve Satış Saatleri" penceresi okur. Dizi, depoda az yer tutsun diye.
     *   [z, 'p', adet, dilim, ek, fazla, tahmini, kesin]  pişirme. ek: öneri üstü ama ek sınırında, fazla: sınırın üstü,
     *                                                    kesin: saat Ürün Hareketleri'nden
     *   [z, 's', adet, sonZ, tahmini]               satış (raf düşüşü); yakın düşüşler tek satır
     *   [z, 'a', adet]                              atığa çıkış (Satıştan Kaldırma)
     *   [z, 'r', adet]                              pişirme sayısına girmeden rafa eklenen
     */
    function olayEkle(k, o) {
        if (!k.ol) k.ol = [];
        var son = k.ol[k.ol.length - 1];
        k.ol.push(o);
        if (son && son[0] > o[0]) k.ol.sort(function (a, b) { return a[0] - b[0]; });
        if (k.ol.length > EN_COK_OLAY) k.ol = k.ol.slice(k.ol.length - EN_COK_OLAY);
    }

    function satisKaydi(k, n, z, t) {
        // Atığa çıkış önce kaydedildiyse (Satıştan Kaldırma raf düşüşünden önce geldi) bu düşüş satış değil
        if (k.cb && !t) {
            if (z - k.cb[0] <= CIKIS_ESLE_MS) {
                var x = Math.min(n, k.cb[1]);
                n -= x; k.cb[1] -= x;
                if (k.cb[1] <= 0) delete k.cb;
            } else delete k.cb;
        }
        if (n <= 0) return;
        var s = k.ol && k.ol.length ? k.ol[k.ol.length - 1] : null;
        if (s && s[1] === 's' && !!s[4] === !!t && z - s[3] <= SATIS_BIRLESTIR_MS && z - s[0] <= SATIS_EN_UZUN_MS) { s[2] += n; s[3] = z; return; }
        olayEkle(k, [z, 's', n, z, t ? 1 : 0]);
    }

    /** En yeniden geriye, uygun kayıtlardan n adet düş; sıfırlanan silinir. Düşülemeyen adet döner. */
    function olayDus(k, tur, n, uygun) {
        if (!k.ol) return n;
        for (var i = k.ol.length - 1; i >= 0 && n > 0; i--) {
            var o = k.ol[i];
            if (o[1] !== tur || (uygun && !uygun(o))) continue;
            var x = Math.min(o[2], n);
            o[2] -= x; n -= x;
        }
        k.ol = k.ol.filter(function (o) { return o[2] > 0; });
        return n;
    }

    /** Partilerden pişirme kaydı (günün ilk gözlemi ve eski defter) */
    function partilerdenOlay(k) {
        siralaPartiler(k);
        k.p.forEach(function (x) {
            var tur = x.b ? 'r' : 'p';
            var son = k.ol[k.ol.length - 1];
            if (son && son[0] === x.z && son[1] === tur) {
                son[2] += x.a;
                if (tur === 'p') { if (x.f) son[5] += x.a; else if (x.e) son[4] += x.a; }
                return;
            }
            olayEkle(k, tur === 'r' ? [x.z, 'r', x.a] : [x.z, 'p', x.a, x.d, x.e && !x.f ? x.a : 0, x.f ? x.a : 0, x.t ? 1 : 0, x.m ? 1 : 0]);
        });
    }

    /** 1.0.5 ve öncesinin defteri: bilinen partilerden kayıt açılır (fazla ayrımı fazlaYenile'de) */
    function olayGecis(k, simdi) {
        k.olBas = simdi;
        k.ol = [];
        partilerdenOlay(k);
    }

    /** Pişirmeyi dilimlere dağıt: hazırlık penceresinde önce gelecek dilim, sonra şimdiki dilim, artanı ek */
    function partiAc(k, adet, z, t, oneri, ayar, b, ad, ro, m, g) {
        var dk = dakika(z);
        var i = dilimNo(dk);
        var j = i + 1;
        var kalan = adet;
        var parcalar = [];
        var ver = function (d, a, ek, fz) { if (a > 0) parcalar.push({ d: d, a: a, e: ek, f: fz }); };
        var oneriyeSay = function (d) {
            if (d < 0 || d > 3 || kalan <= 0) return;
            var x = Math.min(kalan, Math.max(0, oneri[d] - k.at[d]));
            if (x > 0) { k.at[d] += x; kalan -= x; ver(d, x, false); }
        };
        if (i === -1 || hazirlikta(dk, j, ayar, ad)) oneriyeSay(j <= 3 ? j : 3);
        if (i >= 0 && i <= 3) oneriyeSay(i);
        var ekN = 0, ekD = -1;
        if (kalan > 0) {
            // Öneriden fazlası: şimdiki dilimin eki (08:00 öncesiyse sabah diliminin).
            // Hangi kısmının fazla olduğuna fazlaYenile karar verir (pişirme anındaki rafa göre).
            var d = i >= 0 && i <= 3 ? i : (i === 4 ? 3 : 0);
            ekN = kalan;
            ekD = d;
            k.ek[d] += kalan;
            ver(d, kalan, true, false);
            kalan = 0;
        }
        parcalar.forEach(function (x) {
            var p = { z: z, a: x.a, k: x.a, d: x.d, e: x.e, f: false, t: !!t, b: !!b };
            if (x.e && typeof ro === 'number') p.ro = ro;
            if (m) p.m = true;
            if (g) p.g = g;
            k.p.push(p);
        });
        olayEkle(k, [z, 'p', adet, parcalar.length ? parcalar[0].d : ekD, ekN, 0, t ? 1 : 0, m ? 1 : 0]);
    }

    /**
     * z anından önceki raf: olay kaydındaki pişirme ve raf artışı, eksi satış ve atık.
     * Ürün Hareketleri okunduysa (hs) o ana kadarki satışlar oradan, rezervasyon saatiyle:
     * siparişle boşalan rafa pişirilen ürün "raf boşken" sayılır.
     */
    function rafOncesi(k, z, sh, hs) {
        var n = 0;
        (k.ol || []).forEach(function (o) {
            if (o[0] >= z) return;
            if (o[1] === 'p' || o[1] === 'r') n += o[2];
            else if (o[1] === 'a') n -= o[2];
            else if (o[1] === 's' && !(hs && o[0] <= hs)) n -= o[2];
        });
        if (hs) (sh || []).forEach(function (x) { if (x[0] < z) n -= sayi(x[1]); });
        return Math.max(0, n);
    }

    /**
     * Öneri üstü pişirmelerin hangi kısmı fazla: her gözlemde baştan hesaplanır
     * (öneri değişse ya da sonradan satış gelse de etiket doğru kalır).
     * Ek hakkı: öneri × tolerans, dilimdeki önceki eklerden kalan. Raf pişirmeden
     * önce boşsa tek adet her zaman serbest (bulunurluk). Gerisi fazla.
     */
    function fazlaYenile(k, oneri, ayar, sh, hs) {
        siralaPartiler(k);
        var ekK = [0, 0, 0, 0];
        var zler = [];
        k.p.forEach(function (x) { if (x.e && !x.b && zler.indexOf(x.z) < 0) zler.push(x.z); });
        zler.forEach(function (z) {
            var parca = k.p.filter(function (x) { return x.z === z && x.e && !x.b; });
            var ilk = parca[0];
            var d = ilk.d;
            var n = 0, kal = 0, ro = null;
            parca.forEach(function (x) { n += x.a; kal += x.k; if (typeof x.ro === 'number') ro = x.ro; });
            if (ro === null) ro = rafOncesi(k, z, sh, hs);
            var hak = Math.max(0, ekSiniri(oneri[d], ayar) - ekK[d]);
            var ekN = Math.min(n, Math.max(hak, ro === 0 ? 1 : 0));
            var fN = n - ekN;
            ekK[d] += n;
            // Aynı saatte önce ek kısmı satılır, fazla kısım sona kalır
            var fK = Math.min(fN, kal);
            var yeni = [];
            if (ekN > 0) yeni.push({ z: z, a: ekN, k: kal - fK, d: d, e: true, f: false, t: !!ilk.t, b: false, ro: ro });
            if (fN > 0) yeni.push({ z: z, a: fN, k: fK, d: d, e: true, f: true, t: !!ilk.t, b: false, ro: ro });
            yeni.forEach(function (y) { if (ilk.m) y.m = true; if (ilk.g) y.g = ilk.g; });
            var yer = k.p.indexOf(ilk);
            k.p = k.p.filter(function (x) { return parca.indexOf(x) < 0; });
            Array.prototype.splice.apply(k.p, [yer, 0].concat(yeni));
            for (var i = 0; i < (k.ol || []).length; i++) {
                var o = k.ol[i];
                if (o[0] === z && o[1] === 'p') { o[4] = ekN; o[5] = fN; break; }
            }
        });
    }

    /** Günün ilk gözlemi (Asistan geç açıldı): panelin pişen toplamı sırayla dilim önerilerine dağıtılır */
    function ilkKayit(u, simdi, ayar, ad) {
        var k = { ph: sayi(u.pisenHam), p: [], at: [0, 0, 0, 0], ek: [0, 0, 0, 0], ck: {}, atik: 0 };
        var dk = dakika(simdi);
        var i = dilimNo(dk);
        var son = hazirlikta(dk, i + 1, ayar, ad) || i === -1 ? Math.min(3, i + 1) : Math.max(0, Math.min(3, i));
        var C = k.ph;
        var tb = gunBasi(simdi);
        for (var d = 0; d <= son && C > 0; d++) {
            var x = Math.min(C, sayi(u.oneri[d]));
            if (!x) continue;
            k.at[d] = x;
            C -= x;
            k.p.push({ z: Math.min(simdi, tb + (DILIM[d].bas * 60 - 10) * DK), a: x, k: x, d: d, e: false, t: true, g: simdi });
        }
        if (C > 0) {
            var e = Math.max(0, Math.min(3, i));
            var ze = Math.max(tb + DILIM[e].bas * 60 * DK, simdi - 30 * DK);
            var en = Math.min(C, ekSiniri(u.oneri[e], ayar));
            k.ek[e] += C;
            if (en > 0) k.p.push({ z: ze, a: en, k: en, d: e, e: true, t: true, g: simdi });
            if (C > en) k.p.push({ z: ze, a: C - en, k: C - en, d: e, e: true, f: true, t: true, g: simdi });
        }
        k.olBas = simdi;
        k.ol = [];
        partilerdenOlay(k);
        return k;
    }

    function siralaPartiler(k) { k.p.sort(function (a, b) { return a.z - b.z; }); }

    /**
     * Pişirme saatleri Ürün Hareketleri'nden (pm, saniyesiyle): partiler bu saatlerle baştan kurulur,
     * dilim payı ve ek/fazla ayrımı gerçek saate göre yeniden hesaplanır.
     *   - Panelin pişen sayısı hareketlerden fazlaysa fark, hareketi henüz okunmamış en yeni partilerde
     *     bekler (m yok; saat gösterilmez, bir dakika içinde hareket okununca yerini bulur).
     *   - Hareket pişen sayısından öndeyse (sayı geç düştü) rafta görülmüş açıklanamayan artış bu
     *     pişirmenin kendisidir: birleşir, pişen sayısı yetişince ikinci kez parti açılmaz.
     *   - Kalan adet FIFO gereği en yeni partilerde: önce eskiden satılır, eskiden atığa çıkılır.
     * Hareketler ya da pişen sayısı değişmediyse dokunmaz.
     */
    function kesinlestir(k, pm, oneri, ayar, ad, sh, hs) {
        if (!Array.isArray(pm) || !pm.length) return;
        var Sb = 0;
        pm.forEach(function (x) { Sb += sayi(x[1]); });
        var imza = function () { return pm.length + ':' + Sb + ':' + sayi(k.ph) + ':' + (hs && sh ? sh.length : 0); };
        if (k.pmi === imza()) return;
        siralaPartiler(k);
        var kalan = 0;
        k.p.forEach(function (x) { if (!x.b) kalan += x.k; });
        var E = Sb - sayi(k.ph);
        if (E > 0) {
            // En yeni E adedin ilk hareket anı; ondan sonra görülen açıklanamayan artış bu pişirme
            var say = 0, zE = pm[pm.length - 1][0];
            for (var i = pm.length - 1; i >= 0 && say < E; i--) { say += sayi(pm[i][1]); zE = pm[i][0]; }
            var emilen = 0;
            k.p.forEach(function (x) {
                if (!x.b || x.a <= 0 || emilen >= E || x.z < zE - DK || x.z - zE > 20 * DK) return;
                var y = Math.min(x.a, E - emilen);
                var yk = Math.min(x.k, y);
                x.a -= y; x.k -= yk; emilen += y; kalan += yk;
            });
            if (emilen) olayDus(k, 'r', emilen, function (o) { return o[0] >= zE - DK; });
            k.ph = Sb;
        }
        // Saati henüz okunmayan pişirmeler: en yeni, hareketsiz partilerden pişen − hareket kadar
        var P = Math.max(0, sayi(k.ph) - Sb);
        var bek = [];
        for (var j = k.p.length - 1; j >= 0 && P > 0; j--) {
            var x = k.p[j];
            if (x.b || x.m || x.a <= 0) continue;
            var n = Math.min(x.a, P);
            P -= n;
            var g = null;
            for (var q = 0; q < bek.length; q++) if (bek[q].z === x.z) g = bek[q];
            if (g) g.n += n;
            else bek.push({ z: x.z, n: n, t: !!x.t, g: x.g || x.z });
        }
        k.p = k.p.filter(function (x) { return x.b && x.a > 0; });
        k.ol = (k.ol || []).filter(function (o) { return o[1] !== 'p'; });
        k.at = [0, 0, 0, 0];
        k.ek = [0, 0, 0, 0];
        pm.map(function (x) { return { z: x[0], n: sayi(x[1]), m: true }; }).concat(bek)
            .sort(function (a, b) { return a.z - b.z; })
            .forEach(function (e) {
                if (e.n > 0) partiAc(k, e.n, e.z, !!e.t, oneri, ayar, false, ad, rafOncesi(k, e.z, sh, hs), !!e.m, e.g);
            });
        siralaPartiler(k);
        for (var r = k.p.length - 1; r >= 0; r--) {
            if (k.p[r].b) continue;
            k.p[r].k = Math.min(k.p[r].a, kalan);
            kalan -= k.p[r].k;
        }
        k.pmi = imza();
    }

    /**
     * Ürün Hareketleri (sayfa-koprusu firinSatislari): gözlemden önce deftere yazılır, parti saatlerini
     * ve satış saatlerini gözlem kurar.
     *   pisirme: "Donuk > Toplama", pişirme anı.
     *   rezerv: siparişin rezervasyonu. Satış anı budur: panelde raf o an düşer, personel boşalan rafa
     *           o an pişirir. Teslim (toplama sepeti) dakikalar sonra, pişirmeden sonra görünür.
     *   toplama: raftan sepete. Satışı doğrular (iptal edilen rezervasyon satış sayılmaz); en yakın
     *           önceki eşleşmemiş rezervasyonun saatini alır, yoksa kendi saatini.
     * h: { pisirme, rezerv, toplama: [{ ad, z, n, h: hareket kimliği }] }, son: okunduğu son an
     */
    function hareketler(defter, h, son, simdi) {
        var D = defter && defter.gun === gun(simdi) && defter.u ? defter : yeniDefter(simdi);
        if (D.hv !== HAREKET_SURUM) {
            // Önceki sürümün satışları teslim saatiyle yazılmıştı; okuyan gün başından yeniden sorar
            D.hv = HAREKET_SURUM;
            D.pm = {}; D.sh = {}; D.rz = {}; D.shSon = 0; D.pmSon = 0;
            Object.keys(D.u).forEach(function (ad) { delete D.u[ad].sh; delete D.u[ad].pmi; });
        }
        h = h || {};
        pisirmeEkle(D, h.pisirme);
        if (!D.rz) D.rz = {};
        if (!D.sh) D.sh = {};
        var kimlik = function (x) { return x && typeof x.h === 'string' ? x.h : ''; };
        (h.rezerv || []).forEach(function (x) {
            var z = Number(x && x.z);
            var n = sayi(x && x.n);
            if (!x || !x.ad || !z || !n || gun(z) !== D.gun) return;
            var l = D.rz[x.ad] || (D.rz[x.ad] = []);
            var hk = kimlik(x);
            for (var i = 0; i < l.length; i++) if (hk ? l[i][3] === hk : (l[i][0] === z && l[i][1] === n)) return;
            l.push([z, n, n, hk]);
            l.sort(function (a, b) { return a[0] - b[0]; });
            if (l.length > 300) l.splice(0, l.length - 300);
        });
        (h.toplama || []).slice().sort(function (a, b) { return Number(a && a.z) - Number(b && b.z); }).forEach(function (x) {
            var z = Number(x && x.z);
            var n = sayi(x && x.n);
            if (!x || !x.ad || !z || !n || gun(z) !== D.gun) return;
            var l = D.sh[x.ad] || (D.sh[x.ad] = []);
            var hk = kimlik(x);
            for (var i = 0; i < l.length; i++) if (hk ? l[i][2] === hk : (l[i][3] === z && l[i][1] === n)) return;
            var rl = D.rz[x.ad] || [];
            var zs = z;
            for (var j = rl.length - 1; j >= 0; j--) {
                if (rl[j][0] > z || rl[j][2] <= 0) continue;
                if (z - rl[j][0] <= REZERV_ESLE_MS) { zs = rl[j][0]; rl[j][2] = Math.max(0, rl[j][2] - n); }
                break;
            }
            l.push([zs, n, hk, z]);
            if (l.length > 400) l.splice(0, l.length - 400);
        });
        if (Number(son) > 0 && gun(Number(son)) === D.gun) {
            D.pmSon = Math.max(sayi(D.pmSon), Number(son));
            D.shSon = Math.max(sayi(D.shSon), Number(son));
        }
        return D;
    }

    function pisirmeEkle(D, liste) {
        if (!D.pm) D.pm = {};
        (liste || []).forEach(function (x) {
            var z = Number(x && x.z);
            var n = sayi(x && x.n);
            if (!x || !x.ad || !z || !n || gun(z) !== D.gun) return;
            var l = D.pm[x.ad] || (D.pm[x.ad] = []);
            var h = typeof x.h === 'string' ? x.h : '';
            for (var i = 0; i < l.length; i++) if (h ? l[i][2] === h : (l[i][0] === z && l[i][1] === n)) return;
            l.push([z, n, h]);
            l.sort(function (a, b) { return a[0] - b[0]; });
            if (l.length > 200) l.splice(0, l.length - 200);
        });
    }

    /** Saati okunmayı bekleyen parti var mı (hareketler dakikada bir sorulur; görüldükten 10 dk sonra bırakılır) */
    function saatBekliyor(defter, simdi) {
        if (!defter || !defter.u || defter.gun !== gun(simdi)) return false;
        var son = sayi(defter.pmSon);
        return Object.keys(defter.u).some(function (ad) {
            return ((defter.u[ad] && defter.u[ad].p) || []).some(function (x) {
                return (x.b || !x.m) && x.a > 0 && (x.g || x.z) > son - 10 * DK;
            });
        });
    }

    /** Raftan düşen adet en eski partiden düşer */
    function fifoDus(k, n) {
        siralaPartiler(k);
        for (var i = 0; i < k.p.length && n > 0; i++) {
            var x = Math.min(k.p[i].k, n);
            k.p[i].k -= x;
            n -= x;
        }
    }

    function budama(k, simdi) {
        // Biten ve ömrü geçmiş partiler gereksiz (en uzun ömür 5 saat); en çok EN_COK_PARTI
        // Ek ve fazla partileri gün boyu kalır: fazla ayrımı ve sonraki dilime sayılan fazla bunlardan
        k.p = k.p.filter(function (x) { return x.k > 0 || x.e || simdi - x.z < 360 * DK; });
        if (k.p.length > EN_COK_PARTI) k.p = k.p.slice(k.p.length - EN_COK_PARTI);
    }

    /**
     * Panel gözlemi: yeni pişirme partisi aç, raf düşüşünü FIFO ile kalandan düş.
     * urunler: [{ ad, raf, pisenHam, oneri[4], satis[4] }] (raf okunamadıysa null, atlanır)
     */
    function gozlem(defter, urunler, simdi, ayarHam) {
        var ayar = temiz(ayarHam);
        var D = defter && defter.gun === gun(simdi) && defter.u ? defter : yeniDefter(simdi);
        var ara = D.son ? simdi - D.son : null;
        (urunler || []).forEach(function (u) {
            if (!u || !u.ad || typeof u.raf !== 'number') return;
            var oneri = dort(u.oneri);
            var raf = Math.max(0, Math.round(u.raf));
            var k = D.u[u.ad];
            var ilk = !k;
            if (!k) {
                k = D.u[u.ad] = ilkKayit({ pisenHam: u.pisenHam, oneri: oneri }, simdi, ayar, u.ad);
            } else {
                if (!k.ol) olayGecis(k, simdi);
                var fark = sayi(u.pisenHam) - sayi(k.ph);
                if (fark > 0) {
                    var kesin = ara !== null && ara <= TAHMIN_ESIK_MS;
                    var z = kesin ? simdi - Math.round(ara / 2) : simdi - 5 * DK;
                    // Raf, pişirme sayısından önce arttıysa açılmış "açıklanamayan" partiyi bu pişirmeyle birleştir
                    var emilen = 0;
                    k.p.forEach(function (x) {
                        if (!x.b || x.k <= 0 || simdi - x.z > 15 * DK || emilen >= fark) return;
                        var y = Math.min(x.k, fark - emilen);
                        x.k -= y; x.a -= y; emilen += y;
                        if (x.z < z) { z = x.z; kesin = !x.t; }
                    });
                    k.p = k.p.filter(function (x) { return x.a > 0; });
                    if (emilen) olayDus(k, 'r', emilen, function (o) { return simdi - o[0] <= 20 * DK; });
                    var once = k.p.reduce(function (t, x) { return t + x.k; }, 0);
                    partiAc(k, fark, z, !kesin, oneri, ayar, false, u.ad, once, false, simdi);
                }
                k.ph = Math.max(sayi(k.ph), sayi(u.pisenHam));
            }
            var top = k.p.reduce(function (t, x) { return t + x.k; }, 0);
            if (raf < top) {
                fifoDus(k, top - raf);
                // Günün ilk gözleminde düşen adet Asistan açılmadan önce satıldı (saati belirsiz)
                satisKaydi(k, top - raf, simdi, ilk);
            } else if (raf > top) {
                // İade, sayım düzeltmesi ya da pişirme sayısı henüz düşmedi: şimdiki dilime açıklanamayan parti
                var d = Math.max(0, Math.min(3, dilimNo(dakika(simdi))));
                k.p.push({ z: simdi, a: raf - top, k: raf - top, d: d, e: true, t: true, b: true, g: simdi });
                olayEkle(k, [simdi, 'r', raf - top]);
            }
            var sh = D.sh && D.sh[u.ad], hs = sayi(D.shSon);
            kesinlestir(k, D.pm && D.pm[u.ad], oneri, ayar, u.ad, sh, hs);
            budama(k, simdi);
            fazlaYenile(k, oneri, ayar, sh, hs);
        });
        D.son = simdi;
        return D;
    }

    /**
     * Satıştan Kaldırma'daki fırın çıkışları (sebep 199/403): atık sayısı ve kapanan hatırlatma.
     * Raf düşüşü zaten gözlemde FIFO ile düşüldü; burada yalnız kayıt.
     * cikislar: [{ id, ad, adet, zaman }]
     */
    function cikislar(defter, liste, simdi) {
        var D = defter && defter.gun === gun(simdi) && defter.u ? defter : yeniDefter(simdi);
        (liste || []).forEach(function (c) {
            if (!c || !c.id || !c.ad) return;
            var z = Number(c.zaman) || Date.parse(c.zaman) || 0;
            if (z && gun(z) !== D.gun) return;
            var k = D.u[c.ad];
            if (!k) return;
            if (!k.ck) k.ck = {};
            if (k.ck[c.id]) return;
            k.ck[c.id] = z || simdi;
            k.atik = sayi(k.atik) + sayi(c.adet);
            // Raf düşüşü satış diye yazılmıştı: çıkış saatine yakın satış satırlarından düş
            var zc = z || simdi;
            var n = sayi(c.adet);
            var kalan = olayDus(k, 's', n, function (o) { return !o[4] && o[3] >= zc - 2 * DK && o[0] <= zc + CIKIS_ESLE_MS; });
            // Raf henüz düşmediyse sonraki düşüş satış sayılmasın
            if (kalan > 0) k.cb = [zc, kalan + (k.cb ? k.cb[1] : 0)];
            if (n > 0) olayEkle(k, [zc, 'a', n]);
        });
        return D;
    }

    // ------------------------------------------------------------------
    // Plan: şu an ne yapılmalı
    // ------------------------------------------------------------------

    /**
     * Partinin atığa çıkma anı: ömür dolunca, ama partinin dilimi bitmeden asla
     * (yeni dilimin partisi rafa girmeden raf boşalmasın). Dilimde hiç satış
     * olmadıysa (ayar) tam dilim sonunda.
     */
    function bitis(x, satis, ayar, tb) {
        var b = x.z + ((ayar && ayar.omur) || OMUR_DK) * DK;
        if (x.d >= 0 && x.d <= 3) {
            var ds = tb + DILIM[x.d].son * 60 * DK;
            if (b < ds) b = ds;
            if (ayar && ayar.dilimSonu && !x.e && !x.b && sayi(satis[x.d]) === 0) b = ds;
        }
        return b;
    }

    /**
     * urunler: [{ ad, raf, donuk, oneri[4], pisen[4], satis[4], pisenHam }]
     * Dönen satır: { ad, raf, donuk, pisir, cikar, tur, seviye, sebep, dilim, koyma, partiler, yaklasan, sadeceOneri, ... }
     *   tur: hazirlik | dilim | ek | sinir | cikis (bir ürün tek satır; çıkış ve pişirme birleşir)
     */
    function plan(urunler, defter, ayarHam, simdi) {
        var ayar = temiz(ayarHam);
        var D = defter && defter.gun === gun(simdi) && defter.u ? defter : yeniDefter(simdi);
        var dk = dakika(simdi);
        var i = dilimNo(dk);
        var j = i + 1;
        var tb = gunBasi(simdi);
        var satirlar = [];
        (urunler || []).forEach(function (u) {
            if (!u || !u.ad) return;
            var oneri = dort(u.oneri);
            var satis = dort(u.satis);
            if (!oneri.some(function (x) { return x > 0; })) return;
            var raf = Math.max(0, Math.round(sayi(u.raf)));
            var donuk = Math.max(0, Math.round(sayi(u.donuk)));
            var k = D.u[u.ad];
            if (!k) {
                // Defterde yok (bildirim bugün hiç çalışmadı): panelden tahmin, raf kadarına indir
                k = ilkKayit({ pisenHam: u.pisenHam != null ? u.pisenHam : topla(u.pisen), oneri: oneri }, simdi, ayar, u.ad);
                kesinlestir(k, D.pm && D.pm[u.ad], oneri, ayar, u.ad, D.sh && D.sh[u.ad], sayi(D.shSon));
                var topK = k.p.reduce(function (t, x) { return t + x.k; }, 0);
                if (raf < topK) fifoDus(k, topK - raf);
            }
            var pr = program(u.ad);
            var s = { ad: u.ad, raf: raf, donuk: donuk, pisir: 0, cikar: 0, tur: '', seviye: '', sebep: '', dilim: -1,
                oneri: i >= 0 && i <= 3 ? oneri[i] : 0, program: pr, partiler: [], yaklasan: null, sadeceOneri: true,
                atanan: k.at.slice(), ekler: k.ek.slice(), atik: sayi(k.atik) };
            var parca = [];
            var tablodaki = [];   // atık tablosunda zaten görünen cümleler (kısa nedenden çıkar)

            // 1) Süresi dolan partiler
            var dolan = [];
            var yaklasan = null;
            siralaPartiler(k);
            k.p.forEach(function (x) {
                if (x.k <= 0) return;
                var b = bitis(x, satis, ayar, tb);
                if (b <= simdi) dolan.push({ z: x.z, adet: x.k, a: x.a, bitis: b, t: x.t, d: x.d, f: !!x.f, satissiz: b < x.z + ayar.omur * DK && sayi(satis[x.d]) === 0, dilimde: b > x.z + ayar.omur * DK });
                else if (!yaklasan || b < yaklasan.bitis) yaklasan = { z: x.z, adet: x.k, bitis: b };
            });
            s.partiler = k.p.filter(function (x) { return x.k > 0; }).map(function (x) {
                return { z: x.z, adet: x.k, ilk: x.a, bitis: bitis(x, satis, ayar, tb), ek: !!x.e, fazla: !!x.f, tahmini: !!x.t, kesin: !!x.m };
            });
            s.yaklasan = yaklasan;
            if (dolan.length) {
                s.cikar = dolan.reduce(function (t, x) { return t + x.adet; }, 0);
                // Aynı anda pişen parçalar tek parti: pişen, satılan, atık
                var gruplar = [];
                dolan.forEach(function (x) {
                    var g = null;
                    for (var n = 0; n < gruplar.length; n++) if (gruplar[n].z === x.z) g = gruplar[n];
                    if (!g) gruplar.push(g = { z: x.z, pisen: 0, kalan: 0, canli: 0, tahmini: true, fazla: false });
                    g.kalan += x.adet;
                    if (!x.t) g.tahmini = false;
                    if (x.f) g.fazla = true;
                });
                // Pişen: o saatteki bütün parçalar (satılıp biten ek kısmı da); ömrü sürenler satılmış sayılmaz
                gruplar.forEach(function (g) {
                    k.p.forEach(function (x) {
                        if (x.z !== g.z || x.b) return;
                        g.pisen += x.a;
                        if (x.k > 0 && bitis(x, satis, ayar, tb) > simdi) g.canli += x.k;
                    });
                });
                s.cikisPartileri = gruplar.map(function (g) {
                    return { z: g.z, pisen: g.pisen, satilan: Math.max(0, g.pisen - g.kalan - g.canli), kalan: g.kalan, tahmini: g.tahmini, fazla: g.fazla };
                });
                tablodaki.push(parca.length);
                parca.push(s.cikisPartileri.map(function (g) {
                    return (g.tahmini ? 'Saati okunmayan ' : saatEki(g.z) + ' pişen ') + g.pisen + ' adet: ' +
                        (g.satilan ? g.satilan + ' satıldı, ' : 'hiç satılmadı, ') + g.kalan + ' atık';
                }).join('; ') + '.');
                var sd = dolan.reduce(function (m, x) { return Math.max(m, x.d); }, -1);
                s.cikisNeden = dolan.every(function (x) { return x.satissiz; })
                    ? (dilimKisa(sd) ? dilimKisa(sd) + ' diliminde' : 'Dilimde') + ' hiç satış olmadı, dilim bitti.'
                    : omurYazi(ayar.omur) + ' doldu' + (dolan.some(function (x) { return x.dilimde; }) ? ', yeni dilim başladı.' : '.');
                parca.push(s.cikisNeden);
            }

            // Atığa çıkacaklar gidince rafta kalan: pişirme kararları buna bakar
            var taze = Math.max(0, raf - s.cikar);
            s.taze = taze;

            // Fazla pişirme: ek sınırını aşan, ömrü dolmamış ve rafta duran adet
            var fazlaRaf = 0, fd = -1;
            var fazlaPisen = [0, 0, 0, 0];
            k.p.forEach(function (x) {
                if (!x.f) return;
                fazlaPisen[x.d] += x.a;
                if (x.k <= 0 || bitis(x, satis, ayar, tb) <= simdi) return;
                fazlaRaf += x.k;
                if (x.d > fd) fd = x.d;
            });
            // Öneriye uyum gün toplamına bakar: önceki dilimde fazla pişen adet sonraki dilimin önerisinden düşer
            var kredi = [0, 0, 0, 0];
            var havuz = 0;
            for (var d0 = 0; d0 < 4; d0++) {
                kredi[d0] = Math.min(havuz, Math.max(0, oneri[d0] - k.at[d0]));
                havuz += fazlaPisen[d0] - kredi[d0];
            }
            s.kredi = kredi;
            var krediYazi = function (d) {
                return kredi[d] ? ', ' + kredi[d] + ' adedi önceki fazladan sayıldı' : '';
            };
            // Rafta duran taze ürün dilimin önerisine sayılır: önceki dilimden kalan (ek ve açıklanamayan
            // artış dahil) ürün ömrü sürdükçe yeni dilimin önerisini karşılar, ömrü dolunca "çıkar + pişir" gelir.
            // Dilimin kendi öneri payı k.at'ta, fazla pişen kredide sayılıyor: ikisi buraya girmez.
            var rafta = function (d, an) {
                var n = 0;
                k.p.forEach(function (x) {
                    if (x.k <= 0 || x.f || x.d > d || (x.d === d && !x.e)) return;
                    if (bitis(x, satis, ayar, tb) > an) n += x.k;
                });
                return Math.min(n, taze);
            };
            var raftaYazi = function (n) { return n ? ', rafta ' + n + ' taze' : ''; };

            // 2) Gelecek dilimin hazırlığı
            var hazir = hazirlikta(dk, j, ayar, u.ad) || (i === -1 && dk >= DILIM[0].bas * 60 - onceDk(u.ad, ayar));
            var jj = i === -1 ? 0 : j;
            if (hazir && jj <= 3) {
                // Dilim başında rafta duran her ürün sayılır (tam dilim başında atığa gidecek olan da): raf ürünle
                // doluyken yeni parti pişmez, önce atığa çıkılır sonra pişirilir. Yoksa fazla pişer, atık olur.
                var rj = rafta(jj, tb + DILIM[jj].bas * 60 * DK - 1);
                var gerek = Math.max(0, oneri[jj] - k.at[jj] - kredi[jj] - rj);
                if (gerek > 0) {
                    s.tur = 'hazirlik';
                    s.dilim = jj;
                    s.pisir = Math.min(gerek, donuk);
                    s.koyma = Math.max(0, DILIM[jj].bas * 60 - pr.coz - pr.dk - 3);
                    // Dilim içinde raf boşaldıysa koyma saati beklenmez: satış kaçıyor (08:00 öncesi raf zaten boş)
                    if (taze === 0 && i >= 0) s.koyma = Math.min(s.koyma, Math.floor(dk));
                    // Kritik alarm yalnız raf gerçekten boşken (atığa çıkacak ürün rafta duruyorsa satılabilir, çalmaz)
                    if (raf === 0 && i >= 0) s.sadeceOneri = false;
                    parca.push((s.pisir
                        ? dilimKisa(jj) + ' için ' + s.pisir + ' adet pişir (öneri ' + oneri[jj] + (k.at[jj] ? ', pişen ' + k.at[jj] : '') + krediYazi(jj) + raftaYazi(rj) + '). ' +
                            (dk >= s.koyma ? 'Hemen fırına koy' : dkYazi(s.koyma) + ' gibi fırına koy') +
                            (pr.p ? ' (' + pr.p + ', ' + (pr.coz ? pr.coz + ' dk çözdür, ' : '') + pr.dk + ' dk)' : '') + '.'
                        : dilimKisa(jj) + ' önerisi ' + oneri[jj] + (k.at[jj] ? ', pişen ' + k.at[jj] : '') + krediYazi(jj) + raftaYazi(rj) + '.'));
                    if (gerek > donuk) parca.push(donuk ? 'Donuk yetmiyor (' + donuk + ').' : 'Donukta ürün yok.');
                }
            }

            // 3) Şimdiki dilim: öneri eksiği ya da ek pişirme. Raftaki taze ürün öneriyi karşılıyorsa
            //    pişirme istenmez; o ürünün ömrü dolunca atığa çıkılır ve yerine pişirilir.
            if (!s.tur && i >= 0 && i <= 3 && !hazir) {
                var ri = rafta(i, simdi);
                var eksik = Math.max(0, oneri[i] - k.at[i] - kredi[i] - ri);
                if (eksik > 0) {
                    s.tur = 'dilim';
                    s.dilim = i;
                    s.pisir = Math.min(eksik, donuk);
                    s.sadeceOneri = raf > 0;
                    parca.push(s.pisir
                        ? dilimKisa(i) + ' için ' + s.pisir + ' adet pişir (öneri ' + oneri[i] + (k.at[i] ? ', pişen ' + k.at[i] : '') + krediYazi(i) + raftaYazi(ri) + ').'
                        : dilimKisa(i) + ' önerisi ' + oneri[i] + (k.at[i] ? ', pişen ' + k.at[i] : '') + krediYazi(i) + raftaYazi(ri) + '.');
                    if (eksik > donuk) parca.push(donuk ? 'Donuk yetmiyor (' + donuk + ').' : 'Donukta ürün yok.');
                } else if (oneri[i] > 0 && taze === 0 && dk < EK_SON_DK) {
                    // Öneri pişti, raf boş: bulunurluk için tek adet (ACİL PİŞİR). Rafta ürün varken ek istenmez.
                    var rafCumle = s.cikar ? 'Atıktan sonra raf boş kalır.' : 'Raf bitti.';
                    s.dilim = i;
                    if (donuk > 0) {
                        s.tur = 'ek';
                        s.sadeceOneri = raf > 0;
                        s.pisir = 1;
                        parca.push(rafCumle + ' ' + dilimKisa(i) + ' önerisi pişti (' + oneri[i] + '), raf boş kalmasın diye tek adet pişir.');
                    } else {
                        s.tur = 'sinir';
                        parca.push(s.cikar ? 'Atıktan sonra raf boş kalır, donuk da yok.' : 'Raf bitti, donuk da yok.');
                    }
                }
            }

            // 4) Fazla pişirme rafta: "ekleme yapma"; sonraki dilimlerde öneri yoksa satılmayan atık olur
            if (fazlaRaf > 0) {
                var sonraki = [];
                for (var n2 = Math.max(fd + 1, i); n2 <= 3; n2++) sonraki.push(n2);   // süren dilim de sayılır
                var oneriYok = sonraki.length > 0 && sonraki.every(function (x) { return !oneri[x]; });
                var fp = k.at[fd] + k.ek[fd];
                s.fazla = { dilim: fd, oneri: oneri[fd], pisen: fp, ustu: k.ek[fd], adet: fazlaPisen[fd], raf: fazlaRaf, sonraki: sonraki, oneriYok: oneriYok };
                s.fazlaCumle = dilimKisa(fd) + (oneri[fd] ? ' önerisi ' + oneri[fd] + ', ' + fp + ' adet pişti, ' + fazlaPisen[fd] + ' adedi gereksiz.'
                    : ' için öneri yoktu, ' + fp + ' adet pişti.');
                var kd = sonraki.filter(function (x) { return x > fd && kredi[x] > 0; });
                if (kd.length) s.fazlaCumle += ' ' + kd.map(function (x) { return dilimKisa(x) + ' önerisinin ' + kredi[x] + ' adedi'; }).join(', ') +
                    ' bu fazladan sayıldı, o dilimde de ekleme yapma.';
                s.fazlaSonuc = (oneriYok ? dilimListesi(sonraki) + (sonraki.length > 1 ? ' dilimlerinde' : ' diliminde') + ' öneri yok. '
                    : !sonraki.length ? 'Gün sonuna az kaldı. ' : '') + 'Satılmayan her adet atık olur, parası bize yansır.';
                if (!s.tur && !s.cikar) {
                    s.tur = 'fazla';
                    s.dilim = fd;
                    parca.push(s.fazlaCumle, 'Rafta ' + raf + ' var, ekleme yapma.', s.fazlaSonuc, 'Raf biterse tane tane pişir, toplu pişirme yapma.');
                } else parca.push('Rafta ' + fazlaRaf + ' fazla pişmiş ürün var, öneri dışında ekleme yapma.');
            }

            if (!s.tur && !s.cikar) return;
            if (s.cikar) {
                // Atık kartında: şimdiki (ya da hazırlığı süren) dilimin önerisi ve pişeni
                var yj = s.tur === 'hazirlik' || s.tur === 'dilim' ? s.dilim : Math.max(0, Math.min(3, i));
                var ry = rafta(yj, s.tur === 'hazirlik' ? tb + DILIM[yj].bas * 60 * DK - 1 : simdi);
                s.yeniDilim = { j: yj, oneri: oneri[yj], pisen: k.at[yj] + kredi[yj], rafta: ry };
                // Pişirme yoksa sonraki dilim için ne yapılacağı (pişirme varsa onun cümlesi söylüyor)
                if (!s.tur || s.tur === 'fazla') {
                    s.cikisSonra = oneri[yj] && k.at[yj] + kredi[yj] >= oneri[yj] ? dilimKisa(yj) + ' önerisi pişti, yeni pişirme gerekmez.'
                        : oneri[yj] && k.at[yj] + kredi[yj] + ry >= oneri[yj] ? dilimKisa(yj) + ' önerisini rafta kalan ' + ry + ' taze ürün karşılıyor, yeni pişirme gerekmez.'
                        : !oneri[yj] ? dilimKisa(yj) + ' için öneri yok, pişirme yapma.'
                        : dilimKisa(yj) + ' önerisi ' + oneri[yj] + ', pişen ' + k.at[yj] + krediYazi(yj) + '.';
                    parca.push(s.cikisSonra);
                }
            }
            if (!s.tur) s.tur = 'cikis';
            // Sıra: önce atık raftan çıkar, sonra yeni parti pişer (raf doluyken pişen fazla sayılır)
            if (s.cikar > 0 && s.pisir > 0) parca.push('Önce atığa çık, sonra pişir.');
            // Pişirilecek bir şey yok ama donuk bittiği için: satır kalır, bilinsin
            s.donukYok = (s.tur === 'hazirlik' || s.tur === 'dilim') && !s.pisir;
            // Acil: atıktan sonra raf boş kalıyor ve pişirme gerekiyor (çıkışla birlikteyse kart çıkış rengi, pişirme kırmızı)
            s.acil = taze === 0 && s.pisir > 0 && (s.tur === 'dilim' || s.tur === 'ek' || (s.tur === 'hazirlik' && i >= 0));
            s.seviye = s.cikar > 0 ? 'cikis'
                : s.acil ? 'danger'
                : s.tur === 'fazla' ? 'fazla'
                : s.tur === 'hazirlik' ? 'hazirlik'
                : s.tur === 'sinir' ? 'sinir'
                : s.tur === 'ek' ? 'ek' : 'oneri';
            s.sebep = parca.join(' ');
            s.sebepKisa = parca.filter(function (x, n) { return tablodaki.indexOf(n) < 0; }).join(' ');
            satirlar.push(s);
        });
        var SIRA = { danger: 0, cikis: 1, fazla: 2, ek: 2, oneri: 3, hazirlik: 4, sinir: 5 };
        satirlar.sort(function (a, b) {
            var sa = a.acil ? 0 : (SIRA[a.seviye] || 9), sb = b.acil ? 0 : (SIRA[b.seviye] || 9);
            return (sa - sb) || (a.raf - b.raf) || (b.pisir - a.pisir);
        });
        return satirlar;
    }

    /** Gün özeti: öneriye uyum, pişen, satılan, atık (simülatör ve fırın sayfası) */
    function ozet(urunler, defter) {
        var O = 0, P = 0, S = 0, A = 0, E = 0;
        (urunler || []).forEach(function (u) {
            O += topla(u.oneri); P += u.pisenHam != null ? sayi(u.pisenHam) : topla(u.pisen); S += topla(u.satis);
            var k = defter && defter.u && defter.u[u.ad];
            if (k) { A += sayi(k.atik); E += topla(k.ek); }
        });
        return { oneri: O, pisen: P, satis: S, atik: A, ek: E, uyum: O ? Math.min(100, Math.round(P / O * 1000) / 10) : 0 };
    }

    /**
     * "Pişirme ve Satış Saatleri" penceresi: ürünün bugünkü olayları, saat sırasıyla.
     * { bas: kaydın başladığı an, liste: [{ z, zSon, tur: pisir|satis|atik|raf, adet, dilim, ek, fazla, tahmini, kesin }], pm }
     */
    function olaylar(defter, ad) {
        var k = defter && defter.u && defter.u[ad];
        if (!k || !Array.isArray(k.ol)) return { bas: 0, liste: [], hareket: false, pm: false };
        // Ürün Hareketleri okunduysa satışlar oradan (rezervasyon saati); okunan andan sonrası raf düşüşünden
        var hs = sayi(defter.shSon);
        var liste = k.ol.filter(function (o) { return sayi(o[2]) > 0 && !(hs && o[1] === 's' && o[0] <= hs); }).map(function (o) {
            if (o[1] === 'p') return { z: o[0], tur: 'pisir', adet: o[2], dilim: o[3], ek: sayi(o[4]), fazla: sayi(o[5]), tahmini: !!o[6], kesin: !!o[7] };
            if (o[1] === 's') return { z: o[0], zSon: o[3] || o[0], tur: 'satis', adet: o[2], tahmini: !!o[4] };
            return { z: o[0], tur: o[1] === 'a' ? 'atik' : 'raf', adet: o[2] };
        });
        if (hs) {
            var sh = ((defter.sh && defter.sh[ad]) || []).slice().sort(function (a, b) { return a[0] - b[0]; });
            var g = null;
            // Satır, arasına pişirme ya da atık giren satışları birleştirmez
            var araOlay = liste.filter(function (o) { return o.tur !== 'satis'; }).map(function (o) { return o.z; });
            var arada = function (a, b) { return araOlay.some(function (z) { return z > a && z < b; }); };
            sh.forEach(function (x) {
                if (g && x[0] - g.zSon <= SATIS_BIRLESTIR_MS && x[0] - g.z <= SATIS_EN_UZUN_MS && !arada(g.zSon, x[0])) { g.adet += x[1]; g.zSon = x[0]; return; }
                liste.push(g = { z: x[0], zSon: x[0], tur: 'satis', adet: x[1], kesin: true });
            });
            liste.sort(function (a, b) { return a.z - b.z; });
        }
        // pm: pişirme saatleri Ürün Hareketleri'nden okunuyor (kesin olmayan satırın saati gösterilmez)
        return { bas: sayi(k.olBas), liste: liste, hareket: !!hs, pm: !!sayi(defter.pmSon) };
    }

    var FirinMotor = {
        DILIM: DILIM, OMUR_DK: OMUR_DK, VARSAYILAN: VARSAYILAN, SECENEK: SECENEK, PROGRAMLAR: PROGRAMLAR, omurYazi: omurYazi, saatEki: saatEki,
        temiz: temiz, program: program, gozlem: gozlem, cikislar: cikislar, plan: plan, ozet: ozet,
        yeniDefter: yeniDefter, gun: gun, dakika: dakika, dilimNo: dilimNo, saatYazi: saatYazi, dkYazi: dkYazi, bitis: bitis,
        dilimKisa: dilimKisa, olaylar: olaylar, hareketler: hareketler, saatBekliyor: saatBekliyor, HAREKET_SURUM: HAREKET_SURUM
    };
    kok.FirinMotor = FirinMotor;
    if (typeof module !== 'undefined' && module.exports) module.exports = FirinMotor;
})(typeof globalThis !== 'undefined' ? globalThis : this);
