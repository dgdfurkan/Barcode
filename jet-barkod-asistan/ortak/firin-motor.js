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
 *   4. Öneri tamamlandıktan sonra raf eşiğe inerse ek pişirme: dilim önerisinin
 *      en çok %20'si (ayar), tane tane. Her seferinde önümüzdeki 20 dakikada
 *      satılacak kadar. Fazlası gelecek dilimin öneri kadar pişirmesini atığa
 *      çevirir; o yüzden toptan değil.
 *   5. Kılavuz: dilim içinde hiç satışı olmayan ürün dilim sonunda atığa çıkılır
 *      (ayar, varsayılan açık). Ömrün dolmasını beklemez.
 *
 * DEFTER (gün başına; chrome.storage ya da simülatör belleği)
 *   { gun, son, u: { [ürün adı]: { ph, p: [parti], at[4], ek[4], ck{}, atik } } }
 *   parti: { z: pişirme anı ms, a: adet, k: kalan, d: dilim 0-3, e: ek mi, t: saat tahmini, b: açıklanamayan artış }
 *   ph: panelin bugün pişirildi dediği toplam (bütün dilimler, 04-08 dahil).
 *   Artış görülünce parti açılır; raf düşünce FIFO ile kalandan düşülür.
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
    function saatYazi(ms) { var d = new Date(Math.round(ms / DK) * DK); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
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

    function yeniDefter(simdi) { return { gun: gun(simdi), son: 0, u: {} }; }

    /** Pişirmeyi dilimlere dağıt: hazırlık penceresinde önce gelecek dilim, sonra şimdiki dilim, artanı ek */
    function partiAc(k, adet, z, t, oneri, ayar, b, ad) {
        var dk = dakika(z);
        var i = dilimNo(dk);
        var j = i + 1;
        var kalan = adet;
        var parcalar = [];
        var ver = function (d, a, ek) { if (a > 0) parcalar.push({ d: d, a: a, e: ek }); };
        var oneriyeSay = function (d) {
            if (d < 0 || d > 3 || kalan <= 0) return;
            var x = Math.min(kalan, Math.max(0, oneri[d] - k.at[d]));
            if (x > 0) { k.at[d] += x; kalan -= x; ver(d, x, false); }
        };
        if (i === -1 || hazirlikta(dk, j, ayar, ad)) oneriyeSay(j <= 3 ? j : 3);
        if (i >= 0 && i <= 3) oneriyeSay(i);
        if (kalan > 0) {
            // Öneriden fazlası: şimdiki dilimin eki (08:00 öncesiyse sabah diliminin)
            var d = i >= 0 && i <= 3 ? i : (i === 4 ? 3 : 0);
            k.ek[d] += kalan;
            ver(d, kalan, true);
            kalan = 0;
        }
        parcalar.forEach(function (x) { k.p.push({ z: z, a: x.a, k: x.a, d: x.d, e: x.e, t: !!t, b: !!b }); });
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
            k.p.push({ z: Math.min(simdi, tb + (DILIM[d].bas * 60 - 10) * DK), a: x, k: x, d: d, e: false, t: true });
        }
        if (C > 0) {
            var e = Math.max(0, Math.min(3, i));
            k.ek[e] += C;
            k.p.push({ z: Math.max(tb + DILIM[e].bas * 60 * DK, simdi - 30 * DK), a: C, k: C, d: e, e: true, t: true });
        }
        return k;
    }

    function siralaPartiler(k) { k.p.sort(function (a, b) { return a.z - b.z; }); }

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
        k.p = k.p.filter(function (x) { return x.k > 0 || simdi - x.z < 360 * DK; });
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
            if (!k) {
                k = D.u[u.ad] = ilkKayit({ pisenHam: u.pisenHam, oneri: oneri }, simdi, ayar, u.ad);
            } else {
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
                    partiAc(k, fark, z, !kesin, oneri, ayar, false, u.ad);
                }
                k.ph = Math.max(sayi(k.ph), sayi(u.pisenHam));
            }
            var top = k.p.reduce(function (t, x) { return t + x.k; }, 0);
            if (raf < top) fifoDus(k, top - raf);
            else if (raf > top) {
                // İade, sayım düzeltmesi ya da pişirme sayısı henüz düşmedi: şimdiki dilime açıklanamayan parti
                var d = Math.max(0, Math.min(3, dilimNo(dakika(simdi))));
                k.p.push({ z: simdi, a: raf - top, k: raf - top, d: d, e: true, t: true, b: true });
            }
            budama(k, simdi);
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
                if (b <= simdi) dolan.push({ z: x.z, adet: x.k, a: x.a, bitis: b, t: x.t, satissiz: b < x.z + ayar.omur * DK && sayi(satis[x.d]) === 0, dilimde: b > x.z + ayar.omur * DK });
                else if (!yaklasan || b < yaklasan.bitis) yaklasan = { z: x.z, adet: x.k, bitis: b };
            });
            s.partiler = k.p.filter(function (x) { return x.k > 0; }).map(function (x) {
                return { z: x.z, adet: x.k, ilk: x.a, bitis: bitis(x, satis, ayar, tb), ek: !!x.e, tahmini: !!x.t };
            });
            s.yaklasan = yaklasan;
            if (dolan.length) {
                s.cikar = dolan.reduce(function (t, x) { return t + x.adet; }, 0);
                // Aynı anda pişen parçalar tek parti: pişen, satılan, atık
                var gruplar = [];
                dolan.forEach(function (x) {
                    var g = null;
                    for (var n = 0; n < gruplar.length; n++) if (gruplar[n].z === x.z) g = gruplar[n];
                    if (!g) gruplar.push(g = { z: x.z, pisen: 0, kalan: 0, tahmini: true });
                    g.pisen += x.a; g.kalan += x.adet;
                    if (!x.t) g.tahmini = false;
                });
                s.cikisPartileri = gruplar.map(function (g) {
                    return { z: g.z, pisen: g.pisen, satilan: Math.max(0, g.pisen - g.kalan), kalan: g.kalan, tahmini: g.tahmini };
                });
                tablodaki.push(parca.length);
                parca.push(s.cikisPartileri.map(function (g) {
                    return (g.tahmini ? '~' : '') + saatEki(g.z) + ' pişen ' + g.pisen + ' adet: ' +
                        (g.satilan ? g.satilan + ' satıldı, ' : 'hiç satılmadı, ') + g.kalan + ' atık';
                }).join('; ') + '.');
                s.cikisNeden = dolan.every(function (x) { return x.satissiz; }) ? 'Dilimde hiç satış olmadı, dilim bitti.'
                    : omurYazi(ayar.omur) + ' doldu' + (dolan.some(function (x) { return x.dilimde; }) ? ', yeni dilim başladı.' : '.');
                parca.push(s.cikisNeden);
            }

            // 2) Gelecek dilimin hazırlığı
            var hazir = hazirlikta(dk, j, ayar, u.ad) || (i === -1 && dk >= DILIM[0].bas * 60 - onceDk(u.ad, ayar));
            var jj = i === -1 ? 0 : j;
            if (hazir && jj <= 3) {
                var gerek = Math.max(0, oneri[jj] - k.at[jj]);
                if (gerek > 0) {
                    s.tur = 'hazirlik';
                    s.dilim = jj;
                    s.pisir = Math.min(gerek, donuk);
                    s.koyma = Math.max(0, DILIM[jj].bas * 60 - pr.coz - pr.dk - 3);
                    // Dilim içinde raf boşaldıysa koyma saati beklenmez: satış kaçıyor (08:00 öncesi raf zaten boş)
                    if (raf === 0 && i >= 0) { s.koyma = Math.min(s.koyma, Math.floor(dk)); s.sadeceOneri = false; }
                    parca.push(dkYazi(DILIM[jj].bas * 60) + ' dilimi: öneri ' + oneri[jj] + (k.at[jj] ? ', pişen ' + k.at[jj] : '') + '. ' +
                        (dk >= s.koyma ? 'Hemen fırına koy' : dkYazi(s.koyma) + ' gibi fırına koy') +
                        (pr.p ? ' (' + pr.p + ', ' + (pr.coz ? pr.coz + ' dk çözdür, ' : '') + pr.dk + ' dk)' : '') + '.');
                    if (gerek > donuk) parca.push('Donuk yetmiyor (' + donuk + ').');
                }
            }

            // 3) Şimdiki dilim: öneri eksiği ya da ek pişirme
            if (!s.tur && i >= 0 && i <= 3 && !hazir) {
                var eksik = Math.max(0, oneri[i] - k.at[i]);
                if (eksik > 0) {
                    s.tur = 'dilim';
                    s.dilim = i;
                    s.pisir = Math.min(eksik, donuk);
                    s.sadeceOneri = raf > 0;
                    parca.push('Dilim önerisi ' + oneri[i] + ', pişen ' + k.at[i] + '.');
                    if (eksik > donuk) parca.push('Donuk yetmiyor (' + donuk + ').');
                } else if (oneri[i] > 0 && raf <= ayar.esik && dk < EK_SON_DK) {
                    var sinir = Math.ceil(oneri[i] * ayar.tolerans / 100);
                    var hak = Math.max(0, sinir - k.ek[i]);
                    if (hak > 0 && donuk > 0) {
                        var gecen = Math.max(30, dk - DILIM[i].bas * 60);
                        var hiz = satis[i] > 0 ? satis[i] / gecen : oneri[i] / 240;
                        var bekl = Math.ceil(hiz * ayar.ileri);
                        s.tur = 'ek';
                        s.dilim = i;
                        s.pisir = Math.max(1, Math.min(hak, donuk, bekl - raf));
                        s.sadeceOneri = raf > 0;
                        parca.push((raf ? 'Rafta ' + raf + ' kaldı.' : 'Raf bitti.') + ' Ek pişirme ' + k.ek[i] + '/' + sinir +
                            ', önümüzdeki ' + ayar.ileri + ' dk için.');
                    } else if (raf === 0) {
                        s.tur = 'sinir';
                        s.dilim = i;
                        parca.push(donuk ? 'Raf bitti. Ek pişirme sınırı doldu (' + k.ek[i] + '/' + sinir + ').' : 'Raf bitti, donuk da yok.');
                    }
                }
            }

            if (!s.tur && !s.cikar) return;
            if (s.cikar) {
                // Atık kartında: şimdiki (ya da hazırlığı süren) dilimin önerisi ve pişeni
                var yj = s.tur === 'hazirlik' || s.tur === 'dilim' ? s.dilim : Math.max(0, Math.min(3, i));
                s.yeniDilim = { j: yj, oneri: oneri[yj], pisen: k.at[yj] };
                if (!s.tur) tablodaki.push(parca.length);
                if (!s.tur) parca.push(dkYazi(DILIM[yj].bas * 60) + ' dilimi: ' + (oneri[yj] ? 'öneri ' + oneri[yj] + ', pişen ' + k.at[yj] +
                    (k.at[yj] >= oneri[yj] ? ', yeni pişirme gerekmez.' : '.') : 'öneri yok.'));
            }
            if (!s.tur) s.tur = 'cikis';
            // Pişirilecek bir şey yok ama donuk bittiği için: satır kalır, bilinsin
            s.donukYok = (s.tur === 'hazirlik' || s.tur === 'dilim') && !s.pisir;
            s.seviye = raf === 0 && s.pisir > 0 && (s.tur === 'dilim' || s.tur === 'ek' || (s.tur === 'hazirlik' && i >= 0)) ? 'danger'
                : s.cikar > 0 ? 'cikis'
                : s.tur === 'hazirlik' ? 'hazirlik'
                : s.tur === 'sinir' ? 'sinir'
                : s.tur === 'ek' ? 'ek' : 'oneri';
            s.sebep = parca.join(' ');
            s.sebepKisa = parca.filter(function (x, n) { return tablodaki.indexOf(n) < 0; }).join(' ');
            satirlar.push(s);
        });
        var SIRA = { danger: 0, cikis: 1, ek: 2, oneri: 3, hazirlik: 4, sinir: 5 };
        satirlar.sort(function (a, b) {
            return ((SIRA[a.seviye] || 9) - (SIRA[b.seviye] || 9)) || (a.raf - b.raf) || (b.pisir - a.pisir);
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

    var FirinMotor = {
        DILIM: DILIM, OMUR_DK: OMUR_DK, VARSAYILAN: VARSAYILAN, SECENEK: SECENEK, PROGRAMLAR: PROGRAMLAR, omurYazi: omurYazi, saatEki: saatEki,
        temiz: temiz, program: program, gozlem: gozlem, cikislar: cikislar, plan: plan, ozet: ozet,
        yeniDefter: yeniDefter, gun: gun, dakika: dakika, dilimNo: dilimNo, saatYazi: saatYazi, dkYazi: dkYazi, bitis: bitis
    };
    kok.FirinMotor = FirinMotor;
    if (typeof module !== 'undefined' && module.exports) module.exports = FirinMotor;
})(typeof globalThis !== 'undefined' ? globalThis : this);
