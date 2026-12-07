/**
 * Fırın Pişirme simülatörü (/asistan/#firin) ve Asistan sayfası sekmeleri
 * ============================================================================
 *
 * Asistan'ın yeni fırın yöntemini bir gün boyunca oynatır. Hesap, Asistan'ın
 * kendi motoru (jet-barkod-asistan/ortak/firin-motor.js): burada ne görülürse
 * kontrol panelindeki fırın bildiriminde de o söylenir.
 *
 * DÜNYA (bu dosya)
 *   Raf, donuk, partiler. Satış ilk giren ilk çıkar (en eski partiden).
 *   Talep dakikalara dağıtılır; raf boşken gelen talep "kaçan satış".
 *   Panel görünümü Getir gibi: pişen saat dilimine göre, satış dilime göre.
 *   23:30 gün sonu: rafta kalan atığa (Asistan Fırın Sesi aynı saatte hatırlatır).
 *
 * ASİSTAN
 *   Her dakika gozlem → cikislar → plan. "Asistan'a Uy" önerileri anında uygular
 *   (dilim hazırlığı fırına koyma saatinde). "Kendim Yaparım" yeni öneri gelince
 *   durur; uygulamak ya da elle pişirmek, atığa çıkmak kullanıcıda.
 *
 * Belirlenimci: senaryo + ayar + tohum + elle işlem günlüğü aynı günü verir.
 * Geri sarma günü 07:00'den yeniden hesaplar. Senaryolar kurgusal.
 * ============================================================================
 */
(function (global) {
    'use strict';

    var M = global.FirinMotor;
    var kok = document.getElementById('asPanelFirin');
    var sekmeKok = document.getElementById('asSekmeler');
    if (!kok || !sekmeKok) return;

    var DK = 60000;
    var BAS = 7 * 60;                 // 07:00
    var UZUN = 17 * 60 - 1;           // 07:00 → 23:59 (24:00 ertesi gün: defter sıfırlanır)
    var GUN_SONU = 23 * 60 + 30;
    var SATIS_SON = GUN_SONU - BAS;   // gün sonu çıkışından sonra fırın ürünü satılmaz
    var EN_COK_URUN = 8;
    var UYGULANAN_DK = 30;            // "uygulandı" satırı bu kadar dakika görünür
    var HIZLAR = [5, 15, 30, 60];     // gerçek 1 saniyede geçen dakika

    var ETIKET = { danger: 'ACİL PİŞİR', cikis: 'ATIĞA ÇIK', hazirlik: 'DİLİM HAZIRLIĞI', ek: 'EK PİŞİR', sinir: 'SINIR DOLDU', oneri: 'ÖNERİ EKSİK', gunsonu: 'GÜN SONU' };
    var TUR_YAZI = { hazirlik: 'dilim hazırlığı', dilim: 'öneri eksiği', ek: 'ek pişirme', cikis: 'atığa çıkış', gunsonu: 'gün sonu çıkışı' };

    var SENARYO = [
        { id: 'ornek', ad: 'Örnek Gün', urunler: [
            { ad: 'Simit', oneri: [80, 40, 40, 20], talep: [88, 44, 36, 14], donuk: 400 },
            { ad: 'Patatesli Rulo Börek', oneri: [17, 10, 8, 4], talep: [2, 9, 6, 1], donuk: 120 },
            { ad: 'Peynirli Poğaça', oneri: [30, 20, 20, 10], talep: [27, 21, 14, 5], donuk: 200 },
            { ad: 'Tereyağlı Kruvasan', oneri: [12, 8, 8, 4], talep: [10, 6, 9, 2], donuk: 80 },
            { ad: 'Taze Baget', oneri: [10, 6, 6, 2], talep: [8, 7, 3, 0], donuk: 60 }
        ] },
        { id: 'simit', ad: 'Yoğun Simit', urunler: [
            { ad: 'Simit', oneri: [80, 40, 40, 20], talep: [100, 52, 44, 22], donuk: 400 }
        ] },
        { id: 'borek', ad: 'Az Satan Börek', urunler: [
            { ad: 'Patatesli Rulo Börek', oneri: [17, 10, 0, 0], talep: [2, 3, 0, 0], donuk: 100 }
        ] },
        { id: 'bos', ad: 'Boş', urunler: [] }
    ];

    var AYAR_GRUP = [
        { alan: 'hazirlik', baslik: 'Dilim Hazırlığı', secenek: [[10, '10 dk önce'], [20, '20 dk önce'], [30, '30 dk önce']] },
        { alan: 'tolerans', baslik: 'Ek Pişirme Sınırı', secenek: [[0, 'Yok'], [10, '%10'], [20, '%20'], [30, '%30']] },
        { alan: 'esik', baslik: 'Ek Pişirme Ne Zaman', secenek: [[0, 'Bitince'], [1, '1 kalınca'], [2, '2 kalınca']] },
        { alan: 'ileri', baslik: 'Ek Pişirme Ne Kadar', secenek: [[15, '15 dk satışı'], [20, '20 dk satışı'], [30, '30 dk satışı']] }
    ];

    var IKON = {
        oynat: '<svg class="fs-dolu" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4.2v11.6c0 .6.7 1 1.2.6l8.6-5.8a.7.7 0 0 0 0-1.2L7.2 3.6c-.5-.4-1.2 0-1.2.6z"/></svg>',
        dur: '<svg class="fs-dolu" viewBox="0 0 20 20" aria-hidden="true"><rect x="5" y="4" width="3.5" height="12" rx="1"/><rect x="11.5" y="4" width="3.5" height="12" rx="1"/></svg>',
        basa: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10a6 6 0 1 0 1.8-4.3"/><path d="M4 3.8v3.6h3.6"/></svg>',
        sonraki: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 4.5l7 5.5-7 5.5z"/><path d="M15 4.5v11"/></svg>',
        karistir: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h2.5c1.6 0 2.6.7 3.5 2l2 3c.9 1.3 1.9 2 3.5 2H17M3 14h2.5c1 0 1.7-.3 2.3-.8M12.2 6.8c.6-.5 1.3-.8 2.3-.8H17M15 4l2 2-2 2M15 12l2 2-2 2"/></svg>',
        sil: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg>',
        arti: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>',
        eksi: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12"/></svg>',
        tik: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 9.8"/></svg>'
    };

    var T0 = (function () { var t = new Date(); t.setHours(0, 0, 0, 0); return t.getTime(); })();
    function an(m) { return T0 + (BAS + m) * DK; }
    function saat(m) { return M.dkYazi(BAS + m); }
    function el(id) { return document.getElementById(id); }
    function kacir(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
    }
    function tam(v, ust) { var n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, ust || 9999) : 0; }
    function ilkCumle(s) { var x = /^[^.]*\./.exec(s || ''); return x ? x[0] : (s || ''); }
    function sureYazi(dk) { dk = Math.max(0, Math.round(dk)); var s = Math.floor(dk / 60), d = dk % 60; return s ? s + ' sa' + (d ? ' ' + d + ' dk' : '') : d + ' dk'; }

    // ------------------------------------------------------------------
    // Durum
    // ------------------------------------------------------------------

    var d = {
        kurulu: false,
        senaryo: 'ornek',
        urunler: [],          // düzenleyicideki ham değerler
        liste: [],            // adı tekil, sayıları temiz
        tohum: 1,
        ayar: null,
        oto: true,
        gunluk: [],           // elle işlemler { m, tur: 'satir'|'pisir'|'cikar', ad, n, r }
        W: null,
        surum: 0,
        calisiyor: false, hiz: 15, birikim: 0, sonKare: 0, kare: 0,
        tahmin: null, olcek: [],
        elleUrun: '', elleAdet: 1, gid: 0, olayFiltre: 'hepsi', satisKaynak: 'talep', notZaman: 0, kayitZaman: 0,
        izler: [], satirImza: '', olayImza: '', oncekiAnahtar: {}, yeniVurgu: {},
        siradaki: null, siradakiAnahtar: ''
    };

    function senaryoYukle(id) {
        var s = SENARYO.filter(function (x) { return x.id === id; })[0] || SENARYO[0];
        d.senaryo = s.id;
        d.urunler = s.urunler.map(function (u) { return { ad: u.ad, oneri: u.oneri.slice(), talep: u.talep.slice(), donuk: u.donuk }; });
    }

    function listeKur() {
        var gorulen = {};
        d.liste = d.urunler.map(function (x, i) {
            var ad = String(x.ad || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Ürün ' + (i + 1);
            var kok_ = ad, n = 2;
            while (gorulen[ad.toLocaleLowerCase('tr')]) ad = kok_ + ' ' + n++;
            gorulen[ad.toLocaleLowerCase('tr')] = 1;
            return {
                ad: ad,
                oneri: [0, 1, 2, 3].map(function (j) { return tam(x.oneri[j], 999); }),
                talep: [0, 1, 2, 3].map(function (j) { return tam(x.talep[j], 999); }),
                donuk: tam(x.donuk, 9999)
            };
        });
    }

    // ------------------------------------------------------------------
    // Talep: dilimin talebi dakikalara (tohumlu, dilim ortası biraz yoğun)
    // ------------------------------------------------------------------

    function karma(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
    function rastgele(tohum) {
        var a = tohum >>> 0;
        return function () {
            a = (a + 0x6D2B79F5) >>> 0;
            var t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    function talepDiz(ad, talep, tohum) {
        var a = new Uint16Array(UZUN + 1);
        for (var j = 0; j < 4; j++) {
            var bas = M.DILIM[j].bas * 60 - BAS;
            var boy = Math.min(240, SATIS_SON - bas);
            var r = rastgele(karma(ad + '|' + j + '|' + tohum));
            for (var i = 0; i < talep[j]; i++) {
                var x = r() < 0.6 ? r() : (r() + r()) / 2;
                a[bas + Math.min(boy - 1, Math.floor(x * boy))]++;
            }
        }
        return a;
    }

    // ------------------------------------------------------------------
    // Dünya
    // ------------------------------------------------------------------

    function dunyaKur() {
        return {
            m: -1, D: null, cl: [], cid: 0, olay: [], ov: 0, satir: [], yeni: [], uygulanan: [],
            u: d.liste.map(function (x) {
                return {
                    ad: x.ad, oneri: x.oneri, donuk: x.donuk, raf: 0, ps: [0, 0, 0, 0, 0, 0], satis: [0, 0, 0, 0],
                    satilan: 0, pisen: 0, atik: 0, kacan: 0, partiler: [], seri: new Int16Array(UZUN + 1),
                    kacanM: [], cikisM: [], tal: d.satisKaynak === 'elle' ? new Uint16Array(UZUN + 1) : talepDiz(x.ad, x.talep, d.tohum), bos: null
                };
            })
        };
    }
    function urunBul(W, ad) { for (var i = 0; i < W.u.length; i++) if (W.u[i].ad === ad) return W.u[i]; return null; }

    function olayEkle(W, m, tur, ad, metin, alt, gid) {
        var o = { m: m, tur: tur, ad: ad, metin: metin, alt: alt || '', kacan: 0, gid: gid || 0 };
        W.olay.push(o);
        W.ov++;
        return o;
    }

    /* Panelin gördüğü: pişen saat dilimine göre (04-08 dahil), satış dilime göre */
    function gorus(W) {
        return W.u.map(function (x) {
            var p = x.ps;
            return { ad: x.ad, raf: x.raf, donuk: x.donuk, oneri: x.oneri, satis: x.satis,
                pisen: [p[1] + p[2], p[3], p[4], p[5]], pisenHam: p[0] + p[1] + p[2] + p[3] + p[4] + p[5] };
        });
    }

    function partiYazi(l) { return l.map(saat).join(' ve ') + (l.length > 1 ? ' partilerinden' : ' partisinden'); }

    /* Bir adet satış (en eski partiden); raf boşsa kaçar. Aynı dakikadaki satışlar tek olayda toplanır */
    function sat(W, x, m, gid) {
        if (x.raf <= 0) {
            x.kacan++;
            x.kacanM.push(m);
            if (x.bos) { x.bos.kacan++; x.bos.alt = x.bos.kacan + ' satış kaçtı'; W.ov++; }
            return 0;
        }
        x.raf--;
        x.satilan++;
        var j = M.dilimNo(BAS + m);
        if (j >= 0 && j <= 3) x.satis[j]++;
        var pm = null;
        for (var i = 0; i < x.partiler.length; i++) {
            var p = x.partiler[i];
            if (p.k > 0) { p.k--; if (!p.k) p.son = m; pm = p.m; break; }
        }
        var o = W.olay[W.olay.length - 1];
        if (!o || o.tur !== 'satis' || o.m !== m || o.ad !== x.ad || o.gid !== (gid || 0)) {
            o = olayEkle(W, m, 'satis', x.ad, '', '', gid);
            o.n = 0;
            o.pm = [];
        }
        o.n++;
        if (pm !== null && o.pm.indexOf(pm) < 0) o.pm.push(pm);
        o.metin = o.n + ' satıldı';
        o.alt = (gid ? 'Senin satışın · ' : '') + (o.pm.length ? partiYazi(o.pm) + ' · ' : '') + 'rafta ' + x.raf;
        W.ov++;
        if (!x.raf) x.bos = olayEkle(W, m, 'bos', x.ad, 'rafı boşaldı', '');
        return 1;
    }

    /* Yeni parti üç izden birine: boş iz, yoksa en eski partinin izi (çubuklar zamanla yer değiştirmez) */
    function izSec(x, m) {
        var dolu = [null, null, null], son = [-1, -1, -1], i;
        x.partiler.forEach(function (p) {
            if (p.son == null) { if (dolu[p.iz] === null || p.m < dolu[p.iz]) dolu[p.iz] = p.m; }
            else if (p.son > son[p.iz]) son[p.iz] = p.son;
        });
        for (i = 0; i < 3; i++) if (dolu[i] === null && son[i] < m) return i;
        for (i = 0; i < 3; i++) if (dolu[i] === null) return i;
        var en = 0;
        for (i = 1; i < 3; i++) if (dolu[i] < dolu[en]) en = i;
        return en;
    }

    function pisir(W, x, n, m, tur, alt, gid) {
        n = Math.min(tam(n), x.donuk);
        if (n <= 0) return 0;
        x.donuk -= n;
        x.raf += n;
        x.pisen += n;
        x.ps[Math.floor((BAS + m) / 240)] += n;
        x.partiler.push({ m: m, a: n, k: n, son: null, cikis: 0, iz: izSec(x, m), ek: null });
        x.bos = null;
        olayEkle(W, m, tur === 'ek' ? 'ek' : 'pisir', x.ad, n + ' pişirildi', alt, gid);
        return n;
    }

    function cikar(W, x, n, m, alt, gid) {
        n = Math.min(tam(n), x.raf);
        if (n <= 0) return 0;
        x.raf -= n;
        x.atik += n;
        var kalan = n;
        for (var i = 0; i < x.partiler.length && kalan > 0; i++) {
            var p = x.partiler[i];
            if (p.k <= 0) continue;
            var y = Math.min(p.k, kalan);
            p.k -= y; p.cikis += y; kalan -= y;
            if (!p.k) p.son = m;
        }
        // Satıştan Kaldırma kaydı: Asistan atığı buradan sayar
        W.cl.push({ id: 's' + (++W.cid), ad: x.ad, adet: n, zaman: an(m) });
        x.cikisM.push({ m: m, n: n });
        if (!x.raf) x.bos = null;
        olayEkle(W, m, 'cikar', x.ad, n + ' atığa çıkıldı', alt, gid);
        return n;
    }

    function gozle(W, m) {
        W.D = M.gozlem(W.D, gorus(W), an(m), d.ayar);
        W.D = M.cikislar(W.D, W.cl, an(m));
    }

    /* Yeni partinin ek olup olmadığı motorun defterinden: aynı dakikadaki parçaların hepsi ekse */
    function ekIsaretle(W, m) {
        W.u.forEach(function (x) {
            var k = W.D && W.D.u[x.ad];
            x.partiler.forEach(function (p) {
                if (p.m !== m || p.ek !== null || !k) return;
                var parca = k.p.filter(function (q) { return Math.abs(q.z - an(m)) <= DK; });
                p.ek = parca.length > 0 && parca.every(function (q) { return q.e && !q.b; });
            });
        });
    }

    function planla(W, m) {
        var satir = M.plan(gorus(W), W.D, d.ayar, an(m));
        if (BAS + m < GUN_SONU) return satir;
        // 23:30 sonrası pişirme yok; rafta kalan gün sonu atığı
        return W.u.filter(function (x) { return x.raf > 0; }).map(function (x) {
            return { ad: x.ad, raf: x.raf, donuk: x.donuk, pisir: 0, cikar: x.raf, tur: 'gunsonu', seviye: 'gunsonu',
                sebep: '23:30 gün sonu: rafta kalan atığa çıkılır.', dilim: 3, oneri: 0, ekler: [0, 0, 0, 0] };
        });
    }

    function anahtar(r) { return r.ad + '|' + r.tur + '|' + (r.cikar > 0 ? 'c' : '') + (r.pisir > 0 ? 'p' : ''); }
    function eylemli(r) { return r.tur !== 'sinir' && (r.cikar > 0 || r.pisir > 0); }

    function pisirNedeni(r) {
        if (r.tur === 'hazirlik') return M.dkYazi(M.DILIM[r.dilim].bas * 60) + ' dilimi hazırlığı';
        if (r.tur === 'dilim') return 'Dilim önerisi eksikti';
        if (r.tur === 'ek') {
            var sinir = Math.ceil(r.oneri * d.ayar.tolerans / 100);
            return 'Ek pişirme ' + ((r.ekler ? r.ekler[r.dilim] : 0) + r.pisir) + '/' + sinir;
        }
        return 'Asistan önerisi';
    }

    function miktarYazi(r) {
        if (r.cikar > 0 && !(r.pisir > 0)) return r.cikar + ' Adet Atığa Çıkılacak';
        if (r.cikar > 0) return r.cikar + ' Çıkar · ' + r.pisir + ' Pişir';
        if (r.tur === 'sinir') return 'Raf Boş';
        if (r.donukYok) return 'Donukta Stok Yok';
        return r.pisir + ' Adet Pişirilecek';
    }

    /* Bir öneri satırını uygula: önce çıkış (en eski parti), sonra pişirme */
    function satirUygula(W, r, m, gid) {
        var x = urunBul(W, r.ad);
        if (!x) return false;
        var c = r.cikar > 0 ? cikar(W, x, r.cikar, m, r.tur === 'gunsonu' ? 'Gün sonu, rafta kalan' : ilkCumle(r.sebep), gid) : 0;
        var p = r.pisir > 0 ? pisir(W, x, r.pisir, m, r.tur, pisirNedeni(r), gid) : 0;
        if (!c && !p) return false;
        if (W.kayit) W.kayit.push({ m: m, tur: 'satir', ad: r.ad, yc: !!r.yc });
        W.uygulanan.push({ m: m, ad: r.ad, tur: r.tur, seviye: r.seviye, sebep: r.sebep,
            miktar: [c ? c + ' atığa çıkıldı' : '', p ? p + ' pişirildi' : ''].filter(Boolean).join(' · ') });
        return true;
    }

    function sonOlay(W, gid, tur) {
        for (var i = W.olay.length - 1; i >= 0 && i >= W.olay.length - 4; i--) if (W.olay[i].gid === gid && W.olay[i].tur === tur) return W.olay[i];
        return null;
    }

    /* Kullanıcının olayı. Yapılamayan (raf ya da donuk boş) olay da listede kalır ki silinebilsin */
    function uygula(W, g, m) {
        if (g.tur === 'satir') {
            // "Uygula": o dakikada Asistan bu ürün için ne diyorsa o (adet sabit değil; öncesi değişirse öneri de değişir)
            var s_ = null;
            W.satir.forEach(function (x) { if (!s_ && x.ad === g.ad && eylemli(x)) s_ = x; });
            if (s_ && g.yc) s_ = Object.assign({}, s_, { pisir: 0 });
            if (s_ && satirUygula(W, s_, m, g.id)) return true;
            olayEkle(W, m, 'dilim', g.ad, 'öneri uygulanamadı', 'Bu saatte Asistan bu ürün için bir şey demiyor', g.id);
            return false;
        }
        var x = urunBul(W, g.ad);
        if (!x) return false;
        var n = tam(g.n, 999);
        if (g.tur === 'sat') {
            var satilan = 0;
            for (var i = 0; i < n; i++) satilan += sat(W, x, m, g.id);
            if (satilan < n) {
                var o = satilan ? sonOlay(W, g.id, 'satis') : null;
                if (o) o.alt += ' · ' + (n - satilan) + ' kaçtı';
                else olayEkle(W, m, 'bos', x.ad, (n - satilan) + ' satış kaçtı', 'Senin satışın · raf boş', g.id);
            }
            return true;
        }
        var ok = g.tur === 'cikar' ? cikar(W, x, n, m, 'Senin işlemin', g.id) : pisir(W, x, n, m, 'elle', 'Senin işlemin', g.id);
        if (!ok) olayEkle(W, m, 'dilim', x.ad, g.tur === 'cikar' ? 'atığa çıkılamadı' : 'pişirilemedi',
            'Senin işlemin · ' + (g.tur === 'cikar' ? 'rafta ürün yok' : 'donukta ürün yok'), g.id);
        return !!ok;
    }

    /* Asistan'ın tepkisi: plan; Asistan'a Uy'da öneri hemen uygulanır (dilim hazırlığı fırına koyma saatinde) */
    function tepki(W, m, oto) {
        var dk = BAS + m, satir = planla(W, m);
        if (oto) {
            var oldu = false;
            satir.forEach(function (r) {
                if (r.tur === 'hazirlik' && dk < r.koyma) r = Object.assign({}, r, { pisir: 0, yc: r.pisir > 0 });
                if (satirUygula(W, r, m)) oldu = true;
            });
            if (oldu) { gozle(W, m); ekIsaretle(W, m); satir = planla(W, m); }
        }
        var once = {};
        W.satir.forEach(function (r) { once[anahtar(r)] = 1; });
        satir.forEach(function (r) { if (eylemli(r) && !once[anahtar(r)]) W.yeni.push({ m: m, ad: r.ad, tur: r.tur, c: r.cikar > 0, p: r.pisir > 0 }); });
        W.satir = satir;
    }

    /* Kullanıcının olayı uygulanır; Asistan aynı dakikada görür ve tepki verir */
    function olayUygula(W, g, m, oto) {
        var ok = uygula(W, g, m);
        if (W.kayit && g.tur !== 'satir') W.kayit.push(g);
        gozle(W, m);
        ekIsaretle(W, m);
        tepki(W, m, oto);
        return ok;
    }

    /* Bir dakika: talepten satış, Asistan gözler ve tepki verir, sonra kullanıcının o dakikadaki olayları (eklendiği sırayla).
       Canlı eklenen olay da aynı sırayla işlenir: geri sarıp yeniden oynatınca gün birebir aynı gelir. */
    function adim(W, oto) {
        var m = ++W.m, dk = BAS + m;
        if (dk % 240 === 0 && dk >= 480 && dk < 1440) olayEkle(W, m, 'dilim', '', M.dkYazi(dk) + '-' + M.dkYazi(dk + 240) + ' dilimi başladı', '');
        W.u.forEach(function (x) { for (var i = x.tal[m]; i > 0; i--) sat(W, x, m, 0); });
        gozle(W, m);
        tepki(W, m, oto);
        for (var i = 0; i < d.gunluk.length; i++) {
            var g = d.gunluk[i];
            if (g.m === m && !(oto && g.tur === 'satir')) olayUygula(W, g, m, oto);
        }
        W.u.forEach(function (x) { x.seri[m] = x.raf; });
    }

    function kos(hedef, oto) {
        var W = dunyaKur();
        while (W.m < hedef) adim(W, oto);
        return W;
    }

    // ------------------------------------------------------------------
    // Ölçüler
    // ------------------------------------------------------------------

    function olc(W) {
        var s = { satilan: 0, atik: 0, kacan: 0, ek: 0, pisen: 0, oneri: 0, uyan: 0, talep: 0 };
        var dk = BAS + W.m;
        W.u.forEach(function (x) {
            s.satilan += x.satilan; s.atik += x.atik; s.kacan += x.kacan; s.pisen += x.pisen;
            var k = W.D && W.D.u[x.ad];
            for (var j = 0; j < 4; j++) {
                if (k) s.ek += k.ek[j];
                if (dk < M.DILIM[j].bas * 60) continue;   // dilim başlamadı
                s.oneri += x.oneri[j];
                s.uyan += k ? Math.min(x.oneri[j], k.at[j]) : 0;
            }
        });
        s.uyum = s.oneri ? Math.round(s.uyan / s.oneri * 100) : null;
        s.atikOran = s.pisen ? Math.round(s.atik / s.pisen * 100) : 0;
        s.talep = s.satilan + s.kacan;
        return s;
    }

    /* Asistan'a uyulursa gün sonu; şerit ölçeği de buradan (oynarken ölçek oynamaz) */
    function tahminKur() {
        var W = kos(UZUN, true);
        d.tahmin = olc(W);
        d.olcek = W.u.map(function (x) {
            var en = Math.ceil(Math.max.apply(null, x.oneri) * (1 + d.ayar.tolerans / 100));
            for (var m = 0; m <= UZUN; m++) if (x.seri[m] > en) en = x.seri[m];
            return Math.max(4, en);
        });
    }

    function tahminTazele() {
        var once = d.olcek.join(',');
        tahminKur();
        if (d.olcek.join(',') !== once) izlerKur();
        tahminCiz();
    }

    // ------------------------------------------------------------------
    // Kayıt: kurduğun senaryo bu tarayıcıda kalır
    // ------------------------------------------------------------------

    var KAYIT = 'jbFirinSim1';
    function kaydet() {
        clearTimeout(d.kayitZaman);
        d.kayitZaman = setTimeout(function () {
            try {
                localStorage.setItem(KAYIT, JSON.stringify({ s: d.senaryo, u: d.urunler, a: d.ayar, t: d.tohum, k: d.satisKaynak, o: d.oto, g: d.gunluk, gid: d.gid }));
            } catch (e) { /* depolama kapalı ya da dolu */ }
        }, 300);
    }
    function yukle() {
        try {
            var k = JSON.parse(localStorage.getItem(KAYIT) || 'null');
            if (!k || !Array.isArray(k.u)) return false;
            var dort = function (l, ust) { return [0, 1, 2, 3].map(function (j) { return tam(l && l[j], ust); }); };
            d.senaryo = SENARYO.some(function (x) { return x.id === k.s; }) ? k.s : '';
            d.urunler = k.u.slice(0, EN_COK_URUN).map(function (u) {
                return { ad: String((u && u.ad) || '').slice(0, 40), oneri: dort(u && u.oneri, 999), talep: dort(u && u.talep, 999), donuk: tam(u && u.donuk, 9999) };
            });
            d.ayar = M.temiz(Object.assign({}, k.a, { ad: 'yeni' }));
            d.tohum = tam(k.t, 9973) || 1;
            d.satisKaynak = k.k === 'elle' ? 'elle' : 'talep';
            d.oto = k.o !== false;
            d.gunluk = (Array.isArray(k.g) ? k.g : []).filter(function (g) {
                if (g && g.tur === 'satir' && !g.ad && g.r) g.ad = g.r.ad;
                return g && typeof g.m === 'number' && g.m >= 0 && g.m <= UZUN && /^(sat|pisir|cikar|satir)$/.test(g.tur) && typeof g.ad === 'string';
            }).map(function (g) { return { m: g.m, tur: g.tur, ad: g.ad, n: tam(g.n, 999), yc: !!g.yc, id: tam(g.id, 1e9) }; }).slice(0, 3000);
            d.gid = tam(k.gid, 1e9);
            d.gunluk.forEach(function (g) { if (g.id > d.gid) d.gid = g.id; });
            d.gunluk.forEach(function (g) { if (!g.id) g.id = ++d.gid; });
            return true;
        } catch (e) { return false; }
    }

    // ------------------------------------------------------------------
    // Oynatma
    // ------------------------------------------------------------------

    function git(m) {
        m = Math.max(0, Math.min(UZUN, Math.round(m)));
        if (!d.W || m < d.W.m) d.W = kos(m, d.oto);
        else while (d.W.m < m) adim(d.W, d.oto);
        ciz();
    }

    function yenidenHesapla() {
        var m = d.W ? d.W.m : 0;
        d.surum++;
        d.W = kos(m, d.oto);
        ciz();
    }

    function eylemAnahtarlari(W) {
        var a = {};
        W.satir.forEach(function (r) { if (eylemli(r)) a[anahtar(r)] = 1; });
        return a;
    }
    function yeniGeldi(once, sonra) { for (var k in sonra) if (!once[k]) return true; return false; }

    function kare(t) {
        d.kare = 0;
        if (!d.calisiyor) return;
        var gecen = d.sonKare ? Math.min(250, t - d.sonKare) : 0;
        d.sonKare = t;
        d.birikim += gecen * d.hiz / 1000;
        var n = Math.floor(d.birikim);
        d.birikim -= n;
        var W = d.W, once = eylemAnahtarlari(W), dur = false;
        while (n-- > 0 && W.m < UZUN) {
            adim(W, d.oto);
            if (!d.oto) {
                var sonra = eylemAnahtarlari(W);
                if (yeniGeldi(once, sonra)) { dur = true; vurgula(once, sonra); break; }
                once = sonra;
            }
        }
        if (dur || W.m >= UZUN) durdur();
        ciz();
        if (d.calisiyor) d.kare = requestAnimationFrame(kare);
    }

    function vurgula(once, sonra) {
        d.yeniVurgu = {};
        for (var k in sonra) if (!once[k]) d.yeniVurgu[k] = 1;
    }

    function oynat() {
        if (d.calisiyor) return;
        if (!d.W.u.length) return;
        if (d.W.m >= UZUN) d.W = kos(0, d.oto);
        d.yeniVurgu = {};
        d.calisiyor = true;
        d.sonKare = 0;
        d.birikim = 0;
        d.kare = requestAnimationFrame(kare);
        ciz();
    }
    function durdur() {
        if (d.kare) cancelAnimationFrame(d.kare);
        d.kare = 0;
        if (!d.calisiyor) return;
        d.calisiyor = false;
        ciz();
    }

    /* Sonraki öneri: yeni bir öneri çıkana ya da Asistan'a uyulurken bir işlem yapılana kadar ileri */
    function sonraki() {
        durdur();
        var W = d.W;
        if (!W.u.length) return;
        var once = eylemAnahtarlari(W), islem = W.uygulanan.length;
        while (W.m < UZUN) {
            adim(W, d.oto);
            var sonra = eylemAnahtarlari(W);
            if (yeniGeldi(once, sonra)) { if (!d.oto) vurgula(once, sonra); break; }
            if (d.oto && W.uygulanan.length > islem) break;
            once = sonra;
        }
        ciz();
    }

    /* Elle olay şimdiki dakikaya eklenir. Sonraki olaylar silinmez: geri sarıp araya olay eklenebilir */
    function elleIslem(g) {
        durdur();
        var W = d.W;
        if (!W || W.m < 0) return;
        var x = g.ad ? urunBul(W, g.ad) : null;
        if (g.tur === 'cikar' && x && x.raf <= 0) { elleNot('Rafta ' + x.ad + ' yok, atığa çıkılacak bir şey yok.'); return; }
        if (g.tur === 'pisir' && x && x.donuk <= 0) { elleNot('Donukta ' + x.ad + ' kalmadı.'); return; }
        g.m = W.m;
        g.id = ++d.gid;
        d.gunluk.push(g);
        olayUygula(W, g, W.m, d.oto);
        W.u.forEach(function (y) { y.seri[W.m] = y.raf; });
        d.yeniVurgu = {};
        tahminTazele();
        kaydet();
        ciz();
    }

    function olaySil(id) {
        durdur();
        d.gunluk = d.gunluk.filter(function (g) { return g.id !== id; });
        var m = d.W ? d.W.m : 0;
        d.surum++;
        d.W = kos(m, d.oto);
        tahminTazele();
        kaydet();
        ciz();
    }

    function modDegis(oto) {
        if (d.oto === oto) return;
        durdur();
        if (!oto && d.W) {
            // Asistan'a uyulan buraya kadarki gün elle günlüğe geçer: geri sarınca aynı gün gelir
            var simdi = d.W.m;
            var gelecek = d.gunluk.filter(function (g) { return g.m > simdi && g.tur !== 'satir'; });
            d.gunluk = otoGunlugu(simdi).concat(gelecek);
        } else {
            d.gunluk = d.gunluk.filter(function (g) { return g.tur !== 'satir'; });
        }
        d.oto = oto;
        yenidenHesapla();
        kaydet();
    }

    /* Asistan'a uyulan günün işlemleri, kullanıcının olaylarıyla aynı sırada elle günlüğüne */
    function otoGunlugu(hedef) {
        var W = dunyaKur();
        W.kayit = [];
        while (W.m < hedef) adim(W, true);
        W.kayit.forEach(function (g) { if (!g.id) g.id = ++d.gid; });
        return W.kayit;
    }

    // ------------------------------------------------------------------
    // Sıradaki öneri (durunca, boş listede)
    // ------------------------------------------------------------------

    function siradakiBul() {
        var W = d.W;
        var k = d.surum + ':' + W.m + ':' + d.gunluk.length + ':' + (d.oto ? 1 : 0);
        if (d.siradakiAnahtar === k) return d.siradaki;
        d.siradakiAnahtar = k;
        d.siradaki = null;
        var K = kos(W.m, d.oto), say = K.yeni.length;
        while (K.m < UZUN && K.m < W.m + 600) {
            adim(K, d.oto);
            if (K.yeni.length > say) { d.siradaki = K.yeni[say]; break; }
        }
        return d.siradaki;
    }

    // ------------------------------------------------------------------
    // Çizim
    // ------------------------------------------------------------------

    function hapGrubu(ad, etiket, secenekler, secili, sinif) {
        return '<div class="fs-haplar' + (sinif ? ' ' + sinif : '') + '" role="radiogroup" aria-label="' + kacir(etiket) + '" data-grup="' + ad + '">' +
            secenekler.map(function (s) {
                var acik = String(s[0]) === String(secili);
                return '<button type="button" class="fs-hap-d" role="radio" data-deger="' + kacir(s[0]) + '" aria-checked="' + acik + '" tabindex="' + (acik ? 0 : -1) + '">' + kacir(s[1]) + '</button>';
            }).join('') + '</div>';
    }

    function iskelet() {
        kok.innerHTML =
            '<section class="as-kart" aria-labelledby="fsBaslik">' +
                '<div class="as-kart__bas"><div class="as-kart__baslik"><h2 id="fsBaslik">Fırın Pişirme Simülasyonu</h2>' +
                '<p>Asistan\'ın yeni yöntemi bir gün boyunca. Hesap Asistan\'daki motorun kendisi: burada ne görüyorsan kontrol panelindeki fırın bildiriminde de o çıkar.</p></div></div>' +
                '<ol class="fs-kurallar">' +
                    '<li><b>1</b><span><strong>Dilimden önce pişir</strong>Her dilimin önerisi dilim başlamadan fırına girer. Program ve süre kılavuzdan.</span></li>' +
                    '<li><b>2</b><span><strong>4 saatte atığa çık</strong>Pişen ürün panele girdiği andan 4 saat sonra, satılmadıysa atığa çıkılır.</span></li>' +
                    '<li><b>3</b><span><strong>Önce eski parti satılır</strong>Raftan düşen adet en eski partiden düşer. Eski parti satılınca hatırlatma kalkar.</span></li>' +
                    '<li><b>4</b><span><strong>Az kalınca tane tane ekle</strong><span id="fsKural4"></span></span></li>' +
                '</ol>' +
            '</section>' +

            '<section class="as-kart" aria-label="Simülasyon">' +
                '<div class="fs-ust">' +
                    '<div class="fs-grup"><span class="fs-etiket" id="fsSenaryoEtk">Senaryo</span><div id="fsSenaryo"></div></div>' +
                    '<div class="fs-grup"><span class="fs-etiket">Kim Uygular</span><div id="fsMod"></div></div>' +
                    '<div class="fs-grup"><span class="fs-etiket">Satışlar</span><div id="fsSatis"></div></div>' +
                '</div>' +
                '<div class="fs-oynatici">' +
                    '<div class="fs-saat"><button type="button" class="fs-saat__dugme" id="fsSaat" title="Saati yaz">07:00</button>' +
                        '<input type="text" class="fs-saat__gir" id="fsSaatGir" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="09:30" aria-label="Saat yaz, örneğin 09:30" hidden>' +
                        '<span id="fsDilim"></span></div>' +
                    '<div class="fs-kontrol">' +
                        '<button type="button" class="as-dugme fs-ikon" id="fsBasa" aria-label="Başa dön" title="Başa dön">' + IKON.basa + '</button>' +
                        '<button type="button" class="as-dugme as-dugme--ana fs-oynat" id="fsOynat"></button>' +
                        '<button type="button" class="as-dugme" id="fsSonraki" title="Bir sonraki öneriye git">' + IKON.sonraki + '<span>Sonraki Öneri</span></button>' +
                    '</div>' +
                    '<div class="fs-hiz"><span class="fs-etiket">1 Saniyede</span><div id="fsHiz"></div></div>' +
                '</div>' +
                '<div class="fs-elle" id="fsElle"></div>' +
                '<div class="fs-olcu" id="fsOlcu"></div>' +
                '<div class="fs-govde">' +
                    '<div class="fs-sol">' +
                        '<div class="fs-lejant" aria-hidden="true">' +
                            '<span><i class="is-alan"></i>Raf</span>' +
                            '<span><i style="color:var(--mavi)"></i>Rafta parti</span>' +
                            '<span><i style="color:var(--mor)"></i>Ek pişirme</span>' +
                            '<span><i style="color:var(--yesil)"></i>Satılıp bitti</span>' +
                            '<span><i style="color:var(--kirmizi)"></i>Atığa çıktı</span>' +
                            '<span><i class="is-cizgi"></i>Atık saatine kalan</span>' +
                            '<span><i class="is-tik"></i>Kaçan satış</span>' +
                        '</div>' +
                        '<div class="fs-zaman" id="fsZaman"></div>' +
                    '</div>' +
                    '<aside class="fs-sag" aria-labelledby="fsSagBaslik">' +
                        '<div class="fs-sag__bas"><h3 class="fs-baslik3" id="fsSagBaslik">Asistan Ne Diyor</h3><span class="fs-not" id="fsSagNot"></span></div>' +
                        '<div class="fs-oneriler" id="fsOneriler"></div>' +
                    '</aside>' +
                '</div>' +
                '<div class="fs-olaylar">' +
                    '<div class="fs-sag__bas fs-olaylar__bas"><div><h3 class="fs-baslik3">Olaylar</h3><span class="fs-not">Dokun, o ana git. Kendi eklediğini çarpıyla silersin.</span></div><div id="fsOlayFiltre"></div></div>' +
                    '<ol id="fsOlaylar"></ol>' +
                '</div>' +
            '</section>' +

            '<section class="as-kart" aria-labelledby="fsAyarBaslik">' +
                '<div class="as-kart__bas"><div class="as-kart__baslik"><h2 id="fsAyarBaslik">Senaryo ve Ayarlar</h2>' +
                '<p>Sayıları değiştir, gün yeniden hesaplanır. Talep müşterinin istediği adet: raf boşsa satış kaçar. Ayarlar Asistan\'daki Fırın &gt; Yeni ile aynı.</p></div>' +
                '<button type="button" class="as-dugme as-dugme--kucuk" id="fsKaristir" title="Satış saatlerini yeniden dağıt">' + IKON.karistir + '<span>Başka Gün</span></button></div>' +
                '<div class="fs-ayar__govde">' +
                    '<div class="fs-urunler" id="fsUrunler"></div>' +
                    '<div class="fs-ayarlar" id="fsAyarlar"></div>' +
                '</div>' +
            '</section>';
    }

    function ustCiz() {
        el('fsSenaryo').innerHTML = hapGrubu('senaryo', 'Senaryo', SENARYO.map(function (s) { return [s.id, s.ad]; }), d.senaryo);
        el('fsMod').innerHTML = hapGrubu('mod', 'Kim uygular', [['oto', 'Asistan\'a Uy'], ['elle', 'Kendim Yaparım']], d.oto ? 'oto' : 'elle');
        el('fsHiz').innerHTML = hapGrubu('hiz', 'Hız', HIZLAR.map(function (h) { return [h, h + ' dk']; }), d.hiz);
        el('fsSatis').innerHTML = hapGrubu('satis', 'Satışlar', [['talep', 'Talepten'], ['elle', 'Yalnız Elle']], d.satisKaynak);
        el('fsOlayFiltre').innerHTML = hapGrubu('olayFiltre', 'Olay süzgeci', [['hepsi', 'Hepsi'], ['satissiz', 'Satış Hariç'], ['benim', 'Benim']], d.olayFiltre);
        el('fsKural4').textContent = d.ayar.tolerans
            ? 'Öneri bittiyse raf ' + (d.ayar.esik ? d.ayar.esik + ' adede inince' : 'bitince') + ' önerinin en çok %' + d.ayar.tolerans + '\'si, ' + d.ayar.ileri + ' dk yetecek kadar.'
            : 'Ek pişirme kapalı: dilim önerisinden fazlası istenmez.';
    }

    function urunlerCiz() {
        var h = d.urunler.map(function (u, i) {
            var pr = M.program(u.ad);
            var satir = function (alan, etiket) {
                return '<span>' + etiket + '</span>' + [0, 1, 2, 3].map(function (j) {
                    return '<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="3" autocomplete="off" data-i="' + i + '" data-alan="' + alan + '" data-j="' + j + '" value="' + tam(u[alan][j], 999) + '" aria-label="' +
                        kacir((u.ad || 'Ürün') + ', ' + etiket + ' ' + M.dkYazi(M.DILIM[j].bas * 60)) + '">';
                }).join('');
            };
            return '<div class="fs-urun" data-i="' + i + '">' +
                '<div class="fs-urun__bas">' +
                    '<label class="fs-girdi fs-ad"><span>Ürün</span><input type="text" maxlength="40" autocomplete="off" data-i="' + i + '" data-alan="ad" value="' + kacir(u.ad) + '"></label>' +
                    '<label class="fs-girdi fs-donuk"><span>Donuk</span><input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" data-i="' + i + '" data-alan="donuk" value="' + tam(u.donuk, 9999) + '"></label>' +
                    '<button type="button" class="fs-sil" data-sil="' + i + '" aria-label="' + kacir((u.ad || 'Ürün') + ' sil') + '" title="Ürünü sil">' + IKON.sil + '</button>' +
                '</div>' +
                '<div class="fs-tablo"><span></span>' + [0, 1, 2, 3].map(function (j) {
                    return '<span class="is-saat">' + String(M.DILIM[j].bas).padStart(2, '0') + '-' + String(M.DILIM[j].son).padStart(2, '0') + '</span>';
                }).join('') + satir('oneri', 'Öneri') + satir('talep', 'Talep') + '</div>' +
                '<p class="fs-program" data-program="' + i + '">' + programYazi(pr) + '</p>' +
            '</div>';
        }).join('');
        if (d.satisKaynak === 'elle') h = '<p class="fs-urun-not">Satışlar yalnız elle: talep sayıları kullanılmıyor. Üstten Talepten seçersen geri gelir.</p>' + h;
        el('fsUrunler').classList.toggle('is-elle', d.satisKaynak === 'elle');
        h += '<button type="button" class="fs-ekle" id="fsEkle"' + (d.urunler.length >= EN_COK_URUN ? ' disabled' : '') + '>' + IKON.arti + '<span>Ürün Ekle</span></button>';
        el('fsUrunler').innerHTML = h;
    }

    function programYazi(pr) {
        return pr.p ? 'Kılavuz: ' + pr.ad + ', ' + pr.p + ' · ' + (pr.coz ? pr.coz + ' dk çözdür, ' : '') + pr.dk + ' dk pişir · tepside ' + pr.tepsi
            : 'Kılavuzda programı yok: 15 dk sayılır.';
    }

    function ayarlarCiz() {
        var a = d.ayar;
        var h = AYAR_GRUP.map(function (g) {
            return '<div class="fs-ayar"><span class="fs-etiket">' + g.baslik + '</span>' + hapGrubu('ayar-' + g.alan, g.baslik, g.secenek, a[g.alan]) + '</div>';
        }).join('');
        h += '<button type="button" class="as-anahtar" role="switch" id="fsDilimSonu" aria-checked="' + (a.dilimSonu ? 'true' : 'false') + '">' +
            '<span class="as-anahtar__ray"></span><span>Dilimde hiç satılmadıysa dilim sonunda çıkar</span></button>';
        h += '<div class="fs-tahmin" id="fsTahmin"></div>';
        el('fsAyarlar').innerHTML = h;
        tahminCiz();
    }

    function tahminCiz() {
        var t = d.tahmin, kutu = el('fsTahmin');
        if (!kutu || !t) return;
        kutu.innerHTML = '<span class="fs-etiket">Asistan\'a Uyulursa Gün Sonu</span>' +
            '<div class="fs-tahmin__sayilar">' +
                '<div><b>' + t.atik + '</b><span>Atık' + (t.pisen ? ', %' + t.atikOran : '') + '</span></div>' +
                '<div><b>' + t.kacan + '</b><span>Kaçan satış</span></div>' +
                '<div><b>' + t.ek + '</b><span>Ek pişirme</span></div>' +
            '</div>' +
            '<p>' + (t.talep ? t.satilan + ' / ' + t.talep + ' talep karşılandı.' : 'Talep yok.') +
            (t.atik && !t.kacan ? ' Atık çoğunlukla öneriden: öneri talepten fazla.' : '') + '</p>';
    }

    function saatEtiketleri() {
        var h = '<span class="fs-eksen__saat is-ilk" style="left:0">07</span>';
        for (var s = 8; s <= 24; s += 2) {
            var x = Math.min(100, (s * 60 - BAS) / UZUN * 100);
            h += '<span class="fs-eksen__saat' + (s % 4 === 0 ? ' is-ana' : ' is-ara') + (s === 24 ? ' is-son' : '') + '" style="left:' + x.toFixed(3) + '%">' + String(s).padStart(2, '0') + '</span>';
        }
        return h;
    }

    function bantlar() {
        var s = '<rect class="fs-bant fs-bant--once" x="0" y="0" width="' + (480 - BAS) + '" height="64"/>';
        for (var j = 0; j < 4; j++) {
            var x0 = M.DILIM[j].bas * 60 - BAS;
            s += '<rect class="fs-bant' + (j % 2 ? ' fs-bant--tek' : '') + '" x="' + x0 + '" y="0" width="' + Math.min(240, UZUN - x0) + '" height="64"/>';
        }
        return s;
    }

    function yY(v, ymax) { return (40 - Math.min(v, ymax) / ymax * 36).toFixed(1); }

    function izlerKur() {
        var W = d.W, z = el('fsZaman');
        var h = '<div class="fs-etk fs-etk--eksen"><span>Saat</span></div>' +
            '<div class="fs-eksen" id="fsEksen" role="slider" tabindex="0" aria-label="Simülasyon saati" aria-valuemin="0" aria-valuemax="' + UZUN + '">' +
            saatEtiketleri() + '<span class="fs-eksen__ray"><span class="fs-eksen__dolu"></span></span><span class="fs-eksen__tut"></span></div>';
        if (!W.u.length) {
            h += '<div class="fs-izbos"><strong>Senaryoda ürün yok</strong><span>Aşağıdan ürün ekle, öneri ve talebini yaz.</span>' +
                '<button type="button" class="as-dugme as-dugme--kucuk" data-git-ekle>' + IKON.arti + '<span>Ürün Ekle</span></button></div>';
        }
        W.u.forEach(function (x, i) {
            var ymax = d.olcek[i] || 4;
            var hedef = '';
            for (var j = 0; j < 4; j++) {
                if (!x.oneri[j]) continue;
                var x0 = M.DILIM[j].bas * 60 - BAS, y = yY(x.oneri[j], ymax);
                hedef += '<line class="fs-hedef" x1="' + x0 + '" x2="' + Math.min(UZUN, x0 + 240) + '" y1="' + y + '" y2="' + y + '"/>';
            }
            h += '<div class="fs-etk"><strong title="' + kacir(x.ad) + '">' + kacir(x.ad) + '</strong><span data-raf></span></div>' +
                '<div class="fs-iz" data-i="' + i + '" title="Dokun, o saate git">' +
                    '<svg viewBox="0 0 ' + UZUN + ' 64" preserveAspectRatio="none" aria-hidden="true">' + bantlar() + hedef +
                    '<path class="fs-alan" d=""/><path class="fs-cizgi" d=""/><g class="fs-kacan"></g><g class="fs-partiler"></g></svg>' +
                    '<div class="fs-rozetler"></div>' +
                '</div>';
        });
        z.innerHTML = h;
        d.izler = W.u.map(function (x, i) {
            var iz = z.querySelector('.fs-iz[data-i="' + i + '"]');
            return {
                alan: iz.querySelector('.fs-alan'), cizgi: iz.querySelector('.fs-cizgi'), kacan: iz.querySelector('.fs-kacan'),
                partiler: iz.querySelector('.fs-partiler'), rozet: iz.querySelector('.fs-rozetler'),
                raf: iz.previousElementSibling.querySelector('[data-raf]'), w: null, kacanSay: -1, cikisSay: -1, partiImza: '', m: -2
            };
        });
    }

    /* Motorun atık saati: aynı dakikadaki parçaların en erkeni (4 saat ya da satışsız dilim sonu) */
    function atikSaati(W, x, p) {
        var k = W.D && W.D.u[x.ad], en = null;
        if (k) k.p.forEach(function (q) {
            if (q.k <= 0 || Math.abs(q.z - an(p.m)) > DK) return;
            var b = (M.bitis(q, x.satis, d.ayar, T0) - T0) / DK - BAS;
            if (en === null || b < en) en = b;
        });
        if (en === null) en = p.m + M.OMUR_DK;
        return Math.min(en, GUN_SONU - BAS);
    }

    function izCiz(x, r, i, W) {
        var ymax = d.olcek[i] || 4;
        if (r.w !== W) { r.w = W; r.kacanSay = -1; r.cikisSay = -1; r.partiImza = ''; r.m = -2; }
        if (r.m !== W.m) {
            r.m = W.m;
            var s = x.seri, son = Math.min(UZUN, W.m + 1);
            var c = 'M0 ' + yY(s[0], ymax);
            for (var m = 1; m <= W.m; m++) if (s[m] !== s[m - 1]) c += 'H' + m + 'V' + yY(s[m], ymax);
            c += 'H' + son;
            r.cizgi.setAttribute('d', c);
            r.alan.setAttribute('d', c + 'V40H0Z');
        }
        if (r.kacanSay !== x.kacanM.length) {
            r.kacanSay = x.kacanM.length;
            var k = '', onceki = -1;
            x.kacanM.forEach(function (m) { if (m !== onceki) k += '<line x1="' + (m + 0.5) + '" x2="' + (m + 0.5) + '" y1="34" y2="42"/>'; onceki = m; });
            r.kacan.innerHTML = k;
        }
        // Partiler: canlı olanlar her dakika uzar
        var pi = W.m + ':' + x.partiler.length + ':' + x.raf;
        if (r.partiImza !== pi) {
            r.partiImza = pi;
            var p = '';
            x.partiler.forEach(function (q) {
                var y = 46 + q.iz * 6, bitti = q.son != null;
                var bit = bitti ? Math.max(q.son, q.m + 1) : W.m + 1;
                var sinif = bitti ? (q.cikis ? 'atik' : 'satildi') : (q.ek ? 'ek' : 'rafta');
                var satilan = q.a - q.k - q.cikis;
                var bilgi = saat(q.m) + ' partisi: ' + q.a + ' pişti, ' + satilan + ' satıldı' + (q.cikis ? ', ' + q.cikis + ' atık' : '') + (bitti ? '' : ', ' + q.k + ' rafta');
                p += '<rect class="fs-p fs-p--' + sinif + '" x="' + q.m + '" y="' + y + '" width="' + Math.max(1, bit - q.m) + '" height="4"><title>' + kacir(bilgi) + '</title></rect>';
                if (!bitti) {
                    var b = atikSaati(W, x, q);
                    if (b > bit) p += '<line class="fs-hayal" x1="' + bit + '" x2="' + b + '" y1="' + (y + 2) + '" y2="' + (y + 2) + '"/>';
                }
            });
            r.partiler.innerHTML = p;
        }
        if (r.cikisSay !== x.cikisM.length) {
            r.cikisSay = x.cikisM.length;
            r.rozet.innerHTML = x.cikisM.map(function (c) {
                var yuzde = c.m / UZUN * 100;
                return '<span class="fs-rozet' + (yuzde > 92 ? ' is-sag' : yuzde < 6 ? ' is-sol' : '') + '" style="left:' + yuzde.toFixed(2) + '%">−' + c.n + '</span>';
            }).join('');
        }
        r.raf.textContent = 'Raf ' + x.raf + ' · Donuk ' + x.donuk;
    }

    function olcuCiz(W) {
        var s = olc(W);
        var kutular = [
            ['Atık', s.atik, s.pisen ? '%' + s.atikOran + ' pişenin' : 'Henüz pişen yok', s.atik ? 'is-kotu' : (s.pisen ? 'is-iyi' : '')],
            ['Satılan', s.satilan, s.talep ? s.talep + ' talepten' : 'Talep yok', ''],
            ['Kaçan Satış', s.kacan, s.kacan ? 'Raf boşken gelen' : 'Raf hiç boş kalmadı', s.kacan ? 'is-kotu' : ''],
            ['Ek Pişirme', s.ek, 'Öneriden fazla pişen', ''],
            ['Öneriye Uyum', s.uyum === null ? '-' : '%' + s.uyum, s.oneri ? s.uyan + ' / ' + s.oneri + ' öneri' : 'Dilim başlamadı', '']
        ];
        var imza = JSON.stringify(kutular);
        if (imza === d.olcuImza) return;
        d.olcuImza = imza;
        el('fsOlcu').innerHTML = kutular.map(function (k) {
            return '<div class="fs-olc ' + k[3] + '"><span>' + k[0] + '</span><strong>' + k[1] + '</strong><small>' + kacir(k[2]) + '</small></div>';
        }).join('');
    }

    function dilimYazi(W) {
        var dk = BAS + W.m;
        if (W.m >= UZUN) return 'Gün bitti';
        if (dk >= GUN_SONU) return 'Gün sonu: fırın ürünü satılmaz';
        if (dk < 480) return '08:00 dilimine ' + sureYazi(480 - dk);
        var j = M.dilimNo(dk);
        return M.dkYazi(M.DILIM[j].bas * 60) + '-' + M.dkYazi(M.DILIM[j].son * 60) + ' dilimi · ' + sureYazi(M.DILIM[j].son * 60 - dk) + ' kaldı';
    }

    function oneriHtml(r, uyg, yeni) {
        var sev = r.seviye;
        var ust = '<div class="fs-oneri__ust"><span class="fs-hap">' + (uyg ? 'UYGULANDI · ' + saat(r.m) : kacir(ETIKET[sev] || 'ÖNERİ')) + '</span>' +
            '<span class="fs-oneri__miktar">' + kacir(uyg ? r.miktar : miktarYazi(r)) + '</span></div>';
        var eylem = !uyg && !d.oto && eylemli(r)
            ? '<div class="fs-oneri__eylem"><button type="button" class="as-dugme as-dugme--kucuk as-dugme--ana" data-uygula="' + kacir(anahtar(r)) + '">Uygula</button></div>' : '';
        return '<article class="fs-oneri fs-oneri--' + kacir(sev) + (uyg ? ' is-uygulandi' : '') + (yeni ? ' is-yeni' : '') + '" data-anahtar="' + kacir(uyg ? 'u|' + r.m + '|' + r.ad : anahtar(r)) + '">' +
            ust + '<strong class="fs-oneri__ad">' + kacir(r.ad) + '</strong>' + (r.sebep ? '<p>' + kacir(r.sebep) + '</p>' : '') + eylem + '</article>';
    }

    function onerilerCiz(W) {
        var bekleyen = W.satir;
        var uyg = W.uygulanan.filter(function (u) { return u.m <= W.m && W.m - u.m < UYGULANAN_DK; }).slice(-6).reverse();
        var sira = !bekleyen.length && !d.calisiyor && W.m < UZUN && W.u.length ? siradakiBul() : null;
        var imza = JSON.stringify([bekleyen.map(function (r) { return [anahtar(r), r.pisir, r.cikar, r.sebep]; }), uyg.map(function (u) { return [u.m, u.ad, u.miktar]; }),
            d.oto, d.calisiyor, sira, W.m >= UZUN, W.u.length, Object.keys(d.yeniVurgu).join(',')]);
        if (imza === d.satirImza) return;
        d.satirImza = imza;
        var kutu = el('fsOneriler');
        var h = bekleyen.map(function (r) { return oneriHtml(r, false, !!d.yeniVurgu[anahtar(r)]); }).join('');
        if (!bekleyen.length) {
            var alt = !W.u.length ? 'Senaryoya ürün ekle.'
                : W.m >= UZUN ? 'Gün bitti. Başa dönüp ayarları değiştirerek yeniden dene.'
                : sira ? 'Sıradaki: ' + saat(sira.m) + ' · ' + sira.ad + ', ' + (sira.c ? 'atığa çıkış' + (sira.p ? ' ve pişirme' : '') : (TUR_YAZI[sira.tur] || 'öneri'))
                : d.calisiyor ? 'Asistan rafı izliyor.' : 'Bugün başka öneri yok.';
            h += '<div class="fs-bos">' + IKON.tik + '<strong>Şu an yapılacak bir şey yok</strong><span>' + kacir(alt) + '</span></div>';
        }
        if (uyg.length) h += '<span class="fs-etiket fs-ara">Son Uygulananlar</span>' + uyg.map(function (u) { return oneriHtml(u, true, false); }).join('');
        // Yeni gelen satırlar kısa bir girişle; aynı kalanlar yerinde
        var once = d.oncekiAnahtar;
        kutu.innerHTML = h;
        var simdi = {};
        Array.prototype.forEach.call(kutu.querySelectorAll('.fs-oneri'), function (a) {
            var k = a.getAttribute('data-anahtar');
            simdi[k] = 1;
            if (!once[k] && !d.ilkCizim) a.classList.add('is-gir');
        });
        d.oncekiAnahtar = simdi;
        el('fsSagNot').textContent = d.oto ? 'Öneriler anında uygulanıyor' : 'Yeni öneri gelince durur';
    }

    function olaylarCiz(W) {
        var imza = W.ov + ':' + W.olay.length + ':' + d.surum + ':' + d.olayFiltre + ':' + (W === d.sonOlayW) + (d.olayFiltre === 'benim' ? ':' + W.m + ':' + d.gunluk.length : '');
        if (imza === d.olayImza) return;
        d.olayImza = imza;
        d.sonOlayW = W;
        var f = d.olayFiltre;
        var liste = W.olay.filter(function (o) { return f === 'benim' ? !!o.gid : f === 'satissiz' ? o.tur !== 'satis' : true; }).slice(-200).reverse();
        // Benim: saatine gelinmemiş olaylar da (silinebilsin)
        var ileride = f === 'benim' ? d.gunluk.filter(function (g) { return g.m > W.m; }).sort(function (a, b) { return b.m - a.m; }).map(function (g) {
            var n = tam(g.n, 999);
            return { m: g.m, gid: g.id, ad: g.ad, gelecek: true,
                tur: { sat: 'satis', pisir: 'pisir', cikar: 'cikar' }[g.tur] || 'pisir',
                metin: g.tur === 'sat' ? n + ' satış' : g.tur === 'pisir' ? n + ' pişirme' : g.tur === 'cikar' ? n + ' atığa çıkış' : 'Asistan önerisi uygulanacak',
                alt: 'İleride · oynatınca uygulanır' };
        }) : [];
        liste = ileride.concat(liste);
        el('fsOlaylar').innerHTML = liste.length ? liste.map(function (o) {
            return '<li class="fs-olay fs-olay--' + o.tur + (o.gid ? ' is-benim' : '') + (o.gelecek ? ' is-gelecek' : '') + '">' +
                '<button type="button" class="fs-olay__git" data-m="' + o.m + '"><time>' + saat(o.m) + '</time><i></i><span>' +
                (o.ad ? '<b>' + kacir(o.ad) + '</b> ' : '') + kacir(o.metin) + (o.alt ? '<small>' + kacir(o.alt) + '</small>' : '') + '</span></button>' +
                (o.gid ? '<button type="button" class="fs-olay__sil" data-sil-olay="' + o.gid + '" aria-label="Bu olayı sil" title="Sil">' + IKON.sil + '</button>' : '') +
                '</li>';
        }).join('') : '<li class="fs-olay-bos">' + (f === 'benim'
            ? 'Henüz olay eklemedin. Saati seç, ürünü seç; Sat, Pişir ya da Atığa Çık.'
            : 'Oynat\'a bas: satışlar, pişirmeler ve çıkışlar burada akar.') + '</li>';
    }

    function elleCiz() {
        var kutu = el('fsElle'), W = d.W, var_ = !!(W && W.u.length);
        if (var_ && !urunBul(W, d.elleUrun)) d.elleUrun = W.u[0].ad;
        var kapali = var_ ? '' : ' disabled';
        kutu.innerHTML =
            '<div class="fs-elle__bas"><span class="fs-etiket">Olay Ekle</span><span class="fs-not" id="fsElleNot" aria-live="polite"></span></div>' +
            '<div class="fs-elle__govde">' +
                (var_ ? hapGrubu('elle', 'Ürün', W.u.map(function (x) { return [x.ad, x.ad]; }), d.elleUrun, 'fs-elle__urunler')
                      : '<div class="fs-elle__yok">Önce senaryoya ürün ekle.</div>') +
                '<div class="fs-adim"><button type="button" data-adim="-1" aria-label="Azalt"' + kapali + '>' + IKON.eksi + '</button>' +
                '<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="3" id="fsElleAdet" value="' + d.elleAdet + '" aria-label="Adet"' + kapali + '>' +
                '<button type="button" data-adim="1" aria-label="Artır"' + kapali + '>' + IKON.arti + '</button></div>' +
                '<div class="fs-elle__dugmeler">' +
                    '<button type="button" class="as-dugme as-dugme--kucuk" data-elle="sat"' + kapali + '>Sat</button>' +
                    '<button type="button" class="as-dugme as-dugme--kucuk" data-elle="pisir"' + kapali + '>Pişir</button>' +
                    '<button type="button" class="as-dugme as-dugme--kucuk as-dugme--tehlike" data-elle="cikar"' + kapali + '>Atığa Çık</button>' +
                '</div>' +
            '</div>';
        d.elleNotYazi = '';
        elleNotCiz();
    }

    function elleNotCiz() {
        var n = el('fsElleNot');
        if (!n || d.notZaman || !d.W) return;
        var y = 'Saat ' + saat(Math.max(0, d.W.m)) + ' için eklenir. Saati yazmak için saate dokun.' + (d.oto ? ' Asistan hemen tepki verir.' : '');
        if (y !== d.elleNotYazi) { d.elleNotYazi = y; n.textContent = y; }
    }
    function elleNot(metin) {
        var n = el('fsElleNot');
        if (!n) return;
        clearTimeout(d.notZaman);
        n.textContent = metin;
        n.classList.add('is-uyari');
        d.notZaman = setTimeout(function () { d.notZaman = 0; d.elleNotYazi = ''; n.classList.remove('is-uyari'); elleNotCiz(); }, 2400);
    }

    /* Saat: dokun, yaz (0930, 9:30, 21), Enter */
    function saatCoz(v) {
        var t = String(v || '').replace(/[^\d:.]/g, '').replace('.', ':');
        var r = /^(\d{1,2}):(\d{1,2})$/.exec(t) || /^(\d{1,2})(\d{2})$/.exec(t) || /^(\d{1,2})$/.exec(t);
        if (!r) return null;
        var h = Number(r[1]), dk = Number(r[2] || 0);
        if (h === 24 && dk === 0) { h = 23; dk = 59; }
        if (h > 23 || dk > 59) return null;
        return Math.max(0, Math.min(UZUN, h * 60 + dk - BAS));
    }
    function saatAc() {
        durdur();
        var b = el('fsSaat'), g = el('fsSaatGir');
        g.value = b.textContent;
        b.hidden = true;
        g.hidden = false;
        g.focus();
        g.select();
    }
    function saatKapat(uygula_, odak) {
        var b = el('fsSaat'), g = el('fsSaatGir');
        if (g.hidden) return;
        var m = uygula_ ? saatCoz(g.value) : null;
        g.hidden = true;
        b.hidden = false;
        if (odak) b.focus();
        if (m !== null) { d.yeniVurgu = {}; git(m); }
    }

    function ciz() {
        var W = d.W;
        if (!W) return;
        var m = Math.max(0, W.m);
        el('fsZaman').style.setProperty('--s', (m / UZUN).toFixed(5));
        el('fsSaat').textContent = saat(m);
        el('fsDilim').textContent = dilimYazi(W);
        var eksen = el('fsEksen');
        if (eksen) { eksen.setAttribute('aria-valuenow', m); eksen.setAttribute('aria-valuetext', saat(m)); }
        var oyn = el('fsOynat');
        var etiket = d.calisiyor ? 'Duraklat' : W.m >= UZUN ? 'Yeniden' : 'Oynat';
        if (oyn.getAttribute('data-durum') !== etiket) {
            oyn.setAttribute('data-durum', etiket);
            oyn.innerHTML = (d.calisiyor ? IKON.dur : IKON.oynat) + '<span>' + etiket + '</span>';
        }
        oyn.disabled = !W.u.length;
        el('fsSonraki').disabled = !W.u.length || W.m >= UZUN;
        W.u.forEach(function (x, i) { if (d.izler[i]) izCiz(x, d.izler[i], i, W); });
        olcuCiz(W);
        onerilerCiz(W);
        olaylarCiz(W);
        elleNotCiz();
        d.ilkCizim = false;
    }

    // ------------------------------------------------------------------
    // Değişiklikler
    // ------------------------------------------------------------------

    var hesapZaman = 0;
    function senaryoDegisti(hemen) {
        clearTimeout(hesapZaman);
        var calis = function () {
            durdur();
            listeKur();
            d.gunluk = d.gunluk.filter(function (g) { return d.liste.some(function (x) { return x.ad === g.ad; }); });
            tahminKur();
            var m = d.W ? d.W.m : 0;
            d.surum++;
            d.W = kos(m, d.oto);
            izlerKur();
            elleCiz();
            tahminCiz();
            ciz();
            kaydet();
        };
        if (hemen) calis(); else hesapZaman = setTimeout(calis, 180);
    }

    function senaryoSec(id) {
        senaryoYukle(id);
        d.gunluk = [];
        d.W = null;
        ustCiz();
        urunlerCiz();
        senaryoDegisti(true);
        git(0);
    }

    function ayarDegisti() {
        durdur();
        ustCiz();
        senaryoDegisti(true);
    }

    function hapSec(grup, deger) {
        if (grup === 'senaryo') { senaryoSec(deger); return; }
        if (grup === 'mod') { modDegis(deger === 'oto'); ustCiz(); elleCiz(); ciz(); return; }
        if (grup === 'satis') { d.satisKaynak = deger === 'elle' ? 'elle' : 'talep'; ustCiz(); urunlerCiz(); senaryoDegisti(true); return; }
        if (grup === 'olayFiltre') { d.olayFiltre = deger; ustCiz(); ciz(); return; }
        if (grup === 'hiz') { d.hiz = Number(deger); ustCiz(); return; }
        if (grup === 'elle') { d.elleUrun = deger; elleCiz(); return; }
        if (grup.indexOf('ayar-') === 0) {
            var alan = grup.slice(5);
            var a = Object.assign({}, d.ayar);
            a[alan] = Number(deger);
            d.ayar = M.temiz(a);
            ayarlarCiz();
            ayarDegisti();
            var b = el('fsAyarlar').querySelector('[data-grup="' + grup + '"] [aria-checked="true"]');
            if (b) b.focus();
        }
    }

    function olaylar() {
        kok.addEventListener('click', function (e) {
            var b = e.target.closest('button');
            if (!b || !kok.contains(b)) return;
            var grup = b.closest('[data-grup]');
            if (grup && b.classList.contains('fs-hap-d')) { hapSec(grup.getAttribute('data-grup'), b.getAttribute('data-deger')); return; }
            if (b.id === 'fsOynat') { if (d.calisiyor) durdur(); else oynat(); return; }
            if (b.id === 'fsBasa') { durdur(); d.yeniVurgu = {}; git(0); return; }
            if (b.id === 'fsSonraki') { d.yeniVurgu = {}; sonraki(); return; }
            if (b.id === 'fsKaristir') { d.tohum = (d.tohum % 9973) + 1; senaryoDegisti(true); return; }
            if (b.id === 'fsDilimSonu') {
                d.ayar = M.temiz(Object.assign({}, d.ayar, { dilimSonu: !d.ayar.dilimSonu }));
                b.setAttribute('aria-checked', d.ayar.dilimSonu ? 'true' : 'false');
                ayarDegisti();
                return;
            }
            if (b.id === 'fsEkle' || b.hasAttribute('data-git-ekle')) {
                if (d.urunler.length >= EN_COK_URUN) return;
                d.urunler.push({ ad: 'Ürün ' + (d.urunler.length + 1), oneri: [10, 6, 6, 2], talep: [8, 6, 4, 2], donuk: 100 });
                d.senaryo = '';
                ustCiz();
                urunlerCiz();
                senaryoDegisti(true);
                var girdi = el('fsUrunler').querySelector('.fs-urun:last-of-type input[data-alan="ad"]');
                if (girdi) { girdi.focus({ preventScroll: true }); girdi.select(); girdi.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
                return;
            }
            if (b.hasAttribute('data-sil')) {
                d.urunler.splice(Number(b.getAttribute('data-sil')), 1);
                d.senaryo = '';
                ustCiz();
                urunlerCiz();
                senaryoDegisti(true);
                return;
            }
            if (b.hasAttribute('data-uygula')) {
                var k = b.getAttribute('data-uygula');
                var r = d.W.satir.filter(function (x) { return anahtar(x) === k; })[0];
                if (r) elleIslem({ tur: 'satir', ad: r.ad });
                return;
            }
            if (b.hasAttribute('data-adim')) {
                d.elleAdet = Math.max(1, Math.min(999, d.elleAdet + Number(b.getAttribute('data-adim'))));
                el('fsElleAdet').value = d.elleAdet;
                return;
            }
            if (b.hasAttribute('data-elle')) {
                elleIslem({ tur: b.getAttribute('data-elle'), ad: d.elleUrun, n: d.elleAdet });
                return;
            }
            if (b.hasAttribute('data-sil-olay')) { olaySil(Number(b.getAttribute('data-sil-olay'))); return; }
            if (b.id === 'fsSaat') { saatAc(); return; }
            if (b.classList.contains('fs-olay__git')) { durdur(); d.yeniVurgu = {}; git(Number(b.getAttribute('data-m'))); }
        });

        // Hap grupları: ok tuşlarıyla gezinme (radiogroup)
        kok.addEventListener('keydown', function (e) {
            var b = e.target.closest && e.target.closest('.fs-hap-d');
            if (!b) return;
            var ok = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
            if (!ok) return;
            var dugmeler = Array.prototype.slice.call(b.parentNode.querySelectorAll('.fs-hap-d'));
            var i = (dugmeler.indexOf(b) + ok + dugmeler.length) % dugmeler.length;
            e.preventDefault();
            var grup = b.parentNode.getAttribute('data-grup');
            hapSec(grup, dugmeler[i].getAttribute('data-deger'));
            var yeni = kok.querySelector('[data-grup="' + grup + '"] [data-deger="' + dugmeler[i].getAttribute('data-deger').replace(/"/g, '\\"') + '"]');
            if (yeni) yeni.focus();
        });

        // Senaryo düzenleyici
        el('fsUrunler').addEventListener('input', function (e) {
            var g = e.target;
            var i = Number(g.getAttribute('data-i')), alan = g.getAttribute('data-alan');
            var u = d.urunler[i];
            if (!u || !alan) return;
            if (alan === 'ad') {
                u.ad = g.value;
                var p = el('fsUrunler').querySelector('[data-program="' + i + '"]');
                if (p) p.textContent = programYazi(M.program(g.value));
            } else {
                var temiz = g.value.replace(/\D/g, '');
                if (temiz !== g.value) g.value = temiz;
                if (alan === 'donuk') u.donuk = Number(temiz) || 0;
                else u[alan][Number(g.getAttribute('data-j'))] = Number(temiz) || 0;
            }
            if (d.senaryo) { d.senaryo = ''; ustCiz(); }
            senaryoDegisti(false);
        });
        el('fsUrunler').addEventListener('focusout', function (e) {
            // Boş bırakılan sayı 0 görünsün
            var g = e.target;
            if (g.matches && g.matches('input[inputmode="numeric"]') && g.value === '') g.value = '0';
        });
        kok.addEventListener('input', function (e) {
            if (e.target.id !== 'fsElleAdet') return;
            var t = e.target.value.replace(/\D/g, '');
            if (t !== e.target.value) e.target.value = t;
            d.elleAdet = Math.max(1, Math.min(999, Number(t) || 1));
        });

        // Zaman ekseni: sürükle ya da ok tuşları; şeride dokununca o saate
        var z = el('fsZaman');
        var surukle = null, bekleyenM = null, kareIstek = 0;
        var dakikaBul = function (e, hedef) {
            var r = hedef.getBoundingClientRect();
            return Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * UZUN);
        };
        var istekle = function (m) {
            bekleyenM = m;
            if (kareIstek) return;
            kareIstek = requestAnimationFrame(function () { kareIstek = 0; if (bekleyenM !== null) git(bekleyenM); bekleyenM = null; });
        };
        z.addEventListener('pointerdown', function (e) {
            var eksen = e.target.closest('.fs-eksen');
            if (!eksen || e.button > 0) return;
            e.preventDefault();
            durdur();
            d.yeniVurgu = {};
            surukle = e.pointerId;
            eksen.setPointerCapture(e.pointerId);
            eksen.focus({ preventScroll: true });
            istekle(dakikaBul(e, eksen));
        });
        z.addEventListener('pointermove', function (e) {
            if (surukle !== e.pointerId) return;
            istekle(dakikaBul(e, el('fsEksen')));
        });
        var birak = function (e) { if (surukle === e.pointerId) surukle = null; };
        z.addEventListener('pointerup', birak);
        z.addEventListener('pointercancel', birak);
        z.addEventListener('click', function (e) {
            var iz = e.target.closest('.fs-iz');
            if (!iz) return;
            durdur();
            d.yeniVurgu = {};
            git(dakikaBul(e, iz));
        });
        z.addEventListener('keydown', function (e) {
            if (e.target.id !== 'fsEksen') return;
            var m = d.W.m, adimlar = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 60, PageDown: -60 };
            if (adimlar[e.key]) m += adimlar[e.key] * (e.shiftKey && Math.abs(adimlar[e.key]) === 1 ? 10 : 1);
            else if (e.key === 'Home') m = 0;
            else if (e.key === 'End') m = UZUN;
            else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (d.calisiyor) durdur(); else oynat(); return; }
            else return;
            e.preventDefault();
            durdur();
            d.yeniVurgu = {};
            git(m);
        });

        var saatGir = el('fsSaatGir');
        saatGir.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); saatKapat(true, true); }
            else if (e.key === 'Escape') { e.preventDefault(); saatKapat(false, true); }
        });
        saatGir.addEventListener('input', function () {
            var t = saatGir.value.replace(/[^\d:.]/g, '');
            if (t !== saatGir.value) saatGir.value = t;
        });
        saatGir.addEventListener('blur', function () { saatKapat(true, false); });

        document.addEventListener('visibilitychange', function () { if (document.hidden) durdur(); });
    }

    function kur() {
        if (d.kurulu) return;
        M = global.FirinMotor;
        if (!M) { kok.innerHTML = '<div class="as-kart"><div class="fs-bos"><strong>Simülasyon yüklenemedi</strong><span>Sayfayı yenile.</span></div></div>'; return; }
        d.kurulu = true;
        d.ayar = M.temiz({ ad: 'yeni' });
        d.ilkCizim = true;
        iskelet();
        if (!yukle()) senaryoYukle('ornek');
        ustCiz();
        urunlerCiz();
        ayarlarCiz();
        olaylar();
        listeKur();
        tahminKur();
        d.W = kos(0, d.oto);
        izlerKur();
        elleCiz();
        tahminCiz();
        ciz();
    }

    // ------------------------------------------------------------------
    // Sekmeler
    // ------------------------------------------------------------------

    var sekmeler = Array.prototype.slice.call(sekmeKok.querySelectorAll('[role="tab"]'));
    function sekmeAc(ad, odakla) {
        sekmeler.forEach(function (b) {
            var acik = b.getAttribute('data-sekme') === ad;
            b.setAttribute('aria-selected', acik ? 'true' : 'false');
            b.tabIndex = acik ? 0 : -1;
            var panel = el(b.getAttribute('aria-controls'));
            if (panel) panel.hidden = !acik;
            if (acik && odakla) b.focus();
        });
        if (ad === 'firin') kur(); else if (d.kurulu) durdur();
        var hash = ad === 'firin' ? '#firin' : (location.hash === '#etiketler' ? '#etiketler' : '');
        if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash);
    }
    sekmeKok.addEventListener('click', function (e) {
        var b = e.target.closest('[role="tab"]');
        if (b) sekmeAc(b.getAttribute('data-sekme'));
    });
    sekmeKok.addEventListener('keydown', function (e) {
        var i = sekmeler.indexOf(document.activeElement);
        if (i < 0) return;
        var j = e.key === 'ArrowRight' ? (i + 1) % sekmeler.length : e.key === 'ArrowLeft' ? (i - 1 + sekmeler.length) % sekmeler.length
            : e.key === 'Home' ? 0 : e.key === 'End' ? sekmeler.length - 1 : -1;
        if (j < 0) return;
        e.preventDefault();
        sekmeAc(sekmeler[j].getAttribute('data-sekme'), true);
    });
    global.addEventListener('hashchange', function () {
        if (location.hash === '#firin') sekmeAc('firin');
        else if (location.hash === '#etiketler') sekmeAc('genel');
    });
    if (location.hash === '#firin') sekmeAc('firin');
})(window);
