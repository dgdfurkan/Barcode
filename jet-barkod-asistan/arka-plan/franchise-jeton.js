/**
 * Franchise oturumunu Jet Barkod hesabına taşır
 * ============================================================================
 *
 * Franchise panelinin herhangi bir sayfası (Mevcut Stok dahil) istek
 * attığında sayim-hazirligi.js jetonu `getir_api_info`ya yazıyor. Burası o
 * değişikliği izler ve jetonu Jet Barkod API'sine (/api/franchise-jeton)
 * bırakır. Böylece telefondaki stok sorgusu için bilgisayarda sayım
 * sayfasını açmak gerekmez.
 *
 * Getir'e istek atmaz. Kendi sunucumuza: jeton değişince, değişmese de 10
 * dakikada bir (hesaptaki başka bir yazmayla eskimişse düzelir). Sunucu daha
 * eski jetonu yazmaz. Gönderilemezse dakikada bir yeniden denenir: eskiden tek
 * deneme vardı, o an ağ yoksa hesapta bütün gün bitmiş jeton kalıyor, telefon
 * ve stok düğmesi "Oturum yok" diyordu. Sonuç tanıya yazılır (FJ_GONDERIM).
 * ============================================================================
 */

const FJ_API = 'https://api.flowcobalt.com/api/franchise-jeton';
const FJ_API_IZIN = 'https://api.flowcobalt.com/*';
const FJ_SON = 'jbaFranchiseJetonSon';
const FJ_GONDERIM = 'jbaFranchiseGonderim';
const FJ_TEKRAR_MS = 10 * 60 * 1000;
const FJ_GECIKME_MS = 3000;

let fjZamanlayici = null;
let fjCalisiyor = false;

async function fjSonuc(metin, jeton) {
    const g = fjGovde(jeton);
    try { await chrome.storage.local.set({ [FJ_GONDERIM]: { z: Date.now(), sonuc: metin, iat: (g && g.iat) || null } }); } catch (e) { /* sessiz */ }
}

/** Cevap gelmedi: gerçekten ağ mı, yoksa Chrome'da site izni mi kapalı */
async function fjAgSebebi() {
    try { if (!(await chrome.permissions.contains({ origins: [FJ_API_IZIN] }))) return 'site izni kapalı'; } catch (e) { /* okunamadı */ }
    return 'ağ';
}

/** Takılan istek sırayı kilitlemesin: 15 sn */
async function fjIste(url, secenek) {
    const ctrl = new AbortController();
    const zaman = setTimeout(() => ctrl.abort(), 15000);
    try { return await fetch(url, Object.assign({ signal: ctrl.signal }, secenek)); } finally { clearTimeout(zaman); }
}

async function fjGonder(zorla) {
    if (fjCalisiyor) return;
    fjCalisiyor = true;
    try {
        const r = await chrome.storage.local.get(['getir_api_info', FJ_SON]);
        const bilgi = r && r.getir_api_info;
        if (!bilgi || typeof bilgi.token !== 'string' || !bilgi.token) return;
        // Bitmiş jeton ya da yenileme jetonu hesaba gitmez
        if (!fjKullanilir(fjGovde(bilgi.token))) return;
        const son = r[FJ_SON] || {};
        if (!(zorla === true) && son.token === bilgi.token && Date.now() - (son.zaman || 0) < FJ_TEKRAR_MS) return;

        const al = globalThis.jbaYetkiAl;
        if (typeof al !== 'function') return;
        let yetki = await al(false);
        if (!yetki) { await fjSonuc('Jet Barkod oturumu yok', bilgi.token); return; }
        const govde = JSON.stringify({
            token: bilgi.token,
            tokenExpiry: bilgi.tokenExpiry || null,
            warehouseId: typeof bilgi.warehouseId === 'string' ? bilgi.warehouseId : null
        });
        let cevap = null;
        for (let deneme = 0; deneme < 2; deneme++) {
            try {
                cevap = await fjIste(FJ_API, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + yetki.token },
                    body: govde
                });
            } catch (e) {
                cevap = null;
            }
            if (cevap && cevap.status === 401 && deneme === 0) {
                yetki = await al(true);
                if (!yetki) { await fjSonuc('Jet Barkod oturumu yok', bilgi.token); return; }
                continue;
            }
            break;
        }
        // 404: sunucu henüz güncellenmedi. 400: jeton geçersiz ya da süresi
        // dolmuş. İkisinde de aynı jetonu yeniden göndermenin anlamı yok.
        if (cevap && (cevap.ok || cevap.status === 400 || cevap.status === 404)) {
            await chrome.storage.local.set({ [FJ_SON]: { token: bilgi.token, zaman: Date.now() } });
        }
        let yazildi = null;
        if (cevap && cevap.ok) { try { yazildi = (await cevap.json()).yazildi; } catch (e) { yazildi = null; } }
        await fjSonuc(!cevap ? await fjAgSebebi() : cevap.ok ? (yazildi === false ? 'hesaptaki aynı ya da daha yeni' : 'yazıldı') : 'http ' + cevap.status, bilgi.token);
    } catch (e) {
        /* sessiz: bir sonraki dakikada tekrar denenir */
    } finally {
        fjCalisiyor = false;
    }
}

function fjPlanla() {
    if (fjZamanlayici) clearTimeout(fjZamanlayici);
    fjZamanlayici = setTimeout(() => { fjZamanlayici = null; fjGonder(); }, FJ_GECIKME_MS);
}

chrome.storage.onChanged.addListener((degisen, alan) => {
    if (alan === 'local' && degisen.getir_api_info) fjPlanla();
});

/* ============================================================================
 * HESAPTAN GERİ ALMA
 *
 * Jeton yalnız bayi panelini gören Asistan'da yakalanıyor. Kurye uyarısını,
 * fırını çizen Asistan başka bir kopyaysa (başka Chrome profili, ikinci
 * kurulum, başka bilgisayar) onun elindeki jeton 24 saat sonra bitiyor ve
 * "franchise oturumu süresi doldu" uyarısı her gün geri geliyordu; bayi
 * sekmesini yenilemek de onu düzeltmiyordu. Hesapta ise o sırada taze jeton
 * duruyordu (yukarıdaki aktarıcı yazıyor).
 *
 * Yerel jeton yoksa ya da 10 dakikadan az kaldıysa hesaptaki jeton okunur;
 * geçerli ve yereldekinden yeniyse yerele yazılır. Getir'e istek yok, yalnız
 * kendi sunucumuz: dakikada en fazla bir kez (zorla: 15 sn).
 * ============================================================================ */
const FJ_KOK = 'https://api.flowcobalt.com';
const FJ_ALARM = 'jba-franchise-yedek';
const FJ_HESAP_DURUM = 'jbaFranchiseHesap';
const FJ_UST_OMUR_S = 48 * 3600;
let fjSonOkuma = 0;
let fjOkumaSozu = null;

function fjGovde(jeton) {
    try {
        const p = String(jeton || '').replace(/^Bearer\s+/i, '').split('.')[1];
        const b = p.replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(b + '='.repeat((4 - b.length % 4) % 4)));
    } catch (e) { return null; }
}

/** Kullanılabilir jeton: süresi en az `payMs` var, yenileme jetonu değil */
function fjKullanilir(g, payMs) {
    if (!g || !g.exp || g.exp * 1000 < Date.now() + (payMs || 60000)) return false;
    return !(g.iat && g.exp - g.iat > FJ_UST_OMUR_S);
}

async function fjHesaptanAl(zorla) {
    if (fjOkumaSozu) return fjOkumaSozu;
    fjOkumaSozu = (async () => {
        let yerel = null;
        try { yerel = (await chrome.storage.local.get('getir_api_info')).getir_api_info || null; } catch (e) { yerel = null; }
        const gy = fjGovde(yerel && yerel.token);
        if (!zorla && fjKullanilir(gy, 10 * 60 * 1000)) return false;
        if (Date.now() - fjSonOkuma < (zorla ? 15000 : 60000)) return false;
        fjSonOkuma = Date.now();
        const al = globalThis.jbaYetkiAl;
        if (typeof al !== 'function') return false;
        const y = await al(false);
        if (!y || !y.token || !y.username) return false;
        let b = null;
        try {
            const r = await fjIste(FJ_KOK + '/rest/v1/users?select=api:counting_data->_api_info&username=eq.' + encodeURIComponent(y.username), {
                headers: { Accept: 'application/json', Authorization: 'Bearer ' + y.token }
            });
            if (!r.ok) throw new Error('hesap ' + r.status);
            const j = await r.json();
            b = Array.isArray(j) && j[0] ? j[0].api : null;
            if (typeof b === 'string') b = JSON.parse(b);
        } catch (e) {
            await chrome.storage.local.set({ [FJ_HESAP_DURUM]: { z: Date.now(), sonuc: 'okunamadı' } }).catch(() => {});
            return false;
        }
        const gh = fjGovde(b && b.token);
        const iyi = fjKullanilir(gh) && (!fjKullanilir(gy) || (gh.iat || 0) > (gy.iat || 0));
        await chrome.storage.local.set({ [FJ_HESAP_DURUM]: {
            z: Date.now(),
            sonuc: iyi ? 'alındı' : fjKullanilir(gh) ? 'yerel daha yeni' : 'hesaptaki de eski',
            iat: gh && gh.iat || null, exp: gh && gh.exp || null
        } }).catch(() => {});
        if (!iyi) return false;
        const jeton = /^Bearer /.test(b.token) ? b.token : 'Bearer ' + b.token;
        // Aktarıcı aynı jetonu hesaba geri yollamasın
        await chrome.storage.local.set({ [FJ_SON]: { token: jeton, zaman: Date.now() } }).catch(() => {});
        await chrome.storage.local.set({ getir_api_info: Object.assign({}, yerel || {}, {
            token: jeton,
            tokenExpiry: gh.exp * 1000,
            warehouseId: (yerel && yerel.warehouseId) || (typeof b.warehouseId === 'string' ? b.warehouseId : null),
            timestamp: Date.now(),
            kaynak: 'hesap',
            baseUrl: 'https://franchise-api-gateway.getirapi.com',
            stockEndpoint: 'https://franchise-api-gateway.getirapi.com/stocks'
        }) });
        return true;
    })().catch(() => false).finally(() => { fjOkumaSozu = null; });
    return fjOkumaSozu;
}

/* Kurye uyarısı ve fırın jeton bitmiş ya da 401 aldıysa çağırır (zorla) */
globalThis.jbaFranchiseTazele = fjHesaptanAl;
globalThis.jbaFranchiseGonder = fjGonder;

chrome.alarms.create(FJ_ALARM, { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => {
    if (a.name !== FJ_ALARM) return;
    const esitle = globalThis.jbaBayiJetonuEsitle;
    Promise.resolve(typeof esitle === 'function' ? esitle() : false).catch(() => false)
        .then(() => fjHesaptanAl(false)).then(() => fjGonder());
});
fjHesaptanAl(false).then(fjPlanla);
