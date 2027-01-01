/**
 * Fırın hafızası: pişirme önerisinden kaybolan ürün listede kalsın
 * ============================================================================
 *
 * SORUN
 * Depo paneli bazı ürünleri (en çok 20:00-00:00 arası La Lorraine kruvasanları)
 * pişirme önerisinden düşürüyor: ya bütün listeden ya da yalnız o dilimden.
 * Donukta ürün varken bildirim, pişirme tablosu, çıkış listesi ve fırın sesi
 * o ürünü hiç görmüyordu.
 *
 * ÇÖZÜM
 * Panelin listesinde görülen her ürün burada saklanır (raf, donuk, dört dilimin
 * önerisi, pişeni, satışı). Ürün kaybolunca hesaptan ÖNCE listeye geri konur;
 * bildirim, iki pişirme yöntemi, tablo, çıkış listesi ve ses onu sıradan ürün
 * gibi işler. Rafı franchise stoğundan (Taze Fırın), o okunamazsa depo panelinin
 * pişirme ve satış kayıtlarından gelir (arka-plan/firin-tedarik.js).
 *
 * KURALLAR
 *   - Panelin verdiği sayı her zaman geçerlidir: ürün o dilimde listedeyse
 *     (önerisi 0 bile olsa) hiçbir şeyine dokunulmaz.
 *   - Kaybolan ürünün önerisi: bugün o dilim için görülen. Bugün hiç görülmediyse
 *     yalnız La Lorraine ürününde son 14 günün o dilimdeki son önerisi; o da yoksa
 *     20-24 diliminde kruvasan için tek adet (raf boş kalmasın). İkisi de "tahmini".
 *   - Donuk: son görülen − o günden beri pişen + mal kabulle gelen. Franchise
 *     donuk adedini vermiyor.
 *   - Rafı da donuğu da biten ürün gerçekten bitmiştir: `bos`, bildirime girmez.
 *   - Ekmek (taze üretim) bu hesabın dışında.
 *
 * Tarayıcı API'si kullanmaz. İçerik betikleri (moduller/firin-hesap.js) ve arka
 * plan (arka-plan/firin-tedarik.js) aynı dosyayı kullanır.
 *
 * KAYIT (chrome.storage jbaFirinHafiza): { u: { [sade ad]: {
 *   ad, id, g: görsel, son: listede son görülme, sg: son görüldüğü gün,
 *   gun: aşağıdaki gün verisinin günü, o[4]: bugünkü öneri (null: görülmedi),
 *   p[4], s[4]: pişen, satılan, ham: günün pişeni, h[4]: [öneri, an] son bilinen,
 *   z, raf, donuk: şimdiki dilimde son görülen sayılar, b: o anki [ham, pişen, satılan] toplamı,
 *   v: kaybolduktan sonrası { raf, donuk, up[4]: raf artışı, dn[4]: raf düşüşü }
 * } } }
 * ============================================================================
 */
(function (kok) {
    'use strict';

    var GUN_MS = 864e5;
    var ONERI_GUN = 14;      // dilimin son bilinen önerisi bu kadar gün geçerli
    var SAKLA_GUN = 21;
    var DUNDEN_GUN = 2;      // dün donuğu varken kaybolan La Lorraine ürünü bugün de aranır
    var TAZE_FIRIN = '5ac4906d2e46870004b465de';   // franchise "Fırından > Taze Fırın"

    function sade(s) { return String(s || '').toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }
    function laLorraineMi(ad) { return /^\s*la\s+lorraine\b/i.test(ad || ''); }
    /* Taze üretim: "Ekmek (200 g)", "Ramazan Pidesi (300 g)" (firin-hesap.js isBreadProduct ile aynı) */
    function ekmekMi(ad) { return /^\s*(ekmek|ramazan\s+pidesi)\s*\(\s*\d+\s*(g|gr)\s*\)\s*$/i.test(ad || ''); }
    function sayi(v) { var n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }
    function dort(f) { return [0, 1, 2, 3].map(f); }
    function topla(l) { return (l || []).reduce(function (t, x) { return t + sayi(x); }, 0); }
    function gunu(ms) {
        var d = new Date(ms);
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    /* firin-hesap.js dilim ile aynı: 08:00 öncesi sabah dilimi */
    function dilimi(ms) { var h = new Date(ms).getHours(); return h < 12 ? 0 : h < 16 ? 1 : h < 20 ? 2 : 3; }
    function kopya(x) { return JSON.parse(JSON.stringify(x || { u: {} })); }

    /** Gün değişti: dünün sayıları silinir, donuk kalır, raf gece boşaltılmıştır */
    function gunAc(r, gun) {
        if (r.gun === gun) return;
        if (r.v) { r.donuk = r.v.donuk; delete r.v; }
        r.raf = 0;
        r.gun = gun;
        r.o = [null, null, null, null];
        r.p = [0, 0, 0, 0];
        r.s = [0, 0, 0, 0];
        r.ham = 0;
    }

    /**
     * Panelin listesi görüldü: kayıtlar tazelenir.
     * urunler: [{ name, id, imgSrc, currentStock, frozenStock, stokOkundu, recommendations[4],
     *             pisenler[4], satislar[4], pisenHam, dilimVar[4] }]
     */
    function isle(hafiza, urunler, simdi) {
        var H = kopya(hafiza);
        if (!H.u) H.u = {};
        var gun = gunu(simdi), suan = dilimi(simdi);
        (urunler || []).forEach(function (p) {
            if (!p || !p.name || ekmekMi(p.name) || !Array.isArray(p.dilimVar)) return;
            var k = sade(p.name);
            if (!k) return;
            var r = H.u[k] || (H.u[k] = { h: [null, null, null, null], donuk: 0, raf: 0, z: 0 });
            gunAc(r, gun);
            r.ad = p.name;
            if (p.id) r.id = p.id;
            if (/^https:\/\//.test(p.imgSrc || '')) r.g = p.imgSrc;
            r.son = simdi;
            r.sg = gun;
            dort(function (i) {
                if (!p.dilimVar[i]) return;
                var o = sayi(p.recommendations && p.recommendations[i]);
                r.o[i] = o;
                r.p[i] = sayi(p.pisenler && p.pisenler[i]);
                r.s[i] = sayi(p.satislar && p.satislar[i]);
                // Donuğu yokken gelen 0, ürünün o dilimde satılmadığını söylemez
                if (o > 0 || sayi(p.frozenStock) > 0) r.h[i] = [o, simdi];
            });
            r.ham = Math.max(sayi(r.ham), sayi(p.pisenHam));
            if (!p.stokOkundu) return;
            // Dayanak: şimdiki dilimde görülen sayılar. Ürün bugün o dilimde hiç görülmediyse ilk görülen
            if (p.dilimVar[suan] || !r.z || gunu(r.z) !== gun) {
                r.z = simdi;
                r.raf = sayi(p.currentStock);
                r.donuk = sayi(p.frozenStock);
                r.b = [r.ham, topla(r.p), topla(r.s)];
                delete r.v;
            }
        });
        Object.keys(H.u).forEach(function (k) { if (simdi - sayi(H.u[k].son) > SAKLA_GUN * GUN_MS) delete H.u[k]; });
        return H;
    }

    /** Dilimin önerisi: { v: adet, t: tahmini mi, tek: bilinmiyor, tek adet } */
    function dilimOnerisi(r, i, simdi) {
        var suan = dilimi(simdi);
        if (r.gun === gunu(simdi) && r.o && r.o[i] != null) return { v: r.o[i], t: false };
        if (i < suan || !laLorraineMi(r.ad)) return { v: 0, t: false };
        var h = r.h && r.h[i];
        if (h && simdi - h[1] <= ONERI_GUN * GUN_MS) return { v: sayi(h[0]), t: true };
        if (i === 3 && /kruvasan|croissant/i.test(r.ad)) return { v: 1, t: true, tek: true };
        return { v: 0, t: false };
    }

    /**
     * Listeden kaybolanlar. tur: 'yok' bütün listeden, 'dilim' yalnız şimdiki dilimden.
     * Dönen: [{ k, id, z, tur, acil }]; acil: rafı boş görünüyor, stok sık okunur.
     */
    function eksikler(hafiza, urunler, simdi) {
        var U = (hafiza && hafiza.u) || {};
        var gun = gunu(simdi), suan = dilimi(simdi);
        var ada = {};
        (urunler || []).forEach(function (p) { if (p && p.name) ada[sade(p.name)] = p; });
        var liste = [];
        Object.keys(U).forEach(function (k) {
            var r = U[k], p = ada[k];
            if (!r || !r.ad || !r.id || ekmekMi(r.ad)) return;
            var donuk = r.v ? sayi(r.v.donuk) : sayi(r.donuk);
            var raf = r.v ? sayi(r.v.raf) : (r.gun === gun ? sayi(r.raf) : 0);
            var tur = '';
            if (p) {
                if (!p.dilimVar || p.dilimVar[suan] || !p.stokOkundu) return;
                if (!(dilimOnerisi(r, suan, simdi).v > 0)) return;   // o dilimde zaten önerisi olmayan ürün
                tur = 'dilim';
            } else if (r.sg === gun) {
                if (!laLorraineMi(r.ad) && !donuk && !raf) return;
                tur = 'yok';
            } else {
                if (!laLorraineMi(r.ad) || !donuk || simdi - sayi(r.son) > DUNDEN_GUN * GUN_MS) return;
                tur = 'yok';
            }
            liste.push({ k: k, id: r.id, z: sayi(r.z), tur: tur, acil: raf === 0 });
        });
        return liste;
    }

    function sonrakiler(l, z) {
        return (l || []).filter(function (x) { return x && Number(x.z) > z; });
    }

    /**
     * Kaybolanları listeye geri koy.
     * cevap (arka plan JBA_FIRIN_STOK_SOR): { ok, degerler: { [id]: { raf, aktif } }, gelen: { [id]: adet },
     *   hareket: { pisirmeler: [{ id, z, q }], rezervler: [...] } | null } ya da null (cevap gelmedi)
     * ek (yeni yöntemin defteri): { pm: { [ad]: [[z, adet]] }, ol: fn(ad) → olaylar [[z, tür, adet]] }
     * Dönen: { hafiza, urunler, eklenen: [{ ad, tur, raf, donuk, kaynak, oneri, tahmini }] }
     */
    function tamamla(hafiza, urunler, cevap, simdi, ek) {
        var H = kopya(hafiza);
        if (!H.u) H.u = {};
        var gun = gunu(simdi), suan = dilimi(simdi);
        var liste = (urunler || []).slice();
        var yer = {};
        liste.forEach(function (p, i) { if (p && p.name) yer[sade(p.name)] = i; });
        var eklenen = [];

        eksikler(H, liste, simdi).forEach(function (e) {
            var r = H.u[e.k];
            var s = cevap && cevap.ok && cevap.degerler ? cevap.degerler[e.id] : null;
            // Franchise okundu ama ürün yok ya da inaktif: satıştan kalkmış, geri konmaz
            if (cevap && cevap.ok && (!s || s.aktif === false)) return;
            gunAc(r, gun);
            var v = r.v || (r.v = { raf: sayi(r.raf), donuk: sayi(r.donuk), up: [0, 0, 0, 0], dn: [0, 0, 0, 0] });
            var taban = gunu(sayi(r.z)) === gun ? sayi(r.z) : 0;
            var hr = cevap && cevap.hareket;
            var kaynak = 'son';
            if (s && typeof s.raf === 'number') {
                kaynak = 'bayi';
                var fark = Math.max(0, s.raf) - sayi(v.raf);
                if (fark > 0) v.up[suan] += fark; else v.dn[suan] -= fark;
                v.raf = Math.max(0, s.raf);
            } else if (hr) {
                kaynak = 'hareket';
                v.up = [0, 0, 0, 0];
                v.dn = [0, 0, 0, 0];
                sonrakiler(hr.pisirmeler, taban).forEach(function (x) { if (x.id === e.id) v.up[dilimi(x.z)] += sayi(x.q); });
                sonrakiler(hr.rezervler, taban).forEach(function (x) { if (x.id === e.id) v.dn[dilimi(x.z)] += sayi(x.q); });
                v.raf = Math.max(0, sayi(r.raf) + topla(v.up) - topla(v.dn));
            }
            // Pişen: raf artışı ya da (daha çoksa) hareket kaydı; satış ile pişirme aynı arada olduysa artış az görünür
            var pm = ek && ek.pm && ek.pm[r.ad];
            var kesin = pm ? pm.reduce(function (t, x) { return t + (x[0] > taban ? sayi(x[1]) : 0); }, 0) : 0;
            var up = topla(v.up);
            var pisti = Math.max(up, kesin);
            var atik = ek && ek.ol ? (ek.ol(r.ad) || []).reduce(function (t, o) { return t + (o[1] === 'a' && o[0] > taban ? sayi(o[2]) : 0); }, 0) : 0;
            var gelen = cevap && cevap.gelen ? sayi(cevap.gelen[e.id]) : 0;
            v.donuk = Math.max(0, sayi(r.donuk) + gelen - pisti);

            var eski = yer[e.k] != null ? liste[yer[e.k]] : null;
            var donuk = eski && eski.stokOkundu ? Math.min(sayi(eski.frozenStock), v.donuk) : v.donuk;
            var oner = dort(function (i) { return dilimOnerisi(r, i, simdi); });
            var pis = dort(function (i) { return sayi(r.p[i]) + sayi(v.up[i]) + (i === suan ? pisti - up : 0); });
            var dus = topla(v.dn) + (pisti - up);
            var cik = Math.min(atik, dus);
            var sat = dort(function (i) { return sayi(r.s[i]) + sayi(v.dn[i]) + (i === suan ? pisti - up : 0); });
            // Ürün öbür dilimlerde listedeyse panel pişeni ve satışı orada sayabilir: aynı adet iki kez yazılmaz
            var b = gunu(sayi(r.z)) === gun && r.b ? r.b : [sayi(r.ham), topla(r.p), topla(r.s)];
            pis[suan] = Math.max(sayi(r.p[suan]), pis[suan] - Math.min(pisti, Math.max(0, topla(r.p) - b[1])));
            sat[suan] = Math.max(0, sat[suan] - cik - Math.max(0, Math.min(dus - cik, topla(r.s) - b[2])));
            var t = oner[suan];
            var not = (e.tur === 'yok' ? 'Panelin pişirme önerisinde görünmüyor' : 'Panel bu dilim için göstermiyor') +
                (kaynak === 'bayi' ? '; rafı bayi stoğundan okundu.'
                    : kaynak === 'hareket' ? '; rafı depo panelinin pişirme ve satış kayıtlarından.'
                    : '; rafı okunamadı, son görülen sayı.') +
                (t.tek ? ' Öneri bilinmiyor, raf boş kalmasın diye tek adet.' : t.t && t.v ? ' Öneri tahmini: bu dilimin son bilinen önerisi ' + t.v + '.' : '');
            var p = Object.assign({}, eski || {}, {
                name: r.ad, id: r.id, imgSrc: (eski && eski.imgSrc) || r.g || '',
                currentStock: v.raf, frozenStock: donuk, stokOkundu: true,
                recommendations: oner.map(function (x) { return x.v; }),
                pisenler: pis, satislar: sat,
                // Günün pişeni raf artışıyla birlikte ilerler: yeni yöntemin motoru panelden gelmiş gibi görür
                pisenHam: Math.max(b[0] + pisti, sayi(r.ham), sayi(eski && eski.pisenHam)),
                dilimVar: [true, true, true, true],
                onerideYok: true, tahmini: oner.some(function (x) { return x.t && x.v > 0; }), not: not,
                bos: v.raf === 0 && donuk === 0
            });
            if (eski) liste[yer[e.k]] = p; else liste.push(p);
            eklenen.push({ ad: r.ad, tur: e.tur, raf: v.raf, donuk: donuk, kaynak: kaynak, oneri: t.v, tahmini: !!t.t });
        });

        // Şimdiki dilimde görünen, sonraki dilimde kaybolan La Lorraine ürünü: hazırlık atlanmasın
        liste = liste.map(function (p) {
            if (!p || !p.name || p.onerideYok || !p.dilimVar || !p.stokOkundu || !laLorraineMi(p.name)) return p;
            var r = H.u[sade(p.name)];
            if (!r) return p;
            var dolan = [];
            var oner = dort(function (i) {
                if (p.dilimVar[i] || i <= suan) return sayi(p.recommendations && p.recommendations[i]);
                var x = dilimOnerisi(r, i, simdi);
                if (x.v > 0) dolan.push(i);
                return x.v;
            });
            if (!dolan.length) return p;
            return Object.assign({}, p, { recommendations: oner, tahminiDilim: dolan });
        });
        return { hafiza: H, urunler: liste, eklenen: eklenen };
    }

    /** Yazmaya değer değişiklik var mı (yalnız görülme anı değiştiyse hayır) */
    function imza(hafiza) {
        return JSON.stringify((hafiza && hafiza.u) || {}, function (a, v) { return a === 'son' || a === 'z' ? undefined : a === 'h' && v ? v.map(function (x) { return x && x[0]; }) : v; });
    }

    var FirinHafiza = {
        TAZE_FIRIN: TAZE_FIRIN, sade: sade, ekmekMi: ekmekMi, laLorraineMi: laLorraineMi, gunu: gunu, dilimi: dilimi,
        isle: isle, eksikler: eksikler, tamamla: tamamla, dilimOnerisi: dilimOnerisi, imza: imza
    };
    kok.FirinHafiza = FirinHafiza;
    if (typeof module !== 'undefined' && module.exports) module.exports = FirinHafiza;
})(typeof globalThis !== 'undefined' ? globalThis : this);
