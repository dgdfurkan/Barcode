/**
 * Fırın nöbetçisi: pişirilmesi gereken ürün varsa kontrol panelinde bildirim
 * ============================================================================
 *
 * SORUN
 * Pişirme bazen atlanıyor: fırın sayfasına gidip panele bakmak gerekiyor.
 *
 * ÇÖZÜM
 * Kontrol panelinin siparişler ekranı açıkken, belli aralıklarla (varsayılan
 * 15 sn, Asistan simgesinden ayarlanır) panel sekmesine `JBA_FIRIN_SOR`
 * gidiyor. Sekmedeki sayfa köprüsü fırın sayfasının attığı isteğin aynısını
 * (`GET /heating-estimations`) panelin kendi başlıklarıyla atıyor; sekmedeki
 * bildirim modülü pişirme panelinin KENDİ hesabıyla (moduller/firin-hesap.js)
 * neyin pişeceğini buluyor. Yeni sekme açılmıyor, jeton sayfadan çıkmıyor.
 * Liste boşalınca (pişirme yapıldı) kart kendiliğinden kalkıyor.
 *
 * ZAMANLAMA
 * Chrome alarmı en az 30 sn. 15 sn için sipariş panosu nöbetçisinin
 * (pano-nobet.js) 2 sn'lik nabzına bağlanıyor: her nabızda süre dolmuş mu
 * diye bakılıyor. Alarm yalnız hizmet işçisi uyursa uyandırmak için.
 * Kritik stok alarmı çalarken (firin-ses.js) kontrol 5 sn'de bir: ürün rafa
 * eklenince bildirim ve alarm hemen kalksın.
 * Öneriler 08:00-23:00 arası. 23:30-23:59 arası 10 sn'de bir "Fırın Ürünlerini
 * Çıkar" uyarısı (rafta stoğu olan, ekmek hariç). Diğer saatlerde istek yok.
 *
 * 23:50 SON KONTROLÜ
 * Kendi alarmıyla, franchise'ın bütün Taze Fırın kategorisi baştan okunur
 * (firin-tedarik.js jbaFirinGunSonu): ekmek dışında pişirdiğimiz ürün rafta
 * kalmamalı. Panelin önerisinden kaybolmuş ürün de burada yakalanır. Siparişler
 * ekranı kapalıyken de çalışır; kalan varsa sessiz bir Chrome bildirimi çıkar.
 * Okunamazsa gece yarısına kadar 2 dakikada bir yeniden denenir, "temiz" denmez.
 * Sonuç: jbaFirinSonKontrol (Asistan penceresi, tanı).
 *
 * GETİR'İ YORMAMA
 *   - Yalnız siparişler ekranı açıkken, tek GET; birden çok panel sekmesi
 *     açıksa yalnız biri soruluyor. Sayfa köprüsü de 10 sn içinde ikinci
 *     isteği atmıyor.
 *   - Getir hata dönerse 2 dk beklenir.
 *   - Birden çok panel sekmesi varsa önce öndeki sorulur; onun oturumu bayatsa
 *     (401) sıradakine geçilir. Eskiden hep aynı bayat sekme soruluyor, fırın
 *     öbür sekme sağlamken "http 401" deyip duruyordu. Panel yeni oturum
 *     alınca bekleme biter; hiçbiri tazelenmezse arkadaki sekme yenilenir.
 *   - Sonuç Asistan simgesinde "Son kontrol" olarak görünüyor.
 * ============================================================================
 */

const AYAR_ANAHTARI = 'jbaFirinNobet';
const VARSAYILAN = { acik: true, sn: 15 };
const ALARM = 'jba-firin-nobet';
const PANO = 'https://warehouse.getir.com/r/*/dashboard/orders*';
const EN_AZ_ARA_MS = 4 * 1000;
const KRITIK_SN = 5;
const HATA_BEKLEME_MS = 2 * 60 * 1000;
const SATIS_GECIKMESI_MS = 20 * 1000;
const SIM_SURE_MS = 20 * 1000;
const ACILIS_SAATI = 8;
const KAPANIS_SAATI = 23;
const FIRIN_URUNU = /f[ıi]r[ıi]n|unlu|simit|po[ğg]a[çc]a|b[öo]rek|kruvasan|croissant|pi[şs]i|açma|acma|kek\b|muffin|ekmek|baget|pide/i;

let calisiyor = false;
let sonKontrol = 0;
let sonHata = 0;
let satisZamanlayici = null;
let kritikZamanlayici = null;
let ayar = Object.assign({}, VARSAYILAN);
let geceTemizlendi = false;
const oturumReddi = new Map();   // sekme → ne zaman 401 aldı
let redTuru = 0;                 // üst üste bütün sekmelerin reddedildiği tur

async function ayarOku() {
    try {
        const r = await chrome.storage.local.get(AYAR_ANAHTARI);
        const k = (r && r[AYAR_ANAHTARI]) || {};
        // Eski kayıtlar dakika tutuyordu ({dk}); yeni varsayılan 15 sn
        const sn = Number(k.sn) > 0 ? Number(k.sn) : VARSAYILAN.sn;
        ayar = { acik: k.acik !== false, sn: Math.max(15, Math.min(600, sn)) };
    } catch (e) {
        ayar = Object.assign({}, VARSAYILAN);
    }
    return ayar;
}

async function alarmKur() {
    const a = await ayarOku();
    await chrome.alarms.clear(ALARM);
    // Uyandırıcı: nabız durursa (hizmet işçisi uyudu) en geç 30 sn'de bir
    if (a.acik) chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
    return a;
}

/** Son kontrolün sonucu; Asistan simgesindeki pencere gösteriyor */
function durumYaz(metin, sorun, tani) {
    chrome.storage.local.set({ jbaFirinDurum: Object.assign({ zaman: Date.now(), metin, sorun: !!sorun }, tani || {}) }).catch(() => {});
}

/** Önerisinden kaybolup geri konan ürünler: durum satırı ve tanı (hangi dilimde kaç ürün vardı) */
const KAYNAK_ADI = { bayi: 'bayi stoğundan', hareket: 'pişirme ve satış kayıtlarından', son: 'son görülen sayıyla' };
function kayipMetni(cevap) {
    const l = cevap.eklenen || [];
    if (!l.length) return '';
    return ' Öneride görünmeyen ' + l.length + ' ürün ' + (KAYNAK_ADI[l[0].kaynak] || KAYNAK_ADI.son) + ' takip ediliyor.';
}
const kayipTani = (cevap) => ((cevap.eklenen || []).length ? { eklenen: cevap.eklenen.slice(0, 12), panelDilim: cevap.panelDilim } : null);

function sebepMetni(c) {
    const s = c && c.sebep;
    if (s === 'oturum') return 'Panel oturumu bekleniyor; birkaç saniye içinde yakalanır.';
    if (s === 'kapalı') return 'Fırın bildirimi bu sekmede kapalı.';
    if (/^http 40[13]$/.test(s || '')) return 'Depo paneli oturumu yenileniyor; kendiliğinden yeniden denenecek.';
    if (s === 'zaman aşımı') return 'Panel cevap vermedi.';
    if (s) return 'Fırın verisi okunamadı (' + s + ').';
    return 'Panel sekmesi cevap vermedi; sekmeyi yenile.';
}

/* Yeni pişirme yönteminde sabah dilimi 08:00'den önce pişirilir (kılavuz):
   hazırlık bildirimi için kontrol 07:00'de başlar. Eski yöntem değişmedi. */
let yeniYontem = false;
async function yontemOku() {
    try {
        const r = await chrome.storage.local.get('jbaFirinYontem');
        yeniYontem = !!(r && r.jbaFirinYontem && r.jbaFirinYontem.ad === 'yeni');
    } catch (e) { yeniYontem = false; }
}
yontemOku();
function acilisSaati() { return yeniYontem ? 7 : ACILIS_SAATI; }

function mesaiDisi() {
    const s = new Date().getHours();
    return s < acilisSaati() || s >= KAPANIS_SAATI;
}

/* 23:30-23:59 gün sonu: rafta kalan fırın ürünleri (ekmek hariç) çıkarılsın.
   Bu aralıkta kontrol seçilen sıklıktan bağımsız 10 sn'de bir. */
const CIKAR_SN = 10;
function gunSonuMu() {
    const d = new Date();
    return d.getHours() === 23 && d.getMinutes() >= 30;
}
function kritikMi() {
    try { return typeof globalThis.jbaFirinKritikVar === 'function' && globalThis.jbaFirinKritikVar(); } catch (e) { return false; }
}
function aralikSn() {
    if (gunSonuMu()) return CIKAR_SN;
    return kritikMi() ? Math.min(KRITIK_SN, ayar.sn) : ayar.sn;
}

async function panolar() {
    try { return await chrome.tabs.query({ url: PANO }); } catch (e) { return []; }
}

async function yay(sekmeler, sonuc, ek) {
    const mesaj = Object.assign({
        type: 'JBA_FIRIN_UYARI',
        liste: (sonuc && sonuc.liste) || [],
        dilimler: sonuc && sonuc.dilimler,
        simdiki: sonuc && sonuc.simdiki,
        // Çarpıyla kapatılan kart bu kadar sonra yeniden gösterilir (seçilen sıklık)
        aralikMs: (gunSonuMu() ? CIKAR_SN : ayar.sn) * 1000,
        mod: sonuc && sonuc.mod,
        zaman: Date.now()
    }, ek || {});
    for (const t of sekmeler) {
        chrome.tabs.sendMessage(t.id, mesaj).catch(() => {});
    }
}

/** Yüklenmiş, uyumayan bir panel sekmesi; öndeki varsa o */
function hedefSekme(sekmeler) {
    const hazir = sekmeler.filter((t) => t.status === 'complete' && !t.discarded);
    return hazir.find((t) => t.active) || hazir[0] || null;
}

/** Sorulacak sekmeler: oturumu az önce reddedilen en sona, öndeki en başa; en çok 3 */
function sekmeSirasi(sekmeler) {
    const red = (t) => (Date.now() - (oturumReddi.get(t.id) || 0) < HATA_BEKLEME_MS ? 1 : 0);
    return sekmeler.filter((t) => t.status === 'complete' && !t.discarded)
        .sort((a, b) => red(a) - red(b) || (b.active ? 1 : 0) - (a.active ? 1 : 0)).slice(0, 3);
}

/** Bu cevap yalnız o sekmenin sorunu mu (öbür sekme sağlam olabilir) */
function sekmeSorunu(c) {
    return !c || /^(oturum|zaman aşımı|http 40[13])$/.test(c.sebep || '');
}

/** Sekmelere sırayla sorar, ilk sağlam cevabı döner */
async function firinSor(sekmeler, mesaj) {
    let ilk = null, reddedilen = 0;
    const sira = sekmeSirasi(sekmeler);
    for (const t of sira) {
        let c = null;
        try { c = (await chrome.tabs.sendMessage(t.id, mesaj)) || null; } catch (e) { c = null; /* betik yok */ }
        if (c && c.ok) { oturumReddi.delete(t.id); redTuru = 0; return { cevap: c, hedef: t }; }
        if (c && /^http 40[13]$/.test(c.sebep || '')) { oturumReddi.set(t.id, Date.now()); reddedilen++; }
        // En anlamlı sebep: cevap veren sekmeninki
        if (c && (!ilk || !ilk.sebep || ilk.sebep === 'oturum')) ilk = c;
        if (!sekmeSorunu(c)) break;
    }
    if (reddedilen) {
        // İki tur üst üste red: panel kendi yenilemiyor. Arkadaki sekme yenilenir (en çok 5 dk'da bir)
        if (++redTuru >= 2 && typeof globalThis.jbaPanoYenile === 'function') {
            for (const t of sira) if (oturumReddi.has(t.id)) globalThis.jbaPanoYenile(t);
        }
    }
    return { cevap: ilk, hedef: null };
}

async function hakVarMi() {
    try {
        const r = await chrome.storage.local.get('jbaAcikModuller');
        const l = r && r.jbaAcikModuller;
        return !Array.isArray(l) || l.indexOf('firinUyari') !== -1 || l.indexOf('firinPisirme') !== -1;
    } catch (e) { return true; }
}

/** @returns {Promise<Object|undefined>} sekmenin cevabı; kontrol yapılmadıysa boş */
async function kontrol(sebep) {
    if (calisiyor) return;
    if (!ayar.acik) return;
    if (!(await hakVarMi())) { durumYaz('Fırın hakkı bu hesapta kapalı.'); return; }
    const sekmeler = await panolar();
    if (!sekmeler.length) return;

    // 23:00-08:00: öneri yok, istek yok; varsa kart kalkar (23:30 sonrası hariç)
    const gunSonu = gunSonuMu();
    if (mesaiDisi() && !gunSonu) {
        if (!geceTemizlendi) {
            geceTemizlendi = true;
            await yay(sekmeler, null);
            durumYaz('Mesai dışı; ' + String(acilisSaati()).padStart(2, '0') + ':00\'de başlar.');
        }
        return;
    }
    geceTemizlendi = false;

    if (!hedefSekme(sekmeler)) return;
    const simdi = Date.now();
    if (simdi - sonKontrol < EN_AZ_ARA_MS) return;
    if (sebep !== 'son' && simdi - sonHata < HATA_BEKLEME_MS) return;

    calisiyor = true;
    sonKontrol = simdi;
    try {
        const { cevap, hedef } = await firinSor(sekmeler, { type: 'JBA_FIRIN_SOR', mod: gunSonu ? 'cikar' : 'pisir' });
        if (!cevap || !cevap.ok) {
            // Yalnız Getir'in hata döndüğü durum bekletir; oturum henüz
            // yakalanmadıysa ya da sekme cevap vermediyse sonraki turda yine denenir
            if (cevap && /^(http|ağ)/.test(cevap.sebep || '')) sonHata = Date.now();
            durumYaz(sebepMetni(cevap), true);
            return;
        }
        // Pişirme önerisinden düşmüş ama donuğu gelmiş La Lorraine ürünleri (firin-tedarik.js);
        // gün sonunda da rafta kalan öneri dışı La Lorraine ürünleri çıkış listesine
        if (!gunSonu && typeof globalThis.jbaFirinListeDisi === 'function') {
            await globalThis.jbaFirinListeDisi(cevap, hedef.id);
        } else if (gunSonu && typeof globalThis.jbaFirinCikarEk === 'function') {
            await globalThis.jbaFirinCikarEk(cevap, sebep === 'son');
        }
        await yay(await panolar(), cevap);
        // Fırın sesi: ürün adları, kritik satış ve gün sonu durumu (firin-ses.js)
        if (typeof globalThis.jbaFirinKontrolSonucu === 'function') {
            try { globalThis.jbaFirinKontrolSonucu(cevap, gunSonu ? 'cikar' : 'pisir'); } catch (e) { /* yan iş */ }
        }
        const n = typeof cevap.gorunenSayisi === 'number' ? cevap.gorunenSayisi : (cevap.liste || []).length;
        const ert = cevap.ertelenenSayisi ? ' ' + cevap.ertelenenSayisi + ' ürün ertelendi.' : '';
        durumYaz(cevap.stokluSayisi === 0 && cevap.urunSayisi > 0
            ? 'Stok sayıları gelmedi, bildirim gösterilemiyor.'
            : gunSonu ? (n ? 'Gün sonu: ' + n + ' fırın ürünü rafta, çıkarma uyarısı gösterildi.' : 'Gün sonu: rafta fırın ürünü yok.') +
                (cevap.gunSonu && !cevap.gunSonu.ok ? ' Bayi stoğu okunamadı, yalnız panelin listesine bakıldı.' : '')
            : (n ? n + ' ürün için bildirim gösterildi.' : 'Acil pişirme yok (' + (cevap.stokluSayisi || 0) + ' ürün okundu).') + ert + kayipMetni(cevap),
            false, kayipTani(cevap));
        return cevap;
    } catch (e) {
        // Sekmede betik yok (yeni yüklendi, eski sürüm)
        durumYaz(sebepMetni(null), true);
    } finally {
        calisiyor = false;
        // Kritik alarmda nabzın 2 sn adımını beklemeden tam 5 sn sonra
        clearTimeout(kritikZamanlayici);
        if (kritikMi()) kritikZamanlayici = setTimeout(() => globalThis.jbaFirinNabiz(), Math.max(0, KRITIK_SN * 1000 - (Date.now() - sonKontrol)) + 20);
    }
}

// ==================================================================
// 23:50 son kontrolü: Taze Fırın'da ekmek dışında ürünümüz kalmasın
// ==================================================================

const ALARM_SON = 'jba-firin-son-kontrol';
const ALARM_SON_TEKRAR = 'jba-firin-son-kontrol-tekrar';
const SON_KONTROL = 'jbaFirinSonKontrol';
const SON_BILDIRIM = 'jba-firin-son-kontrol';

const bekle = (ms) => new Promise((coz) => setTimeout(coz, ms));

async function sonKontrolAlarmi() {
    // Var olan alarm yeniden kurulmaz: hizmet işçisi her uyandığında kaymasın
    if (await chrome.alarms.get(ALARM_SON).catch(() => null)) return;
    const d = new Date(); d.setHours(23, 50, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    chrome.alarms.create(ALARM_SON, { when: d.getTime(), periodInMinutes: 1440 });
}

let sonBildirilen = '';
function sonBildirim(baslik, metin) {
    // 2 dakikada bir yeniden bakılırken aynı bildirim yeniden açılmaz
    if (sonBildirilen === baslik + metin) return;
    sonBildirilen = baslik + metin;
    try {
        chrome.notifications.create(SON_BILDIRIM, {
            type: 'basic', iconUrl: chrome.runtime.getURL('varliklar/ikon128.png'),
            title: baslik, message: metin, silent: true, priority: 2, requireInteraction: true,
        }, () => { void chrome.runtime.lastError; });
    } catch (e) { /* bildirim kapalı: kart ve durum satırı yeter */ }
}

async function gunSonuKontrolu() {
    await ayarOku();
    if (!ayar.acik || !(await hakVarMi())) return;
    // Bilgisayar uykudaydı, alarm geç geldi: saati geçtiyse yapılmaz
    const d = new Date();
    if (d.getHours() !== 23 || d.getMinutes() < 50) return;
    for (let i = 0; i < 30 && calisiyor; i++) await bekle(500);   // süren kontrol bitsin
    sonKontrol = 0;
    const cevap = await kontrol('son').catch(() => null);
    let ok, kalan;
    if (cevap && cevap.ok) {
        kalan = (cevap.liste || []).filter((u) => u && u.cikar).map((u) => ({ ad: u.ad, raf: u.raf }));
        ok = !!(cevap.gunSonu && cevap.gunSonu.ok);
    } else {
        // Siparişler ekranı açık değil ya da panel cevap vermedi: franchise tek başına yeter
        const g = typeof globalThis.jbaFirinGunSonu === 'function' ? await globalThis.jbaFirinGunSonu([], true).catch(() => null) : null;
        ok = !!(g && g.ok);
        kalan = g ? g.kalan.map((u) => ({ ad: u.ad, raf: u.raf })) : [];
    }
    const adet = kalan.reduce((t, u) => t + (Number(u.raf) || 0), 0);
    const ozet = kalan.slice(0, 4).map((u) => u.raf + ' ' + u.ad.replace(/^\s*la\s+lorraine\s+/i, '')).join(', ') + (kalan.length > 4 ? ' +' + (kalan.length - 4) : '');
    chrome.storage.local.set({ [SON_KONTROL]: { zaman: Date.now(), ok, kalan: kalan.slice(0, 20) } }).catch(() => {});
    if (kalan.length) sonBildirim('23:50 Fırın Kontrolü: ' + adet + ' adet rafta', ozet + '. Atığa çık.');
    else if (ok) { sonBildirilen = ''; chrome.notifications.clear(SON_BILDIRIM, () => { void chrome.runtime.lastError; }); }
    // Okunamadı ya da rafta ürün var: gece yarısına kadar yeniden bakılır
    if ((!ok || kalan.length) && new Date().getMinutes() < 58) chrome.alarms.create(ALARM_SON_TEKRAR, { delayInMinutes: 2 });
    else if (!ok && !kalan.length) sonBildirim('23:50 fırın kontrolü yapılamadı', 'Bayi stoğu okunamadı. Taze Fırın kategorisine elle bak.');
}

/** Sipariş panosu nöbetçisi her 2 sn'de bir çağırır */
globalThis.jbaFirinNabiz = function () {
    if (!ayar.acik || calisiyor) return;
    if (Date.now() - sonKontrol < aralikSn() * 1000) return;
    kontrol('periyot');
};

// ==================================================================
// Simülasyon (Asistan simgesi > Simülasyonu Göster, tek sefer)
//
// Gerçek ürün listesi okunuyor; sekmedeki modül içinden rastgele 1-4
// ürünün rafını boşaltıp pişirme panelinin hesabıyla listeyi çıkarıyor.
// Kart gerçek kartın aynısı, üstünde "Simülasyon" yazıyor, 20 sn sonra ya da
// çarpıyla kapanıyor; bu sırada gelen gerçek veri sonra çiziliyor.
// ==================================================================

async function simulasyon() {
    const sekmeler = await panolar();
    if (!sekmeler.length) return { ok: false, metin: 'Önce depo panelinde Siparişler ekranını aç.' };
    if (!hedefSekme(sekmeler)) return { ok: false, metin: 'Siparişler sekmesi henüz yüklenmedi.' };
    const { cevap } = await firinSor(sekmeler, { type: 'JBA_FIRIN_SOR', sim: true });
    if (!cevap || !cevap.ok) {
        return { ok: false, metin: sebepMetni(cevap) };
    }
    if (!(cevap.liste || []).length) {
        return { ok: false, metin: cevap.urunSayisi ? 'Simülasyon üretilemedi, tekrar dene.' : 'Fırın listesi boş geldi (gece olabilir).' };
    }
    await yay(sekmeler, cevap, { sim: true, sure: SIM_SURE_MS });
    return { ok: true };
}

/** Sipariş köprüsü yeni sipariş yazınca çağırır: fırın ürünü satıldıysa kısa süre sonra bak */
globalThis.jbaFirinSatis = function (urunler) {
    if (typeof globalThis.jbaFirinSatisSesi === 'function') {
        globalThis.jbaFirinSatisSesi(urunler).catch(() => {});
    }
    const adMi = globalThis.jbaFirinAdiMi;
    const firinVar = (urunler || []).some((u) => u && (FIRIN_URUNU.test([u.ad, u.anaKategori, u.sinif, u.altSinif].join(' ')) ||
        (typeof adMi === 'function' && adMi(u))));
    if (!firinVar) return;
    clearTimeout(satisZamanlayici);
    satisZamanlayici = setTimeout(() => kontrol('satis'), SATIS_GECIKMESI_MS);
};

chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM) globalThis.jbaFirinNabiz();
    else if (a.name === ALARM_SON || a.name === ALARM_SON_TEKRAR) gunSonuKontrolu().catch(() => {});
});
chrome.runtime.onStartup.addListener(alarmKur);
chrome.runtime.onInstalled.addListener(alarmKur);
chrome.runtime.onStartup.addListener(() => { sonKontrolAlarmi().catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => { sonKontrolAlarmi().catch(() => {}); });
chrome.storage.onChanged.addListener((d, alan) => {
    if (alan === 'local' && d.jbaFirinYontem) yontemOku();
    if (alan !== 'local' || !d[AYAR_ANAHTARI]) return;
    alarmKur().then((a) => {
        if (!a.acik) {
            panolar().then((s) => yay(s, null));
            durumYaz('Kapalı.');
            return;
        }
        // Sıklık değişti: hemen bir kez bak
        sonKontrol = 0;
        setTimeout(() => kontrol('ayar'), 1000);
    });
});

chrome.runtime.onMessage.addListener((istek, gonderen, cevapla) => {
    if (!istek) return false;
    // Kontrol paneli açıldı: köprü panelin ilk isteklerini yakalasın, sonra bak
    if (istek.type === 'JBA_FIRIN_PANO_HAZIR') {
        setTimeout(() => { sonKontrol = 0; kontrol('pano'); }, 6000);
        return false;
    }
    // Panel yeni oturum aldı: 401 yüzünden bekleniyorsa beklemeden sor
    if (istek.type === 'JBA_DEPO_JETON') {
        const id = gonderen && gonderen.tab && gonderen.tab.id;
        if (id && oturumReddi.delete(id)) {
            redTuru = 0;
            sonHata = 0;
            setTimeout(() => { sonKontrol = 0; kontrol('oturum'); }, 1500);
        }
        return false;
    }
    // Asistan simgesindeki "Simülasyonu Göster"
    if (istek.type === 'JBA_FIRIN_SIM') {
        simulasyon().then(cevapla, () => cevapla({ ok: false, metin: 'Simülasyon çalışmadı.' }));
        return true;
    }
    // Bildirimdeki "Fırın Sayfasını Aç"
    if (istek.type === 'JBA_FIRIN_AC' && gonderen && gonderen.tab) {
        const m = /\/r\/([a-f0-9]{24})\//.exec(gonderen.tab.url || '');
        if (m) chrome.tabs.create({ url: `https://warehouse.getir.com/r/${m[1]}/stock/stock-management/product/bakery-estimation/list`, active: true, windowId: gonderen.tab.windowId });
        return false;
    }
    return false;
});

chrome.tabs.onRemoved.addListener((id) => { oturumReddi.delete(id); });

alarmKur();
sonKontrolAlarmi().catch(() => {});
