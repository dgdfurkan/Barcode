/**
 * Oturumların durumu: Asistan simgesi > Durum > Oturumlar
 * ============================================================================
 *
 * Kurye, stok ve fırın üç ayrı oturuma bağlı. Biri düşünce ekranda yalnız
 * "okunamadı" yazıyordu, hangisinin düştüğü anlaşılmıyordu. Burası hepsini
 * tek yerde toplar: franchise (24 sa), depo paneli (15 dk, panel yeniler),
 * Jet Barkod hesabı ve Chrome'un site izinleri. Pencereye jeton GİTMEZ,
 * yalnız veriliş ve bitiş saati gider.
 *
 * SİTE İZNİ
 * Chrome'da eklentinin bir siteye erişimi kapatılabiliyor (Ayrıntılar > Site
 * erişimi). api.flowcobalt.com kapalıyken /rest/v1 çalışıyor ama /api/...
 * "ağ" hatası veriyor (denendi): jeton yakalanıyor, hesaba hiç yazılamıyor,
 * telefonda ve stok düğmesinde "Oturum yok" çıkıyordu. Eksik izin burada
 * bulunur, simgede "!" yanar, pencerede "İzin Ver" düğmesi çıkar.
 *
 * YENİLE
 * Yalnız kullanıcı basınca: açık bayi ya da depo paneli sekmesi yenilenir,
 * sayfa kendi isteğini atar, jeton her zamanki yoldan yakalanır. Getir'e
 * buradan istek gitmez, oturum taklit edilmez.
 * ============================================================================
 */

const OD_SONUC = 'jbaFranchiseSonuc';
const OD_DEPO = 'jbaDepoYakalama';
const OD_BAYI = ['https://franchise.getir.com/*', 'https://franchise-v2.getir.com/*'];
const OD_BAYI_AC = 'https://franchise-v2.getir.com/';
const OD_PANO = 'https://warehouse.getir.com/r/*/dashboard/orders*';
const OD_DEPO_SEKME = 'https://warehouse.getir.com/*';
const OD_ALARM = 'jba-oturum-izin';
const OD_BEKLE_MS = 20000;

let odSonuc = null;       // { z, ok, iat } Getir bu jetonu en son kabul etti mi
let odRozet = false;

function odGovde(jeton) {
    try {
        const p = String(jeton || '').replace(/^Bearer\s+/i, '').split('.')[1];
        const b = p.replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(b + '='.repeat((4 - b.length % 4) % 4)));
    } catch (e) { return null; }
}

/** Kurye ve fırın raf stoğu, Getir'in franchise cevabını buraya bildirir. */
globalThis.jbaFranchiseSonuc = function (ok, jeton) {
    const g = odGovde(jeton);
    const yeni = { z: Date.now(), ok: !!ok, iat: (g && g.iat) || null };
    // Aynı sonuç dakikada bir yazılır: kurye 15 sn'de bir soruyor
    if (odSonuc && odSonuc.ok === yeni.ok && odSonuc.iat === yeni.iat && yeni.z - odSonuc.z < 60000) return;
    odSonuc = yeni;
    chrome.storage.local.set({ [OD_SONUC]: yeni }).catch(() => {});
};

/** Manifestte istenen ama Chrome'da kapalı duran siteler */
async function odEksikIzin() {
    const istenen = (chrome.runtime.getManifest().host_permissions || []).filter((h) => /^https:/.test(h));
    const eksik = [];
    for (const h of istenen) {
        try { if (!(await chrome.permissions.contains({ origins: [h] }))) eksik.push(h); } catch (e) { /* okunamadı: eksik sayılmaz */ }
    }
    return eksik;
}
globalThis.jbaEksikIzin = odEksikIzin;

/** Eksik izin varsa simgede "!"; açılınca yalnız bizim yaktığımız söner */
async function odRozetBak() {
    const eksik = await odEksikIzin();
    try {
        if (eksik.length) {
            odRozet = true;
            await chrome.action.setBadgeBackgroundColor({ color: '#d92d20' });
            await chrome.action.setBadgeText({ text: '!' });
            await chrome.action.setTitle({ title: 'Jet Barkod Asistan: site izni kapalı, Durum bölümünden İzin Ver\'e bas' });
        } else if (odRozet) {
            odRozet = false;
            const o = (await chrome.storage.local.get('jbaSiparisOturum')).jbaSiparisOturum;
            if (!o || o.saglam !== false) {
                await chrome.action.setBadgeText({ text: '' });
                await chrome.action.setTitle({ title: 'Jet Barkod Asistan' });
            }
        }
    } catch (e) { /* sessiz */ }
    return eksik;
}

async function odSekmeler(url) {
    try { return await chrome.tabs.query({ url }); } catch (e) { return []; }
}

async function odTopla() {
    const r = await chrome.storage.local.get(['getir_api_info', OD_SONUC, OD_DEPO, 'jbaFranchiseGonderim', 'jbaFirinDurum', 'jbaKuryeDurum']);
    const bilgi = r.getir_api_info || null;
    const g = odGovde(bilgi && bilgi.token);
    let hesap = null;
    try { hesap = typeof globalThis.jbaYetkiAl === 'function' ? await globalThis.jbaYetkiAl(false) : null; } catch (e) { hesap = null; }
    const [bayi, pano, depo, izin] = await Promise.all([odSekmeler(OD_BAYI), odSekmeler(OD_PANO), odSekmeler(OD_DEPO_SEKME), odEksikIzin()]);
    return {
        franchise: g ? { iat: g.iat || null, exp: g.exp || null, kaynak: (bilgi && bilgi.kaynak) || 'bayi' } : null,
        sonuc: r[OD_SONUC] || null,
        kurye: r.jbaKuryeDurum ? { z: r.jbaKuryeDurum.zaman || null, hata: r.jbaKuryeDurum.hata || null } : null,
        depo: r[OD_DEPO] || null,
        firin: r.jbaFirinDurum || null,
        hesap: !!(hesap && hesap.token),
        gonderim: r.jbaFranchiseGonderim || null,
        sekme: { bayi: bayi.length, pano: pano.length, depo: depo.length },
        izin
    };
}

const odBekle = (ms) => new Promise((c) => setTimeout(c, ms));

/** En son kullanılan sekme */
function odSonSekme(l) {
    return l.slice().sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || null;
}

async function odFranchiseYenile() {
    const bas = Date.now();
    const l = await odSekmeler(OD_BAYI);
    if (l.length) await chrome.tabs.reload(odSonSekme(l).id);
    else await chrome.tabs.create({ url: OD_BAYI_AC, active: false });
    while (Date.now() - bas < OD_BEKLE_MS) {
        await odBekle(400);
        // Sayfa jetonuyla bir istek attı (aynı jeton da olsa)
        if (typeof globalThis.jbaBayiGoruldu === 'function' && globalThis.jbaBayiGoruldu() > bas) {
            if (typeof globalThis.jbaBayiJetonuEsitle === 'function') await globalThis.jbaBayiJetonuEsitle();
            if (typeof globalThis.jbaFranchiseGonder === 'function') await globalThis.jbaFranchiseGonder(true);
            if (typeof globalThis.jbaKuryeSimdi === 'function') globalThis.jbaKuryeSimdi();
            return { ok: true, metin: 'Bayi oturumu alındı.' };
        }
    }
    // Bayi paneli cevap vermedi: hesapta başka bilgisayarın taze jetonu olabilir
    if (typeof globalThis.jbaFranchiseTazele === 'function' && await globalThis.jbaFranchiseTazele(true)) {
        return { ok: true, metin: 'Oturum hesaptan alındı.' };
    }
    return { ok: false, metin: 'Bayi paneli istek atmadı. Sekmesine geç, giriş istiyorsa giriş yap.' };
}

async function odDepoYenile() {
    const bas = Date.now();
    const pano = await odSekmeler(OD_PANO);
    const depo = pano.length ? pano : await odSekmeler(OD_DEPO_SEKME);
    if (!depo.length) return { ok: false, metin: 'Depo paneli açık değil. Siparişler ekranını aç.' };
    // Sipariş ekranı salt okunur, yenilenir; başka sayfada yarım iş olabilir, yalnız jetonu sorulur
    for (const t of pano) { try { await chrome.tabs.reload(t.id); } catch (e) { /* kapanmış */ } }
    if (!pano.length) for (const t of depo) chrome.tabs.sendMessage(t.id, { type: 'JBA_DEPO_JETON_ISTE' }).catch(() => {});
    while (Date.now() - bas < OD_BEKLE_MS) {
        await odBekle(400);
        const d = (await chrome.storage.local.get(OD_DEPO))[OD_DEPO];
        if (d && d.z > bas && (!d.exp || d.exp * 1000 > Date.now())) return { ok: true, metin: 'Depo paneli oturumu alındı.' };
    }
    return { ok: false, metin: 'Depo paneli istek atmadı. Sekmesine geç, giriş istiyorsa giriş yap.' };
}

async function odHesapYenile() {
    if (typeof globalThis.jbaYetkiAl !== 'function' || !(await globalThis.jbaYetkiAl(false))) {
        return { ok: false, metin: 'Jet Barkod oturumu yok. jetbarkod.com.tr\'yi aç, giriş yap.' };
    }
    const b = (await chrome.storage.local.get('getir_api_info')).getir_api_info;
    const j = odGovde(b && b.token);
    if (!j || !j.exp || j.exp * 1000 < Date.now()) return { ok: true, metin: 'Hesap bağlı. Aktarılacak bayi oturumu yok.' };
    if (typeof globalThis.jbaFranchiseGonder === 'function') await globalThis.jbaFranchiseGonder(true);
    const g = (await chrome.storage.local.get('jbaFranchiseGonderim')).jbaFranchiseGonderim;
    const iyi = !!g && /^(yazıldı|hesaptaki)/.test(g.sonuc || '');
    return { ok: iyi, metin: iyi ? 'Hesap güncel.' : 'Hesaba yazılamadı' + (g && g.sonuc ? ' (' + g.sonuc + ').' : '.') };
}

chrome.runtime.onMessage.addListener((m, gonderen, cevapla) => {
    if (!m) return false;
    if (m.type === 'JBA_OTURUM_SOR') {
        odTopla().then(cevapla, () => cevapla(null));
        return true;
    }
    if (m.type === 'JBA_OTURUM_YENILE') {
        const is = { franchise: odFranchiseYenile, depo: odDepoYenile, hesap: odHesapYenile }[m.tur];
        if (!is) return false;
        is().then(cevapla, () => cevapla({ ok: false, metin: 'Yenilenemedi, sekmeyi elle yenile.' }));
        return true;
    }
    return false;
});

/* İzin verilince bekleyen jeton hemen hesaba gider */
try {
    chrome.permissions.onAdded.addListener(() => {
        odRozetBak().then((eksik) => {
            if (!eksik.length && typeof globalThis.jbaFranchiseGonder === 'function') globalThis.jbaFranchiseGonder(true);
        });
    });
    chrome.permissions.onRemoved.addListener(() => { odRozetBak(); });
} catch (e) { /* sessiz */ }
chrome.alarms.create(OD_ALARM, { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === OD_ALARM) odRozetBak(); });
chrome.storage.local.get(OD_SONUC).then((r) => { if (!odSonuc) odSonuc = r[OD_SONUC] || null; }).catch(() => {});
setTimeout(odRozetBak, 4000);
