/**
 * Sayım: Satış Kontrolü, Stok Yenile, Sayım Oluştur
 * ============================================================================
 *
 * SATIŞ KONTROLÜ, Finans listesindeki Stok Yenile ve sayım penceresindeki stok
 * güncelleme aynı hesabı kullanır.
 * Sistem stoğu ürünler çekilirken okunur, raf daha sonra sayılır. Arada ve
 * sonrasında olan satış iki sayıyı farklı etkiler:
 *
 *   satış sayımdan ÖNCE   ürün raftan çıkmış, sayıya zaten girmemiş: yalnız sistem düşer
 *   satış sayımdan SONRA  ürün sayılmıştı: sistem de depo da düşer
 *
 * Hangisi olduğu depo panelinin stok hareketlerinden okunur: rezervasyon (sistem
 * o an düşer) ve raftan toplama (raf o an boşalır). Saatler okunamazsa farka
 * bakılıp tahmin edilir ve pencerede "Sayımdan Önce / Sonra" seçimi çıkar.
 *
 * PANEL SAYIMI satış değildir: panelde sayılan ürünün sistem stoğu sayılan adede
 * çekilir, tablodaki fark kapanmış görünür. O fark ürünün "Önceki Sayım"ına
 * (`ekSayim`) yazılır, kâr / zarar kaybolmaz. Sayım hareketlerden, hareket
 * okunamazsa Sayım Geçmişi'nden (js/sayim-gecmisi.js) bulunur.
 *
 * Hareketler önce Asistan'dan (açık depo paneli), yoksa sunucudan (/api/depo-panel
 * `satis`; telefon da çalışır). Güncel stok franchise /stocks isteğinden.
 *
 * SAYIM OLUŞTUR: eksik/fazla ürünlerden seçilenlere depo panelinde sayım açar
 * (Asistan, arka-plan/panel-is.js), sayımın ürünlerini kendi sırasıyla rehbere
 * dizer, SKT'lerini getirir. İstek yalnız düğmeye basınca, bir kez gider.
 *
 * Veri ve kayıt js/counting.js'te (`countingSystem`).
 * ============================================================================
 */
(function (global) {
    'use strict';

    const DK = 60000;
    const cs = () => global.countingSystem;
    const yuv = (n) => Math.round(n * 1000) / 1000;
    const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
    const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : 0; };

    // ------------------------------------------------------------------
    // Hesap (sayfadan bağımsız)
    // ------------------------------------------------------------------

    const ESLE_MS = 2 * 60 * DK;       // toplama, en çok bu kadar önceki rezervasyonla eşleşir
    const ACIK_MS = 30 * DK;           // toplanmamış rezervasyon bu süre "hâlâ rafta" sayılır
    const PAY_MS = 2 * DK;             // stok okunması ile kaydı arasındaki pay

    /** Her satılan adet: r rezervasyon anı, p raftan çıktığı an (null: henüz rafta) */
    function esle(rezerv, toplama) {
        const l = rezerv.map(([r, q]) => ({ r, p: null, q })).sort((a, b) => a.r - b.r);
        const ek = [];
        toplama.slice().sort((a, b) => a[0] - b[0]).forEach(([z, adet]) => {
            let q = adet;
            // En yakın önceki rezervasyon: iptal edilen eski sipariş başkasının toplamasını almasın
            for (let i = l.length - 1; i >= 0 && q > 0; i--) {
                const b = l[i];
                if (b.p !== null || b.r > z + DK || z - b.r > ESLE_MS) continue;
                const k = Math.min(q, b.q);
                if (k < b.q) { b.q = yuv(b.q - k); ek.push({ r: b.r, p: z, q: k }); }
                else b.p = z;
                q = yuv(q - k);
            }
            // Rezervasyonu okunan aralıktan eski
            if (q > 0) ek.push({ r: 0, p: z, q });
        });
        return l.concat(ek).sort((a, b) => a.r - b.r);
    }

    /**
     * @param g.sistemEski, g.depoEski  kayıtlı sayılar
     * @param g.sistemYeni              güncel sistem stoğu
     * @param g.ts, g.tc                sistemin okunduğu, rafın sayıldığı an (ms, bilinmiyorsa 0)
     * @param g.depoAt                  son Satış Kontrolü (varsa): o an iki sayı da güncellendi
     * @param g.simdi                   güncel stoğun okunduğu an
     * @param g.h                       { rezerv, toplama, giris: [[an, adet]] } ya da null
     * @param g.sayim                   panel sayımı düzeltmeleri [[an, fark]]; sonuçta `sayimFark` olur
     * Depo burada raftaki adettir, önceki sayım dahil değildir (satirKur ekler).
     */
    function hesapla(g) {
        const { ts, tc, simdi, h } = g;
        const fark = yuv(g.sistemYeni - g.sistemEski);
        const guncel = !!g.depoAt && g.depoAt >= tc;
        const o = { fark, sayimFark: 0, sayimZ: 0, once: 0, sonra: 0, rezerveli: 0, giris: 0, onceZ: 0, sonraZ: 0, belirsiz: 0, saatli: !!(h && ts && tc) };
        let depo = g.depoEski;

        // Sistem okunduktan sonra panelde sayılan ürün: fark satış değil, önceki sayımdır
        const duzeltme = (g.sayim || []).filter((x) => x[1] && x[0] <= simdi + DK);
        const sayimAl = (x) => { o.sayimFark = yuv(o.sayimFark + x[1]); o.sayimZ = Math.max(o.sayimZ, x[0]); };
        duzeltme.filter((x) => x[0] > ts).forEach(sayimAl);
        // Stok okunduktan hemen sonra, kaydedilmeden önce işlenen sayım
        if (!o.sayimZ) duzeltme.filter((x) => x[0] > ts - PAY_MS && x[1] === fark).slice(-1).forEach(sayimAl);
        let kalan = yuv(fark - o.sayimFark);

        if (o.saatli) {
            const l = esle(h.rezerv.filter((x) => x[0] <= simdi + DK), h.toplama.filter((x) => x[0] <= simdi + DK));
            l.forEach((b) => { b.yeni = b.r > ts; });
            const giris = h.giris.filter((x) => x[0] > ts && x[0] <= simdi + DK);
            kalan = yuv(kalan + l.reduce((t, b) => t + (b.yeni ? b.q : 0), 0) - giris.reduce((t, x) => t + x[1], 0));
            // Stok okunduktan hemen sonra, kaydedilmeden önce gelen satış
            for (let i = l.length - 1; i >= 0 && kalan < 0; i--) {
                const b = l[i];
                if (!b.yeni && b.r > ts - PAY_MS && b.q <= -kalan) { b.yeni = true; kalan = yuv(kalan + b.q); }
            }
            // İptal edilen sipariş: rezervasyonu var, toplaması yok, adet sisteme dönmüş
            for (const grup of [l.filter((b) => b.yeni), l.filter((b) => !b.yeni)]) {
                for (const b of grup) {
                    if (kalan <= 0) break;
                    if (b.p !== null) continue;
                    const k = Math.min(b.q, kalan);
                    b.q = yuv(b.q - k);
                    kalan = yuv(kalan - k);
                }
            }
            for (const b of l) {
                if (!b.q) continue;
                if (guncel) {
                    if (b.r > g.depoAt) { o.sonra += b.q; o.sonraZ = Math.max(o.sonraZ, b.r); }
                } else if (b.p !== null && b.p <= tc) {
                    if (b.yeni) { o.once += b.q; o.onceZ = Math.max(o.onceZ, b.r); }
                } else if (b.yeni || b.r > tc) {
                    o.sonra += b.q;
                    o.sonraZ = Math.max(o.sonraZ, b.r);
                } else if (b.p !== null || simdi - b.r < ACIK_MS) {
                    o.rezerveli += b.q;
                }
            }
            const sinir = guncel ? g.depoAt : tc;
            for (const [z, q] of h.giris) {
                if (z > simdi + DK) continue;
                if (z > sinir) { depo += q; if (z > ts) o.giris += q; }
                else if (z > ts) { o.giris += q; kalan = yuv(kalan + q); }
            }
            depo = yuv(depo - o.sonra);
        }

        // Saati bilinmeyen değişiklik: önce olduysa depo aynı kalır, sonra olduysa o da değişir
        const once = depo;
        const sonra = yuv(depo + kalan);
        if (kalan) {
            const acik = yuv(depo - (g.sistemYeni - kalan));             // değişiklikten önceki fark
            const ayniYon = kalan < 0 ? Math.max(0, -acik) : Math.max(0, acik);
            const n = Math.abs(kalan);
            let raftaYok = Math.min(n, ayniYon);
            if (guncel && !o.saatli) raftaYok = 0;
            else if (ayniYon > n) raftaYok = ts && tc && tc - ts >= simdi - tc ? n : 0;
            depo = yuv(depo + Math.sign(kalan) * (n - raftaYok));
            // Mal girişinin rafa konduğu an bilinmez; o ayrıca sorulmaz
            const girisPayi = kalan > 0 ? Math.min(kalan, o.giris) : 0;
            o.belirsiz = yuv(kalan - girisPayi);
        }

        // Panel bizden sonra saydı: rafta ne varsa sistem de o
        if (o.sayimZ && o.sayimZ > Math.max(tc, guncel ? g.depoAt : 0)) {
            depo = g.sistemYeni;
            o.rezerveli = 0;
            o.belirsiz = 0;
        }

        // Çekilmeden önce siparişe ayrılan, sayımdan sonra toplanan: yalnız fazlayı kapatır
        if (o.rezerveli) o.rezerveli = Math.min(o.rezerveli, Math.max(0, yuv(depo - g.sistemYeni)));
        const son = (d) => yuv(d - o.rezerveli);
        o.once = yuv(o.once); o.sonra = yuv(o.sonra); o.giris = yuv(o.giris);
        o.sistemYeni = g.sistemYeni;
        o.depoYeni = Math.max(0, son(depo));
        o.kirpildi = son(depo) < 0;
        o.secenek = o.belirsiz ? { once: Math.max(0, son(once)), sonra: Math.max(0, son(sonra)) } : null;
        o.degisti = !!fark || !!o.sayimFark || o.depoYeni !== g.depoEski;
        return o;
    }

    // ------------------------------------------------------------------
    // Stok hareketleri
    // ------------------------------------------------------------------

    let okunamadi = '';         // Asistan saatleri neden okuyamadı (pencerede söylenir)
    let sunucuEski = false;     // sunucu `satis` sorusunu tanımıyor: bu oturumda bir daha sorulmaz

    const TURLER = ['rezerv', 'toplama', 'giris', 'sayim'];
    const bosListe = () => ({ rezerv: [], toplama: [], giris: [], sayim: [] });

    /** @param sayimVar  false: kaynak panel sayımlarını bildirmiyor (eski Asistan), geçmişe bakılır */
    function hareketMap(ids, l, sayimVar) {
        const m = new Map(ids.map((i) => [i, { ...bosListe(), sayimVar }]));
        TURLER.map((ad) => [ad, l[ad]]).forEach(([ad, dizi]) => {
            (dizi || []).forEach(([id, z, q]) => { const u = m.get(id); if (u) u[ad].push([z, q]); });
        });
        return m;
    }

    async function asistandan(ids, bas, bit, hizli) {
        const y = global.getirExtensionHelper;
        if (!y || typeof y.panelIs !== 'function') return null;
        const sor = async (parca) => {
            const r = await y.panelIs('hareket', { urunler: parca, bas, bit, acik: hizli }, cs()._getFinancePasteGuideWarehouseId() || '', hizli ? 7000 : 80000);
            if (r && r.ok) return r;
            if (!r || r.sebep !== 'çok kayıt' || parca.length < 2) { okunamadi = (r && r.sebep) || ''; return null; }
            const o = parca.length >> 1;
            const a = await sor(parca.slice(0, o));
            const b = a && await sor(parca.slice(o));
            if (!b) return null;
            const ikisi = a.sayim && b.sayim;
            return { ...Object.fromEntries(TURLER.map((k) => [k, (a[k] || []).concat(b[k] || [])])), sayim: ikisi ? a.sayim.concat(b.sayim) : undefined };
        };
        const l = bosListe();
        let sayimVar = true;
        for (let i = 0; i < ids.length; i += 100) {
            const r = await sor(ids.slice(i, i + 100));
            if (!r) return null;
            TURLER.forEach((k) => { l[k] = l[k].concat(r[k] || []); });
            if (!Array.isArray(r.sayim)) sayimVar = false;
        }
        return hareketMap(ids, l, sayimVar);
    }

    async function sunucudan(ids, bas, bit) {
        if (sunucuEski || !global.depoPaneli || ids.length > 100) return null;
        const l = bosListe();
        try {
            for (let offset = 0; offset < 400; offset += 100) {
                const v = await global.depoPaneli.istek('satis', { urunler: ids, bas: new Date(bas).toISOString(), bit: new Date(bit).toISOString(), offset });
                (v.liste || []).forEach((x) => {
                    const q = Math.abs(Number(x.q) || 0);
                    if (x.t === 'sayimEksik' || x.t === 'sayimFazla') l.sayim.push([x.id, ms(x.z), x.t === 'sayimEksik' ? -q : q]);
                    else if (x.t !== 'sayim' && l[x.t]) l[x.t].push([x.id, ms(x.z), q]);
                });
                if (!v.devam) return hareketMap(ids, l, v.sayim === true);
            }
        } catch (e) {
            if (e.kod === 'kurulum' || e.ayrinti === 'gecersiz') sunucuEski = true;
        }
        return null;        // yarım listeyle karar verilmez
    }

    /** @returns {Promise<Map|null>} ürün → hareketleri; okunamadıysa null */
    async function hareketler(ids, bas, bit, hizli) {
        const kucuk = ids.map((i) => String(i).toLowerCase());
        okunamadi = '';
        if (bit - bas > 30 * 864e5) return null;
        return (await asistandan(kucuk, bas, bit, hizli)) || (await sunucudan(kucuk, bas, bit));
    }

    /** Sayım Geçmişi'ndeki panel sayımları (ürün → [[an, fark]]): hareketi okunamayan ürün için */
    async function gecmisSayimlari() {
        const m = new Map();
        const G = global.JBSayimGecmisi;
        if (!G || !G.ic) return m;
        try { await Promise.race([G.yukle(), bekle(5000)]); } catch (e) { /* geçmiş yoksa satış hesabı yine çalışır */ }
        G.ic.durum.kayitlar.forEach((k) => {
            const fark = yuv(k.fiz - k.sis);
            if (!fark) return;
            const id = String(k.p).toLowerCase();
            if (!m.has(id)) m.set(id, []);
            m.get(id).push([G.ic.kayitZamani(k), fark]);
        });
        return m;
    }

    // ------------------------------------------------------------------
    // Ortak: kayıttan soru, sonucu yazma
    // ------------------------------------------------------------------

    const dolu = (v) => v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v));
    const tabloVerisi = (c, tablo) => (tablo === c.currentTableName ? c.countingData : c.cachedFullData?._tables?.[tablo]);

    function saatler(e) {
        const son = ms(e.lastUpdated);
        return { ts: ms(e.systemStockAt) || son, tc: ms(e.warehouseStockAt) || son, depoAt: ms(e.depoAt) };
    }
    const araligBasi = (s) => (s.depoAt && s.depoAt >= s.tc ? s.depoAt : Math.min(s.ts, s.tc)) - ESLE_MS;
    // Daha eski sayımda saat aranmaz: günlerce satış kaydı okumak gerekir
    const SAATLI_MS = 4 * 864e5;
    const saatliMi = (s, simdi) => !!(s.ts && s.tc) && simdi - araligBasi(s) < SAATLI_MS;

    /** Hesap raftaki adetle yapılır; `depoEski` ve `depoYeni` önceki sayımı da içerir (tablodaki toplam) */
    function satirKur(c, pid, e, g, simdi, h, gecmis) {
        const urun = c.productIndex.get(pid) || {};
        const s = saatler(e);
        const ek = c._ekSayim(e);
        const sayim = h && h.sayimVar ? h.sayim : (gecmis && gecmis.get(String(pid).toLowerCase())) || [];
        const r = hesapla({ sistemEski: Number(e.systemStock), depoEski: yuv(Number(e.warehouseStock) - ek), sistemYeni: g.stok, ...s, simdi, h, sayim });
        const ekYeni = yuv(ek + r.sayimFark);
        const topla = (raf) => yuv(raf + ekYeni);
        return {
            ...r, pid, ad: urun.name || pid, gorsel: urun.image || '', sistemEski: Number(e.systemStock), depoEski: Number(e.warehouseStock),
            depoYeni: topla(r.depoYeni), secenek: r.secenek && { once: topla(r.secenek.once), sonra: topla(r.secenek.sonra) },
            ek, ekYeni, rezerve: g.rezerve, tc: s.tc, z: simdi,
        };
    }

    /** Sayıları yazar. Pencere açıkken başka cihazdan değişen ürüne dokunulmaz. */
    async function yaz(c, tablo, satirlar) {
        const veri = tabloVerisi(c, tablo);
        const simdi = new Date().toISOString();
        const ids = [];
        for (const d of satirlar) {
            const e = veri && veri[d.pid];
            if (!e || Number(e.warehouseStock) !== d.depoEski || Number(e.systemStock) !== d.sistemEski) continue;
            const an = new Date(d.z).toISOString();
            if (!e.warehouseStockAt && d.tc) e.warehouseStockAt = new Date(d.tc).toISOString();
            e.history = Array.isArray(e.history) ? e.history : [];
            e.history.push({ warehouseStock: d.depoEski, systemStock: d.sistemEski, timestamp: e.lastUpdated });
            e.systemStock = d.sistemYeni;
            e.warehouseStock = d.depoYeni;
            if (d.ekYeni) e.ekSayim = d.ekYeni; else delete e.ekSayim;
            if (d.rezerve !== null && d.rezerve !== undefined) e.reservedStock = d.rezerve;
            e.systemStockAt = an;
            e.depoAt = an;
            e.lastUpdated = simdi;
            ids.push(d.pid);
        }
        if (!ids.length) return ids;
        c.touchTableLastActivity?.(tablo, simdi);
        await c._bulkSaveProductEntries(ids, tablo, veri);
        c._scheduleMetaSave(300);
        c._invalidateFinanceCache(tablo);
        if (tablo === c.currentTableName) {
            c.renderTable();
            if (c.currentViewMode === 'rapid') c.renderRapidCountingMode();
            c.updateStatistics();
            if (ids.includes(c.currentCountingProduct)) c._refreshOpenCountingSheetFromData();
        }
        return ids;
    }

    /** Bugünse "19:13", değilse "26 Ara 19:13" */
    const saat = (z) => {
        const d = new Date(z);
        const gun = d.toDateString() === new Date().toDateString() ? '' : `${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} `;
        return gun + d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    };
    const toplaSatis = (l) => yuv(l.reduce((t, d) => t + d.once + d.sonra + d.rezerveli + (d.saatli ? 0 : Math.max(0, -d.belirsiz)), 0));

    // ------------------------------------------------------------------
    // Pencere iskeleti (stiller css/main.css `sk-`)
    // ------------------------------------------------------------------

    function pencere(etiket, tablo) {
        const c = cs();
        document.getElementById('satisKontrolPerde')?.remove();
        const perde = document.createElement('div');
        perde.id = 'satisKontrolPerde';
        perde.className = 'sk-perde';
        perde.innerHTML = '<div class="sk-pencere" role="dialog" aria-modal="true" aria-labelledby="skBaslik"></div>';
        document.body.appendChild(perde);
        const kutu = perde.firstChild;
        const acan = document.activeElement;
        const kapat = () => {
            document.removeEventListener('keydown', tus, true);
            perde.classList.remove('is-acik');
            setTimeout(() => perde.remove(), 200);
            try { acan?.focus?.({ preventScroll: true }); } catch (e) { /* yok */ }
        };
        const tus = (e) => { if (e.key === 'Escape' && !perde.dataset.kilit) { e.stopPropagation(); kapat(); } };
        document.addEventListener('keydown', tus, true);
        perde.addEventListener('click', (e) => { if (e.target === perde && !perde.dataset.kilit) kapat(); });
        void perde.offsetWidth;
        perde.classList.add('is-acik');
        return {
            kutu, kapat,
            kilit: (v) => { if (v) perde.dataset.kilit = '1'; else delete perde.dataset.kilit; },
            ust: (alt) => `<p class="sk-etiket">${etiket}</p>
                <h2 class="sk-baslik" id="skBaslik">${c.escapeHtml(c.formatTableDisplayName(tablo))}</h2>
                <p class="sk-metin">${alt}</p>`,
            bagla: (ad, f) => { const b = kutu.querySelector(`[data-sk="${ad}"]`); if (b) b.onclick = f; return b; },
        };
    }

    const gorsel = (c, src) => `<img src="${c.escapeHtml(src || '../assets/logo.png')}" alt="" loading="lazy" onerror="this.src='../assets/logo.png'">`;

    // ------------------------------------------------------------------
    // Finans > Satış Kontrolü
    // ------------------------------------------------------------------

    let kontrolSuruyor = false;

    async function kontrol() {
        const c = cs();
        const tablo = c.selectedFinancialTable;
        if (!tablo || tablo === 'all' || kontrolSuruyor) return;
        const veri = tabloVerisi(c, tablo);
        if (!veri) return;
        const ids = Object.keys(veri).filter((k) => {
            const e = !c.isReservedCountingKey(k) && veri[k];
            return e && dolu(e.warehouseStock) && dolu(e.systemStock) && c._stokFarki(e.warehouseStock, e.systemStock) !== 0;
        });
        if (!ids.length) { c.showToast('Bu tabloda eksik ya da fazla ürün yok', 'info', 2500); return; }
        kontrolSuruyor = true;
        const p = pencere('Satış Kontrolü', tablo);
        const yukleniyor = (metin, oran) => {
            p.kutu.innerHTML = p.ust(`${ids.length} eksik ve fazla ürün kontrol ediliyor.`) +
                `<div class="sk-ilerleme"><div class="sk-ilerleme__ust"><span>${metin}</span><b>%${Math.round(oran * 100)}</b></div>
                <div class="sk-cubuk"><span style="transform:scaleX(${oran.toFixed(3)})"></span></div></div>
                <div class="sk-eylem"><button type="button" class="sk-dugme sk-dugme--ikincil" data-sk="kapat">Kapat</button></div>`;
            p.bagla('kapat', p.kapat);
        };
        yukleniyor('Güncel stoklar alınıyor', 0.05);
        try {
            const guncel = await c._guncelStoklariGetir(ids, (n, t) => yukleniyor('Güncel stoklar alınıyor', 0.05 + (n / t) * 0.55));
            const simdi = Date.now();
            const bulunan = ids.filter((i) => guncel.has(i));
            yukleniyor('Satış saatleri okunuyor', 0.7);
            const saatli = bulunan.filter((i) => saatliMi(saatler(veri[i]), simdi));
            const h = saatli.length ? await hareketler(saatli, Math.min(...saatli.map((i) => araligBasi(saatler(veri[i])))), simdi, false) : null;
            const gecmis = saatli.length === bulunan.length && h && [...h.values()].every((x) => x.sayimVar) ? null : await gecmisSayimlari();
            const satirlar = bulunan.filter((i) => veri[i])
                .map((i) => satirKur(c, i, veri[i], guncel.get(i), simdi, (h && h.get(i.toLowerCase())) || null, gecmis))
                .filter((d) => d.degisti).sort((a, b) => a.fark - b.fark);
            sonucCiz(p, tablo, satirlar, ids.length - bulunan.length, ids.length, satirlar.every((d) => d.saatli));
        } catch (err) {
            p.kutu.innerHTML = p.ust('Kontrol tamamlanamadı.') +
                `<p class="sk-uyari">${c.escapeHtml((err && err.message) || 'Birkaç saniye sonra tekrar deneyin.')}</p>
                <div class="sk-eylem"><button type="button" class="sk-dugme sk-dugme--ikincil" data-sk="kapat">Kapat</button>
                <button type="button" class="sk-dugme sk-dugme--ana" data-sk="tekrar">Tekrar Dene</button></div>`;
            p.bagla('kapat', p.kapat);
            p.bagla('tekrar', () => { p.kapat(); void kontrol(); });
        } finally {
            kontrolSuruyor = false;
        }
    }

    function aciklama(c, d) {
        const sn = (v) => c._sayiMetni(v);
        const l = [];
        if (d.sayimFark) l.push(`Panelde sayıldı (${saat(d.sayimZ)}), ${sn(Math.abs(d.sayimFark))} ${d.sayimFark < 0 ? 'eksik' : 'fazla'} çıktı, fark korunur`);
        if (d.once) l.push(`${sn(d.once)} satış sayımdan önce (${saat(d.onceZ)}), depo aynı kalır`);
        if (d.sonra) l.push(`${sn(d.sonra)} satış sayımdan sonra (${saat(d.sonraZ)}), depo da düşer`);
        if (d.rezerveli) l.push(`${sn(d.rezerveli)} adet siparişe ayrılmıştı, sayımdan sonra toplandı`);
        if (d.giris) l.push(`${sn(d.giris)} adet mal girişi`);
        if (d.belirsiz) l.push(d.saatli ? `${sn(Math.abs(d.belirsiz))} adet satış dışı değişiklik` : 'Saati okunamadı, sen seç');
        if (d.kirpildi) l.push('Depo sıfırın altına inemez');
        return l.join(' · ');
    }

    function sonucCiz(p, tablo, satirlar, bulunamayan, toplam, saatli) {
        const c = cs();
        const sn = (v) => c._sayiMetni(v);
        const not = (bulunamayan ? `<p class="sk-not">${bulunamayan} ürünün güncel stoğu alınamadı; bunlara dokunulmadı.</p>` : '') +
            (!saatli && ['giriş', 'oturum', 'panel', 'depo'].includes(okunamadi) ? `<p class="sk-not">${HATALAR[okunamadi]}</p>` : '');
        if (!satirlar.length) {
            p.kutu.innerHTML = p.ust(`${toplam} eksik ve fazla ürün kontrol edildi.`) +
                `<div class="sk-bos"><span class="sk-bos__ikon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg></span>
                <strong>Satış Kaynaklı Fark Yok</strong><span>Eksik ve fazla ürünlerin sistem stoğu sayımdaki gibi.</span></div>${not}
                <div class="sk-eylem"><button type="button" class="sk-dugme sk-dugme--ana" data-sk="kapat">Tamam</button></div>`;
            p.bagla('kapat', p.kapat);
            return;
        }
        const satis = toplaSatis(satirlar);
        const giris = yuv(satirlar.reduce((t, d) => t + d.giris, 0));
        const fark = (v) => `<b class="sk-fark${v < 0 ? ' sk-fark--eksik' : v > 0 ? ' sk-fark--fazla' : ''}">${v > 0 ? '+' : v < 0 ? '−' : ''}${sn(Math.abs(v))}</b>`;
        const degerler = (d) => `<span>Sistem <b>${sn(d.sistemEski)}</b> → <b>${sn(d.sistemYeni)}</b></span>
            <span>Depo <b>${sn(yuv(d.depoEski - d.ek))}</b> → <b>${sn(yuv(d.depoYeni - d.ekYeni))}</b></span>
            ${d.ekYeni ? `<span>Önceki Sayım <b>${d.ekYeni < 0 ? '−' : '+'}${sn(Math.abs(d.ekYeni))}</b></span>` : ''}
            <span>Fark ${fark(c._stokFarki(d.depoEski, d.sistemEski))} → ${fark(c._stokFarki(d.depoYeni, d.sistemYeni))}</span>`;
        const secim = (d, i) => (d.secenek ? `<div class="sk-secim" role="radiogroup" aria-label="Değişiklik ne zaman oldu">
            ${[['once', 'Sayımdan Önce'], ['sonra', 'Sayımdan Sonra']].map(([k, ad]) =>
                `<button type="button" role="radio" data-satir="${i}" data-zaman="${k}" aria-checked="${d.secenek[k] === d.depoYeni}">${ad}</button>`).join('')}</div>` : '');
        const satir = (d, i) => {
            const degisim = d.fark || yuv(d.depoYeni - d.depoEski);
            const eksi = degisim < 0;
            const n = Math.abs(degisim);
            return `<li class="sk-satir">${gorsel(c, d.gorsel)}
                <div class="sk-satir__govde">
                    <p class="sk-satir__ad">${c.escapeHtml(d.ad)}</p>
                    <div class="sk-satir__degerler" data-degerler="${i}">${degerler(d)}</div>
                    <p class="sk-satir__aciklama">${c.escapeHtml(aciklama(c, d))}</p>${secim(d, i)}
                </div>
                <span class="sk-rozet sk-rozet--${eksi ? 'satis' : 'giris'}">${eksi ? '−' : '+'}${sn(n)}</span></li>`;
        };
        p.kutu.innerHTML = p.ust(saatli
            ? 'Satış saati sayım saatiyle karşılaştırıldı. Sayımdan önceki satış yalnız sistemi, sonraki satış depoyu da düşürür.'
            : 'Bazı satışların saati okunamadı, sayıları farka bakılarak tahmin edildi. Yanlış olanı düğmesinden değiştir.') +
            `<div class="sk-ozet"><span><strong>${satirlar.length}</strong> Üründe Değişiklik</span>
                ${satis ? `<span class="sk-ozet--satis"><strong>${sn(satis)}</strong> Adet Satış</span>` : ''}
                ${giris ? `<span class="sk-ozet--giris"><strong>${sn(giris)}</strong> Adet Giriş</span>` : ''}</div>
            <ul class="sk-liste">${satirlar.map(satir).join('')}</ul>${not}
            <div class="sk-eylem"><button type="button" class="sk-dugme sk-dugme--ikincil" data-sk="kapat">Vazgeç</button>
            <button type="button" class="sk-dugme sk-dugme--ana" data-sk="onay">Onayla ve Güncelle (${satirlar.length})</button></div>`;
        p.kutu.querySelector('.sk-liste').onclick = (e) => {
            const b = e.target.closest('[data-zaman]');
            if (!b) return;
            const d = satirlar[+b.dataset.satir];
            d.depoYeni = d.secenek[b.dataset.zaman];
            p.kutu.querySelector(`[data-degerler="${b.dataset.satir}"]`).innerHTML = degerler(d);
            b.parentNode.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        };
        p.bagla('kapat', p.kapat);
        p.bagla('onay', async (ev) => {
            const b = ev.currentTarget;
            b.disabled = true;
            b.textContent = 'Güncelleniyor…';
            p.kilit(true);
            try {
                const ids = await yaz(c, tablo, satirlar);
                if (ids.length) {
                    c.pushAuditEntry(`Satış kontrolü · ${c.formatTableDisplayName(tablo)} · ${ids.length} ürün güncellendi${satis ? ` · ${sn(satis)} satış` : ''}${giris ? ` · ${sn(giris)} giriş` : ''}`, { cat: 'stock', tbl: tablo });
                    await c.renderSingleTableFinancialData(tablo);
                }
                p.kilit(false);
                p.kapat();
                const kapanan = satirlar.filter((d) => ids.includes(d.pid) && c._stokFarki(d.depoYeni, d.sistemYeni) === 0).length;
                const atlanan = satirlar.length - ids.length;
                c.showToast(`${ids.length} ürün güncellendi${kapanan ? `, ${kapanan} üründe fark kalmadı` : ''}${atlanan ? `. ${atlanan} ürün bu sırada değişti, dokunulmadı` : ''}`, atlanan ? 'warning' : 'success', 4000);
            } catch (e) {
                p.kilit(false);
                b.disabled = false;
                b.textContent = 'Tekrar Dene';
                c.showToast('Güncellenemedi: ' + ((e && e.message) || 'bağlantı'), 'error', 4000);
            }
        });
    }

    // ------------------------------------------------------------------
    // Tek ürünün stoğunu yenile (Finans listesi ve sayım penceresi)
    // ------------------------------------------------------------------

    const suren = new Set();

    function dugmeleriIsaretle(pid, acik) {
        document.querySelectorAll(`[data-rh-yenile="${CSS.escape(pid)}"]`).forEach((b) => {
            b.classList.toggle('is-suruyor', acik);
            b.disabled = acik;
        });
    }

    /** Finans yeniden çizilir; basılan kart ekranda aynı yerde kalır */
    async function finansTazele(c, tablo, pid) {
        if (c.selectedFinancialTable !== tablo) return;
        if (c._rehberTutulan?.tablo !== tablo) c._rehberTutulan = { tablo, ids: new Set() };
        c._rehberTutulan.ids.add(pid);
        const yer = () => document.querySelector(`[data-rh-yenile="${CSS.escape(pid)}"]`)?.closest('.rh-kart')?.getBoundingClientRect().top;
        const once = yer();
        await c.renderSingleTableFinancialData(tablo);
        const sonra = yer();
        if (once !== undefined && sonra !== undefined && Math.abs(sonra - once) > 0.5) global.scrollBy({ top: sonra - once, behavior: 'instant' });
    }

    /** @param secenek.tablo  Finans'taki tablo; verilmezse açık sayım tablosu */
    async function tekUrun(pid, secenek = {}) {
        const c = cs();
        if (!pid || suren.has(pid)) return;
        suren.add(pid);
        dugmeleriIsaretle(pid, true);
        const finans = !!secenek.tablo;
        const tablo = secenek.tablo || c.currentTableName;
        const vazgec = () => secenek.iptal?.() || (finans ? c.selectedFinancialTable : c.currentTableName) !== tablo;
        const kayit = () => tabloVerisi(c, tablo)?.[pid];
        const sn = (v) => c._sayiMetni(v);
        try {
            // Pencerede yazılan sayı henüz kaydedilmediyse önce o yazılsın
            for (let i = 0; i < 20 && c.autoSaveTimeout; i++) await bekle(100);
            const g = (await c._guncelStoklariGetir([pid])).get(pid);
            const simdi = Date.now();
            const e = kayit();
            if (vazgec() || !e) return;
            if (!g) { c.showToast('Bu ürünün güncel stoğu alınamadı', 'warning', 3000); return; }
            if (!dolu(e.warehouseStock) || !dolu(e.systemStock)) {
                if (finans) {
                    e.systemStock = g.stok;
                    if (g.rezerve !== null) e.reservedStock = g.rezerve;
                    e.systemStockAt = new Date(simdi).toISOString();
                    e.lastUpdated = new Date().toISOString();
                    await c._bulkSaveProductEntries([pid], tablo, tabloVerisi(c, tablo));
                    c._invalidateFinanceCache(tablo);
                    await finansTazele(c, tablo, pid);
                } else {
                    await c.updateProductStock(pid, null, g.stok, null, null, g.rezerve === null ? undefined : g.rezerve);
                }
                c.showToast(`Sistem stoğu güncellendi: ${sn(g.stok)}`, 'success', 2500);
                return;
            }
            const sistemAyni = c._stokFarki(g.stok, e.systemStock) === 0;
            const farkVar = c._stokFarki(e.warehouseStock, e.systemStock) !== 0;
            const eskiSayi = [e.warehouseStock, e.systemStock].join('|');
            let h = null;
            if ((!sistemAyni || farkVar) && saatliMi(saatler(e), simdi)) h = await hareketler([pid], araligBasi(saatler(e)), simdi, true);
            const gecmis = (sistemAyni && !farkVar) || (h && [...h.values()].every((x) => x.sayimVar)) ? null : await gecmisSayimlari();
            if (vazgec()) return;
            const son = kayit();
            if (!son || [son.warehouseStock, son.systemStock].join('|') !== eskiSayi) {
                c.showToast('Sayı bu sırada değişti, tekrar dokun', 'info', 3000);
                return;
            }
            const hu = h ? h.get(String(pid).toLowerCase()) : null;
            const d = satirKur(c, pid, son, g, simdi, hu, gecmis);
            if (!d.degisti) { c.showToast(`Satış yok, sistem stoğu ${sn(g.stok)}`, 'info', 2500); return; }
            const eski = { ws: son.warehouseStock, ss: son.systemStock, wa: son.warehouseStockAt, sa: son.systemStockAt, da: son.depoAt, rez: son.reservedStock, ek: son.ekSayim };
            if (!(await yaz(c, tablo, [d])).length) return;
            if (finans) await finansTazele(c, tablo, pid);
            const satis = toplaSatis([d]);
            const isaretli = (v) => `${v < 0 ? '−' : '+'}${sn(Math.abs(v))}`;
            const ne = [d.sayimFark && `Panel sayımı ${isaretli(d.sayimFark)}`, satis && `${sn(satis)} satış`].filter(Boolean).join(', ')
                || (d.fark > 0 ? `${sn(d.fark)} giriş` : `${sn(Math.abs(d.fark))} değişiklik`);
            const tahmin = !d.saatli && d.belirsiz;
            const sayi = d.sayimFark ? `fark ${isaretli(yuv(d.depoYeni - d.sistemYeni))} olarak kaldı`
                : d.depoYeni !== d.depoEski ? `depo ${sn(yuv(d.depoEski - d.ek))} → ${sn(yuv(d.depoYeni - d.ekYeni))}`
                : `depo aynı kaldı (${sn(yuv(d.depoYeni - d.ekYeni))})${satis && !tahmin ? ', satış sayımdan önce' : ''}`;
            c.pushAuditEntry(`Stok yenileme · ${ne} · ${sayi}`, { cat: 'stock', productId: pid, tbl: tablo });
            let alindi = false;
            c.showToast(`${ne}: sistem ${sn(d.sistemEski)} → ${sn(d.sistemYeni)}, ${sayi}${tahmin ? ' (saat okunamadı, tahmin)' : ''}`, 'success', 7000, {
                actionHint: 'Geri almak için dokun',
                onClick: () => { if (!alindi) { alindi = true; void geriAl(c, tablo, pid, d, eski, finans); } },
            });
        } catch (err) {
            if (!secenek.iptal?.()) c.showToast((err && err.message) || 'Stok alınamadı', 'error', 4000);
        } finally {
            suren.delete(pid);
            dugmeleriIsaretle(pid, false);
        }
    }

    async function geriAl(c, tablo, pid, d, eski, finans) {
        const veri = tabloVerisi(c, tablo);
        const e = veri && veri[pid];
        if (!e || Number(e.warehouseStock) !== d.depoYeni || Number(e.systemStock) !== d.sistemYeni) {
            c.showToast('Sayı bu sırada değişti, geri alınmadı', 'info', 3000);
            return;
        }
        e.warehouseStock = eski.ws; e.systemStock = eski.ss;
        e.warehouseStockAt = eski.wa; e.systemStockAt = eski.sa; e.depoAt = eski.da || null; e.reservedStock = eski.rez;
        if (eski.ek) e.ekSayim = eski.ek; else delete e.ekSayim;
        if (Array.isArray(e.history)) e.history.pop();
        e.lastUpdated = new Date().toISOString();
        await c._bulkSaveProductEntries([pid], tablo, veri);
        c._invalidateFinanceCache(tablo);
        if (tablo === c.currentTableName) {
            c.renderTable();
            if (c.currentViewMode === 'rapid') c.renderRapidCountingMode();
            c.updateStatistics();
            if (pid === c.currentCountingProduct) c._refreshOpenCountingSheetFromData();
        }
        if (finans) await finansTazele(c, tablo, pid);
        c.showToast('Geri alındı', 'success', 2000);
    }

    // ------------------------------------------------------------------
    // Finans > Sayım Oluştur
    // ------------------------------------------------------------------

    const REHBER_MS = 12 * 60 * DK;
    const rehberAnahtari = (c) => `jb_rehber_sayim_${c.currentUser?.username || '_'}`;

    /** Açılan sayımın listesi sayfa yenilense de rehberde kalır (12 saat) */
    function rehberGeriYukle(c) {
        const tablo = c.selectedFinancialTable;
        if (!tablo || tablo === 'all' || c._financePasteGuideMatchesCurrentTable()) return;
        try {
            const k = (JSON.parse(localStorage.getItem(rehberAnahtari(c)) || '{}') || {})[tablo];
            if (k && Date.now() - k.z < REHBER_MS) rehbereDiz(c, tablo, k.i, k.z);
        } catch (e) { /* bozuk kayıt */ }
    }
    function rehberSakla(c, tablo, ids, z) {
        try {
            const ham = JSON.parse(localStorage.getItem(rehberAnahtari(c)) || '{}') || {};
            Object.keys(ham).forEach((k) => { if (Date.now() - (ham[k]?.z || 0) > REHBER_MS) delete ham[k]; });
            if (ids) ham[tablo] = { i: ids, z };
            else delete ham[tablo];
            localStorage.setItem(rehberAnahtari(c), JSON.stringify(ham));
        } catch (e) { /* kota dolu olabilir */ }
    }
    function rehbereDiz(c, tablo, ids, z) {
        const urunler = new Map((c._lastFinanceExecutiveProducts || []).filter((x) => x?.productId).map((x) => [String(x.productId).toLowerCase(), x]));
        const items = ids.map((i) => urunler.get(String(i).toLowerCase())).filter(Boolean);
        if (!items.length) return false;
        c._financePasteGuide = { tableKey: tablo, items, totalPaste: ids.length, unmatched: ids.length - items.length, sayimZaman: z };
        c._financePasteGuideSelectedIndex = null;
        return true;
    }

    const HATALAR = {
        asistan: 'Jet Barkod Asistan cevap vermedi. Asistan güncelse bu sayfayı yenileyip tekrar dene.',
        'giriş': 'Depo paneline giriş yapılmamış. warehouse.getir.com\'a giriş yapıp tekrar dene.',
        oturum: 'Depo paneli oturumu bitmiş. warehouse.getir.com\'u yenileyip tekrar dene.',
        panel: 'Depo paneli açılmadı. warehouse.getir.com\'un açıldığından emin olup tekrar dene.',
        sekme: 'Arkada açılan depo paneli sekmesi kapandı. Tekrar dene.',
        depo: 'Depo bilgisi bulunamadı. Depo panelini bir kez açıp tekrar dene.',
        'kısıtlı': 'Getir bu ürünlere elle sayım açtırmıyor.',
        'sürüyor': 'Bir sayım şu anda açılıyor. Bitmesini bekle.',
    };
    const ASAMA = { panel: ['Depo paneline bağlanılıyor', 0.15], sayim: ['Sayım açılıyor', 0.5], liste: ['Sayımın ürünleri alınıyor', 0.8] };

    let olusturuluyor = false;

    function sayimOlustur() {
        const c = cs();
        const tablo = c.selectedFinancialTable;
        if (!tablo || tablo === 'all' || olusturuluyor) return;
        const helper = global.getirExtensionHelper;
        if (!helper || typeof helper.panelIs !== 'function') {
            c.showToast(helper ? 'Sayım açmak için Jet Barkod Asistan 1.0.28 gerekiyor. Asistan güncellenince sayfayı yenile.'
                : 'Sayım, Jet Barkod Asistan\'ın kurulu olduğu bilgisayardan açılır', 'warning', 5000);
            return;
        }
        const sira = new Map((tabloVerisi(c, tablo)?._productOrder || []).map((id, i) => [id, i]));
        const gorulen = new Set();
        // Farkı panelde sayılıp düzeltilmiş ürüne (Önceki Sayım) yeniden sayım açılmaz
        const rafFarki = (d) => (d.ek ? c._stokFarki(d.raf, d.systemStock) : Number(d.stockDiff));
        let panelde = 0;
        const urunler = (c._lastFinanceExecutiveProducts || []).filter((x) => {
            const d = x?.productId && !gorulen.has(x.productId) ? c._getFinancePasteGuideItemDisplay(x) : null;
            if (!d || !rafFarki(d)) { if (d && d.stockDiff) panelde++; return false; }
            gorulen.add(x.productId);
            return true;
        }).sort((a, b) => (sira.get(a.productId) ?? 1e9) - (sira.get(b.productId) ?? 1e9));
        if (!urunler.length) { c.showToast(panelde ? 'Eksik ve fazla ürünlerin hepsi panelde sayılmış' : 'Bu tabloda eksik ya da fazla ürün yok', 'info', 3000); return; }

        // Finans, sayılmamış ürünü depo 0 sayıp eksik gösterir; o seçili gelmez
        const veri = tabloVerisi(c, tablo) || {};
        const sayildi = (x) => !!veri[x.productId] && dolu(veri[x.productId].warehouseStock);
        urunler.sort((a, b) => sayildi(b) - sayildi(a));
        const secili = new Set(urunler.filter(sayildi).map((x) => x.productId));
        const p = pencere('Sayım Oluştur', tablo);
        const satir = (x) => {
            const d = c._getFinancePasteGuideItemDisplay(x);
            const f = rafFarki(d);
            const eksik = f < 0;
            return `<li><label class="sk-satir sk-satir--sec">
                <input type="checkbox" value="${c.escapeHtml(x.productId)}"${secili.has(x.productId) ? ' checked' : ''}>
                <span class="sk-tik" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg></span>
                ${gorsel(c, x.imageUrl)}
                <span class="sk-satir__govde"><span class="sk-satir__ad">${c.escapeHtml(x.productName || x.name || '')}</span>
                <span class="sk-satir__degerler"><span>${sayildi(x) ? `Depo <b>${c._sayiMetni(d.raf)}</b>` : 'Sayılmadı'}</span><span>Sistem <b>${c._sayiMetni(d.systemStock)}</b></span></span></span>
                <span class="sk-rozet sk-rozet--${eksik ? 'satis' : 'giris'}">${eksik ? '−' : '+'}${c._sayiMetni(Math.abs(f))} ${eksik ? 'Eksik' : 'Fazla'}</span></label></li>`;
        };
        p.kutu.innerHTML = p.ust('Seçili ürünlere depo panelinde sayım açılır. Sonra ürünler sayımın sırasıyla rehbere dizilir, SKT\'leri gelir.') +
            `<label class="sk-hepsi"><input type="checkbox" checked data-sk="hepsi"><span class="sk-tik" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/><path d="M6 12h12"/></svg></span>
                <span>Tümü</span><b data-sk-sayi></b></label>
            <ul class="sk-liste">${urunler.map(satir).join('')}</ul>
            <div class="sk-alt" data-sk-alt role="status" aria-live="polite"></div>
            <div class="sk-eylem"><button type="button" class="sk-dugme sk-dugme--ikincil" data-sk="kapat">Vazgeç</button>
            <button type="button" class="sk-dugme sk-dugme--ana" data-sk="ac"></button></div>`;
        const liste = p.kutu.querySelector('.sk-liste');
        const hepsi = p.kutu.querySelector('[data-sk="hepsi"]');
        const alt = p.kutu.querySelector('[data-sk-alt]');
        const acDugme = p.kutu.querySelector('[data-sk="ac"]');
        const say = () => {
            const n = secili.size;
            p.kutu.querySelector('[data-sk-sayi]').textContent = `${n} / ${urunler.length} Ürün`;
            hepsi.checked = n === urunler.length;
            hepsi.indeterminate = n > 0 && n < urunler.length;
            acDugme.textContent = n ? `${n} Ürüne Sayım Aç` : 'Ürün Seç';
            acDugme.disabled = !n;
        };
        liste.onchange = (e) => { if (e.target.checked) secili.add(e.target.value); else secili.delete(e.target.value); say(); };
        hepsi.onchange = () => {
            liste.querySelectorAll('input').forEach((i) => { i.checked = hepsi.checked; if (i.checked) secili.add(i.value); else secili.delete(i.value); });
            say();
        };
        p.bagla('kapat', p.kapat);
        say();

        const kilitle = (v) => {
            olusturuluyor = v;
            p.kilit(v);
            p.kutu.classList.toggle('is-kilitli', v);
            p.kutu.querySelectorAll('input, button').forEach((x) => { x.disabled = v; });
            if (!v) say();
        };
        const asamaCiz = (ad) => {
            const [metin, oran] = ASAMA[ad] || ASAMA.panel;
            alt.innerHTML = `<div class="sk-ilerleme__ust"><span>${metin}</span></div><div class="sk-cubuk"><span style="transform:scaleX(${oran})"></span></div>`;
        };
        acDugme.onclick = async () => {
            const ids = urunler.map((x) => x.productId).filter((i) => secili.has(i));
            if (!ids.length || olusturuluyor) return;
            kilitle(true);
            asamaCiz('panel');
            const dinle = (e) => {
                if (e.source === global && e.data?.type === 'JB_PANEL_IS_ASAMA' && e.data.is === 'sayim-ac') asamaCiz(e.data.asama);
            };
            global.addEventListener('message', dinle);
            let r;
            try { r = await helper.panelIs('sayim-ac', { urunler: ids }, c._getFinancePasteGuideWarehouseId() || '', 170000); }
            finally { global.removeEventListener('message', dinle); }
            kilitle(false);
            if (!r.ok) {
                const metin = r.belirsiz
                    ? 'Panelden cevap gelmedi, sayım açılmış olabilir. Tekrar basmadan önce depo panelindeki sayım listesine bak.'
                    : HATALAR[r.sebep] || `Sayım açılamadı${r.mesaj ? ': ' + r.mesaj : ''}. Birkaç saniye sonra tekrar dene.`;
                alt.innerHTML = `<p class="sk-alt__hata">${c.escapeHtml(metin)}</p>`;
                return;
            }
            sayimBitti(c, p, tablo, urunler, ids, r);
        };
    }

    function sayimBitti(c, p, tablo, urunler, ids, r) {
        const disarida = new Set([...(r.cakisan || []), ...(r.kisitli || [])].map((i) => String(i).toLowerCase()));
        const acilan = ids.filter((i) => !disarida.has(String(i).toLowerCase()));
        const z = Date.now();
        const siraliGeldi = Array.isArray(r.urunler) && r.urunler.length > 0;
        const liste = siraliGeldi ? r.urunler : acilan;
        if (acilan.length && c.selectedFinancialTable === tablo && rehbereDiz(c, tablo, liste, z)) {
            rehberSakla(c, tablo, liste, z);
            c.pushAuditEntry(`Sayım oluşturuldu · ${c.formatTableDisplayName(tablo)} · ${acilan.length} ürün`, { cat: 'stock', tbl: tablo });
            c.renderFinancialExecutiveReport(c._lastFinanceExecutiveProducts, c._lastFinanceExecutiveSummary);
            void c.fetchFinanceGuideSkt({ sessiz: true });
        }
        const rehbereGit = () => document.getElementById('financePasteGuideSection')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        if (!disarida.size && siraliGeldi) {
            p.kapat();
            rehbereGit();
            c.showToast(`${acilan.length} ürüne sayım açıldı, sırası rehberde`, 'success', 4000);
            return;
        }
        const adlar = new Map(urunler.map((x) => [String(x.productId).toLowerCase(), x]));
        const satirlar = (l, neden) => l.map((i) => {
            const x = adlar.get(String(i).toLowerCase()) || {};
            return `<li class="sk-satir">${gorsel(c, x.imageUrl)}<div class="sk-satir__govde"><p class="sk-satir__ad">${c.escapeHtml(x.productName || x.name || i)}</p>
                <p class="sk-satir__aciklama">${neden}</p></div></li>`;
        }).join('');
        p.kutu.innerHTML = p.ust(acilan.length ? `${acilan.length} ürüne sayım açıldı${disarida.size ? `, ${disarida.size} ürün eklenmedi` : ''}.` : 'Sayım açılmadı, ürünlerin hiçbiri eklenemedi.') +
            (disarida.size ? `<ul class="sk-liste">${satirlar(r.cakisan || [], 'Zaten açık olan başka bir sayımda')}${satirlar(r.kisitli || [], 'Getir bu ürüne elle sayım açtırmıyor')}</ul>` : '') +
            (acilan.length && !siraliGeldi ? '<p class="sk-not">Sayımın sırası okunamadı, rehber tablo sırasıyla dizildi. İstersen sayım listesini panelden kopyalayıp yapıştır.</p>' : '') +
            '<div class="sk-eylem"><button type="button" class="sk-dugme sk-dugme--ana" data-sk="kapat">Tamam</button></div>';
        p.bagla('kapat', () => { p.kapat(); if (acilan.length) rehbereGit(); });
    }

    global.JBSayimSatis = {
        hesapla, kontrol, tekUrun, sayimOlustur, rehberGeriYukle,
        rehberSil: (c) => rehberSakla(c, c.selectedFinancialTable, null),
    };
})(window);
