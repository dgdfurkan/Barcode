/**
 * Jet Barkod service worker
 * ============================================================================
 *
 * Amaç: sayfalar telefonda uygulama gibi açılsın.
 *
 * Site GitHub Pages'te ve oradaki önbellek 10 dakika. Süre dolunca her
 * yenilemede otuza yakın betik sunucuya tek tek soruluyordu; telefonda ilk
 * boya 2,5 saniyeyi buluyordu. Dosyaların çoğu zaten sürümlü (`?v=...`):
 * sürüm değişince adres de değişiyor. Bu yüzden sürümlü dosya güvenle
 * telefonda saklanabilir.
 *
 *   Ana sayfalar          Geçişte son kopya anında açılır, arkada tazelenir;
 *   (ANINDA listesi)      yeni sürüm bir sonraki geçişte gelir. Yenile'ye
 *                         basınca ya da kopya 12 saati geçince önce ağ.
 *                         Uygulama yeni açılıyorsa (ana ekrandaki simge) yeni
 *                         sürüm en çok 1,2 saniye beklenir, varsa o açılır.
 *   Öbür sayfalar         Önce ağ, tarayıcı önbelleği atlanarak (no-cache).
 *                         Ağ 4 saniyede gelmezse son kopya açılır.
 *   Sürümlü dosya         Önbellekten. Yoksa ağdan alınır, saklanır. Eski
 *                         sürüm, onu isteyen saklı sayfa kalmayınca silinir:
 *                         eski sayfa yeni betikle karışık açılmasın.
 *   Sürümsüz yerel dosya  Önbellekten anında, arkada tazelenir.
 *   Başka alan adı        Hiç dokunulmaz (API, ürün görselleri, eklenti).
 *
 * KAPATMAK GEREKİRSE: bu dosyanın içini yalnız şu satırla değiştirip yayınla:
 *   self.addEventListener('install',()=>self.skipWaiting());
 *   self.addEventListener('activate',e=>e.waitUntil(caches.keys()
 *     .then(a=>Promise.all(a.map(k=>caches.delete(k))))
 *     .then(()=>self.registration.unregister())));
 * ============================================================================
 */
'use strict';

const SAYFA = 'jb-2-sayfa';
const DOSYA = 'jb-1-dosya';          // adı değişmedi: telefonlar dosyaları yeniden indirmesin
const SAYFA_BEKLEME_MS = 4000;
const SAYFA_OMUR_MS = 12 * 3600 * 1000;   // bundan eski kopya anında açılmaz
const HAZIRLA_ARALIK_MS = 10 * 60 * 1000;
const EKRANDAKI_ARALIK_MS = 20 * 1000;    // ekrandaki sayfa daha sık sorulur
const ACILIS_BEKLEME_MS = 1200;
const ZAMAN = 'x-jb-zaman';
const ANINDA = ['siparisler', 'arama', 'sayim', 'ajanda', 'yardimcilar', 'terminal', 'dusuk-stok', 'eksikler',
    'kaldirma', 'hesaplama', 'mal-kabul', 'sifirlanan', 'telegram', 'itiraz', 'asistan'].map((a) => '/' + a + '/');
const DOSYA_UZANTILARI = /\.(js|css|woff2?|ttf|otf|png|jpe?g|webp|svg|gif|ico|json|wasm)$/i;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) => {
    e.waitUntil((async () => {
        const adlar = await caches.keys();
        await Promise.all(
            adlar
                .filter((ad) => ad.startsWith('jb-') && ad !== SAYFA && ad !== DOSYA)
                .map((ad) => caches.delete(ad))
        );
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (e) => {
    const istek = e.request;
    if (istek.method !== 'GET') return;
    if (istek.headers.has('range')) return;

    const adres = new URL(istek.url);
    if (adres.origin !== self.location.origin) return;
    if (adres.pathname === '/sw.js') return;

    if (istek.mode === 'navigate') {
        e.respondWith(sayfaGetir(e));
        return;
    }
    if (!DOSYA_UZANTILARI.test(adres.pathname)) return;

    e.respondWith(adres.searchParams.has('v') ? surumluGetir(e) : tazeleyerekGetir(e));
});

function zamanAsimi(soz, ms) {
    return new Promise((coz, reddet) => {
        const sayac = setTimeout(() => reddet(new Error('zaman-asimi')), ms);
        soz.then(
            (v) => { clearTimeout(sayac); coz(v); },
            (h) => { clearTimeout(sayac); reddet(h); }
        );
    });
}

async function sayfaGetir(e) {
    const istek = e.request;
    const kutu = await caches.open(SAYFA);
    const yol = new URL(istek.url).pathname;
    if (yol === '/') { kokZ = Date.now(); acilisSonu = 0; }
    const aninda = ANINDA.includes(yol);
    const eski = await kutu.match(aninda ? yol : istek, { ignoreSearch: true });

    // Yenile'ye basıldıysa istek `no-cache` / `reload` gelir: kopya kullanılmaz
    const tazeIstendi = Date.now() - (tazeIste.get(yol) || 0) < 10000;
    tazeIste.delete(yol);
    if (aninda && eski && !tazeIstendi && istek.cache === 'default' && Date.now() - zamani(eski) < SAYFA_OMUR_MS) {
        sonVerilen.set(yol, zamani(eski));
        if (Date.now() - zamani(eski) < 5000) return eski;      // az önce soruldu
        const tazele = sayfaTazele(yol);
        let verilen = eski;
        const yayinda = !!yayinTazeleniyor;                     // yeni yayın şu anda iniyor
        if (yayinda || Date.now() - kokZ < 8000) {
            // Sayfa ve kabuktaki çerçevesi aynı süreyi paylaşır: açılış en çok bir kez beklenir
            if (!acilisSonu) acilisSonu = Date.now() + ACILIS_BEKLEME_MS;
            await zamanAsimi(tazele, yayinda ? ACILIS_BEKLEME_MS : Math.max(0, acilisSonu - Date.now())).catch(() => {});
            verilen = (await kutu.match(yol)) || eski;
        }
        const yeniVerildi = zamani(verilen) !== zamani(eski);
        sonVerilen.set(yol, zamani(verilen));
        e.waitUntil(tazele.then((d) => d && (yeniVerildi ? hepsiniTazele(yol) : degistiDe(yol))).catch(() => {}));
        return verilen;
    }

    /* `no-cache`: GitHub Pages sayfayı 10 dakika önbellekte tutturuyor.
       Yayından sonra eski sayfa eski sürümlü betikleri istiyordu ve
       değişiklik telefonda 10 dakika görünmüyordu. Artık sayfa her açılışta
       sunucuya soruluyor; değişmediyse 304 döner, yük yok. */
    const ag = fetch(new Request(istek, { cache: 'no-cache' })).then((yanit) => {
        if (yanit && yanit.ok && yanit.type === 'basic') {
            const kopya = yanit.clone();
            e.waitUntil((aninda
                ? kopya.text().then((metin) => sayfaYaz(kutu, yol, metin, kopya)).then(eskileriSil)
                : kutu.put(istek, kopya)
            ).catch(() => {}));
        }
        return yanit;
    });
    e.waitUntil(ag.catch(() => {}));

    try {
        return await zamanAsimi(ag, SAYFA_BEKLEME_MS);
    } catch (hata) {
        if (eski) return eski;
        return ag;
    }
}

// ----------------------------------------------------------------------
// Ana sayfaların saklanan kopyası
// ----------------------------------------------------------------------

function zamani(yanit) {
    return Number(yanit.headers.get(ZAMAN)) || 0;
}

/** Yarım inmiş sayfa saklanmaz: kopya sonraki geçişte olduğu gibi açılıyor. */
async function sayfaYaz(kutu, yol, metin, yanit) {
    if (!/<\/html>\s*$/i.test(metin)) return;
    await kutu.put(yol, new Response(metin, {
        status: 200,
        headers: {
            'Content-Type': yanit.headers.get('Content-Type') || 'text/html; charset=utf-8',
            [ZAMAN]: String(Date.now()),
        },
    }));
}

/** Sayfanın istediği sürümlü dosyalar (tam adres). */
function varliklar(metin, yol) {
    const kume = new Set();
    const re = /(?:src|href|content)=["']([^"'<>]+\?v=[0-9a-z]+)["']/gi;
    let m;
    while ((m = re.exec(metin))) {
        const a = new URL(m[1], self.location.origin + yol);
        if (a.origin === self.location.origin && DOSYA_UZANTILARI.test(a.pathname)) kume.add(a.href);
    }
    return kume;
}

/** Yeni Görünüm'ün dosyalarını sayfa değil js/hizli-gecis.js ister. Yalnız bu
    telefonda kullanılıyorsa sayfayla birlikte iner: yeni sürüm beklemeden açılsın. */
async function ygDosyalari(metin, dosya) {
    const m = /hizli-gecis\.js\?v=(\w+)/.exec(metin);
    if (!m || !(await dosya.match('/js/yeni-gorunum.js', { ignoreSearch: true }))) return [];
    return ['/js/kabuk.js', '/js/yeni-gorunum.js', '/css/yeni-gorunum.css'].map((a) => self.location.origin + a + '?v=' + m[1]);
}

const sureniSayfalar = new Map();

// Sayfanın en son hangi kopyası verildi: yenisini almış sayfaya "yeni sürüm var" denmez
const sonVerilen = new Map();

// Ana ekrandaki simge '/' adresini açar: uygulama en son ne zaman baştan açıldı
let kokZ = 0, acilisSonu = 0;

// Kabuk yenilendi (js/kabuk.js): bu sayfanın sıradaki açılışı kopyadan olmasın
const tazeIste = new Map();

/** Açık sayfaları tutan kabuğa haber: bu sayfanın yeni sürümü indi. */
async function haberVer(yol) {
    for (const p of await self.clients.matchAll({ type: 'window' })) p.postMessage({ tur: 'jb-sayfa-degisti', yol });
}

/* Bir sayfa değiştiyse yeni yayın çıkmış demektir: öbür sayfaların kopyası da
   hemen tazelenir. Yoksa "Yeni Sürümü Aç"tan sonra ilk girilen sayfa yine eski
   açılıyor, haber yeniden çıkıyordu. */
let yayinTazeleniyor = null;
function hepsiniTazele(haric, bekle) {
    if (!yayinTazeleniyor) yayinTazeleniyor = (async () => {
        if (bekle) await new Promise((r) => setTimeout(r, bekle));
        const kutu = await caches.open(SAYFA);
        for (const yol of ANINDA) {
            if (yol === haric || !(await kutu.match(yol))) continue;
            if (!(await sayfaTazele(yol).catch(() => false))) continue;
            const yeni = await kutu.match(yol);
            if (!yeni || sonVerilen.get(yol) !== zamani(yeni)) await haberVer(yol);
        }
    })().catch(() => {}).then(() => { yayinTazeleniyor = null; });
    return yayinTazeleniyor;
}

async function degistiDe(yol) {
    await haberVer(yol);
    await hepsiniTazele(yol);
}

/**
 * Sayfayı sunucudan sorar. Yeni sürümse önce dosyalarını indirir, sonra
 * kopyayı değiştirir; dosyalardan biri inmezse eski sayfa olduğu gibi kalır.
 * @returns {Promise<boolean>} sayfa değiştiyse true
 */
function sayfaTazele(yol) {
    if (sureniSayfalar.has(yol)) return sureniSayfalar.get(yol);
    const is = (async () => {
        const yanit = await fetch(yol, { cache: 'no-cache' });
        if (!yanit.ok || yanit.redirected || yanit.type !== 'basic') return false;
        const metin = await yanit.text();
        const kutu = await caches.open(SAYFA);
        const eski = await kutu.match(yol);
        const degisti = !eski || (await eski.text()) !== metin;

        const dosya = await caches.open(DOSYA);
        const eksik = [];
        for (const u of [...varliklar(metin, yol), ...(await ygDosyalari(metin, dosya))]) if (!(await dosya.match(u))) eksik.push(u);
        for (let i = 0; i < eksik.length; i += 6) {
            await Promise.all(eksik.slice(i, i + 6).map(async (u) => {
                const y = await fetch(u);
                if (!y.ok || y.type !== 'basic') throw new Error('dosya inmedi: ' + u);
                await dosya.put(u, y);
            }));
        }
        await sayfaYaz(kutu, yol, metin, yanit);
        if (degisti || eksik.length) await eskileriSil();
        return !!eski && degisti;
    })();
    sureniSayfalar.set(yol, is);
    const bitti = () => sureniSayfalar.delete(yol);
    is.then(bitti, bitti);
    return is;
}

/**
 * Sürümü geçmiş dosyaları siler. Saklı bir sayfanın hâlâ istediği sürüme
 * dokunulmaz; kimsenin istemediklerinden yalnız en yenisi kalır.
 */
async function eskileriSil() {
    const dosya = await caches.open(DOSYA);
    const grup = new Map();
    for (const k of await dosya.keys()) {
        const a = new URL(k.url);
        if (!a.searchParams.has('v')) continue;
        if (!grup.has(a.pathname)) grup.set(a.pathname, []);
        grup.get(a.pathname).push(k);
    }
    const cok = [...grup.values()].filter((l) => l.length > 1);
    if (!cok.length) return;

    const gerekli = new Set();
    const kutu = await caches.open(SAYFA);
    for (const k of await kutu.keys()) {
        const y = await kutu.match(k);
        if (!y) continue;
        const metin = await y.text();
        [...varliklar(metin, new URL(k.url).pathname), ...(await ygDosyalari(metin, dosya))].forEach((u) => gerekli.add(u));
    }
    // cache.keys() ekleme sırasıyla döner: sondaki en yenisi
    await Promise.all(cok.map((l) => Promise.all(
        l.slice(0, -1).filter((k) => !gerekli.has(k.url)).map((k) => dosya.delete(k))
    )));
}

/* Sayfa oturduktan sonra (js/hizli-gecis.js) öbür ana sayfalar hazırlanır.
   Sırayla: ekrandaki sayfanın istekleriyle yarışmasın. */
self.addEventListener('message', (e) => {
    const d = e.data;
    if (d && d.tur === 'jb-taze') {
        tazeIste.set(d.yol, Date.now());
        if (e.ports[0]) e.ports[0].postMessage(1);
        e.waitUntil(hepsiniTazele(d.yol, 2500));
        return;
    }
    // "Güncelle"ye basıldı: yeni sürüm inince haber verilir, sayfa ondan sonra yenilenir
    if (d && d.tur === 'jb-guncelle') {
        e.waitUntil(sayfaTazele(d.yol).then(() => 1, () => 0).then((oldu) => {
            if (e.ports[0]) e.ports[0].postMessage(oldu);
            return hepsiniTazele(d.yol);
        }));
        return;
    }
    if (!d || d.tur !== 'jb-hazirla') return;
    e.waitUntil((async () => {
        if (d.yenilendi && ANINDA.includes(d.yenilendi)) {
            const degisti = await sayfaTazele(d.yenilendi).catch(() => false);
            if (degisti && e.source) e.source.postMessage({ tur: 'jb-sayfa-yenilendi', yol: d.yenilendi });
        }
        const kutu = await caches.open(SAYFA);
        for (const yol of (Array.isArray(d.sayfalar) ? d.sayfalar : [])) {
            if (!ANINDA.includes(yol)) continue;
            const eski = await kutu.match(yol);
            if (eski && Date.now() - zamani(eski) < (yol === d.ekrandaki ? EKRANDAKI_ARALIK_MS : HAZIRLA_ARALIK_MS)) continue;
            if (await sayfaTazele(yol).catch(() => false)) await degistiDe(yol);
        }
    })());
});

async function surumluGetir(e) {
    const istek = e.request;
    const kutu = await caches.open(DOSYA);
    const var_ = await kutu.match(istek);
    if (var_) return var_;

    const yanit = await fetch(istek);
    if (yanit && yanit.ok && yanit.type === 'basic') {
        const kopya = yanit.clone();
        e.waitUntil(kutu.put(istek, kopya).then(eskileriSil).catch(() => {}));
    }
    return yanit;
}

async function tazeleyerekGetir(e) {
    const istek = e.request;
    const kutu = await caches.open(DOSYA);
    const var_ = await kutu.match(istek);
    /* `no-cache`: GitHub Pages sayfayı 10 dakika önbellekte tutturuyor.
       Yayından sonra eski sayfa eski sürümlü betikleri istiyordu ve
       değişiklik telefonda 10 dakika görünmüyordu. Artık sayfa her açılışta
       sunucuya soruluyor; değişmediyse 304 döner, yük yok. */
    const ag = fetch(new Request(istek, { cache: 'no-cache' })).then((yanit) => {
        if (yanit && yanit.ok && yanit.type === 'basic') {
            kutu.put(istek, yanit.clone()).catch(() => {});
        }
        return yanit;
    });
    if (var_) {
        e.waitUntil(ag.catch(() => {}));
        return var_;
    }
    return ag;
}
