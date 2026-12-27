/**
 * Jet Barkod sayfasından istenen depo paneli işleri
 * ============================================================================
 *
 *   sayim-ac   Finans > Sayım Oluştur: seçilen ürünlere sayım açar, sayımın
 *              ürünlerini kendi sırasıyla döndürür. Yalnız kullanıcı basınca.
 *   hareket    Satış Kontrolü: ürünlerin rezervasyon, toplama, giriş saatleri.
 *              `veri.acik`: sayarken sorulur, beklemesin diye yeni sekme açılmaz.
 *
 * İstekleri panel sekmesindeki sayfa köprüsü panelin kendi başlıklarıyla atar
 * (sayfa-koprusu.js `panelIsi`). Önce açık bir panel sekmesi kullanılır; yoksa
 * ya da oturumu bitmişse arkada bir sekme açılır, iş bitince kapanır (SKT gibi).
 * Oturumu panel kendisi tazeler; giriş yapılmamışsa kullanıcıya söylenir.
 * ============================================================================
 */

const PI_ISLER = ['sayim-ac', 'hareket'];
const PI_KIMLIK = /^[a-f0-9]{24}$/;
const PI_SITE = /^(https:\/\/(www\.)?jetbarkod\.com\.tr|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)\//;
// Kalan ömrü bundan kısa oturumla işe başlanmaz
const PI_OMUR_MS = 45 * 1000;

let piSayimAciliyor = false;
// Aynı istek iki kez ulaşırsa iş bir kez yapılır, ikisine de aynı cevap gider
const piIstekler = new Map();

const piBekle = (ms) => new Promise((r) => setTimeout(r, ms));

/** Sekmedeki sayfa köprüsüne sorar. Köprü yoksa ya da eskiyse null. */
async function piSor(tabId, is, veri, sureMs) {
    try {
        const [r] = await chrome.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            args: [is, veri || {}, sureMs],
            func: (isP, veriP, sureP) => new Promise((coz) => {
                const no = 'i' + Date.now() + Math.random().toString(36).slice(2, 8);
                const son = (v) => { window.removeEventListener('message', dinle); clearTimeout(zaman); coz(v); };
                const dinle = (e) => {
                    if (e.source === window && e.data && e.data.type === 'JB_PANEL_ISI_SONUC' && e.data.no === no) son(e.data.sonuc);
                };
                const zaman = setTimeout(() => son(null), sureP);
                window.addEventListener('message', dinle);
                window.postMessage({ type: 'JB_PANEL_ISI_SOR', no, is: isP, veri: veriP }, location.origin);
            }),
        });
        return (r && r.result) || null;
    } catch (e) {
        return null;
    }
}

const piUygun = (v, depo) => !!(v && v.ok && PI_KIMLIK.test(String(v.depo || '')) && (!depo || v.depo === depo) && v.omur > PI_OMUR_MS);

async function piAcikSekme(depo) {
    let sekmeler = [];
    try { sekmeler = await chrome.tabs.query({ url: 'https://warehouse.getir.com/r/*' }); } catch (e) { return null; }
    sekmeler = sekmeler.filter((t) => !t.discarded && t.status === 'complete');
    const yanitlar = await Promise.all(sekmeler.map((t) => piSor(t.id, 'var', {}, 1500)));
    const i = yanitlar.findIndex((v) => piUygun(v, depo));
    return i < 0 ? null : sekmeler[i].id;
}

// Ürün listesi işi (katalog-oto.js) aynı köprüyü kullanır; kendisi sekme açmaz
globalThis.jbaPanelSor = piSor;
globalThis.jbaPanelSekme = piAcikSekme;

/** Arkada panel sekmesi: panel oturumunu kendisi tazeler, hazır olunca döner */
async function piYeniSekme(depo, pencere) {
    const tab = await chrome.tabs.create({
        url: `https://warehouse.getir.com/r/${depo}/stock/gstore-inventory-check/list`,
        active: false,
        ...(pencere ? { windowId: pencere } : {}),
    });
    const bitis = Date.now() + 30000;
    while (Date.now() < bitis) {
        await piBekle(500);
        let t = null;
        try { t = await chrome.tabs.get(tab.id); } catch (e) { return { hata: 'sekme' }; }
        const url = t.url || t.pendingUrl || '';
        if (t.status === 'complete' && /stockid\.getirapi\.com/.test(url) && !/prompt=none/.test(url)) return { id: tab.id, hata: 'giriş' };
        if (t.status !== 'complete' || !/^https:\/\/warehouse\.getir\.com\/r\//.test(url)) continue;
        if (piUygun(await piSor(tab.id, 'var', {}, 1200), depo)) return { id: tab.id };
    }
    return { id: tab.id, hata: 'panel' };
}

async function piYap(istek, gonderen) {
    const depo = PI_KIMLIK.test(istek.depo) ? istek.depo : '';
    const asama = (ad) => {
        const id = gonderen && gonderen.tab && gonderen.tab.id;
        if (id) chrome.tabs.sendMessage(id, { type: 'JBA_PANEL_IS_ASAMA', is: istek.is, asama: ad }).catch(() => {});
    };
    let gecici = null;
    try {
        asama('panel');
        let tabId = await piAcikSekme(depo);
        const yeniAc = async () => {
            if (!depo) return { ok: false, sebep: 'depo' };
            const y = await piYeniSekme(depo, gonderen && gonderen.tab && gonderen.tab.windowId);
            if (y.id) gecici = y.id;
            if (y.hata) return { ok: false, sebep: y.hata };
            tabId = y.id;
            return null;
        };
        const yalnizAcik = istek.is === 'hareket' && istek.veri.acik === true;
        if (!tabId) {
            if (yalnizAcik) return { ok: false, sebep: 'sekme' };
            const hata = await yeniAc();
            if (hata) return hata;
        }
        if (istek.is === 'hareket') {
            asama('hareket');
            let r = await piSor(tabId, 'hareket', istek.veri, 45000);
            if (!gecici && !yalnizAcik && (!r || r.sebep === 'oturum') && depo) {
                const hata = await yeniAc();
                if (hata) return hata;
                r = await piSor(tabId, 'hareket', istek.veri, 45000);
            }
            return r || { ok: false, sebep: 'panel' };
        }

        asama('sayim');
        let a = await piSor(tabId, 'sayim-ac', istek.veri, 30000);
        // Oturum reddinde sayım açılmamıştır: taze sekmede bir kez daha denenir
        if (a && !a.ok && a.sebep === 'oturum' && !gecici && depo) {
            const hata = await yeniAc();
            if (hata) return hata;
            a = await piSor(tabId, 'sayim-ac', istek.veri, 30000);
        }
        if (!a) return { ok: false, sebep: 'cevap', belirsiz: true };
        if (!a.ok) return a;
        const beklenen = Math.max(0, a.istenen.length - a.cakisan.length);
        if (!a.sayimId || !beklenen) return { ...a, urunler: null };
        asama('liste');
        const l = await piSor(tabId, 'sayim-oku', { sayimId: a.sayimId, beklenen }, 50000);
        return { ...a, urunler: l && l.ok ? l.urunler : null };
    } finally {
        if (gecici) { try { await chrome.tabs.remove(gecici); } catch (e) { /* zaten kapalı */ } }
    }
}

chrome.runtime.onMessage.addListener((istek, gonderen, cevapla) => {
    if (!istek || istek.type !== 'JBA_PANEL_IS') return false;
    if (!PI_ISLER.includes(istek.is) || !PI_SITE.test(String(gonderen && gonderen.url || ''))) {
        cevapla({ ok: false, sebep: 'iş' });
        return false;
    }
    const no = String(istek.no || '');
    if (no && piIstekler.has(no)) { piIstekler.get(no).then(cevapla); return true; }
    const sayim = istek.is === 'sayim-ac';
    if (sayim && piSayimAciliyor) { cevapla({ ok: false, sebep: 'sürüyor' }); return false; }
    if (sayim) piSayimAciliyor = true;
    const sonuc = piYap({ is: istek.is, depo: String(istek.depo || '').toLowerCase(), veri: istek.veri || {} }, gonderen)
        .catch(() => ({ ok: false, sebep: 'hata', belirsiz: sayim }))
        .finally(() => { if (sayim) piSayimAciliyor = false; });
    if (no) {
        piIstekler.set(no, sonuc);
        if (piIstekler.size > 20) piIstekler.delete(piIstekler.keys().next().value);
    }
    sonuc.then(cevapla);
    return true;
});
