/**
 * Ürün listesi: seçilen gün ve saatte raf etiketlerinden kendiliğinden yenilenir
 * ============================================================================
 *
 * Gün, saat ve çeken hesap admin sayfasında (sunucu: vps-api/katalog-oto).
 * Burası dakikada bir "sıra bende mi" diye Jet Barkod'a sorar; çeken hesap
 * değilse beş dakikada bir. Sıra gelince açık depo paneli sekmesinden Raf
 * Etiketi sayfasının kendi isteği sayfa sayfa yinelenir ve liste sunucuya
 * bırakılır. Denetim ve yayın sunucuda, burada karar verilmez.
 *
 * YÜK
 * Sayfalar tek tek, aralarında 0,7 sn: yaklaşık 100 istek, 2 dakika. Panel
 * ekranında hiçbir şey açılmaz, çizilmez. Panel hata verirse beklenir, üçüncüde
 * bırakılır. Panel sekmesi açık değilse sekme AÇILMAZ, sunucuya söylenir.
 * ============================================================================
 */

const KO_API = 'https://api.flowcobalt.com/api/katalog-oto/';
const KO_ALARM = 'jba-katalog-oto';
const KO_SONRAKI = 'jbaKatalogSonraki';
const KO_LIMIT = 100;
const KO_ARA_MS = 700;
const KO_PARCA_BAYT = 150000;       // sunucunun gövde sınırı 256 KB
const KO_SIRADA_SN = 60;            // çeken hesap: "Şimdi Çek" bir dakikada başlasın
const KO_UZAK_SN = 300;             // öbür hesaplar: hesap sonradan seçilirse geç kalmasın
const KO_BEKLE = [4000, 15000, 40000];

let koCalisiyor = false;
/** Chrome 30 sn boş duran arka planı uyutur: uzun bekleme 20 sn'de bir dürtülür */
async function koBekle(ms) {
    for (let kalan = ms; kalan > 0; kalan -= 20000) {
        await new Promise((r) => setTimeout(r, Math.min(kalan, 20000)));
        if (kalan > 20000) await chrome.storage.local.get(KO_SONRAKI);
    }
}

async function koApi(yol, govde) {
    const al = globalThis.jbaYetkiAl;
    if (typeof al !== 'function') return { kod: 0, j: {} };
    let yetki = await al(false);
    for (let deneme = 0; yetki && deneme < 2; deneme++) {
        let r = null;
        try {
            r = await fetch(KO_API + yol, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + yetki.token },
                body: JSON.stringify(govde)
            });
        } catch (e) { return { kod: 0, j: {} }; }
        if (r.status === 401 && deneme === 0) { yetki = await al(true); continue; }
        let j = {};
        try { j = await r.json(); } catch (e) { /* gövde yok */ }
        return { kod: r.status, j };
    }
    return { kod: 401, j: {} };
}

/** Sunucuya bırakılan adım; bağlantı bir an koparsa yeniden dener */
async function koYolla(yol, govde) {
    for (let i = 0; ; i++) {
        const c = await koApi(yol, govde);
        if (c.kod === 200 && c.j.ok) return c.j;
        if (c.kod === 409 || c.kod === 401 || c.kod === 403 || i >= KO_BEKLE.length) throw new Error('sunucu');
        await koBekle(KO_BEKLE[i]);
    }
}

async function koCek(id, sekme) {
    const sor = globalThis.jbaPanelSor;
    const goruldu = new Set();
    let bekleyen = [];
    let boy = 0;
    let toplam = 0;

    async function sayfa(offset) {
        let sebep = 'panel';
        for (let i = 0; i <= KO_BEKLE.length; i++) {
            const v = sekme ? await sor(sekme, 'raf-sayfa', { offset }, 25000) : null;
            if (v && v.ok) return v;
            sebep = (v && v.sebep) || 'panel';
            if (i === KO_BEKLE.length) break;
            await koBekle(KO_BEKLE[i]);
            // Sekme kapanmış ya da oturumu düşmüş olabilir: varsa öbür panel sekmesi
            sekme = (await globalThis.jbaPanelSekme('')) || sekme;
        }
        throw new Error(sebep);
    }
    async function birak() {
        const l = bekleyen;
        bekleyen = [];
        boy = 0;
        await koYolla('parca', { id, toplam, urunler: l });
    }

    // Çekilirken listeye ürün girerse satırlar kayar, bir ürün atlanabilir: ikinci tur
    for (let tur = 0; tur < 2; tur++) {
        for (let offset = 0; offset === 0 || offset < toplam; offset += KO_LIMIT) {
            const v = await sayfa(offset);
            toplam = v.toplam;
            for (const u of v.urunler) {
                if (goruldu.has(u[0])) continue;
                goruldu.add(u[0]);
                bekleyen.push(u);
                boy += new TextEncoder().encode(JSON.stringify(u)).length + 1;
                if (boy > KO_PARCA_BAYT) await birak();
            }
            // Her sayfa hemen bırakılır: admin sayfasında ilerleme sayfa sayfa görünür,
            // sunucu da işin sürdüğünü bilir. Aradaki bekleme sırasında gider, uzatmaz.
            await Promise.all([birak(), koBekle(KO_ARA_MS)]);
        }
        if (goruldu.size >= toplam) break;
    }
    if (goruldu.size < toplam) throw new Error('eksik');
    await koYolla('bitir', { id, toplam });
}

async function koTur() {
    if (koCalisiyor) return;
    koCalisiyor = true;
    try {
        const s = (await chrome.storage.local.get(KO_SONRAKI))[KO_SONRAKI] || 0;
        const simdi = Date.now();
        if (s > simdi && s - simdi < KO_UZAK_SN * 1000) return;
        const sekme = typeof globalThis.jbaPanelSekme === 'function' ? await globalThis.jbaPanelSekme('') : null;
        const c = await koApi('gorev', { surum: chrome.runtime.getManifest().version, panel: !!sekme });
        const sn = c.kod === 200 && !(Number(c.j.sonraSn) > 120) ? KO_SIRADA_SN : KO_UZAK_SN;
        // Alarmla aynı ana denk gelip bir tur kaçmasın diye 15 sn erken
        await chrome.storage.local.set({ [KO_SONRAKI]: Date.now() + sn * 1000 - 15000 });
        if (c.kod !== 200 || c.j.cek !== true || !/^[0-9a-f]{16}$/.test(String(c.j.id || ''))) return;
        try {
            await koCek(c.j.id, sekme);
        } catch (e) {
            await koApi('hata', { id: c.j.id, sebep: String((e && e.message) || '').slice(0, 20) });
        }
    } catch (e) {
        /* sessiz: bir sonraki turda yeniden */
    } finally {
        koCalisiyor = false;
    }
}

chrome.alarms.get(KO_ALARM).then((a) => { if (!a || a.periodInMinutes !== 1) chrome.alarms.create(KO_ALARM, { periodInMinutes: 1, delayInMinutes: 1 }); }).catch(() => {});
chrome.alarms.onAlarm.addListener((a) => { if (a.name === KO_ALARM) koTur(); });
