/**
 * Getir sipariş satırını Jet Barkod kataloğundaki ürünle eşleştirir.
 * ============================================================================
 *
 * Sipariş detayında ürün kimliği gelmiyor; yalnız ad ve görsel adresi var.
 * Eskiden önce görsele bakılıyor, görsel tutarsa ad hiç sorulmuyordu. Getir
 * aynı görseli birden çok boyuta veriyor (Limon 500 g ile 1 kg aynı fotoğraf)
 * ve zaman zaman görselleri ürünler arasında değiştiriyor (Erikli 5 L'nin
 * eski fotoğrafı 1,5 L'ye geçiyor). Görsel tek başına karar verince yanlış
 * boyutun barkodu çıkıyordu.
 *
 * Sıra artık şöyle:
 *   1. Ürün kimliği biliniyorsa (sipariş satırına yazılmış ya da raf
 *      etiketinden bulunmuş) yalnız o. Kesin.
 *   2. Görsel ve ad aynı ürünü gösteriyorsa o. Kesin.
 *   3. Ad birebir tutuyorsa ad kazanır; görsel başka ürünü gösterse bile.
 *      Getir adı değiştirmiyor, fotoğrafı değiştiriyor.
 *   4. Sipariş adı kısa gelir ("Erikli Doğal Kaynak Suyu", katalogda
 *      "Erikli Doğal Kaynak Suyu (5 L)"). Ad parantezsizse katalog adının
 *      parantezsiz hâliyle de bakılır; görsel de aynı ürünü gösteriyorsa ya
 *      da o kısa adla tek ürün varsa o gösterilir, kesin sayılmaz.
 *   5. Yalnız görsel tutuyorsa ad benzerliğine ve ölçüye bakılır. "5 L"
 *      isteyen satıra "1,5 L" ürünü verilmez; kararsız kalırsa satır
 *      bulunamadı sayılır, raf etiketinden aranır.
 *
 * Tarayıcıda `window.JBUrunEslestir`, Node'da `globalThis.JBUrunEslestir`
 * (simülasyon betiği aynı kodu çalıştırıyor).
 * ============================================================================
 */
(function (global) {
    'use strict';

    var HARF = { 'ı': 'i', 'ğ': 'g', 'ü': 'u', 'ş': 's', 'ö': 'o', 'ç': 'c' };

    /** Türkçe harfleri sadeleştirip yalnız harf ve rakam bırakır ("1,5 L" → "15 l"). */
    function sade(metin) {
        return String(metin == null ? '' : metin)
            .toLocaleLowerCase('tr')
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .replace(/[ığüşöçâîû]/g, function (m) { return HARF[m] || m; })
            .replace(/(\d)[.,](\d)/g, '$1$2')
            .replace(/[^a-z0-9]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    var UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

    /**
     * Görselin kimliği: dosya adı, uzantısız, dil ve zaman eki atılmış.
     * cdn-image.getir.com/market/product/<uuid>.jpg → <uuid>
     * cdn.getir.com/product/<id>_tr_1660318703421.jpeg → <id>
     */
    function gorselAnahtari(adres) {
        if (!adres) return '';
        var s = String(adres).trim().toLowerCase().split('#')[0].split('?')[0];
        var dosya = s.split('/').pop() || '';
        dosya = dosya.replace(/\.(jpe?g|png|gif|webp|avif)$/i, '').replace(/_[a-z]{2}_\d+$/i, '');
        return dosya;
    }

    function gorselUuid(adres) {
        var m = UUID.exec(String(adres || '').toLowerCase());
        return m ? m[0] : '';
    }

    /** Addaki sayılar, sıralı ("Su (6 x 1,5 L)" → ["1.5", "6"]). Ölçü karşılaştırması için. */
    function olcuSayilari(ad) {
        var s = String(ad || '').replace(/(\d)[.,](\d)/g, '$1.$2');
        var l = s.match(/\d+(?:\.\d+)?/g) || [];
        return l.map(function (x) { return String(parseFloat(x)); }).sort();
    }

    /**
     * Satır adının (a) ölçüsü katalog adıyla (b) çelişiyor mu (5 L ↔ 1,5 L, 500 g ↔ 1 kg).
     * Tam ad (parantezli) birebir aynı sayıları ister. Sipariş adı kısa gelir
     * ("İçim %18 Yağlı Yemeklik Krema", katalogda "... (200 ml)"): parantezsiz
     * adın sayıları katalog adında da varsa çelişki yok.
     */
    function olcuCakisir(a, b) {
        var x = olcuSayilari(a);
        var y = olcuSayilari(b);
        if (!x.length || !y.length) return false;
        if (/\(/.test(String(a))) return x.join(',') !== y.join(',');
        var kalan = y.slice();
        for (var i = 0; i < x.length; i++) {
            var k = kalan.indexOf(x[i]);
            if (k === -1) return true;
            kalan.splice(k, 1);
        }
        return false;
    }

    /** Parantezli ölçü atılmış ad: "Erikli Doğal Kaynak Suyu (5 L)" → "erikli dogal kaynak suyu". */
    function kisaAd(ad) {
        return sade(String(ad || '').replace(/\([^()]*\)/g, ' '));
    }

    var BIRIM = /^(g|gr|kg|l|lt|ml|cl|cm|mm|m|mt|x|adet|ad|li|lu|lik|luk|paket|pk|demet)$/;

    function kelimeler(ad) {
        var g = {};
        sade(ad).split(' ').forEach(function (t) {
            if (t && !/^\d+$/.test(t) && !BIRIM.test(t)) g[t] = true;
        });
        return Object.keys(g);
    }

    /** Kelime kümesi benzerliği (0-1). Sayılar ve birimler dışarıda. */
    function benzerlik(a, b) {
        var x = kelimeler(a);
        var y = kelimeler(b);
        if (!x.length || !y.length) return 0;
        var yk = {};
        y.forEach(function (t) { yk[t] = true; });
        var ortak = 0;
        x.forEach(function (t) { if (yk[t]) ortak++; });
        return ortak / (x.length + y.length - ortak);
    }

    /**
     * Ürün bu görselin sahibi mi: eski görsellerin dosya adında ürünün kimliği
     * var (nar_<kimlik>.png). Aynı görsel başka boyuta da verildiyse sahibi
     * listenin başına geçer; yalnız görselle karar verilirken o seçilir.
     */
    function gorselinSahibi(urun) {
        if (!urun || urun.id == null || !urun.image) return false;
        var ids = String(urun.image).toLowerCase().split('?')[0].split('/').pop().match(/[a-f0-9]{24}/g);
        return !!ids && ids.indexOf(String(urun.id).toLowerCase()) !== -1;
    }

    function ekle(harita, anahtar, urun, basa) {
        if (!anahtar) return;
        var l = harita.get(anahtar);
        if (l) { if (l.indexOf(urun) === -1) { if (basa) l.unshift(urun); else l.push(urun); } }
        else harita.set(anahtar, [urun]);
    }

    var dizinler = typeof WeakMap === 'function' ? new WeakMap() : null;

    /** Katalog dizini; aynı liste için bir kez kurulur. */
    function dizin(liste) {
        if (!Array.isArray(liste)) liste = [];
        var hazir = dizinler && dizinler.get(liste);
        if (hazir) return hazir;
        var d = { byId: new Map(), byGorsel: new Map(), byUuid: new Map(), byAd: new Map(), byKisa: new Map(), boyut: liste.length };
        for (var i = 0; i < liste.length; i++) {
            var p = liste[i];
            if (!p) continue;
            if (p.id != null && !d.byId.has(String(p.id).toLowerCase())) d.byId.set(String(p.id).toLowerCase(), p);
            if (p.image) {
                var sahip = gorselinSahibi(p);
                ekle(d.byGorsel, gorselAnahtari(p.image), p, sahip);
                ekle(d.byUuid, gorselUuid(p.image), p, sahip);
            }
            if (p.name) {
                ekle(d.byAd, sade(p.name), p);
                ekle(d.byKisa, kisaAd(p.name), p);
            }
        }
        gecmisiEkle(d);
        if (dizinler) dizinler.set(liste, d);
        return d;
    }

    /*
     * Katalogdan düşmüş eski görseller (veri/gorsel-gecmisi.js). Katalog raf
     * etiketinden yenilenince bazı ürünlerin görseli değişti, siparişler eski
     * görselle gelmeye devam ediyor (Erikli 5 L). Eski anahtar, katalogdaki
     * aynı ürüne bağlanır; bugünkü katalogda duran anahtara dokunulmaz.
     */
    function gecmisiEkle(d) {
        var g = global.JB_GORSEL_GECMISI;
        if (!g || typeof g !== 'object') return;
        Object.keys(g).forEach(function (k) {
            if (d.byGorsel.has(k)) return;
            var ids = Array.isArray(g[k]) ? g[k] : [g[k]];
            var sahipler = k.match(/[a-f0-9]{24}/g) || [];
            var u = gorselUuid(k);
            var uYeni = u && !d.byUuid.has(u);
            ids.forEach(function (id) {
                var p = d.byId.get(String(id).toLowerCase());
                if (!p) return;
                var sahip = sahipler.indexOf(String(id).toLowerCase()) !== -1;
                ekle(d.byGorsel, k, p, sahip);
                if (uYeni) ekle(d.byUuid, u, p, sahip);
            });
        });
    }

    function gorselAdaylari(d, adres) {
        if (!adres) return [];
        var l = d.byGorsel.get(gorselAnahtari(adres));
        if (l && l.length) return l;
        var u = gorselUuid(adres);
        return (u && d.byUuid.get(u)) || [];
    }

    // Yalnız görselle gelen adayın kabul eşiği. Simülasyonla seçildi
    // (araclar/eslestirme-simulasyonu.js): altında yanlış eşleşme artıyor.
    var GORSEL_ESIK = 0.5;

    /**
     * @param {{ad?: string, gorsel?: string, urunId?: string}} satir
     * @param {object} d  dizin(liste)
     * @returns {{urun: object|null, yol: string, kesin: boolean, cakisma: boolean}}
     *   yol: kimlik | ikisi | ad | kisa | gorsel | yok
     */
    function eslestir(satir, d) {
        satir = satir || {};
        var id = String(satir.urunId || '').toLowerCase();
        if (/^[a-f0-9]{24}$/.test(id) && d.byId.has(id)) {
            return { urun: d.byId.get(id), yol: 'kimlik', kesin: true, cakisma: false };
        }

        var G = gorselAdaylari(d, satir.gorsel);
        var A = satir.ad ? (d.byAd.get(sade(satir.ad)) || []) : [];

        if (A.length && G.length) {
            for (var i = 0; i < A.length; i++) {
                if (G.indexOf(A[i]) !== -1) return { urun: A[i], yol: 'ikisi', kesin: true, cakisma: false };
            }
        }
        if (A.length) {
            // Ad kazanır: Getir fotoğrafı değiştiriyor, adı değil. Görsel başka
            // ürünü gösteriyorsa ya da katalogda aynı adla iki kayıt varsa
            // ad gösterilir ama kesin sayılmaz; raf etiketi kimliği doğrular.
            var temiz = A.length === 1 && !G.length;
            return { urun: A[0], yol: 'ad', kesin: temiz, cakisma: !temiz };
        }
        // Kısa sipariş adı: katalog adının parantezsiz hâli. Aynı görsel başka
        // boyuta da verilebildiği için kesin değil; raf etiketi ya da franchise
        // sipariş detayı kimliği doğrular.
        var K = (satir.ad && !/\(/.test(String(satir.ad)) && d.byKisa) ? (d.byKisa.get(kisaAd(satir.ad)) || []) : [];
        if (K.length) {
            var KG = G.length ? K.filter(function (p) { return G.indexOf(p) !== -1; }) : [];
            if (KG.length) {
                var sahibi = KG.filter(gorselinSahibi)[0];
                // gorselde: kısa ad ve görsel aynı ürünü gösteriyor (yalnız adla bulunan değil)
                return { urun: sahibi || KG[0], yol: 'kisa', kesin: false, cakisma: KG.length > 1 && !sahibi, gorselde: true };
            }
            if (K.length === 1 && !G.length) return { urun: K[0], yol: 'kisa', kesin: false, cakisma: false };
        }
        if (G.length) {
            if (!satir.ad) {
                // Ad yoksa görselden başka dayanak yok: tek aday ya da görselin sahibi
                if (G.length === 1 || gorselinSahibi(G[0])) return { urun: G[0], yol: 'gorsel', kesin: false, cakisma: G.length > 1 };
                return { urun: null, yol: 'yok', kesin: false, cakisma: true };
            }
            var en = null;
            var enPuan = -1;
            for (var j = 0; j < G.length; j++) {
                if (olcuCakisir(satir.ad, G[j].name)) continue;
                var puan = benzerlik(satir.ad, G[j].name);
                if (puan > enPuan) { en = G[j]; enPuan = puan; }
            }
            if (en && enPuan >= GORSEL_ESIK) return { urun: en, yol: 'gorsel', kesin: false, cakisma: false };
            return { urun: null, yol: 'yok', kesin: false, cakisma: true };
        }
        return { urun: null, yol: 'yok', kesin: false, cakisma: false };
    }

    /**
     * Satır kesin bağlanamadıysa olabilecek katalog ürünleri, en olasıdan
     * başlayarak: ad ve görseli birlikte tutan, adı tutan, yalnız görseli tutan
     * (ölçüsü çelişmeyen, adı benzeyen). Otomatik Terminal bunları sırayla dener;
     * terminal siparişte olmayan barkodu kendisi geri çevirir.
     */
    function adaylar(satir, d) {
        if (!satir || !d) return [];
        var G = gorselAdaylari(d, satir.gorsel);
        var ad = satir.ad ? (d.byAd.get(sade(satir.ad)) || []) : [];
        var kisa = satir.ad && !/\(/.test(String(satir.ad)) ? (d.byKisa.get(kisaAd(satir.ad)) || []) : [];
        var adli = ad.concat(kisa);
        var l = adli.filter(function (p) { return G.indexOf(p) !== -1; }).concat(adli, G.filter(function (p) {
            return !satir.ad || (!olcuCakisir(satir.ad, p.name) && benzerlik(satir.ad, p.name) >= GORSEL_ESIK);
        }));
        return l.filter(function (p, i) { return l.indexOf(p) === i; });
    }

    /** Raf etiketi aramasının ve önbelleğin anahtarı: görsel + ad. */
    function satirAnahtari(satir) {
        return gorselAnahtari(satir && satir.gorsel) + '|' + sade(satir && satir.ad);
    }

    global.JBUrunEslestir = {
        sade: sade,
        gorselAnahtari: gorselAnahtari,
        olcuCakisir: olcuCakisir,
        kisaAd: kisaAd,
        benzerlik: benzerlik,
        dizin: dizin,
        eslestir: eslestir,
        adaylar: adaylar,
        satirAnahtari: satirAnahtari,
        _esik: function (v) { if (typeof v === 'number') GORSEL_ESIK = v; return GORSEL_ESIK; }
    };
})(typeof window !== 'undefined' ? window : globalThis);
