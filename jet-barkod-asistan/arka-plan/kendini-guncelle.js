/**
 * Asistan'ın kendini yenilemesi
 * ============================================================================
 *
 * Jet Barkod sitesi Asistan klasörüne yeni sürümün dosyalarını yazar
 * (js/asistan-guncelle.js). Chrome çalışan eklentiyi kendiliğinden yeniden
 * yüklemez; bu modül klasördeki manifest sürümüne bakar, çalışandan
 * yeniyse chrome.runtime.reload() ile yeni sürüme geçer.
 *
 * Yenileme chrome.storage'ı SİLMEZ: ayarlar, eşikler, sesler yerinde kalır.
 * Silinen yalnız eklentiyi kaldırmak ya da başka klasörden kurmaktır.
 *
 * Tetik: site mesajı (JBA_KENDINI_YENILE) ve 5 dakikada bir yedek kontrol
 * (site yazdı ama mesaj ulaşmadıysa). Klasördeki sürüm çalışandan eskiyse
 * hiçbir şey yapılmaz; geri sürüme inilmez.
 * ============================================================================
 */

const KG_ALARM = 'jbaKendiniGuncelle';
const KG_DENEME = 'jbaKendiniYenile';  // { hedef, sayi, zaman } aynı sürüm için tekrar tekrar yenileme olmasın

function kgBuyuk(a, b) {
    const x = String(a || '0').split('.').map(Number);
    const y = String(b || '0').split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const p = x[i] || 0, q = y[i] || 0;
        if (p !== q) return p > q;
    }
    return false;
}

/** Klasördeki (diskteki) manifest sürümü. Paketlenmemiş eklentide dosya diskten okunur. */
async function kgDiskSurumu() {
    try {
        const r = await fetch(chrome.runtime.getURL('manifest.json') + '?t=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) return '';
        const m = await r.json();
        return m && m.name === chrome.runtime.getManifest().name ? String(m.version || '') : '';
    } catch (e) { return ''; }
}

async function kgKontrol() {
    const calisan = chrome.runtime.getManifest().version;
    const disk = await kgDiskSurumu();
    if (!disk) return { yenilendi: false, sebep: 'okunamadi', surum: calisan };
    if (!kgBuyuk(disk, calisan)) return { yenilendi: false, sebep: 'guncel', surum: calisan };

    // Aynı hedef için bir saatte en çok iki deneme: yenileme tutmazsa döngüye girmesin
    let d = null;
    try { d = (await chrome.storage.local.get(KG_DENEME))[KG_DENEME]; } catch (e) { d = null; }
    const ayni = d && d.hedef === disk && Date.now() - (d.zaman || 0) < 60 * 60 * 1000;
    const sayi = ayni ? (d.sayi || 0) + 1 : 1;
    if (sayi > 2) return { yenilendi: false, sebep: 'tutmadi', surum: calisan };
    try { await chrome.storage.local.set({ [KG_DENEME]: { hedef: disk, sayi: sayi, zaman: ayni ? d.zaman : Date.now() } }); } catch (e) { /* sessiz */ }

    // Cevap sayfaya ulaşsın diye kısa bekleme
    setTimeout(() => { try { chrome.runtime.reload(); } catch (e) { /* sessiz */ } }, 400);
    return { yenilendi: true, surum: disk, eski: calisan };
}

chrome.runtime.onMessage.addListener((istek, gonderen, cevap) => {
    if (!istek || istek.type !== 'JBA_KENDINI_YENILE') return false;
    kgKontrol().then(cevap, () => cevap({ yenilendi: false, sebep: 'hata' }));
    return true;
});

try {
    chrome.alarms.create(KG_ALARM, { periodInMinutes: 5 });
    chrome.alarms.onAlarm.addListener((a) => { if (a && a.name === KG_ALARM) void kgKontrol(); });
} catch (e) { /* sessiz */ }

// Hedef sürüme geçildiyse deneme kaydı temizlenir (tutmayan yenileme sayacı sıfırlamaz)
chrome.runtime.onInstalled.addListener(async () => {
    try {
        const d = (await chrome.storage.local.get(KG_DENEME))[KG_DENEME];
        if (d && !kgBuyuk(d.hedef, chrome.runtime.getManifest().version)) await chrome.storage.local.remove(KG_DENEME);
    } catch (e) { /* sessiz */ }
});
