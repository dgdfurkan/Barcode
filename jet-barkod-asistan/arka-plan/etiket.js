/**
 * Hızlı Bul etiketleri: hesaptaki dizini yerele indirme
 * ============================================================================
 *
 * Etiketler (Su, Fırın, Dondurma...) Jet Barkod > Yardımcılar > Jet Barkod
 * Asistan sayfasında ürün ve alt kategoriyle tanımlanıyor. Site her etiket
 * için bir dizin kurup hesaba yazıyor: asistan_ayar.anahtar =
 * "hbEtiketDizin_<etiket kimliği>" (etiket başına bir satır; tablo satır
 * başına 64 KB kabul ediyor).
 *
 * Bu modül o satırları okuyup chrome.storage.local.jbaEtiketDizin'e koyar.
 * Hızlı Bul (moduller/hizli-bul.js) oradan okur; sipariş başına Getir'e ya
 * da sunucuya hiçbir istek gitmez.
 *
 * jbaEtiketDizin türetilmiş veri, ayar yedeğine girmez: kaynak zaten hesapta.
 * ============================================================================
 */

const ET_API = 'https://api.flowcobalt.com';
const ET_ANAHTAR = 'jbaEtiketDizin';
const ET_ALARM = 'jbaEtiketDizin';
const ET_ONEK = 'hbEtiketDizin_';

let etSuruyor = null;

async function etYetki() {
    try { return typeof globalThis.jbaYetkiAl === 'function' ? await globalThis.jbaYetkiAl(false) : null; } catch (e) { return null; }
}

function etTemiz(v, anahtar) {
    if (!v || typeof v !== 'object') return null;
    const id = String(anahtar).slice(ET_ONEK.length);
    const dizi = (x) => (Array.isArray(x) ? x.filter((k) => typeof k === 'string' && k.length <= 200).slice(0, 5000) : []);
    return {
        id: id,
        ad: String(v.ad || 'Etiket').slice(0, 40),
        renk: /^#[0-9a-f]{6}$/i.test(String(v.renk || '')) ? String(v.renk).toLowerCase() : '#135bec',
        sira: Number(v.sira) || 0,
        urun: Number(v.urun) || 0,
        g: dizi(v.g),
        a: dizi(v.a)
    };
}

/** @returns {Promise<{ok: boolean, adet?: number, sebep?: string}>} */
function etYenile() {
    if (etSuruyor) return etSuruyor;
    etSuruyor = (async () => {
        const y = await etYetki();
        if (!y) return { ok: false, sebep: 'oturum' };
        const r = await fetch(ET_API + '/rest/v1/asistan_ayar?select=anahtar,veri&username=eq.' + encodeURIComponent(y.username) +
            '&anahtar=like.' + ET_ONEK + '*', {
            headers: { Accept: 'application/json', Authorization: 'Bearer ' + y.token }
        });
        if (!r.ok) return { ok: false, sebep: 'sunucu ' + r.status };
        const satirlar = await r.json();
        const etiketler = (Array.isArray(satirlar) ? satirlar : [])
            .filter((s) => s && typeof s.anahtar === 'string' && s.anahtar.indexOf(ET_ONEK) === 0)
            .map((s) => etTemiz(s.veri, s.anahtar))
            .filter(Boolean)
            .sort((a, b) => a.sira - b.sira);
        const onceki = (await chrome.storage.local.get(ET_ANAHTAR))[ET_ANAHTAR];
        const yeni = { etiketler: etiketler };
        // Değişmediyse yazma: Hızlı Bul açık sekmelerde boşuna yeniden boyamasın
        if (!onceki || JSON.stringify(onceki.etiketler || []) !== JSON.stringify(etiketler)) {
            yeni.zaman = Date.now();
            await chrome.storage.local.set({ [ET_ANAHTAR]: yeni });
        }
        return { ok: true, adet: etiketler.length };
    })().catch((e) => ({ ok: false, sebep: String(e && e.message || e).slice(0, 80) }))
        .finally(() => { etSuruyor = null; });
    return etSuruyor;
}

chrome.runtime.onMessage.addListener((istek, gonderen, cevap) => {
    if (!istek || istek.type !== 'JBA_ETIKET_YENILE') return false;
    etYenile().then(cevap);
    return true;
});

chrome.storage.onChanged.addListener((d, alan) => {
    // Jet Barkod oturumu geldi ya da değişti
    if (alan === 'local' && d && d.jbaSiparisYetki && d.jbaSiparisYetki.newValue) void etYenile();
});

try {
    chrome.alarms.create(ET_ALARM, { periodInMinutes: 15 });
    chrome.alarms.onAlarm.addListener((a) => { if (a && a.name === ET_ALARM) void etYenile(); });
} catch (e) { /* sessiz */ }

void etYenile();
