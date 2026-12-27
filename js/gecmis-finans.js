/**
 * Finans > Sayım Geçmişi
 * ============================================================================
 *
 * Depo panelinde yapılan sayımların kâr / zararı, alt kategoriye göre. Kasa ve
 * paletler dahil (onlar da faturalanıyor). Seçilen alt kategoriler Döngü
 * tablosuna aktarılır; o tablo Finans'ta açılınca sayımın farkı aynen çıkar.
 *
 * KAYNAKLAR
 *   Sayımlar       js/sayim-gecmisi.js (`sayim_gecmisi` tablosu, Asistan yazar)
 *   Alt kategori   ürün bir Döngü tablosundaysa orası, değilse /stocks cevabı
 *   Fiyat          elle girilen birim fiyat, Döngü satırı, /stocks cevabı
 *   Birim fiyat    kasa ve paletin satış fiyatı yok; kullanıcı girer, hesapta
 *                  `asistan_ayar.sayimBirimFiyat`
 *
 * AKTARIM KURALI (`planla`): fark iki kez sayılmaz. Sistem stoğu panel
 * sayımından SONRA okunduysa düzeltmeyi zaten içerir, fark "Önceki Sayım"
 * olarak eklenir. ÖNCE okunduysa tablodaki fark ile panelin farkı aynı farktır.
 * ============================================================================
 */
(function (global) {
    'use strict';

    var BIRIM_ANAHTAR = 'sayimBirimFiyat';
    var FIYAT_TAZE_MS = 24 * 3600 * 1000;
    var KIMLIK = /^[0-9a-f]{24}$/;
    var DIGER = 'Alt Kategorisi Bilinmeyen';

    var g = {
        acik: false,
        kok: null,
        bilgi: null,            // { a: { altId: [ad, üst, görsel] }, p: { pid: [altId, fiyat, üstü çizili, an, ad, görsel, barkod, demirbaş] } }
        birim: {},              // pid -> elle girilen birim fiyat
        birimYuklendi: false,
        okuma: null,            // { yapilan, toplam } alt kategori ve fiyat okunuyor
        okumaHata: null,
        acikAlt: new Set(),
        secili: new Set(),
        sonHesap: null,
        aktarim: null,
        geriAl: null,
    };

    function cs() { return global.countingSystem || null; }
    function G() { return global.JBSayimGecmisi && global.JBSayimGecmisi.ic; }
    function D() { return global.JBSayimDongu && global.JBSayimDongu.ic; }
    function esc(v) { return G().esc(v); }
    function bekle(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    function yuv(n) { return Math.round(n * 1000) / 1000; }
    function kurus(n) { return Math.round(n * 100) / 100; }
    function dolu(v) { return v !== null && v !== undefined && v !== '' && !isNaN(Number(v)); }
    function zaman(v) { var t = v ? Date.parse(v) : 0; return isNaN(t) ? 0 : t; }
    function azalt() { return global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    function para(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + cs().formatCurrency(Math.abs(n)); }
    function bildir(m, tur, sure) { var c = cs(); if (c && c.showToast) c.showToast(m, tur || 'info', sure || 3500); }

    // ------------------------------------------------------------------
    // Saf hesap: bir ürünün Döngü satırı ne olmalı
    // ------------------------------------------------------------------

    /**
     * @param e         tablodaki satır ya da null: { depo, sistem, ek, sayimAt, sistemAt } (depo önceki sayım dahil)
     * @param kayitlar  [{ fark, fiz, z }] seçili aralıktaki panel sayımları
     * @param stok      bugünkü sistem stoğu, okunamadıysa null
     * @returns {{ tur: 'ayni'|'ek'|'yaz', sistem: number, raf: number, ek: number, net: number }}
     *   ayni: tablo zaten doğru · ek: sayı kalır, yalnız önceki sayım değişir · yaz: sayımın sonucu yazılır
     */
    function planla(e, kayitlar, stok) {
        var l = kayitlar.slice().sort(function (a, b) { return a.z - b.z; });
        var topla = function (x) { return yuv(x.reduce(function (t, k) { return t + k.fark; }, 0)); };
        var net = topla(l);
        var son = l[l.length - 1];
        // Stok okunamadıysa: son sayımdan sonra sistem, sayılan adettir
        var yaz = function () {
            var sistem = dolu(stok) ? Number(stok) : son ? son.fiz : e && dolu(e.sistem) ? Number(e.sistem) : 0;
            return { tur: 'yaz', sistem: sistem, raf: sistem, ek: net, net: net };
        };
        if (!e || !dolu(e.depo) || !dolu(e.sistem)) return yaz();
        var ek = Number(e.ek) || 0;
        var raf = yuv(Number(e.depo) - ek);
        var once = l.filter(function (k) { return k.z <= e.sistemAt; });
        var sonra = l.filter(function (k) { return k.z > e.sistemAt; });
        if (sonra.length && !(e.sayimAt > sonra[sonra.length - 1].z) && topla(sonra) !== yuv(raf - Number(e.sistem))) return yaz();
        var hedef = once.length ? topla(once) : ek;
        return { tur: hedef === ek ? 'ayni' : 'ek', sistem: Number(e.sistem), raf: raf, ek: hedef, net: net };
    }

    function satirDurumu(e) {
        if (!e || typeof e !== 'object') return null;
        var son = zaman(e.lastUpdated);
        return {
            depo: e.warehouseStock, sistem: e.systemStock, ek: Number(e.ekSayim) || 0,
            sayimAt: zaman(e.warehouseStockAt) || son, sistemAt: zaman(e.systemStockAt) || son,
        };
    }

    function planKayitlari(u) {
        return u.kayitlar.map(function (k) { return { fark: yuv(k.fiz - k.sis), fiz: k.fiz, z: G().kayitZamani(k) }; });
    }

    // ------------------------------------------------------------------
    // Alt kategori ve fiyat bilgisi
    // ------------------------------------------------------------------

    function bilgiAnahtari() { return 'jb_gf_bilgi_' + (G().kullanici() || '_'); }

    function bilgiOku() {
        if (g.bilgi) return;
        g.bilgi = { a: {}, p: {} };
        try {
            var h = JSON.parse(localStorage.getItem(bilgiAnahtari()) || 'null');
            if (h && h.a && h.p) g.bilgi = h;
        } catch (e) { /* bozuk kopya: yeniden okunur */ }
    }
    function bilgiYaz() {
        try { localStorage.setItem(bilgiAnahtari(), JSON.stringify(g.bilgi)); } catch (e) { /* kota: yalnız bu açılışta */ }
    }

    function satirKimligi(row) { return String(row.id || row._id || row.product || ''); }

    function demirbasMi(row) {
        var ad = row && row.category && row.category.name ? String(row.category.name.tr || '') : '';
        return /demirba[sş]/i.test(ad);
    }

    /** /stocks satırını bilgiye işler */
    function bilgiAl(row) {
        var d = D();
        var c = cs();
        var pid = satirKimligi(row);
        if (!KIMLIK.test(pid)) return;
        var alt = d.asilAltKategori(row);
        var f = c._extractPriceFieldsFromApiProduct(row) || {};
        if (alt.id) {
            g.bilgi.a[alt.id] = [alt.ad || (g.bilgi.a[alt.id] || [])[0] || '', row.category && row.category.name ? row.category.name.tr || '' : '', alt.g || ''];
        }
        var kayit = [alt.id || '', f.price != null ? Number(f.price) : null, f.struckPrice != null ? Number(f.struckPrice) : null, Date.now()];
        if (!c.productIndex.has(pid)) {
            var h = d.hariciUrun(row);
            kayit.push(h.name, h.image || '', h.barcodes[0] ? h.barcodes[0].code : '');
        }
        if (demirbasMi(row)) kayit[7] = 1;
        g.bilgi.p[pid] = kayit;
    }

    /**
     * Fiyat ve yer önce Döngü tablosundan gelir, tablolar ise sayfa açıldıktan saniyeler sonra iner.
     * O arada son görülen fiyat ve yer kullanılır; yoksa toplam önce başka yazılıp sonra değişiyordu.
     */
    function hazir() {
        var c = cs();
        return !!(c && (c._isindi || c._countingItemsTableReady === false)) || !!g.sureDoldu;
    }
    function sonAnahtari() { return 'jb_gf_son_' + (G().kullanici() || '_'); }
    function sonOku() {
        if (g.son === undefined) {
            try { g.son = JSON.parse(localStorage.getItem(sonAnahtari()) || 'null'); } catch (e) { g.son = null; }
            if (!g.son || !g.son.f || !g.son.g) g.son = null;
        }
        return g.son;
    }
    function sonYaz(h) {
        if (!hazir() || g.sureDoldu || g.okuma || !cs()._financeUseStruckPrice || !h.ozet.urun) return;
        var f = {};
        h.gruplar.forEach(function (gr) { gr.urunler.forEach(function (x) { f[x.u.p] = [x.fiyat, gr.ad]; }); });
        g.son = { f: Object.assign({}, g.son ? g.son.f : null, f), g: h.gruplar.filter(function (x) { return x.guncel; }).map(function (x) { return x.ad; }) };
        try { localStorage.setItem(sonAnahtari(), JSON.stringify(g.son)); } catch (e) { /* kota: yalnız bu açılışta */ }
    }

    /** Hangi ürün hangi Döngü tablosunda: sayıldığı tablo önce gelir */
    function donguYerleri() {
        var c = cs();
        var tablolar = (c.cachedFullData && c.cachedFullData._tables) || {};
        var yer = new Map();
        Object.keys(tablolar).forEach(function (ad) {
            if (!c.isDonguTableName(ad) || (c._isTableTombstoned && c._isTableTombstoned(ad))) return;
            var t = ad === c.currentTableName ? c.countingData : tablolar[ad];
            Object.keys(t || {}).forEach(function (pid) {
                if (!KIMLIK.test(pid) || !t[pid] || typeof t[pid] !== 'object') return;
                var sayildi = dolu(t[pid].warehouseStock);
                var eski = yer.get(pid);
                if (!eski || (sayildi && !eski.sayildi)) yer.set(pid, { ad: ad.slice(6), e: t[pid], sayildi: sayildi });
            });
        });
        return yer;
    }

    /** Alt kategorisi ya da fiyatı bilinmeyen ürünleri /stocks'tan okur; fiyatı bir günden eski olanları tazeler */
    async function bilgiTamamla() {
        if (g.okuma || !hazir()) return;
        var c = cs();
        var d = D();
        if (!d) return;
        bilgiOku();
        var yer = donguYerleri();
        var a = G().ayar();
        var eksik = [];
        var bayat = [];
        var simdi = Date.now();
        G().urunOzetleri(a).forEach(function (u) {
            var b = g.bilgi.p[u.p];
            var y = yer.get(u.p);
            if (b) { if (simdi - b[3] > FIYAT_TAZE_MS) bayat.push(u.p); return; }
            if (y && c._resolveFinancePrice(c._mergeEntryWithPriceCacheForFinance(u.p, y.e))) return;
            eksik.push(u.p);
        });
        var liste = eksik.concat(bayat);
        if (!liste.length) return;
        g.okuma = { yapilan: 0, toplam: liste.length, bekleyen: new Set(eksik) };
        g.okumaHata = null;
        ciz();
        try {
            var api = await d.apiBilgisi();
            for (var i = 0; i < liste.length; i += d.SAYFA) {
                var parca = liste.slice(i, i + d.SAYFA);
                if (i) await bekle(d.SAYFA_ARASI_MS);
                var r = await d.stokIstegi(api, { productIds: parca, warehouseIds: [api.depo], sort: { available: -1 } }, 0);
                d.ogren(r.data);
                r.data.forEach(bilgiAl);
                // Bayi panelinin artık vermediği ürün: her açılışta yeniden sorulmasın
                parca.forEach(function (pid) { if (!g.bilgi.p[pid]) g.bilgi.p[pid] = ['', null, null, Date.now()]; else if (Date.now() - g.bilgi.p[pid][3] > 60000) g.bilgi.p[pid][3] = Date.now(); });
                g.okuma.yapilan = Math.min(liste.length, i + d.SAYFA);
                durumCiz();
            }
            bilgiYaz();
        } catch (e) {
            // Yalnız fiyat tazelenecekse eldeki bilgi yeter, hata gösterilmez
            if (eksik.length) g.okumaHata = (e && e.message) || 'Alt kategoriler okunamadı.';
        } finally {
            g.okuma = null;
            ciz();
        }
    }

    async function birimYukle() {
        if (g.birimYuklendi) return;
        g.birimYuklendi = true;
        var kim = G().kullanici();
        try { g.birim = JSON.parse(localStorage.getItem('jb_gf_birim_' + kim) || '{}') || {}; } catch (e) { g.birim = {}; }
        try {
            var r = await global.jbDb.from('asistan_ayar').select('veri').eq('username', kim).eq('anahtar', BIRIM_ANAHTAR).maybeSingle();
            if (!r.error && r.data && r.data.veri && r.data.veri.v) {
                g.birim = r.data.veri.v;
                localStorage.setItem('jb_gf_birim_' + kim, JSON.stringify(g.birim));
            }
        } catch (e) { g.birimYuklendi = false; }
    }

    /** @param degisen { pid: fiyat | null } */
    async function birimKaydet(degisen) {
        var kim = G().kullanici();
        var r = await global.jbDb.from('asistan_ayar').select('veri').eq('username', kim).eq('anahtar', BIRIM_ANAHTAR).maybeSingle();
        if (r.error) throw new Error(r.error.message || 'Okunamadı');
        var v = Object.assign({}, (r.data && r.data.veri && r.data.veri.v) || {});
        Object.keys(degisen).forEach(function (pid) { if (degisen[pid]) v[pid] = degisen[pid]; else delete v[pid]; });
        r = await global.jbDb.from('asistan_ayar').upsert(
            { username: kim, anahtar: BIRIM_ANAHTAR, veri: { v: v }, guncellendi_at: new Date().toISOString() },
            { onConflict: 'username,anahtar' });
        if (r.error) throw new Error(r.error.message || 'Kaydedilemedi');
        g.birim = v;
        try { localStorage.setItem('jb_gf_birim_' + kim, JSON.stringify(v)); } catch (e) { /* önemsiz */ }
        // Daha önce aktarılmış satırlar da yeni fiyatı kullansın
        var c = cs();
        var tablolar = (c.cachedFullData && c.cachedFullData._tables) || {};
        for (var ad of Object.keys(tablolar)) {
            if (!c.isDonguTableName(ad)) continue;
            var t = ad === c.currentTableName ? c.countingData : tablolar[ad];
            var ids = Object.keys(degisen).filter(function (pid) { return degisen[pid] && t && t[pid] && typeof t[pid] === 'object'; });
            ids.forEach(function (pid) { fiyatYaz(t[pid], pid, null); t[pid].lastUpdated = new Date().toISOString(); });
            if (ids.length) { await c._bulkSaveProductEntries(ids, ad, t); c._invalidateFinanceCache(ad); }
        }
    }

    /** Satıra fiyat: elle girilen birim fiyat her şeyden önce */
    function fiyatYaz(e, pid, row) {
        var c = cs();
        var el = Number(g.birim[pid]) || 0;
        var f = el
            ? { price: el, priceText: c.formatCurrency(el), struckPrice: el, struckPriceText: c.formatCurrency(el) }
            : row ? c._extractPriceFieldsFromApiProduct(row) : null;
        if (!f && g.bilgi.p[pid]) f = { price: g.bilgi.p[pid][1], struckPrice: g.bilgi.p[pid][2] };
        if (!f || (f.price == null && f.struckPrice == null)) return;
        c._mergePriceFieldsIntoCountingEntry(e, f);
        c._cacheProductPriceFields(pid, f, e);
    }

    // ------------------------------------------------------------------
    // Hesap: alt kategori bazında kâr / zarar
    // ------------------------------------------------------------------

    function urunBilgisi(u) {
        var b = G().urunBilgisi(u.p, u);
        var o = g.bilgi.p[u.p];
        if (o && o[4] && (b.ad === 'Ürün' || !cs().productIndex.has(u.p))) b.ad = o[4];
        if (o && o[5] && !b.gorsel) b.gorsel = o[5];
        if (o && o[6] && !b.barkod) b.barkod = o[6];
        return b;
    }

    function hesapla() {
        var c = cs();
        var d = D();
        bilgiOku();
        var a = G().ayar();
        var kaynak = d ? d.kaynak() : {};
        var idAd = {};
        Object.keys(kaynak).forEach(function (ad) { (kaynak[ad][2] || []).forEach(function (id) { if (!idAd[id]) idAd[id] = ad; }); });
        var yer = donguYerleri();
        var gruplar = new Map();
        var son = hazir() ? null : sonOku();
        // Fark yalnız alt kategorinin içinde kapanır; zararlar kendi arasında, fazlalar kendi arasında toplanır
        var o = { zarar: 0, zararli: 0, fazla: 0, urun: 0, sayimlar: new Set(), fiyatsiz: [], bekleyen: 0 };

        G().urunOzetleri(a).forEach(function (u) {
            var b = g.bilgi.p[u.p];
            var y = yer.get(u.p);
            var ad, id = '', ust = '', gorsel = '';
            if (y && (y.sayildi || !b || !b[0])) ad = y.ad;
            else if (b && b[0]) {
                var ab = g.bilgi.a[b[0]] || [];
                id = b[0];
                ad = idAd[id] || ab[0] || DIGER;
                ust = ab[1] || '';
                gorsel = ab[2] || '';
            } else ad = DIGER;
            var sonU = son && son.f[u.p];
            if (sonU) ad = sonU[1];
            var k = kaynak[ad];
            if (k) { id = (k[2] || [])[0] || id; ust = k[0] || ust; }
            if (d && ad !== DIGER) gorsel = global.JBSayimDongu.gorsel(ad) || gorsel;

            var gr = gruplar.get(ad);
            if (!gr) {
                gr = { ad: ad, id: id, ust: ust, gorsel: gorsel, urunler: [], net: 0, eksikA: 0, eksikT: 0, fazlaA: 0, fazlaT: 0, fiyatsiz: 0, bekleyen: 0, guncel: true };
                gruplar.set(ad, gr);
            }
            if (!gr.gorsel && gorsel) gr.gorsel = gorsel;

            // Fiyat: Finans'taki Döngü tablosu ne kullanacaksa o
            var e = null;
            var tablo = c.cachedFullData && c.cachedFullData._tables && c.cachedFullData._tables[d ? d.tabloAdi(ad) : ''];
            if (d && d.tabloAdi(ad) === c.currentTableName) tablo = c.countingData;
            if (tablo && tablo[u.p] && typeof tablo[u.p] === 'object') e = tablo[u.p];
            var fiyat = Number(g.birim[u.p]) || (sonU && sonU[0]) || 0;
            if (!fiyat && e) fiyat = c._resolveFinancePrice(c._mergeEntryWithPriceCacheForFinance(u.p, e)) || 0;
            if (!fiyat && b) fiyat = c._resolveFinancePrice({ price: b[1], struckPrice: b[2] }) || 0;
            if (!fiyat && y) fiyat = c._resolveFinancePrice(c._mergeEntryWithPriceCacheForFinance(u.p, y.e)) || 0;

            var x = { u: u, b: urunBilgisi(u), fiyat: fiyat, tutar: kurus(u.net * fiyat), bekliyor: !!(g.okuma && g.okuma.bekleyen.has(u.p) && !b) };
            gr.urunler.push(x);
            u.sayim.forEach(function (s) { o.sayimlar.add(s); });
            o.urun++;
            if (x.bekliyor) { gr.bekleyen++; o.bekleyen++; }
            if (u.net < 0) { gr.eksikA = yuv(gr.eksikA + u.net); gr.eksikT += x.tutar; }
            if (u.net > 0) { gr.fazlaA = yuv(gr.fazlaA + u.net); gr.fazlaT += x.tutar; }
            if (u.net !== 0 && !fiyat && !x.bekliyor) { gr.fiyatsiz++; o.fiyatsiz.push(x); }
            if (gr.guncel && planla(satirDurumu(e), planKayitlari(u), null).tur !== 'ayni') gr.guncel = false;
        });

        var liste = Array.from(gruplar.values());
        liste.forEach(function (gr) {
            if (son) gr.guncel = son.g.indexOf(gr.ad) > -1;
            gr.eksikT = kurus(gr.eksikT); gr.fazlaT = kurus(gr.fazlaT);
            gr.net = kurus(gr.eksikT + gr.fazlaT);
            gr.farkli = gr.urunler.filter(function (x) { return x.u.net !== 0; }).length;
            gr.urunler.sort(function (x, y) { return Math.abs(y.tutar) - Math.abs(x.tutar) || Math.abs(y.u.net) - Math.abs(x.u.net) || (y.u.sifir - x.u.sifir) || (y.u.son - x.u.son); });
            if (gr.net < 0) { o.zarar = kurus(o.zarar + gr.net); o.zararli++; }
            if (gr.net > 0) o.fazla = kurus(o.fazla + gr.net);
        });
        var okunmamis = G().okunmamisGunler(a);
        var bolum = function (x) { return x.net < 0 ? 0 : x.net > 0 ? 1 : 2; };
        liste.sort(function (x, y) { return bolum(x) - bolum(y) || Math.abs(y.net) - Math.abs(x.net) || y.farkli - x.farkli || x.ad.localeCompare(y.ad, 'tr'); });
        return { ozet: o, gruplar: liste, aralik: a, okunmamis: okunmamis, gunsuz: a.otomatik ? gunlukEksikGunler(a, okunmamis) : [] };
    }

    /** Panelden okunduğu hâlde bitmiş günlük sayımı olmayan hafta içi günler (hafta sonu günlük sayım açılmıyor) */
    function gunlukEksikGunler(a, okunmamis) {
        var var_ = new Set();
        G().aralikKayitlari(a).forEach(function (k) { if (k.o) var_.add(G().gunIso(new Date(k.sa))); });
        if (!var_.size) return [];
        var out = [];
        var bugun = G().gunIso(new Date());
        for (var t = new Date(G().gunBasi(a.bas)); G().gunIso(t) <= a.son; t.setDate(t.getDate() + 1)) {
            var gun = G().gunIso(t);
            if (gun >= bugun) break;
            if (!var_.has(gun) && t.getDay() % 6 && okunmamis.indexOf(gun) < 0) out.push(gun);
        }
        return out;
    }

    // ------------------------------------------------------------------
    // Görünüm
    // ------------------------------------------------------------------

    var OK = '<svg class="gf-ok" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    var TIK = '<span class="gf-tik" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg></span>';
    var SUZGECLER = [['fark', 'Farklı Olanlar'], ['eksik', 'Zarar'], ['fazla', 'Fazla'], ['sifir', 'Sıfırlanan'], ['hepsi', 'Tümü']];

    function el(ad) { return g.kok && g.kok.querySelector('[data-gf="' + ad + '"]'); }

    function kur() {
        var yer = document.getElementById('finansTabContent');
        if (!yer || g.kok || !G() || !cs()) return !!g.kok;
        var secim = document.createElement('div');
        secim.className = 'gf-gorunum';
        secim.setAttribute('role', 'tablist');
        secim.setAttribute('aria-label', 'Finans görünümü');
        secim.innerHTML = '<button type="button" role="tab" data-gorunum="tablo" aria-selected="true">Sayım Tabloları</button>' +
            '<button type="button" role="tab" data-gorunum="gecmis" aria-selected="false">Sayım Geçmişi</button>';
        secim.addEventListener('click', function (e) {
            var b = e.target.closest('[data-gorunum]');
            if (b) gorunum(b.getAttribute('data-gorunum') === 'gecmis');
        });
        var a = G().ayar();
        var bugun = G().gunIso(new Date());
        g.kok = document.createElement('section');
        g.kok.className = 'gf';
        g.kok.hidden = true;
        g.kok.innerHTML =
            '<header class="gf-ust">' +
                '<h3 class="gf-baslik">Sayım Geçmişi</h3>' +
                '<div class="gf-tarih">' +
                    '<div class="gf-hazir" role="group" aria-label="Dönem">' +
                        '<button type="button" data-gf-is="donem" data-ay="0">Bu Ay</button>' +
                        '<button type="button" data-gf-is="donem" data-ay="-1">Geçen Ay</button>' +
                    '</div>' +
                    '<label class="gf-gun"><span>Başlangıç</span><input type="date" data-gf="bas" value="' + a.bas + '" max="' + bugun + '"></label>' +
                    '<label class="gf-gun"><span>Bitiş</span><input type="date" data-gf="son" value="' + a.son + '" max="' + bugun + '"></label>' +
                '</div>' +
                '<div class="gf-alt-satir">' +
                    '<label class="gf-anahtar"><input type="checkbox" role="switch" data-gf="otomatik"' + (a.otomatik ? ' checked' : '') + '><span class="gf-anahtar__iz" aria-hidden="true"></span>Günlük Sayımlar Dahil</label>' +
                    '<button type="button" class="gf-dugme" data-gf-is="cek"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.3-4.2L4 9M4 4v5h5M4 13a8 8 0 0 0 14.3 4.2L20 15M20 20v-5h-5"/></svg><span data-gf="cek">Sayımları Çek</span></button>' +
                '</div>' +
                '<div data-gf="durum" class="gf-durum"></div>' +
            '</header>' +
            '<div data-gf="ozet"></div>' +
            '<div data-gf="uyari"></div>' +
            '<section class="gf-kutu" aria-label="Alt kategoriler">' +
            '<div class="gf-arac">' +
                '<div class="gf-suzgec" role="group" aria-label="Süzgeç">' + SUZGECLER.map(function (s) {
                    return '<button type="button" data-gf-is="suzgec" data-deger="' + s[0] + '" aria-pressed="false">' + s[1] + '</button>';
                }).join('') + '</div>' +
                '<input type="search" class="gf-ara" data-gf="ara" placeholder="Ürün ya da alt kategori ara" autocomplete="off">' +
            '</div>' +
            '<div class="gf-secim" data-gf="cubuk">' +
                '<label class="gf-hepsi"><input type="checkbox" data-gf="hepsi">' + TIK + '<span>Tümünü Seç</span></label>' +
                '<span class="gf-secim__metin" data-gf="secim" role="status"></span>' +
                '<button type="button" class="gf-dugme gf-dugme--ana" data-gf-is="aktar" disabled>Döngü\'ye Aktar</button>' +
            '</div>' +
            '<div data-gf="liste"></div>' +
            '</section>';
        yer.insertBefore(g.kok, yer.firstChild);
        yer.insertBefore(secim, yer.firstChild);
        g.kok.addEventListener('click', tikla);
        g.kok.addEventListener('change', degis);
        g.kok.addEventListener('keydown', function (e) {
            var acik = e.key === 'Escape' && !e.target.matches('input') && el('liste').matches('.gf-odak') && el('liste').querySelector('.gf-alt.is-acik');
            if (!acik) return;
            acKapat(acik.getAttribute('data-ad'));
            acik.querySelector('.gf-alt__ac').focus({ preventScroll: true });
        });
        g.kok.addEventListener('input', function (e) {
            if (!e.target.matches('[data-gf="ara"]')) return;
            G().durum.arama = e.target.value;
            clearTimeout(g.araZ);
            g.araZ = setTimeout(function () { listeCiz(); }, 120);
        });
        G().dinle(function (ne) {
            if (!g.acik) return;
            if (ne === 'ilerleme') { durumCiz(); return; }
            ciz();
            if (!G().durum.calisma) void bilgiTamamla();
        });
        // Orijinal fiyat anahtarı ya da tablolar değişince tutarlar yeniden hesaplanır
        global.addEventListener('jb:sayim-isindi', function () { if (g.acik) { ciz(); void bilgiTamamla(); } });
        return true;
    }

    function gorunum(gecmis) {
        if (!kur()) return;
        g.acik = gecmis;
        var yer = document.getElementById('finansTabContent');
        yer.classList.toggle('gf-acik', gecmis);
        g.kok.hidden = !gecmis;
        yer.querySelectorAll('[data-gorunum]').forEach(function (b) {
            b.setAttribute('aria-selected', String((b.getAttribute('data-gorunum') === 'gecmis') === gecmis));
        });
        if (!gecmis) {
            // renderFinancialTab seçimi Sayım'daki tabloya çeker; burada seçili tablo korunur
            var c = cs();
            if (c.currentTab === 'finans') { c.updateFinancialTableSelector(); void c.renderFinancialDataForSelection(); }
            return;
        }
        ciz();
        // Tablolar hiç inmezse (bağlantı yok) eldeki bilgiyle açılır
        if (!hazir()) setTimeout(function () { if (hazir()) return; g.sureDoldu = true; if (g.acik) { ciz(); void bilgiTamamla(); } }, 25000);
        Promise.all([global.JBSayimGecmisi.yukle(), birimYukle(), D() ? D().dbYukle(false) : null])
            .catch(function () {})
            .then(function () { if (!g.acik) return; ciz(); void bilgiTamamla(); });
    }

    /** Dışarıdan açılış: Sayım'daki "Sayım Geçmişi" girişleri */
    function ac() {
        var c = cs();
        if (!c || !kur()) return;
        if (c.currentTab !== 'finans') {
            // Döngü modu kendi sekme tıklamasında kapanıyor
            var sekme = document.getElementById('tabFinans');
            if (sekme) sekme.click(); else c.switchTab('finans');
        }
        gorunum(true);
        global.scrollTo({ top: 0, behavior: 'instant' });
    }

    function ciz() {
        if (!g.acik || !g.kok) return;
        durumCiz();
        if (!G().durum.yuklendi || (!hazir() && !sonOku())) { iskeletCiz(); return; }
        g.sonHesap = hesapla();
        var h = g.sonHesap;
        var adlar = new Set(h.gruplar.map(function (x) { return x.ad; }));
        g.secili.forEach(function (ad) { if (!adlar.has(ad)) g.secili.delete(ad); });
        sonYaz(h);
        donemCiz(h.aralik);
        ozetCiz(h);
        uyariCiz(h);
        listeCiz();
    }

    function iskeletCiz() {
        el('ozet').innerHTML = '<div class="gf-ozet gf-iskelet"><div></div><div></div><div></div></div>';
        el('liste').innerHTML = '<div class="gf-liste gf-iskelet"><div></div><div></div><div></div><div></div></div>';
        el('uyari').innerHTML = '';
        cubukCiz();
    }

    function donemCiz(a) {
        el('bas').value = a.bas;
        el('son').value = a.son;
        g.kok.querySelectorAll('[data-gf-is="donem"]').forEach(function (b) {
            var d = donem(Number(b.getAttribute('data-ay')));
            b.setAttribute('aria-pressed', String(d.bas === a.bas && d.son === a.son));
        });
    }

    function donem(ay) {
        var n = new Date();
        var ilk = new Date(n.getFullYear(), n.getMonth() + ay, 1);
        var son = ay === 0 ? n : new Date(n.getFullYear(), n.getMonth() + ay + 1, 0);
        return { bas: G().gunIso(ilk), son: G().gunIso(son) };
    }

    function durumCiz() {
        var kutu = el('durum');
        if (!kutu) return;
        var du = G().durum;
        var cek = el('cek');
        if (cek) cek.textContent = du.calisma ? 'Durdur' : 'Sayımları Çek';
        if (g.okuma && !du.calisma) {
            var oran = g.okuma.yapilan / g.okuma.toplam;
            kutu.innerHTML = '<div class="sg-ilerleme" role="status"><div class="sg-ilerleme__satir"><span class="sg-ilerleme__metin">Alt kategoriler ve fiyatlar okunuyor</span>' +
                '<span class="sg-ilerleme__sayi">' + g.okuma.yapilan + ' / ' + g.okuma.toplam + ' ürün</span></div>' +
                '<div class="sg-cubuk"><i style="transform:scaleX(' + oran.toFixed(3) + ')"></i></div></div>';
            return;
        }
        if (g.okumaHata && !du.calisma && !du.sonHata) {
            kutu.innerHTML = '<div class="sg-hata" role="alert">' + esc(g.okumaHata) + ' Bilinmeyen ürünler "' + DIGER + '" altında. <button type="button" class="gf-metin-dugme" data-gf-is="oku">Tekrar Dene</button></div>';
            return;
        }
        // Boşta uzun not yok: yalnız hata, uyarı ve ilerleme
        kutu.innerHTML = du.calisma || du.sonHata || (du.sonOzet && du.sonOzet.eksik) || du.tabloVar === false ? G().ilerlemeHtml() : '';
    }

    function ozetCiz(h) {
        var o = h.ozet;
        var s = G().sayi;
        var kutu = el('ozet');
        if (!o.urun) { kutu.innerHTML = ''; return; }
        var bek = o.bekleyen ? ' gf-bekliyor' : '';
        var kart = function (renk, ikon, ad, deger, alt) {
            return '<div class="gf-kart--' + renk + '"><i class="gf-ozet__ikon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + ikon + '"/></svg></i>' +
                '<span>' + ad + '</span><strong>' + deger + '</strong><small>' + alt + '</small></div>';
        };
        var sifir = cs().formatCurrency(0);
        kutu.innerHTML = '<div class="gf-ozet' + bek + '">' +
            kart(o.zarar ? 'eksik' : 'esit', 'M13 17h8m0 0V9m0 8-8-8-4 4-6-6', 'Toplam Zarar', o.zarar ? para(o.zarar) : sifir, o.zararli ? s(o.zararli) + ' alt kategoride' : 'Zarar eden alt kategori yok') +
            kart(o.fazla ? 'fazla' : 'esit', 'M12 5v14M5 12h14', 'Fazla', o.fazla ? para(o.fazla) : sifir, 'Zarardan düşülmez') +
            kart('sayi', 'm20 7-8-4-8 4m16 0-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4', 'Sayılan Ürün', s(o.urun), s(o.sayimlar.size) + ' sayımda') +
        '</div>';
    }

    function gunListesi(gunler) {
        // Ardışık günler aralık olur: 5-6, 12, 18-23
        var out = [];
        gunler.forEach(function (iso) {
            var t = G().gunBasi(iso);
            var son = out[out.length - 1];
            if (son && Math.round((t - son[1]) / 864e5) === 1 && new Date(t).getMonth() === new Date(son[0]).getMonth()) son[1] = t;
            else out.push([t, t]);
        });
        var ay = function (t) { return new Date(t).toLocaleDateString('tr-TR', { month: 'long' }); };
        return out.map(function (x, i) {
            var gun = new Date(x[0]).getDate() + (x[1] !== x[0] ? '-' + new Date(x[1]).getDate() : '');
            return gun + (i === out.length - 1 || ay(out[i + 1][0]) !== ay(x[0]) ? ' ' + ay(x[0]) : '');
        }).join(', ');
    }

    function uyariCiz(h) {
        var satirlar = [];
        if (h.okunmamis.length && !G().durum.calisma) {
            satirlar.push('<li><span>' + (G().durum.okumalar.length
                ? '<b>Panelden okunmayan günler var:</b> ' + esc(gunListesi(h.okunmamis)) + '.'
                : '<b>Bu aralık panelden baştan sona okunmadı.</b>') + ' O günlerin sayımı eksik olabilir, zarar değişir.</span>' +
                '<button type="button" class="gf-dugme" data-gf-is="cek">Sayımları Çek</button></li>');
        }
        if (h.ozet.fiyatsiz.length) {
            satirlar.push('<li><span><b>' + h.ozet.fiyatsiz.length + ' ürünün satış fiyatı yok</b>, tutara girmedi (kasa, palet gibi). Birim fiyatını yazarsan hesaba katılır.</span>' +
                '<button type="button" class="gf-dugme" data-gf-is="fiyat">Fiyatları Gir</button></li>');
        } else if (Object.keys(g.birim).length) {
            satirlar.push('<li><span>Birim fiyatını elle yazdığın ' + Object.keys(g.birim).length + ' ürün var.</span><button type="button" class="gf-dugme" data-gf-is="fiyat">Fiyatları Düzenle</button></li>');
        }
        if (h.gunsuz.length) {
            satirlar.push('<li><span><b>' + h.gunsuz.length + ' günün günlük sayımı yok:</b> ' + esc(gunListesi(h.gunsuz)) + '. Panelde bitirilmemiş ya da iptal edilmiş.</span></li>');
        }
        el('uyari').innerHTML = satirlar.length ? '<ul class="gf-uyari">' + satirlar.join('') + '</ul>' : '';
    }

    function gorunen() {
        var ara = G().durum.arama.trim().toLocaleLowerCase('tr');
        var out = [];
        (g.sonHesap ? g.sonHesap.gruplar : []).forEach(function (gr) {
            var suz = G().durum.suzgec;
            if ((suz === 'eksik' && !(gr.net < 0)) || (suz === 'fazla' && !(gr.net > 0))) return;
            var adUygun = ara && gr.ad.toLocaleLowerCase('tr').indexOf(ara) > -1;
            var l = gr.urunler.filter(function (x) {
                return (suz === 'eksik' || suz === 'fazla' ? x.u.net !== 0 : G().suzgecUygun(x.u)) && (!ara || adUygun || x.b.ad.toLocaleLowerCase('tr').indexOf(ara) > -1);
            });
            if (l.length) out.push({ gr: gr, urunler: l, acik: g.acikAlt.has(gr.ad) || (!!ara && !adUygun) });
        });
        return out;
    }

    function listeCiz() {
        var kutu = el('liste');
        if (!kutu || !g.sonHesap) return;
        g.kok.querySelectorAll('[data-gf-is="suzgec"]').forEach(function (b) {
            b.setAttribute('aria-pressed', String(b.getAttribute('data-deger') === G().durum.suzgec));
        });
        if (!g.sonHesap.ozet.urun) {
            g.kok.querySelector('.gf-arac').hidden = true;
            kutu.innerHTML = '<div class="gf-bos"><strong>Bu Aralıkta Sayım Yok</strong><span>' +
                (G().durum.kayitlar.size ? 'Tarihi değiştir ya da "Sayımları Çek" ile panelden oku.' : '"Sayımları Çek"e bas; depo panelindeki sayımlar okunur.') + '</span></div>';
            cubukCiz([]);
            return;
        }
        g.kok.querySelector('.gf-arac').hidden = false;
        var l = gorunen();
        cubukCiz(l);
        if (!l.length) {
            kutu.innerHTML = '<div class="gf-bos"><strong>Sonuç Yok</strong><span>Bu süzgeçte alt kategori bulunamadı.</span></div>';
            return;
        }
        kutu.innerHTML = [
            ['eksik', 'Zarar Eden Alt Kategoriler', l.filter(function (x) { return x.gr.net < 0; })],
            ['fazla', 'Fazla Çıkan Alt Kategoriler', l.filter(function (x) { return x.gr.net > 0; })],
            ['esit', 'Tutarı Olmayan Alt Kategoriler', l.filter(function (x) { return !x.gr.net; })]
        ].filter(function (b) { return b[2].length; }).map(function (b) {
            var top = kurus(b[2].reduce(function (t, x) { return t + x.gr.net; }, 0));
            return '<section class="gf-bolum"><div class="gf-bolum__bas"><h4>' + b[1] + '</h4><span class="gf-sayi gf-sayi--' + b[0] + '">' + G().sayi(b[2].length) + '</span>' +
                (top ? '<b class="gf-t--' + b[0] + '">' + para(top) + '</b>' : '') + '</div>' +
                '<div class="gf-liste">' + b[2].map(altHtml).join('') + '</div></section>';
        }).join('');
        odakCiz();
    }

    function altHtml(x) {
        var gr = x.gr;
        var s = G().sayi;
        var tur = gr.net < 0 ? 'eksik' : gr.net > 0 ? 'fazla' : 'esit';
        var bilgi = gr.farkli
            ? '<span>' + s(gr.farkli) + ' üründe fark</span>' +
                (gr.eksikA ? '<span class="gf-t--eksik">' + s(Math.abs(gr.eksikA)) + ' eksik</span>' : '') +
                (gr.fazlaA ? '<span class="gf-t--fazla">' + s(gr.fazlaA) + ' fazla</span>' : '')
            : '<span>' + s(gr.urunler.length) + ' ürün sayıldı</span>';
        return '<article class="gf-alt gf-kart--' + tur + (x.acik ? ' is-acik' : '') + (gr.bekleyen ? ' gf-bekliyor' : '') + '" data-ad="' + esc(gr.ad) + '">' +
            '<div class="gf-alt__bas">' +
                '<label class="gf-sec"><input type="checkbox" data-gf="sec"' + (g.secili.has(gr.ad) ? ' checked' : '') + ' aria-label="' + esc(gr.ad) + ' seç">' + TIK + '</label>' +
                '<button type="button" class="gf-alt__ac" data-gf-is="ac" aria-expanded="' + x.acik + '">' +
                    '<span class="gf-alt__gorsel">' + (gr.gorsel ? '<img src="' + esc(gr.gorsel) + '" alt="" loading="lazy" decoding="async">' : '') + '</span>' +
                    '<b class="gf-alt__ad">' + esc(gr.ad) + '</b>' +
                    '<span class="gf-net gf-t--' + tur + '">' + netMetni(gr) + '</span>' +
                    '<span class="gf-alt__bilgi">' + bilgi + (gr.guncel ? '<em>Döngü\'de Güncel</em>' : '') + '</span>' + OK +
                '</button>' +
            '</div>' +
            (x.acik ? '<div class="gf-urunler">' + urunlerHtml(x) + '</div>' : '') +
        '</article>';
    }

    function netMetni(gr) {
        return gr.net ? para(gr.net) : gr.fiyatsiz ? 'Fiyat Yok' : gr.farkli ? cs().formatCurrency(0) : 'Fark Yok';
    }

    function urunlerHtml(x) {
        var gr = x.gr;
        // Tutar nasıl çıktı: eksik ve fazla yalnız bu alt kategorinin içinde birbirini kapatır
        var hesap = gr.eksikT && gr.fazlaT
            ? '<p class="gf-hesap"><span>Eksik <b class="gf-t--eksik">' + para(gr.eksikT) + '</b></span><span>Fazla <b class="gf-t--fazla">' + para(gr.fazlaT) + '</b></span><span>Kalan <b class="gf-t--' + (gr.net < 0 ? 'eksik' : gr.net > 0 ? 'fazla' : 'esit') + '">' + netMetni(gr) + '</b></span></p>'
            : '';
        return hesap + x.urunler.map(function (y) {
            var n = y.u.net;
            var tur = n < 0 ? 'eksik' : n > 0 ? 'fazla' : 'esit';
            return G().urunHtml(y.u, y.b, '', '<div class="gf-serit">' +
                '<b class="gf-t--' + tur + '">' + (n ? G().sayi(Math.abs(n)) + ' adet ' + tur : 'Fark yok') + '</b>' +
                '<span>' + (y.fiyat ? 'Birim <b>' + cs().formatCurrency(y.fiyat) + '</b>' : y.bekliyor ? 'Fiyat okunuyor' : 'Birim fiyatı yok') + '</span>' +
                '<b class="gf-t--' + tur + '">' + (y.tutar ? para(y.tutar) : '') + '</b></div>');
        }).join('');
    }

    /** Seçim satırı hep aynı yerde ve boyda durur; yalnız yazısı değişir */
    function cubukCiz(l) {
        var kutu = el('cubuk');
        if (!kutu) return;
        l = l || (g.sonHesap ? gorunen() : []);
        kutu.hidden = !l.length && !!g.sonHesap;
        el('hepsi').checked = l.length > 0 && l.every(function (x) { return g.secili.has(x.gr.ad); });
        var sec = (g.sonHesap ? g.sonHesap.gruplar : []).filter(function (x) { return g.secili.has(x.ad); });
        var zarar = kurus(sec.reduce(function (t, x) { return t + Math.min(0, x.net); }, 0));
        el('secim').innerHTML = sec.length
            ? '<b>' + G().sayi(sec.length) + ' seçili</b>' + (zarar ? '<span class="gf-t--eksik">' + para(zarar) + '</span>' : '<span>Zarar yok</span>')
            : '';
        g.kok.querySelector('[data-gf-is="aktar"]').disabled = !sec.length;
    }

    // ------------------------------------------------------------------
    // Olaylar
    // ------------------------------------------------------------------

    function ayarDegisti(y) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(y.bas) || !/^\d{4}-\d{2}-\d{2}$/.test(y.son)) return;
        if (y.bas > y.son) { bildir('Başlangıç bitişten sonra olamaz.', 'warning'); donemCiz(G().ayar()); return; }
        if ((G().gunBasi(y.son) - G().gunBasi(y.bas)) / 864e5 > 92) { bildir('En fazla 3 aylık aralık seçilebilir.', 'warning'); donemCiz(G().ayar()); return; }
        G().ayarYaz(y);
        G().durum.sonHata = null;
        ciz();
        void bilgiTamamla();
    }

    function degis(e) {
        var t = e.target;
        var ne = t.getAttribute('data-gf');
        if (ne === 'bas' || ne === 'son' || ne === 'otomatik') {
            ayarDegisti({ bas: el('bas').value, son: el('son').value, otomatik: el('otomatik').checked });
        } else if (ne === 'sec') {
            var ad = t.closest('[data-ad]').getAttribute('data-ad');
            if (t.checked) g.secili.add(ad); else g.secili.delete(ad);
            cubukCiz();
        } else if (ne === 'hepsi') {
            gorunen().forEach(function (x) { if (t.checked) g.secili.add(x.gr.ad); else g.secili.delete(x.gr.ad); });
            g.kok.querySelectorAll('[data-gf="sec"]').forEach(function (k) { k.checked = t.checked; });
            cubukCiz();
        }
    }

    function tikla(e) {
        var t = e.target.closest('[data-gf-is], [data-sg]');
        if (!t) return;
        var ne = t.getAttribute('data-gf-is');
        var sg = t.getAttribute('data-sg');
        if (sg === 'kopyala') return G().kopyala(t);
        if (sg === 'foto') return G().fotoAc(t.getAttribute('data-src'), t.getAttribute('data-ad'), t.getAttribute('data-barkod'));
        if (sg === 'urun') {
            var p = t.getAttribute('data-p');
            G().durum.acik[p] = !G().durum.acik[p];
            return altTazele(t.closest('[data-ad]').getAttribute('data-ad'));
        }
        if (ne === 'cek') { if (G().durum.calisma) G().durdur(); else void G().baslat(); }
        else if (ne === 'donem') { var d = donem(Number(t.getAttribute('data-ay'))); ayarDegisti({ bas: d.bas, son: d.son, otomatik: el('otomatik').checked }); }
        else if (ne === 'suzgec') { G().durum.suzgec = t.getAttribute('data-deger'); listeCiz(); }
        else if (ne === 'oku') void bilgiTamamla();
        else if (ne === 'fiyat') fiyatPenceresi();
        else if (ne === 'aktar') void aktarPenceresi();
        else if (ne === 'ac') {
            acKapat(t.closest('[data-ad]').getAttribute('data-ad'));
        }
    }

    /** Açık alt kategori öne çıkar, gerisi flulaşır. Aramada birden çok kategori açılır, orada flu yok. */
    function odakCiz() {
        var kutu = el('liste');
        var acik = G().durum.arama.trim() ? null : kutu.querySelector('.gf-alt.is-acik');
        kutu.classList.toggle('gf-odak', !!acik);
        return acik;
    }

    /** Tek seferde tek alt kategori: basılan açılır, açık olan kapanır; basılan satır ekranda yerinden oynamaz */
    function acKapat(ad) {
        var bul = function (x) { return g.kok.querySelector('.gf-alt[data-ad="' + CSS.escape(x) + '"]'); };
        var bas = bul(ad) && bul(ad).querySelector('.gf-alt__bas');
        if (!bas) return;
        var once = bas.getBoundingClientRect().top;
        if (bul(ad).classList.contains('is-acik')) g.acikAlt.delete(ad);
        else {
            if (!G().durum.arama.trim()) {
                Array.from(g.acikAlt).forEach(function (x) { g.acikAlt.delete(x); if (bul(x)) altTazele(x, true); });
            }
            g.acikAlt.add(ad);
        }
        altTazele(ad, true);
        odakCiz();
        var kay = bas.getBoundingClientRect().top - once;
        if (Math.abs(kay) > 0.5) global.scrollBy({ top: kay, behavior: 'instant' });
        // Ürünler ekranın altında kaldıysa satır yukarı alınır
        var u = bul(ad).querySelector('.gf-urunler');
        if (u && u.getBoundingClientRect().top > global.innerHeight - Math.min(240, u.offsetHeight)) {
            global.scrollBy({ top: bas.getBoundingClientRect().top - 88, behavior: global.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        }
    }

    /** Yalnız bir alt kategori yeniden çizilir: diğer satırlar ve kaydırma yerinde kalır */
    function altTazele(ad, cevir) {
        var eski = g.kok.querySelector('.gf-alt[data-ad="' + CSS.escape(ad) + '"]');
        var x = gorunen().find(function (y) { return y.gr.ad === ad; });
        if (!eski || !x) return listeCiz();
        if (cevir) {
            // Arama yüzünden açık duran da basınca kapanır
            x.acik = !eski.classList.contains('is-acik');
        } else x.acik = true;
        eski.classList.toggle('is-acik', x.acik);
        eski.querySelector('.gf-alt__ac').setAttribute('aria-expanded', String(x.acik));
        var u = eski.querySelector('.gf-urunler');
        if (!x.acik) { if (u) u.remove(); return; }
        if (!u) { u = document.createElement('div'); u.className = 'gf-urunler'; eski.appendChild(u); }
        u.innerHTML = urunlerHtml(x);
    }

    // ------------------------------------------------------------------
    // Pencere (Döngü pencereleriyle aynı görünüm)
    // ------------------------------------------------------------------

    function pencere(icerik, genis) {
        var acan = document.activeElement;
        var p = document.createElement('div');
        p.className = 'sd-perde gf-perde';
        p.innerHTML = '<div class="sd-pencere gf-pencere' + (genis ? ' gf-pencere--genis' : '') + '" role="dialog" aria-modal="true" aria-labelledby="gfPencereBaslik">' + icerik + '</div>';
        document.body.appendChild(p);
        document.documentElement.classList.add('sd-kilit');
        var o = { kutu: p, kilit: false, kapaninca: null };
        o.kapat = function () {
            if (o.kilit || o.bitti) return;
            o.bitti = true;
            document.removeEventListener('keydown', tus, true);
            p.classList.remove('is-acik');
            setTimeout(function () { p.remove(); }, azalt() ? 0 : 200);
            document.documentElement.classList.remove('sd-kilit');
            try { if (acan && acan.focus) acan.focus({ preventScroll: true }); } catch (e) { /* yok */ }
            if (o.kapaninca) o.kapaninca();
        };
        var tus = function (e) {
            if (e.key === 'Escape') { e.stopPropagation(); o.kapat(); return; }
            if (e.key !== 'Tab') return;
            var l = Array.from(p.querySelectorAll('button, input')).filter(function (x) { return !x.disabled; });
            if (!l.length) return;
            if (e.shiftKey && document.activeElement === l[0]) { e.preventDefault(); l[l.length - 1].focus(); }
            else if (!e.shiftKey && document.activeElement === l[l.length - 1]) { e.preventDefault(); l[0].focus(); }
        };
        document.addEventListener('keydown', tus, true);
        p.addEventListener('click', function (e) { if (e.target === p || e.target.closest('[data-gp="kapat"]')) o.kapat(); });
        void p.offsetWidth;
        p.classList.add('is-acik');
        return o;
    }

    // --- Birim fiyat ---

    function fiyatPenceresi() {
        var h = g.sonHesap;
        var liste = [];
        var gorulen = new Set();
        h.gruplar.forEach(function (gr) {
            gr.urunler.forEach(function (x) {
                if (gorulen.has(x.u.p) || !(g.birim[x.u.p] || (x.u.net !== 0 && !x.fiyat && !x.bekliyor))) return;
                gorulen.add(x.u.p);
                liste.push(x);
            });
        });
        liste.sort(function (a, b) { return Math.abs(b.u.net) - Math.abs(a.u.net); });
        if (!liste.length) { bildir('Bu aralıkta fiyatı eksik ürün yok.'); return; }
        var p = pencere('<h2 class="sd-pencere__baslik" id="gfPencereBaslik">Birim Fiyatlar</h2>' +
            '<p class="sd-pencere__metin">Satış fiyatı olmayan ürünler. Faturadaki birim fiyatı yaz; bir kez girmen yeter.</p>' +
            '<div class="gf-fiyatlar">' + liste.map(function (x) {
                return '<label class="gf-fiyat">' + (x.b.gorsel ? '<img src="' + esc(x.b.gorsel) + '" alt="" loading="lazy">' : '<span class="gf-fiyat__bos"></span>') +
                    '<span class="gf-fiyat__ad"><b>' + esc(x.b.ad) + '</b><small class="gf-t--' + (x.u.net < 0 ? 'eksik' : 'fazla') + '">' + G().sayi(Math.abs(x.u.net)) + (x.u.net < 0 ? ' Eksik' : ' Fazla') + '</small></span>' +
                    '<span class="gf-fiyat__giris"><input type="text" inputmode="decimal" autocomplete="off" placeholder="0,00" data-p="' + x.u.p + '" value="' + (g.birim[x.u.p] ? String(g.birim[x.u.p]).replace('.', ',') : '') + '" aria-label="Birim fiyat"><i>TL</i></span></label>';
            }).join('') + '</div>' +
            '<div class="sd-pencere__eylem"><button type="button" class="sd-dugme sd-dugme--ikincil" data-gp="kapat">Vazgeç</button><button type="button" class="sd-dugme sd-dugme--ana" data-gp="kaydet">Kaydet</button></div>', true);
        p.kutu.querySelector('[data-gp="kaydet"]').addEventListener('click', async function (ev) {
            var dugme = ev.currentTarget;
            var degisen = {};
            var hatali = null;
            p.kutu.querySelectorAll('input[data-p]').forEach(function (i) {
                var ham = i.value.trim();
                // 1.250,50 ve 1250.50 ikisi de okunur
                var n = ham === '' ? 0 : Number(ham.indexOf(',') > -1 ? ham.replace(/\./g, '').replace(',', '.') : ham);
                i.classList.toggle('is-hatali', !(n >= 0));
                if (!(n >= 0)) { hatali = hatali || i; return; }
                n = kurus(n);
                var pid = i.getAttribute('data-p');
                if (n !== (Number(g.birim[pid]) || 0)) degisen[pid] = n || null;
            });
            if (hatali) { hatali.focus(); return; }
            if (!Object.keys(degisen).length) { p.kapat(); return; }
            dugme.disabled = true;
            dugme.textContent = 'Kaydediliyor';
            p.kilit = true;
            try {
                await birimKaydet(degisen);
                p.kilit = false;
                p.kapat();
                ciz();
                bildir('Birim fiyatlar kaydedildi.', 'success');
            } catch (e) {
                p.kilit = false;
                dugme.disabled = false;
                dugme.textContent = 'Tekrar Dene';
                bildir('Kaydedilemedi. ' + ((e && e.message) || ''), 'error', 5000);
            }
        });
        var ilk = p.kutu.querySelector('input');
        if (ilk && !('ontouchstart' in global)) ilk.focus({ preventScroll: true });
    }

    // --- Döngü'ye aktar ---

    async function aktarPenceresi() {
        var d = D();
        var c = cs();
        if (!d || !g.sonHesap) return;
        if (g.okuma || G().durum.calisma) { bildir('Okuma bitince aktarabilirsin.'); return; }
        if (!cs()._isindi) { bildir('Tablolar yükleniyor, birazdan dene.'); return; }
        if (d.mesgul() || c._importInProgress) { bildir('Başka bir işlem sürüyor, bitince dene.', 'warning'); return; }
        var sec = g.sonHesap.gruplar.filter(function (x) { return g.secili.has(x.ad); });
        if (!sec.length) return;
        var sayilmis = 0;
        var satirlar = sec.map(function (gr) {
            var n = d.tabloVarMi(gr.ad) ? d.sayilanlar(gr.ad).length : -1;
            if (n > 0) sayilmis += n;
            return '<li data-ad="' + esc(gr.ad) + '"><span class="gf-aktar__ad"><b>' + esc(gr.ad) + '</b><small data-not>' + (n < 0 ? 'Yeni tablo' : n ? n + ' ürün sayılmış' : 'Tablo var, sayılmamış') + '</small></span>' +
                '<span class="gf-net gf-t--' + (gr.net < 0 ? 'eksik' : gr.net > 0 ? 'fazla' : 'esit') + '" data-tutar>' + (gr.net ? para(gr.net) : gr.fiyatsiz ? 'Fiyat Yok' : 'Fark Yok') + '</span></li>';
        }).join('');
        var anahtar = function (ad, baslik, metin, acik) {
            return '<label class="sd-anahtar"><span class="sd-anahtar__metin"><strong>' + baslik + '</strong><span>' + metin + '</span></span>' +
                '<input type="checkbox" role="switch" data-secim="' + ad + '"' + (acik ? ' checked' : '') + '><span class="sd-anahtar__kol" aria-hidden="true"></span></label>';
        };
        var p = pencere('<h2 class="sd-pencere__baslik" id="gfPencereBaslik">' + sec.length + ' Alt Kategoriyi Döngü\'ye Aktar</h2>' +
            '<p class="sd-pencere__metin" data-metin>Paneldeki sayımın eksiği ve fazlası her ürüne Önceki Sayım olarak yazılır. Kalan ürünler sayılmamış gelir.</p>' +
            (g.sonHesap.okunmamis.length ? '<p class="gf-okunmamis">Aralığın bir kısmı panelden okunmadı. Önce Sayımları Çek, yoksa tutar eksik kalabilir.</p>' : '') +
            '<ul class="gf-aktar" data-liste>' + satirlar + '</ul>' +
            '<div class="sd-anahtarlar" data-secenekler>' +
                anahtar('sifir', 'Stoğu Olmayanları Alma', 'Farkı olan ürün stoğu 0 olsa da gelir.', false) +
                anahtar('sistem', 'Sistem Stoğunu Otomatik Doldur', 'Mevcut stok sistem stoğu olarak yazılır.', true) +
                (sayilmis ? anahtar('koru', 'Tablodaki Sayımları Koru', 'Kapatırsan tabloda yalnız panel sayımının farkı kalır.', true) : '') +
            '</div>' +
            '<div class="sd-pencere__eylem"><button type="button" class="sd-dugme sd-dugme--ikincil" data-gp="kapat">Vazgeç</button><button type="button" class="sd-dugme sd-dugme--ana" data-gp="aktar">Aktar</button></div>', true);
        var dugme = p.kutu.querySelector('[data-gp="aktar"]');
        dugme.focus({ preventScroll: true });
        dugme.addEventListener('click', function () {
            var oku = function (ad, yoksa) { var k = p.kutu.querySelector('[data-secim="' + ad + '"]'); return k ? k.checked : yoksa; };
            void aktarimYurut(p, sec, { sifirAlma: oku('sifir', false), sistemDoldur: oku('sistem', true), koru: oku('koru', true) });
        }, { once: true });
    }

    async function aktarimYurut(p, sec, secim) {
        var c = cs();
        var iptal = new AbortController();
        var asilTablo = c.currentTableName;
        var bitenler = [];
        var hata = null;
        var liste = p.kutu.querySelector('[data-liste]');
        var metin = p.kutu.querySelector('[data-metin]');
        var eylem = p.kutu.querySelector('.sd-pencere__eylem');
        p.kilit = true;
        // Seçenekler yerinde kalır, yalnız kilitlenir: pencere boyu oynamaz
        p.kutu.querySelector('[data-secenekler]').classList.add('gf-kilitli');
        p.kutu.querySelectorAll('[data-secim]').forEach(function (x) { x.disabled = true; });
        eylem.innerHTML = '<button type="button" class="sd-dugme sd-dugme--ikincil" data-gp="durdur">Durdur</button>';
        eylem.firstChild.addEventListener('click', function (ev) { ev.currentTarget.disabled = true; iptal.abort(); });
        var satir = function (ad) { return liste.querySelector('li[data-ad="' + CSS.escape(ad) + '"]'); };
        try {
            var api = await D().apiBilgisi();
            for (var i = 0; i < sec.length; i++) {
                if (iptal.signal.aborted) break;
                var gr = sec[i];
                var li = satir(gr.ad);
                metin.textContent = 'Aktarılıyor: ' + (i + 1) + ' / ' + sec.length + '. Bitene kadar bu sayfayı kapatma.';
                li.classList.add('is-suruyor');
                li.querySelector('[data-not]').textContent = 'Ürünler alınıyor';
                li.scrollIntoView({ block: 'nearest' });
                if (i) await bekle(D().SAYFA_ARASI_MS);
                var r = await tekAktar(api, gr, secim, iptal.signal, function (m) { li.querySelector('[data-not]').textContent = m; });
                bitenler.push(r);
                li.classList.remove('is-suruyor');
                li.classList.add('is-bitti');
                var fark = kurus(r.finans - r.gecmis);
                li.querySelector('[data-not]').textContent = r.toplam + ' ürün, ' + r.gecmisUrun + ' tanesi panelde sayılmış' +
                    (Math.abs(fark) >= 0.01 ? '. Tablodaki diğer sayımlar ' + para(fark) : '');
                li.querySelector('[data-tutar]').textContent = r.finans ? para(r.finans) : gr.fiyatsiz ? 'Fiyat Yok' : 'Fark Yok';
                li.querySelector('[data-tutar]').className = 'gf-net gf-t--' + (r.finans < 0 ? 'eksik' : r.finans > 0 ? 'fazla' : 'esit');
            }
        } catch (e) {
            if (!(e && (e.kod === 'iptal' || e.name === 'AbortError'))) hata = (e && e.message) || 'Aktarım tamamlanamadı.';
            var suren = liste.querySelector('.is-suruyor');
            if (suren) { suren.classList.remove('is-suruyor'); suren.querySelector('[data-not]').textContent = 'Aktarılmadı'; }
        }
        try {
            if (asilTablo && c.currentTableName !== asilTablo && c.cachedFullData._tables[asilTablo]) await c.switchTable(asilTablo, { skipCatchUp: true });
        } catch (e) { /* tablo sonra elle seçilir */ }
        if (global.JBSayimDongu.ciz) global.JBSayimDongu.ciz();
        c.updateTableSelector();
        bitenler.forEach(function (r) { g.secili.delete(r.ad); });
        ciz();
        p.kilit = false;
        metin.textContent = hata
            ? hata + (bitenler.length ? ' Biten ' + bitenler.length + ' alt kategori kaydedildi.' : ' Hiçbir şey değişmedi.')
            : bitenler.length + ' alt kategori hazır. Satıra basınca Finans\'ta açılır.' + (iptal.signal.aborted ? ' Kalanlar aktarılmadı.' : '');
        metin.classList.toggle('gf-hata-metin', !!hata);
        eylem.innerHTML = bitenler.length
            ? '<button type="button" class="sd-dugme sd-dugme--ikincil" data-gp="geri">Geri Al</button>' +
              '<button type="button" class="sd-dugme sd-dugme--ikincil" data-gp="kapat">Kapat</button>' +
              '<button type="button" class="sd-dugme sd-dugme--ana" data-gp="finans">Finansta Aç</button>'
            : '<button type="button" class="sd-dugme sd-dugme--ana" data-gp="kapat">Kapat</button>';
        bitenler.forEach(function (r) { satir(r.ad).setAttribute('data-ac', '1'); });
        liste.addEventListener('click', function (ev) {
            var li = ev.target.closest('li[data-ac]');
            if (li) { p.kapat(); finanstaAc(li.getAttribute('data-ad')); }
        });
        if (!bitenler.length) return;
        eylem.querySelector('[data-gp="finans"]').addEventListener('click', function () { p.kapat(); finanstaAc(bitenler[0].ad); });
        eylem.querySelector('[data-gp="geri"]').addEventListener('click', async function (ev) {
            var b = ev.currentTarget;
            eylem.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
            b.textContent = 'Geri Alınıyor';
            p.kilit = true;
            try {
                for (var i = bitenler.length - 1; i >= 0; i--) await geriAl(bitenler[i].once);
                if (asilTablo && c.currentTableName !== asilTablo && c.cachedFullData._tables[asilTablo]) await c.switchTable(asilTablo, { skipCatchUp: true });
                bildir('Aktarım geri alındı, tablolar eski hâlinde.', 'success');
            } catch (e) {
                bildir('Geri alınamadı: ' + ((e && e.message) || ''), 'error', 5000);
            }
            p.kilit = false;
            p.kapat();
            if (global.JBSayimDongu.ciz) global.JBSayimDongu.ciz();
            ciz();
        });
    }

    function finanstaAc(ad) {
        var c = cs();
        var hedef = D().tabloAdi(ad);
        if (c.selectedFinancialTable !== hedef && c._clearFinancePasteGuide) c._clearFinancePasteGuide();
        c.selectedFinancialTable = hedef;
        c.updateFinancialTableSelector();
        gorunum(false);
        global.scrollTo({ top: 0, behavior: 'instant' });
    }

    /** Alt kategorinin bütün ürünleri ve geçmişte olup listede çıkmayanlar */
    async function urunleriAl(api, gr, sinyal) {
        var d = D();
        var satirlar = new Map();
        if (gr.id) {
            for (var sayfa = 0, offset = 0; sayfa < d.AZAMI_SAYFA; sayfa++, offset += d.SAYFA) {
                if (sayfa) await bekle(d.SAYFA_ARASI_MS);
                var r = await d.stokIstegi(api, { subCategory: gr.id, warehouseIds: [api.depo], sort: { available: -1 } }, offset, sinyal);
                d.ogren(r.data);
                r.data.forEach(function (row) {
                    // Aynı ürün başka alt kategoride de listelenebiliyor: yalnız asıl yeri burası olanlar
                    if (satirKimligi(row) && d.asilAltKategori(row).id === gr.id && !satirlar.has(satirKimligi(row))) satirlar.set(satirKimligi(row), row);
                });
                if (r.data.length < d.SAYFA || offset + d.SAYFA >= r.toplam) break;
            }
        }
        var ek = new Map();
        var kalan = gr.urunler.map(function (x) { return x.u.p; }).filter(function (pid) { return !satirlar.has(pid); });
        for (var i = 0; i < kalan.length; i += d.SAYFA) {
            await bekle(d.SAYFA_ARASI_MS);
            var q = await d.stokIstegi(api, { productIds: kalan.slice(i, i + d.SAYFA), warehouseIds: [api.depo], sort: { available: -1 } }, 0, sinyal);
            q.data.forEach(function (row) { if (satirKimligi(row)) ek.set(satirKimligi(row), row); });
        }
        return { satirlar: satirlar, ek: ek };
    }

    async function tekAktar(api, gr, secim, sinyal, asama) {
        var c = cs();
        var d = D();
        var al = await urunleriAl(api, gr, sinyal);
        if (sinyal.aborted) { var ip = new Error('iptal'); ip.kod = 'iptal'; throw ip; }
        asama('Tabloya yazılıyor');
        if (c._importInProgress) throw new Error('Tabloda başka bir işlem sürüyor. Bitince tekrar dene.');

        var hedef = d.tabloAdi(gr.ad);
        var yeni = !d.tabloVarMi(gr.ad);
        if (yeni) await c.createTable(hedef, { skipRender: true });
        else {
            if (c.currentTableName !== hedef) await c.switchTable(hedef, { skipCatchUp: true, skipRender: true });
            // Telefonda yeni sayılanlar buraya gelmemiş olabilir
            if (c._flushPendingProductSaves) await c._flushPendingProductSaves(hedef);
            await c.refreshCurrentTableFromDb();
            if (c._kuyruguGonder) await c._kuyruguGonder();
        }
        if (c.currentTableName !== hedef) throw new Error('Tablo açılamadı: ' + gr.ad);

        var kayit = d.kayit(gr.ad) || {};
        var once = { ad: gr.ad, hedef: hedef, yeni: yeni, satirlar: {}, sira: ((c.countingData && c.countingData._productOrder) || []).slice(), kayit: { getir_id: kayit.getir_id || null, cekildi_at: kayit.cekildi_at || null, urun_sayisi: kayit.urun_sayisi || null } };
        var simdi = new Date().toISOString();
        var yazilan = new Set();
        var harici = [];

        c._beginBulkImportLock('Sayım geçmişi aktarılıyor');
        c.hideCountingStatus(); // ilerleme zaten pencerede
        try {
            var veri = c.countingData;
            var urunAl = function (pid, row, x) {
                var u = c.productIndex.get(pid);
                if (u) return u;
                u = row ? d.hariciUrun(row) : { id: pid, name: x.b.ad, image: x.b.gorsel || '', barcodes: x.b.barkod ? [{ code: x.b.barkod }] : [], category: gr.ust || '' };
                harici.push(u);
                return u;
            };
            var satir = function (pid, urun) {
                if (!(pid in once.satirlar)) once.satirlar[pid] = veri[pid] ? c._snapshotProductEntry(veri[pid]) : null;
                if (!veri[pid]) void c.addProductToCounting(urun, { skipSave: true });
                yazilan.add(pid);
                return veri[pid];
            };
            var bosalt = function (e) {
                c._resetCountingEntryStockFields(e);
                delete e.ekSayim; delete e.warehouseStockAt; delete e.systemStockAt; delete e.depoAt; delete e.reservedStock;
            };
            var rezerve = function (e, row) {
                var z = row ? c.extractReservedStockFromProductItem(row) : null;
                if (dolu(z)) e.reservedStock = Number(z); else delete e.reservedStock;
            };

            var sira = secim.koru ? once.sira.slice() : [];
            var gorulen = new Set(sira);
            var gecmis = new Set();
            var diz = function (pid) { if (!gorulen.has(pid)) { gorulen.add(pid); sira.push(pid); } };

            // 1. Panelde sayılmış ürünler
            gr.urunler.forEach(function (x) {
                var pid = x.u.p;
                var row = al.satirlar.get(pid) || al.ek.get(pid) || null;
                gecmis.add(pid);
                // Demirbaşın stoğu bayi panelinde hep 0: son sayılan adet esas
                var stok = row && !demirbasMi(row) ? d.stokDegeri(row) : null;
                var plan = planla(secim.koru ? satirDurumu(veri[pid]) : null, planKayitlari(x.u), stok);
                if (plan.tur === 'ayni') {
                    if (g.birim[pid] || !c._resolveFinancePrice(veri[pid])) fiyatYaz(satir(pid), pid, row);
                    return;
                }
                var e = satir(pid, veri[pid] ? null : urunAl(pid, row, x));
                if (dolu(e.warehouseStock) || dolu(e.systemStock)) {
                    e.history = Array.isArray(e.history) ? e.history : [];
                    e.history.push({ warehouseStock: e.warehouseStock, systemStock: e.systemStock, timestamp: e.lastUpdated });
                }
                if (plan.ek) e.ekSayim = plan.ek; else delete e.ekSayim;
                e.warehouseStock = yuv(plan.raf + plan.ek);
                if (plan.tur === 'yaz') {
                    e.systemStock = plan.sistem;
                    // Sayım panelde yapıldı; iki sayı da şu ana göre (sonraki satış ikisinden düşer)
                    e.warehouseStockAt = new Date(x.u.son).toISOString();
                    e.systemStockAt = simdi;
                    e.depoAt = simdi;
                    rezerve(e, row);
                }
                fiyatYaz(e, pid, row);
                e.lastUpdated = simdi;
            });

            // 2. Alt kategorinin kalan ürünleri: sayılmamış gelir
            al.satirlar.forEach(function (row, pid) {
                if (gecmis.has(pid)) { diz(pid); return; }
                var e = veri[pid];
                var stok = d.stokDegeri(row);
                var sifir = stok !== null && stok <= 0;
                if (e && secim.koru && dolu(e.warehouseStock)) { diz(pid); return; }
                if (sifir && secim.sifirAlma && !(e && secim.koru)) return;
                e = satir(pid, e ? null : urunAl(pid, row));
                if (!secim.koru) bosalt(e);
                diz(pid);
                if (sifir) {
                    e.warehouseStock = Number(e.ekSayim) || 0;
                    e.systemStock = 0;
                    // Çekim anıyla: Döngü bunları "gerçekten sayıldı" saymaz
                    if (!yeni && secim.koru) e.warehouseStockAt = once.kayit.cekildi_at || null;
                } else if (secim.sistemDoldur && stok !== null) {
                    e.systemStock = stok;
                    e.systemStockAt = simdi;
                    rezerve(e, row);
                }
                fiyatYaz(e, pid, row);
                e.lastUpdated = simdi;
            });
            gr.urunler.forEach(function (x) { diz(x.u.p); });

            // 3. Sayımlar korunmuyorsa tablo baştan kurulur
            var silinen = [];
            if (!secim.koru && !yeni) {
                silinen = Object.keys(veri).filter(function (pid) { return !c.isReservedCountingKey(pid) && !gorulen.has(pid); });
                silinen.forEach(function (pid) { once.satirlar[pid] = c._snapshotProductEntry(veri[pid]); });
                if (silinen.length) await c._purgeTableProductsNotInSet(sira);
            }

            if (harici.length) {
                c.registerExternalProducts(harici);
                d.hariciYaz(harici).catch(function () { /* bir dahaki açılışta yeniden tanıtılır */ });
            }
            if (c.currentTableName !== hedef) throw new Error('Tablo bu sırada değişti, yazılmadı.');
            c.applyImportedProductOrder(sira);
            c._syncProductOrderMeta();
            c.pushAuditEntry('Sayım geçmişi aktarıldı · ' + gr.ad + ' · ' + gecmis.size + ' ürün', { cat: 'import', tbl: hedef });
            c.touchTableLastActivity(hedef, simdi);
            c._invalidateFinanceCache(hedef);
            await c.saveCountingData();
            await c._bulkSaveProductEntries(Array.from(yazilan).filter(function (pid) { return c.countingData[pid]; }), hedef);
            c._persistTableSlotLocally(hedef);
        } finally {
            c._endBulkImportLock();
        }
        al.satirlar.forEach(bilgiAl);
        al.ek.forEach(bilgiAl);
        bilgiYaz();
        await d.kayitYaz(gr.ad, yeni || !secim.koru
            ? { getir_id: gr.id || null, cekildi_at: simdi, urun_sayisi: sira.length }
            : { getir_id: kayit.getir_id || gr.id || null, urun_sayisi: sira.length }).catch(function () { /* yerelde duruyor */ });

        // Sonuç Finans'ın kendi hesabından okunur; geçmişin tutarı da aynı fiyatlarla
        var finans = c._buildFinancialDataForTable(hedef);
        var fiyat = {};
        finans.products.forEach(function (x) { fiyat[x.productId] = x.price; });
        var tutar = gr.urunler.reduce(function (t, x) { return t + x.u.net * (fiyat[x.u.p] || 0); }, 0);
        return { ad: gr.ad, once: once, finans: kurus(finans.summary.profitLoss), gecmis: kurus(tutar), toplam: finans.products.length, gecmisUrun: gr.urunler.length };
    }

    async function geriAl(once) {
        var c = cs();
        if (once.yeni) {
            await c.deleteTable(once.hedef);
            await D().kayitYaz(once.ad, once.kayit).catch(function () {});
            return;
        }
        if (c.currentTableName !== once.hedef) await c.switchTable(once.hedef, { skipCatchUp: true, skipRender: true });
        if (c.currentTableName !== once.hedef) throw new Error('Tablo açılamadı: ' + once.ad);
        c._beginBulkImportLock('Geri alınıyor');
        c.hideCountingStatus();
        try {
            var simdi = new Date().toISOString();
            var ids = [];
            Object.keys(once.satirlar).forEach(function (pid) {
                var e = once.satirlar[pid];
                if (!e) return;
                e = c._hydrateProductEntryTimeline(Object.assign({}, e, { lastUpdated: simdi }));
                c.countingData[pid] = e;
                ids.push(pid);
            });
            await c._purgeTableProductsNotInSet(Object.keys(c.countingData).filter(function (pid) {
                return !c.isReservedCountingKey(pid) && once.satirlar[pid] !== null;
            }));
            c.applyImportedProductOrder(once.sira);
            c._syncProductOrderMeta();
            c._invalidateFinanceCache(once.hedef);
            await c.saveCountingData();
            await c._bulkSaveProductEntries(ids, once.hedef);
            c._persistTableSlotLocally(once.hedef);
        } finally {
            c._endBulkImportLock();
        }
        await D().kayitYaz(once.ad, once.kayit).catch(function () {});
    }

    // ------------------------------------------------------------------

    function basla() {
        if (!document.getElementById('finansTabContent') || !G()) return;
        if (kur()) return;
        var deneme = 0;
        var z = setInterval(function () { if (kur() || ++deneme > 60) clearInterval(z); }, 250);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', basla);
    else basla();

    global.JBGecmisFinans = { ac: ac, gorunum: gorunum, ciz: ciz, _planla: planla, _hesapla: hesapla, _satirDurumu: satirDurumu, _planKayitlari: planKayitlari };
})(window);
