/**
 * Siparişte katalog dışı ürün: raf etiketinden kimlik ve barkod
 * ============================================================================
 *
 * Jet Barkod (Siparişler, Ürün Arama'ya yapıştırma) bir satırı kataloğunda
 * bulamayınca ya da görsel ile ad farklı ürünü gösterince satırın adını ve
 * görselini buraya yollar (site köprüsü → `JBA_GETIR_URUN_ARA`). Açık depo
 * paneli sekmesi raf etiketinin ürün aramasını panelin kendi başlıklarıyla
 * atar (moduller/depo-jeton.js → sayfa köprüsü, POST /v3/products/filter).
 *
 * Sonuç burada 30 gün saklanır, bulunamayan 2 saat. Aynı ürün ikinci kez
 * Getir'e sorulmaz. Sorgular tek kuyrukta, sırayla: iki Jet Barkod sekmesi
 * aynı anda sorsa da panel tarafında art arda yığılma olmaz.
 * ============================================================================
 */

const GU_ANAHTAR = 'jbaGetirUrun';
const GU_VAR_MS = 30 * 24 * 60 * 60 * 1000;
const GU_YOK_MS = 2 * 60 * 60 * 1000;
const GU_EN_COK = 1500;
// Seçim kuralı genişledi (1.0.22, sonraki sayfalar): eski "bulunamadı" kayıtları yeniden sorulur
const GU_SURUM = 3;

let guKuyruk = Promise.resolve();

const guKes = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

function guTemizle(l) {
    return (Array.isArray(l) ? l : []).slice(0, 12).map((s) => ({
        anahtar: guKes(s && s.anahtar, 200),
        ad: guKes(s && s.ad, 160),
        gorsel: /^https:\/\//.test(String((s && s.gorsel) || '')) ? guKes(s.gorsel, 400) : ''
    })).filter((s) => s.anahtar && s.ad.length >= 2);
}

async function guOnbellek() {
    try {
        const o = await chrome.storage.local.get(GU_ANAHTAR);
        return (o && o[GU_ANAHTAR] && typeof o[GU_ANAHTAR] === 'object') ? o[GU_ANAHTAR] : {};
    } catch (e) { return {}; }
}

async function guYaz(harita) {
    const anahtarlar = Object.keys(harita);
    if (anahtarlar.length > GU_EN_COK) {
        anahtarlar.sort((a, b) => (harita[a].t || 0) - (harita[b].t || 0));
        anahtarlar.slice(0, anahtarlar.length - GU_EN_COK).forEach((k) => { delete harita[k]; });
    }
    try { await chrome.storage.local.set({ [GU_ANAHTAR]: harita }); } catch (e) { /* sessiz */ }
}

async function guSekmeyeSor(satirlar) {
    let sekmeler = [];
    try {
        sekmeler = (await chrome.tabs.query({ url: 'https://warehouse.getir.com/*' }))
            .filter((t) => t.status === 'complete' && !t.discarded);
    } catch (e) { sekmeler = []; }
    if (!sekmeler.length) return { ok: false, sebep: 'panel' };
    // Sipariş panosu öne: orada panel sürekli istek attığı için jeton taze
    sekmeler.sort((a, b) => (/\/dashboard\//.test(b.url || '') ? 1 : 0) - (/\/dashboard\//.test(a.url || '') ? 1 : 0));
    let sebep = 'panel';
    for (const t of sekmeler.slice(0, 3)) {
        let c = null;
        try { c = await chrome.tabs.sendMessage(t.id, { type: 'JBA_GETIR_URUN_SOR', satirlar }); } catch (e) { c = null; }
        if (c && Array.isArray(c.sonuclar) && (c.ok || c.sonuclar.length)) return c;
        if (c && c.sebep === 'oturum') sebep = 'oturum';
    }
    return { ok: false, sebep };
}

async function guAra(m) {
    const satirlar = guTemizle(m && m.satirlar);
    if (!satirlar.length) return { ok: true, sonuclar: [] };
    const harita = await guOnbellek();
    const simdi = Date.now();
    const sonuclar = [];
    const sorulacak = [];
    satirlar.forEach((s) => {
        const k = harita[s.anahtar];
        if (k && (k.u ? simdi - k.t < GU_VAR_MS : (k.v === GU_SURUM && simdi - k.t < GU_YOK_MS))) sonuclar.push({ anahtar: s.anahtar, urun: k.u || null });
        else sorulacak.push(s);
    });
    if (!sorulacak.length) return { ok: true, sonuclar };

    const c = await guSekmeyeSor(sorulacak);
    const gelen = Array.isArray(c.sonuclar) ? c.sonuclar : [];
    let yazildi = false;
    gelen.forEach((r) => {
        if (!r || !r.anahtar || r.urun === undefined) return; // ağ hatası: önbelleğe yazılmaz
        harita[r.anahtar] = { u: r.urun || null, t: Date.now(), v: GU_SURUM };
        sonuclar.push({ anahtar: r.anahtar, urun: r.urun || null });
        yazildi = true;
    });
    if (yazildi) await guYaz(harita);
    // Tanı (arka-plan/asistan-tani.js): son soru ne oldu; ürün adı yazılmaz
    try {
        await chrome.storage.local.set({ jbaGetirUrunDurum: {
            z: Date.now(), soru: sorulacak.length, cevap: gelen.filter((r) => r && r.urun !== undefined).length,
            bulunan: gelen.filter((r) => r && r.urun).length, sebep: c.ok ? '' : String(c.sebep || 'panel')
        } });
    } catch (e) { /* sessiz */ }
    if (!c.ok && !gelen.length) return { ok: false, sebep: c.sebep || 'panel', sonuclar };
    return { ok: true, sonuclar };
}

chrome.runtime.onMessage.addListener((istek, gonderen, cevapla) => {
    if (!istek || istek.type !== 'JBA_GETIR_URUN_ARA') return false;
    const is = guKuyruk.then(() => guAra(istek));
    guKuyruk = is.then(() => {}, () => {});
    is.then(cevapla, () => cevapla({ ok: false, sebep: 'hata' }));
    return true;
});
