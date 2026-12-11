/**
 * Asistan ayarlarının Jet Barkod hesabında yedeği
 * ============================================================================
 *
 * NEDEN
 * Chrome, eklenti kaldırılınca chrome.storage.local'ı siler. Asistan'ı silip
 * yeni sürümü kuran kullanıcının sesleri, ses düzeyi, kurye eşikleri, fırın
 * ayarları varsayılana dönüyordu.
 *
 * NASIL
 * Ayarlar Jet Barkod hesabında `asistan_ayar` tablosunda (anahtar
 * `asistanAyarlari`) durur. Tablo zaten var, SQL gerekmez.
 *  - Kullanıcı bir ayarı değiştirince yalnız o anahtar hesaba yazılır
 *    (hesaptaki diğer anahtarlar korunur; aynı hesapla açılmış başka
 *    bilgisayarın ayarını ezmez).
 *  - Asistan yeni kurulunca (silip kurma dahil) yükleme durur, Jet Barkod
 *    oturumu gelir gelmez hesaptaki ayarlar geri yazılır. Kurulumdan sonra
 *    kullanıcının elle değiştirdiği anahtar ezilmez.
 *  - Bu sürüme ilk geçişte hesapta kayıt yoksa bu bilgisayarın ayarları
 *    yazılır; varsa dokunulmaz.
 *
 * Yalnız tercih yedeklenir. Jeton, oturum, durum, önbellek ve taslak asla.
 * ============================================================================
 */

const AY_API = 'https://api.flowcobalt.com';
const AY_HESAP = 'asistanAyarlari';            // asistan_ayar.anahtar
const AY_ANAHTARLAR = [
    'jbaAcikModuller',   // açık modüller
    'getirAutoRedirect', // Toplu Kopyalama: aramaya geç
    'jbaFirinSes',       // fırın sesleri ve ses düzeyi
    'jbaFirinYontem',    // fırın pişirme yöntemi
    'jbaFirinGerekli',
    'jbaFirinGizli',     // fırın bildiriminde kapatılan uyarı türleri
    'jbaFirinPano',      // fırın bildirim kartı: yeni uyarıda açılma, kendiliğinden küçülme
    'jbaFirinNobet',
    'jbaLaLorraine',     // fırın tedarik uyarısı
    'jbaGunlukAyar',     // günlük sayım
    'jbaKurye'           // kurye uyarısı: eşikler, ses, aralık
];
const AY_BEKLE = 'jbaAyarGeriYukle';  // { zaman, degisen: [] } kurulumdan sonra geri yükleme bekleniyor
const AY_YUKLE = 'jbaAyarYukle';      // { anahtarlar: [] } hesaba yazılmayı bekleyen değişiklikler
const AY_SON = 'jbaAyarYedekSon';     // { zaman } bu bilgisayar hesapla bir kez eşleşti
const AY_ALARM = 'jbaAyarYedek';
const AY_GECIKME_MS = 3000;
const AY_EN_BUYUK = 60000;            // tablo 64 KB üstünü reddediyor

let ayKuyruk = Promise.resolve();
let ayZamanlayici = null;
const ayGeriYazilan = new Map();      // anahtar → JSON (geri yüklemenin kendi yazdığı)

/** Bütün işler sırayla: aynı kaydı iki iş aynı anda okuyup yazmasın. */
function ayIs(fn) {
    ayKuyruk = ayKuyruk.then(fn).catch(() => { /* sessiz: sonraki tetikte yine denenir */ });
    return ayKuyruk;
}

async function ayOku(anahtar) {
    try { return (await chrome.storage.local.get(anahtar))[anahtar]; } catch (e) { return undefined; }
}

async function ayYetki() {
    try { return typeof globalThis.jbaYetkiAl === 'function' ? await globalThis.jbaYetkiAl(false) : null; } catch (e) { return null; }
}

function ayBasliklar(y, ekstra) {
    return Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + y.token }, ekstra || {});
}

/** Hesaptaki kayıt. null: kayıt yok. Hata fırlatır (ağ, oturum, sunucu): o zaman hiçbir şey yazılmaz. */
async function ayHesaptanOku(y) {
    const r = await fetch(AY_API + '/rest/v1/asistan_ayar?select=veri&username=eq.' + encodeURIComponent(y.username) +
        '&anahtar=eq.' + AY_HESAP, { headers: ayBasliklar(y) });
    if (!r.ok) throw new Error('hesap ' + r.status);
    const j = await r.json();
    const v = Array.isArray(j) && j[0] ? j[0].veri : null;
    if (!v) return null;
    return v.ayarlar && typeof v.ayarlar === 'object' ? v.ayarlar : {};
}

async function ayHesabaYaz(y, ayarlar) {
    const veri = { surum: 1, asistan: chrome.runtime.getManifest().version, ayarlar: ayarlar };
    const govde = JSON.stringify({ username: y.username, anahtar: AY_HESAP, veri: veri, guncellendi_at: new Date().toISOString() });
    if (govde.length > AY_EN_BUYUK) return false;
    const r = await fetch(AY_API + '/rest/v1/asistan_ayar?on_conflict=username,anahtar', {
        method: 'POST',
        headers: ayBasliklar(y, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
        body: govde
    });
    return r.ok;
}

async function ayYerel() {
    let r = {};
    try { r = await chrome.storage.local.get(AY_ANAHTARLAR); } catch (e) { r = {}; }
    const o = {};
    AY_ANAHTARLAR.forEach((k) => { if (r[k] !== undefined) o[k] = r[k]; });
    return o;
}

/* ---------------------------------------------------------------- geri yükleme */

async function ayGeriYukle() {
    const b = await ayOku(AY_BEKLE);
    if (!b) return;
    const y = await ayYetki();
    if (!y) return;
    const hesap = await ayHesaptanOku(y);  // hata: bekleme sürer, sonra yine denenir
    const degisen = new Set(Array.isArray(b.degisen) ? b.degisen : []);
    if (hesap) {
        const yerel = await ayYerel();
        const yaz = {};
        AY_ANAHTARLAR.forEach((k) => {
            if (degisen.has(k) || !Object.prototype.hasOwnProperty.call(hesap, k) || hesap[k] == null) return;
            const j = JSON.stringify(hesap[k]);
            if (yerel[k] !== undefined && JSON.stringify(yerel[k]) === j) return;  // zaten aynı
            yaz[k] = hesap[k];
            ayGeriYazilan.set(k, j);
        });
        // Diğer modüller (ses, kurye, fırın) storage değişikliğini dinliyor; ayarlar hemen geçerli olur
        if (Object.keys(yaz).length) await chrome.storage.local.set(yaz);
    }
    await chrome.storage.local.remove(AY_BEKLE);
    await chrome.storage.local.set({ [AY_SON]: { zaman: Date.now() } });
    if (!hesap) await ayTumunuBekleyeEkle();   // hesapta kayıt yoktu: bu bilgisayarınki yazılsın
    ayYuklemePlanla();
}

/* ---------------------------------------------------------------- yükleme */

async function ayBekleyeEkle(anahtarlar) {
    if (!anahtarlar.length) return;
    const p = (await ayOku(AY_YUKLE)) || {};
    const s = new Set(Array.isArray(p.anahtarlar) ? p.anahtarlar : []);
    anahtarlar.forEach((k) => s.add(k));
    await chrome.storage.local.set({ [AY_YUKLE]: { anahtarlar: Array.from(s) } });
}

async function ayTumunuBekleyeEkle() {
    await ayBekleyeEkle(Object.keys(await ayYerel()));
}

async function ayYukle() {
    if (await ayOku(AY_BEKLE)) return;      // önce hesaptakiler geri gelsin
    const p = await ayOku(AY_YUKLE);
    const anahtarlar = p && Array.isArray(p.anahtarlar) ? p.anahtarlar.filter((k) => AY_ANAHTARLAR.indexOf(k) !== -1) : [];
    if (!anahtarlar.length) return;
    const y = await ayYetki();
    if (!y) return;
    const hesap = (await ayHesaptanOku(y)) || {};
    const yerel = await ayYerel();
    const birlesik = {};
    AY_ANAHTARLAR.forEach((k) => { if (hesap[k] !== undefined) birlesik[k] = hesap[k]; });
    anahtarlar.forEach((k) => {
        if (yerel[k] !== undefined) birlesik[k] = yerel[k];
        else delete birlesik[k];
    });
    if (!(await ayHesabaYaz(y, birlesik))) return;
    // Yazarken yeni değişiklik geldiyse onlar beklemede kalsın
    const simdi = await ayOku(AY_YUKLE);
    const kalan = (simdi && Array.isArray(simdi.anahtarlar) ? simdi.anahtarlar : []).filter((k) => anahtarlar.indexOf(k) === -1);
    if (kalan.length) await chrome.storage.local.set({ [AY_YUKLE]: { anahtarlar: kalan } });
    else await chrome.storage.local.remove(AY_YUKLE);
    if (!(await ayOku(AY_SON))) await chrome.storage.local.set({ [AY_SON]: { zaman: Date.now() } });
}

function ayYuklemePlanla() {
    if (ayZamanlayici) clearTimeout(ayZamanlayici);
    ayZamanlayici = setTimeout(() => { ayZamanlayici = null; void ayIs(ayYukle); }, AY_GECIKME_MS);
}

/** Bu sürüme ilk geçiş: hesapta kayıt yoksa bu bilgisayarın ayarlarını yaz. */
async function ayIlkEslesme() {
    if (await ayOku(AY_BEKLE)) return;
    if (await ayOku(AY_SON)) return;
    const y = await ayYetki();
    if (!y) return;
    const hesap = await ayHesaptanOku(y);
    await chrome.storage.local.set({ [AY_SON]: { zaman: Date.now() } });
    if (!hesap) { await ayTumunuBekleyeEkle(); ayYuklemePlanla(); }
}

function ayTetikle() {
    void ayIs(ayGeriYukle);
    void ayIs(ayIlkEslesme);
    void ayIs(ayYukle);
}

/* ---------------------------------------------------------------- olaylar */

chrome.runtime.onInstalled.addListener((a) => {
    if (a && a.reason === 'install') {
        void ayIs(() => chrome.storage.local.set({ [AY_BEKLE]: { zaman: Date.now(), degisen: [] } }));
    }
    ayTetikle();
});

chrome.storage.onChanged.addListener((d, alan) => {
    if (alan !== 'local' || !d) return;
    // Jet Barkod oturumu geldi (site açıldı): geri yükleme ve bekleyen yazma
    if (d.jbaSiparisYetki && d.jbaSiparisYetki.newValue) ayTetikle();
    const degisen = AY_ANAHTARLAR.filter((k) => {
        if (!d[k]) return false;
        const geri = ayGeriYazilan.get(k);
        if (geri !== undefined && geri === JSON.stringify(d[k].newValue)) { ayGeriYazilan.delete(k); return false; }
        return true;
    });
    if (!degisen.length) return;
    void ayIs(async () => {
        const b = await ayOku(AY_BEKLE);
        if (b) {
            const s = new Set(Array.isArray(b.degisen) ? b.degisen : []);
            degisen.forEach((k) => s.add(k));
            await chrome.storage.local.set({ [AY_BEKLE]: { zaman: b.zaman, degisen: Array.from(s) } });
        }
        await ayBekleyeEkle(degisen);
    });
    ayYuklemePlanla();
});

try {
    chrome.alarms.create(AY_ALARM, { periodInMinutes: 30 });
    chrome.alarms.onAlarm.addListener((a) => { if (a && a.name === AY_ALARM) ayTetikle(); });
} catch (e) { /* sessiz */ }
try { chrome.runtime.onStartup.addListener(ayTetikle); } catch (e) { /* sessiz */ }
// Hizmet işçisi uyandı: bekleyen iş varsa (ağ yalnız gerekince)
ayTetikle();
