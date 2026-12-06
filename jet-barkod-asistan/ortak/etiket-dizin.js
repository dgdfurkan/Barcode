/**
 * Hızlı Bul etiketleri: eşleştirme çekirdeği (site ile Asistan ortak)
 * ============================================================================
 *
 * Etiket (Su, Fırın, Dondurma, Donuk...) artık kelimeyle değil ÜRÜNLE
 * tanımlanıyor: kullanıcı ürün seçer, Getir alt kategorisi seçer, istemediğini
 * çıkarır. Kimlik kalıcı; ürünün adı ya da görseli değişse de etiket bozulmaz.
 *
 * Depo panelinin siparişinde ürün kimliği yok, yalnız ad ve görsel var. Bu
 * yüzden site her etiket için bir DİZİN kurar: etiketteki ürünlerin görsel
 * anahtarları (Getir'in bugünkü görseli + katalogdan düşmüş eski görseller)
 * ve kısa adları. Asistan sipariş satırını bu dizinle etikete bağlar; Getir'e
 * hiçbir ek istek gitmez.
 *
 * YANLIŞ BOYAMA YOK
 * Bir anahtar (görsel ya da ad) depoda birden çok üründe olabilir: Erikli 5 L
 * ile 1,5 L aynı görseli ve aynı kısa adı taşıyor. Anahtar bir etikete ancak
 * onu taşıyan BÜTÜN depo ürünleri o etiketteyse girer. Biri etiketteyken öteki
 * değilse anahtar o etiket için kullanılmaz; o satıra diğer anahtar karar verir,
 * o da çakışıyorsa satır boyanmaz. Yanlış renk, eksik renkten kötü.
 *
 * Kullanım
 *   Site:    JBEtiketDizin.kur(tanim, depoUrunleri, gorselGecmisi) → dizin
 *   Asistan: JBEtiketDizin.hazirla(dizin) bir kez, sonra
 *            JBEtiketDizin.etiketleri(hazir, ad, gorselAdresi) → [etiket]
 * ============================================================================
 */
(function (g) {
    'use strict';

    var HARF = { 'ı': 'i', 'ğ': 'g', 'ü': 'u', 'ş': 's', 'ö': 'o', 'ç': 'c' };

    /** js/getir-urun-eslestir.js ile aynı: Türkçe harf sade, yalnız harf ve rakam */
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

    /** Parantezli ölçü atılmış ad: "Erikli Doğal Kaynak Suyu (5 L)" → "erikli dogal kaynak suyu" */
    function kisaAd(ad) {
        return sade(String(ad || '').replace(/\([^()]*\)/g, ' '));
    }

    /** Görselin kimliği: dosya adı, uzantısız, dil ve zaman eki atılmış (eşleştiriciyle aynı) */
    function gorselAnahtari(adres) {
        if (!adres) return '';
        var s = String(adres).trim().toLowerCase().split('#')[0].split('?')[0];
        var dosya = s.split('/').pop() || '';
        return dosya.replace(/\.(jpe?g|png|gif|webp|avif)$/i, '').replace(/_[a-z]{2}_\d+$/i, '');
    }

    var KIMLIK = /^[a-f0-9]{24}$/;

    /** Etiketin ürün kümesi: seçilen ürünler + seçilen alt kategoriler − çıkarılanlar */
    /** Tanımdaki ürün: kimlik dizesi ya da { id, ad } */
    function kimlikOf(x) {
        var id = String(x && typeof x === 'object' ? x.id : x || '').toLowerCase();
        return KIMLIK.test(id) ? id : '';
    }

    function uyeler(e, altDizini) {
        var s = new Set();
        (Array.isArray(e.urunler) ? e.urunler : []).forEach(function (x) { var id = kimlikOf(x); if (id) s.add(id); });
        (Array.isArray(e.alt) ? e.alt : []).forEach(function (a) {
            (altDizini[a && a.id] || []).forEach(function (id) { s.add(id); });
        });
        (Array.isArray(e.haric) ? e.haric : []).forEach(function (x) { var id = kimlikOf(x); if (id) s.delete(id); });
        return s;
    }

    /**
     * @param {{etiketler: Array}} tanim  hesaptaki tanım (hbEtiketler)
     * @param {Array<{id, ad, kisa, g, alt}>} urunler  depodaki ürünler (Getir Mevcut stok)
     *        g: görsel anahtarları dizisi, alt: asıl alt kategori kimliği
     * @param {Object} gecmis  eski görsel anahtarı → ürün kimliği ya da kimlik dizisi
     * @returns {{etiketler: Array<{id, ad, renk, sira, urun, g: string[], a: string[], belirsiz: number}>}}
     */
    function kur(tanim, urunler, gecmis) {
        var etiketler = (tanim && Array.isArray(tanim.etiketler) ? tanim.etiketler : []).filter(function (e) {
            return e && e.id && e.acik !== false;
        });
        urunler = Array.isArray(urunler) ? urunler : [];
        var depoda = new Set();
        var altDizini = {};
        urunler.forEach(function (u) {
            if (!u || !KIMLIK.test(u.id)) return;
            depoda.add(u.id);
            if (u.alt) (altDizini[u.alt] = altDizini[u.alt] || []).push(u.id);
        });

        // Anahtar → o anahtarı taşıyan depo ürünleri
        var gHar = new Map();
        var aHar = new Map();
        function ekle(h, k, id) {
            if (!k) return;
            var s = h.get(k);
            if (!s) { s = new Set(); h.set(k, s); }
            s.add(id);
        }
        urunler.forEach(function (u) {
            if (!u || !KIMLIK.test(u.id)) return;
            (Array.isArray(u.g) ? u.g : []).forEach(function (k) { ekle(gHar, k, u.id); });
            ekle(aHar, kisaAd(u.ad), u.id);
            if (u.kisa) ekle(aHar, kisaAd(u.kisa), u.id);
        });
        // Katalogdan düşmüş eski görseller: siparişler hâlâ onlarla gelebiliyor
        if (gecmis && typeof gecmis === 'object') {
            Object.keys(gecmis).forEach(function (k) {
                var ids = Array.isArray(gecmis[k]) ? gecmis[k] : [gecmis[k]];
                ids.forEach(function (id) {
                    id = String(id || '').toLowerCase();
                    if (depoda.has(id)) ekle(gHar, k, id);
                });
            });
        }

        return {
            etiketler: etiketler.map(function (e, sira) {
                var uye = uyeler(e, altDizini);
                var belirsiz = 0;
                function sec(h) {
                    var l = [];
                    h.forEach(function (ids, k) {
                        var icinde = 0;
                        ids.forEach(function (id) { if (uye.has(id)) icinde++; });
                        if (!icinde) return;
                        if (icinde === ids.size) l.push(k);
                        else belirsiz++;
                    });
                    return l.sort();
                }
                var depodaki = 0;
                uye.forEach(function (id) { if (depoda.has(id)) depodaki++; });
                return {
                    id: String(e.id), ad: String(e.ad || 'Etiket').slice(0, 40), renk: renk(e.renk), sira: sira,
                    urun: depodaki, g: sec(gHar), a: sec(aHar), belirsiz: belirsiz
                };
            })
        };
    }

    function renk(r) {
        return /^#[0-9a-f]{6}$/i.test(String(r || '')) ? String(r).toLowerCase() : '#135bec';
    }

    /** Asistan tarafı: diziler bir kez kümeye çevrilir */
    function hazirla(dizin) {
        var l = dizin && Array.isArray(dizin.etiketler) ? dizin.etiketler : [];
        return l.map(function (e) {
            return { id: e.id, ad: e.ad, renk: renk(e.renk), sira: Number(e.sira) || 0, gS: new Set(e.g || []), aS: new Set(e.a || []) };
        }).sort(function (x, y) { return x.sira - y.sira; });
    }

    /** Sipariş satırı (ad + görsel adresi) hangi etiketlerde */
    function etiketleri(hazir, ad, gorsel) {
        if (!hazir || !hazir.length) return [];
        var gk = gorselAnahtari(gorsel);
        var a1 = kisaAd(ad);
        return hazir.filter(function (e) {
            return (gk && e.gS.has(gk)) || (a1 && e.aS.has(a1));
        });
    }

    g.JBEtiketDizin = { sade: sade, kisaAd: kisaAd, gorselAnahtari: gorselAnahtari, kur: kur, hazirla: hazirla, etiketleri: etiketleri, uyeler: uyeler, kimlikOf: kimlikOf };
})(typeof window !== 'undefined' ? window : globalThis);
