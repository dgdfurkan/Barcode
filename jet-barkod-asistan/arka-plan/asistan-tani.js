/**
 * Asistan tanısı: sorun olunca uzaktan okunur
 * ============================================================================
 *
 * Her Asistan kopyası (bilgisayar, Chrome profili, ikinci kurulum) kendi
 * satırını hesaba yazar: asistan_ayar.anahtar = 'asistanTani-<cihaz>'.
 * Jeton, depo kimliği, ürün ya da kişi bilgisi YAZILMAZ; yalnız sürüm,
 * bayi jetonunun ne zaman verilip ne zaman bittiği ve nereden geldiği,
 * kurye ve fırının son durum metni, açık sekme sayıları.
 *
 * NEDEN
 * Kurye uyarısı "bayi oturumunun süresi doldu" derken hesapta taze jeton
 * duruyordu: jetonu bir kopya yakalıyor, uyarıyı başka bir kopya çiziyordu.
 * Hangi kopyanın ne gördüğü ancak böyle anlaşılır.
 *
 * SIKLIK
 * 2 dakikada bir bakılır; durum değiştiyse ya da 15 dk geçtiyse yazılır.
 * ============================================================================
 */
const AT_KOK = 'https://api.flowcobalt.com';
const AT_ALARM = 'jba-asistan-tani';
const AT_KIMLIK = 'jbaCihazKimlik';
const AT_TEKRAR_MS = 15 * 60 * 1000;
let atSonImza = '';
let atSonYazma = 0;
let atCalisiyor = false;

function atGovde(jeton) {
    try {
        const p = String(jeton || '').replace(/^Bearer\s+/i, '').split('.')[1];
        const b = p.replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(b + '='.repeat((4 - b.length % 4) % 4)));
    } catch (e) { return null; }
}

async function atKimlik() {
    const r = await chrome.storage.local.get(AT_KIMLIK);
    if (/^[0-9a-f]{8}$/.test(r[AT_KIMLIK] || '')) return r[AT_KIMLIK];
    const k = Array.from(crypto.getRandomValues(new Uint8Array(4)), (x) => x.toString(16).padStart(2, '0')).join('');
    await chrome.storage.local.set({ [AT_KIMLIK]: k });
    return k;
}

async function atSekme(url) {
    try { return (await chrome.tabs.query({ url })).length; } catch (e) { return 0; }
}

async function atTopla() {
    const r = await chrome.storage.local.get(['getir_api_info', 'jbaFranchiseYakalama', 'jbaFranchiseHesap', 'jbaFranchiseGonderim', 'jbaKuryeDurum', 'jbaFirinDurum', 'jbaFirinGizli', 'jbaGetirUrunDurum', 'jbaFranchiseSonuc', 'jbaDepoYakalama', 'jbaFirinSonKontrol']);
    let izin = [];
    try { izin = typeof globalThis.jbaEksikIzin === 'function' ? await globalThis.jbaEksikIzin() : []; } catch (e) { izin = []; }
    const bilgi = r.getir_api_info || null;
    const g = atGovde(bilgi && bilgi.token);
    const kurye = r.jbaKuryeDurum || null;
    return {
        s: chrome.runtime.getManifest().version,
        id: chrome.runtime.id,
        jeton: g ? { iat: g.iat || null, exp: g.exp || null, kaynak: (bilgi && bilgi.kaynak) || null } : null,
        yakalama: r.jbaFranchiseYakalama || null,
        hesap: r.jbaFranchiseHesap || null,
        gonderim: r.jbaFranchiseGonderim || null,
        kabul: r.jbaFranchiseSonuc || null,
        depo: r.jbaDepoYakalama || null,
        izin,
        kurye: kurye ? { z: kurye.zaman || null, hata: kurye.hata || null, eksik: kurye.eksik == null ? null : kurye.eksik, aktif: kurye.aktif == null ? null : kurye.aktif } : null,
        firin: r.jbaFirinDurum || null,
        firinSon: r.jbaFirinSonKontrol || null,
        urunAra: r.jbaGetirUrunDurum || null,
        firinGizli: (r.jbaFirinGizli && Array.isArray(r.jbaFirinGizli.turler)) ? r.jbaFirinGizli.turler : [],
        sekme: {
            pano: await atSekme('https://warehouse.getir.com/*'),
            bayi: await atSekme(['https://franchise.getir.com/*', 'https://franchise-v2.getir.com/*'])
        }
    };
}

async function atYaz() {
    if (atCalisiyor) return;
    atCalisiyor = true;
    try {
        const t = await atTopla();
        // Zaman damgaları her turda değişir; imzaya yalnız durumun kendisi girer
        const imza = JSON.stringify(Object.assign({}, t, {
            kurye: t.kurye && { hata: t.kurye.hata, eksik: t.kurye.eksik },
            firin: t.firin && t.firin.metin,
            gonderim: t.gonderim && t.gonderim.sonuc,
            kabul: t.kabul && [t.kabul.ok, t.kabul.iat],
            depo: null
        }));
        if (imza === atSonImza && Date.now() - atSonYazma < AT_TEKRAR_MS) return;
        const al = globalThis.jbaYetkiAl;
        if (typeof al !== 'function') return;
        const y = await al(false);
        if (!y || !y.token || !y.username) return;
        const kimlik = await atKimlik();
        const r = await fetch(AT_KOK + '/rest/v1/asistan_ayar?on_conflict=username,anahtar', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json', Accept: 'application/json',
                Authorization: 'Bearer ' + y.token, Prefer: 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify({
                username: y.username, anahtar: 'asistanTani-' + kimlik,
                veri: Object.assign({ z: Date.now() }, t), guncellendi_at: new Date().toISOString()
            })
        });
        if (r.ok) { atSonImza = imza; atSonYazma = Date.now(); }
    } catch (e) {
        /* sessiz: bir sonraki turda yine denenir */
    } finally {
        atCalisiyor = false;
    }
}

chrome.alarms.create(AT_ALARM, { periodInMinutes: 2 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === AT_ALARM) atYaz(); });
setTimeout(atYaz, 20000);
