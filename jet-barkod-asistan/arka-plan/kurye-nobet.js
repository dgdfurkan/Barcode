/**
 * Kurye nöbetçisi: kurye eksiği ve uzun mola uyarısı
 * ============================================================================
 *
 * NE YAPIYOR
 * Seçilen sıklıkla (15/20/30/60 sn) franchise panelinin "Siparişler &
 * Operasyon > Canlı Harita" sayfasının kendi attığı üç isteğin aynısını
 * atar (franchise jetonu sayim-hazirligi.js'in yakaladığı getir_api_info'dan,
 * Performans raporuyla aynı yol):
 *   GET  /users/warehouses/                     depo → şehir (günde bir)
 *   GET  /warehouses/courier-plan/<şehir>       o saatin planı
 *   POST /courier/filter {isLoggedIn:true}      giriş yapmış kuryeler
 *   GET  /return-orders                         fiziksel iade (yalnız eksik varken)
 *
 * HESAP (Getir panelinin kendi hesabı, canlı harita kodundan)
 *   Planlanan   courierPlanByCourierType değerlerinin toplamı
 *   Müsait      durum 100        Meşgul      200 ya da 4000-4200 (dolum)
 *   Siparişte   400-800          Geri dönen  900
 *   Toplam      bütün giriş yapmış kuryeler
 * Çarşı ya da fiziksel iade işindeki kurye (currentDomainType Getir10 = 1
 * değil) ve 300-375 (çarşı rezervasyonu) siparişte sayılır. Fiziksel iadeye
 * çıkan kurye listeden düşebiliyor: eksik görünürse "Fiziksel İade Takip"
 * listesindeki süren iadelerin kuryesi listede yoksa aktif sayılır.
 * Aktif = müsait + siparişte + geri dönen (meşgul hariç). Planlanan > aktif
 * ise kurye eksiği var. Bir adımda (meşgul, toplamada, yolda, adreste, geri
 * dönüyor, siparişte) kullanıcının yazdığı dakikadan uzun kalan kurye ayrıca
 * bildirilir. Tek kodlu adımda süre statusLastChangedAt'ten; "siparişte" bir
 * kod aralığı (400-800), oraya girişi kendimiz izliyoruz (storage.session).
 *
 * Uyarı depo panelinin sipariş ekranında sol üstte (moduller/kurye-uyari.js).
 * Ertele: eksik için, her kurye için ayrı; 2/5/10/15 dk. Asistan'daki
 * "Ertelemeleri Sıfırla" hepsini kaldırır.
 * Eksik ertelemesi O ANKİ DURUMA bağlı (eksik sayısı + o an meşgul olan
 * kuryeler). Plan 6, aktif 5 iken ertelenen uyarı, eksik 2'ye çıkarsa ya da
 * yeni bir kurye molaya girerse süre dolmadan yeniden gelir; molaya giren
 * kurye dönüp başkası girerse de. Eksik kapanınca erteleme silinir.
 * Ayar `yakitHaric`: nedeni Yakıt Alımı olan meşgul kurye aktif sayılır,
 * uzun meşgul kartı da çıkmaz. Ses: uyarı başlayınca
 * ve sürdükçe seçilen aralıkla, ertelenmişse çalmaz. Mesai 08:00-01:00.
 * ============================================================================
 */

const KN_AYAR = 'jbaKurye';
const KN_ERTELE = 'jbaKuryeErtele';
const KN_DURUM = 'jbaKuryeDurum';
const KN_SEHIR = 'jbaKuryeSehir';
const KN_GETIR = 'https://franchise-api-gateway.getirapi.com';
const KN_PANO = 'https://warehouse.getir.com/r/*/dashboard/orders*';
const KN_KIMLIK = /^[0-9a-f]{24}$/;
const KN_VARSAYILAN = { acik: true, sn: 15, eksik: true, mola: true, yakitHaric: false, esik: { mesgul: 60 }, ses: 'kampana', sesAcik: true, sesAralik: 2 };
const KN_SIM_MS = 10 * 60 * 1000; // simülasyon çarpıya basılana kadar; en çok 10 dk
const KN_GRUP = 'jbaKuryeGrup';
/* Süre eşiği adımları. Sıra önemli: bir kurye için ilk tutan adım bildirilir
   (toplamadaki kurye "siparişte" eşiğine de girer, tek kart yeter). */
const KN_ADIMLAR = [
    { ad: 'mesgul', fiil: 'meşgulde', tut: (s) => s === 200 || (s >= 4000 && s <= 4200) },
    { ad: 'toplama', fiil: 'toplamada', tut: (s) => s === 600 },
    { ad: 'yolda', fiil: 'yolda', tut: (s) => s === 700 },
    { ad: 'adreste', fiil: 'adreste', tut: (s) => s === 800 },
    { ad: 'donen', fiil: 'geri dönüyor', tut: (s) => s === 900 },
    { ad: 'sipariste', fiil: 'siparişte', tut: (s) => s >= 400 && s <= 800, grup: true },
];

let knAyar = Object.assign({}, KN_VARSAYILAN);
let knSonKontrol = 0;
let knCalisiyor = false;
let knSon = null;            // son sonuç (sekme yeniden açılınca hemen çizilsin)
let knSonSes = 0;
let knOncekiImza = '';
/* Takılan bir istek kontrolü kilitli bırakmasın; hata olunca eski kart ekranda
   kalmasın (kurye girmiş ama "kurye eksik" duruyordu). */
let knCalismaNo = 0;
let knBaslangic = 0;
let knHataSay = 0;
let knSonBasari = 0;
const KN_ISTEK_MS = 12000;
const KN_KILIT_MS = 45000;

/** Eşikler kullanıcının yazdığı dakika (1-600); boş ya da 0 kapalı.
    0.57'deki tek "meşgul eşiği" (molaDk) varsa ona taşınır. */
function knEsikOku(a) {
    const kaynak = a && a.esik && typeof a.esik === 'object' ? a.esik : { mesgul: Number(a && a.molaDk) || 60 };
    const e = {};
    KN_ADIMLAR.forEach((x) => {
        const n = Math.round(Number(kaynak[x.ad]));
        if (n >= 1 && n <= 600) e[x.ad] = n;
    });
    return e;
}

async function knAyarOku() {
    try {
        const a = (await chrome.storage.local.get(KN_AYAR))[KN_AYAR] || {};
        knAyar = {
            acik: a.acik !== false,
            sn: [15, 20, 30, 60].includes(Number(a.sn)) ? Number(a.sn) : KN_VARSAYILAN.sn,
            eksik: a.eksik !== false,
            mola: a.mola !== false,
            yakitHaric: a.yakitHaric === true,
            esik: knEsikOku(a),
            ses: typeof a.ses === 'string' && a.ses ? a.ses : KN_VARSAYILAN.ses,
            sesAcik: a.sesAcik !== false,
            sesAralik: [1, 2, 5, 10].includes(Number(a.sesAralik)) ? Number(a.sesAralik) : KN_VARSAYILAN.sesAralik,
        };
    } catch (e) { knAyar = Object.assign({}, KN_VARSAYILAN); }
    return knAyar;
}

/** Depo 08:00-01:00 açık */
function knMesaiMi(d = new Date()) {
    const h = d.getHours();
    return h >= 8 || h < 1;
}

function knJwtBitis(jeton) {
    try {
        const p = String(jeton).replace(/^Bearer\s+/i, '').split('.')[1];
        const y = JSON.parse(atob(p.replace(/-/g, '+').replace(/_/g, '/')));
        return Number.isFinite(y.exp) ? y.exp * 1000 : 0;
    } catch (e) { return 0; }
}

async function knPanoSekmeleri() {
    try { return await chrome.tabs.query({ url: KN_PANO }); } catch (e) { return []; }
}

/** Franchise jetonu ve izlenecek depo (açık panel sekmesinin adresinden) */
async function knJetonOku() {
    try { return (await chrome.storage.local.get('getir_api_info')).getir_api_info || null; } catch (e) { return null; }
}

async function knOturum(sekmeler) {
    let bilgi = await knJetonOku();
    let jeton = bilgi && typeof bilgi.token === 'string' ? bilgi.token : '';
    // Yerel jeton yok ya da bitti: hesaptaki en yeni jeton (bayi panelini hangi Asistan gördüyse)
    if ((!jeton || knJwtBitis(jeton) < Date.now() + 30000) && typeof globalThis.jbaFranchiseTazele === 'function' &&
        await globalThis.jbaFranchiseTazele(true)) {
        bilgi = await knJetonOku();
        jeton = bilgi && typeof bilgi.token === 'string' ? bilgi.token : '';
    }
    if (!jeton) return { hata: 'Bayi oturumu yok: bayi panelini Jet Barkod Asistan açıkken bir kez aç.' };
    if (knJwtBitis(jeton) < Date.now() + 30000) return { hata: 'Bayi oturumunun süresi doldu: bayi panelini Jet Barkod Asistan açıkken yenile.' };
    let depo = null;
    for (const t of sekmeler || []) {
        const m = /\/r\/([0-9a-f]{24})\//.exec(t.url || '');
        if (m) { depo = m[1]; break; }
    }
    if (!depo && KN_KIMLIK.test(String(bilgi.warehouseId || ''))) depo = bilgi.warehouseId;
    if (!depo) { try { const v = (await chrome.storage.local.get('jbaSonDepo')).jbaSonDepo; if (KN_KIMLIK.test(String(v || ''))) depo = v; } catch (e) { /* yok */ } }
    if (!depo) return { hata: 'Depo bilinmiyor: depo panelinin sipariş ekranını aç.' };
    return { yetki: /^Bearer /.test(jeton) ? jeton : 'Bearer ' + jeton, depo };
}

async function knGetir(o, yol, govde) {
    const ctrl = new AbortController();
    const zaman = setTimeout(() => ctrl.abort(), KN_ISTEK_MS);
    let r;
    try {
        r = await fetch(KN_GETIR + yol, {
            method: govde ? 'POST' : 'GET',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: o.yetki },
            body: govde ? JSON.stringify(govde) : undefined,
            signal: ctrl.signal,
        });
    } catch (e) {
        throw new Error(e && e.name === 'AbortError' ? 'zaman aşımı' : 'ağ');
    } finally {
        clearTimeout(zaman);
    }
    if (r.status === 401 && typeof globalThis.jbaFranchiseSonuc === 'function') globalThis.jbaFranchiseSonuc(false, o.yetki);
    if (r.status === 401 || r.status === 403) { const h = new Error('oturum'); h.kod = 'oturum'; throw h; }
    if (!r.ok) throw new Error('http ' + r.status);
    return r.json();
}

/** Deponun şehri (courier-plan bunu istiyor); günde bir okunur */
async function knSehir(o) {
    const gun = new Date().toDateString();
    try {
        const k = (await chrome.storage.local.get(KN_SEHIR))[KN_SEHIR];
        if (k && k.depo === o.depo && k.gun === gun && KN_KIMLIK.test(k.sehir)) return k.sehir;
    } catch (e) { /* yok */ }
    const liste = await knGetir(o, '/users/warehouses/');
    const w = (Array.isArray(liste) ? liste : []).find((x) => (x._id || x.id) === o.depo);
    const sehir = w && ((w.city && (w.city._id || w.city)) || (w.region && w.region.city));
    if (!KN_KIMLIK.test(String(sehir || ''))) throw new Error('şehir yok');
    try { await chrome.storage.local.set({ [KN_SEHIR]: { depo: o.depo, sehir, gun } }); } catch (e) { /* sessiz */ }
    return sehir;
}

/** Meşgul nedeni: panelin seçeneği (Yemek Molası, Yakıt Alımı...) + varsa not */
function knNeden(c) {
    const o = c && c.lastBusyOption;
    if (!o || typeof o !== 'object') return Number(c && c.status) >= 4000 ? 'Depo İkmali' : '';
    const ad = String(o.tr || o.en || '').trim();
    const not = String(o.comment || '').trim();
    return (ad + (not && not !== ad ? ': ' + not : '')).slice(0, 60);
}

/** Meşgul nedeni yakıt alımı mı (panel seçeneği "Yakıt Alımı"; not hesaba katılmaz) */
function knYakitMi(k) {
    return /^(yak[ıi]t|fuel)/i.test(String((k && k.neden) || '').trim());
}

/** Yakıt alımı ayarla es geçiliyor mu */
function knYakitEsGec(k) {
    return !!knAyar.yakitHaric && Number(k && k.status) === 200 && knYakitMi(k);
}

function knDurumGrubu(s, alan, molaNedeni) {
    s = Number(s) || 0;
    if (s >= 4000 && s <= 4200) return 'mesgul';
    // Getir10 dışı iş (çarşı, fiziksel iade): kurye çalışıyor, aktif sayılır.
    // Kendi seçtiği molada (nedenli meşgul) değilse.
    if (alan != null && Number(alan) !== 1 && s !== 1000 && !(s === 200 && molaNedeni)) return 'sipariste';
    if (s === 100) return 'musait';
    if (s === 200) return 'mesgul';
    if (s >= 300 && s <= 800) return 'sipariste';
    if (s === 900) return 'donen';
    return 'diger';
}

/** Ham yanıtlardan uyarı verisi (Getir panelinin kendi sayımıyla) */
function knHesapla(plan, kuryeler, depo, simdi) {
    const adaylar = (plan && Array.isArray(plan.warehouse) ? plan.warehouse : []).filter((x) => (x.warehouseId || (x.warehouse && x.warehouse._id) || x.warehouse) === depo);
    const p = adaylar.find((x) => Date.parse(x.startDate) <= simdi && simdi < Date.parse(x.endDate)) || adaylar[0];
    const planlanan = p && p.courierPlanByCourierType
        ? Object.values(p.courierPlanByCourierType).reduce((t, v) => t + (Number(v) || 0), 0) : 0;
    const liste = [];
    (Array.isArray(kuryeler) ? kuryeler : []).forEach((k) => {
        const c = k && k.courier ? k.courier : k;
        if (!c || c.warehouse !== depo) return;
        const bas = Date.parse(c.statusLastChangedAt || '');
        liste.push({ id: String(c._id || ''), ad: String(c.name || 'Kurye').slice(0, 60),
            foto: /^https:\/\//.test(c.picURL || '') ? c.picURL : '', status: Number(c.status) || 0,
            bas: Number.isFinite(bas) ? bas : null, neden: knNeden(c),
            alan: c.currentDomainType != null ? Number(c.currentDomainType) : null, molaNedeni: !!c.lastBusyOption });
    });
    return knOzet(planlanan, liste, simdi);
}

/** Kurye listesinden sayılar ve meşgul listesi (gerçek ve simülasyon ortak) */
function knOzet(planlanan, liste, simdi) {
    const sayi = { toplam: 0, musait: 0, sipariste: 0, donen: 0, mesgul: 0, iade: 0, yakit: 0 };
    const mola = [];
    liste.forEach((k) => {
        k.dk = k.bas != null ? Math.max(0, Math.floor((simdi - k.bas) / 60000)) : null;
        if (k.grupBas != null) k.dkGrup = Math.max(0, Math.floor((simdi - k.grupBas) / 60000));
        sayi.toplam++;
        const g = knDurumGrubu(k.status, k.alan, k.molaNedeni);
        // Yakıt alımı es geçiliyorsa kurye aktif sayılır, meşgul listesine girmez
        if (g === 'mesgul' && knYakitEsGec(k)) { sayi.yakit++; return; }
        if (g !== 'diger') sayi[g]++;
        if (g === 'mesgul') mola.push({ id: k.id, ad: k.ad, foto: k.foto, dk: k.dk, neden: k.neden });
    });
    const aktif = sayi.musait + sayi.sipariste + sayi.donen + sayi.yakit;
    return { planlanan, aktif, eksik: Math.max(0, planlanan - aktif), sayi, mola, kuryeler: liste, zaman: simdi };
}

/* Fiziksel iade: süren iadenin kuryesi giriş yapmış kurye listesinde yoksa
   (iadeye çıkınca listeden düşüyor) aktif sayılır. Liste yalnız eksik varken,
   en çok dakikada bir sorulur. 3 = teslim edildi, 5 = iptal. */
const KN_IADE_BITTI = [3, 5];
const KN_IADE_SURE_MS = 2 * 60 * 60 * 1000;
let knIadeOnbellek = { zaman: 0, depo: '', liste: [] };
const knSade = (s) => String(s || '').toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

async function knIadeler(o) {
    if (knIadeOnbellek.depo === o.depo && Date.now() - knIadeOnbellek.zaman < 60000) return knIadeOnbellek.liste;
    const bas = new Date(); bas.setHours(0, 0, 0, 0);
    const son = new Date(); son.setHours(23, 59, 59, 999);
    const q = new URLSearchParams({ limit: '20', offset: '0', warehouseId: o.depo, createdAtStart: bas.toISOString(), createdAtEnd: son.toISOString() });
    let liste = [];
    try {
        const j = await knGetir(o, '/return-orders?' + q.toString());
        liste = (j && Array.isArray(j.data) ? j.data : []).map((x) => ({
            kurye: knSade(x.courierName), durum: Number(x.status), zaman: Date.parse(x.createdDate || '') || 0,
        }));
    } catch (e) {
        if (e && e.kod === 'oturum') throw e;
    }
    knIadeOnbellek = { zaman: Date.now(), depo: o.depo, liste };
    return liste;
}

async function knIadeEkle(o, sonuc) {
    if (!sonuc || sonuc.eksik <= 0) return;
    const gorunen = new Set(sonuc.kuryeler.map((k) => knSade(k.ad)));
    const simdi = Date.now();
    const kisi = new Set();
    (await knIadeler(o)).forEach((x) => {
        if (!x.kurye || KN_IADE_BITTI.includes(x.durum) || simdi - x.zaman > KN_IADE_SURE_MS) return;
        if (!gorunen.has(x.kurye)) kisi.add(x.kurye);
    });
    if (!kisi.size) return;
    sonuc.sayi.iade = kisi.size;
    sonuc.sayi.toplam += kisi.size;
    sonuc.aktif += kisi.size;
    sonuc.eksik = Math.max(0, sonuc.planlanan - sonuc.aktif);
}

/** "Siparişte" bir kod aralığı: kuryenin aralığa girdiği an izlenir */
async function knGrupTakip(sonuc) {
    let eski = {};
    try { eski = (await chrome.storage.session.get(KN_GRUP))[KN_GRUP] || {}; } catch (e) { eski = {}; }
    const yeni = {};
    const simdi = sonuc.zaman;
    sonuc.kuryeler.forEach((k) => {
        if (!(k.status >= 400 && k.status <= 800)) return;
        const o = eski[k.id];
        k.grupBas = o && Number.isFinite(o) ? o : (k.bas != null ? k.bas : simdi);
        yeni[k.id] = k.grupBas;
        k.dkGrup = Math.max(0, Math.floor((simdi - k.grupBas) / 60000));
    });
    try { await chrome.storage.session.set({ [KN_GRUP]: yeni }); } catch (e) { /* sessiz */ }
}

async function knErteleOku() {
    try { return (await chrome.storage.local.get(KN_ERTELE))[KN_ERTELE] || { eksik: 0, mola: {} }; } catch (e) { return { eksik: 0, mola: {} }; }
}

/** Eksik ertelemesinin bitişi (eski kayıt düz sayı, yenisi { bitis, eksik, mesgul }) */
function knEksikBitis(x) {
    return x && typeof x === 'object' ? Number(x.bitis) || 0 : Number(x) || 0;
}

/**
 * Eksik uyarısı ertelenmiş mi. Erteleme ertelendiği andaki duruma bağlı:
 * eksik sayısı artarsa ya da ertelerken meşgul olmayan bir kurye meşgule
 * geçerse süre dolmadan yeniden gösterilir.
 */
function knEksikErtelendi(e, sonuc, simdi) {
    const x = e && e.eksik;
    if (!x) return false;
    if (typeof x !== 'object') return Number(x) > simdi;   // eski kayıt: yalnız süre
    if (!(Number(x.bitis) > simdi)) return false;
    if (sonuc.eksik > (Number(x.eksik) || 0)) return false;
    const bilinen = new Set(Array.isArray(x.mesgul) ? x.mesgul : []);
    return (sonuc.mola || []).every((m) => bilinen.has(m.id));
}

/** Sekmelere gidecek uyarı: ayar ve ertelemeler uygulanmış hali */
async function knUyari(sonuc, sim, esikler) {
    const e = await knErteleOku();
    const simdi = Date.now();
    const eksikGoster = !!sonuc && (knAyar.eksik || sim) && sonuc.eksik > 0 && (sim || !knEksikErtelendi(e, sonuc, simdi));
    const uzun = [];
    if (sonuc && (knAyar.mola || sim)) {
        (sonuc.kuryeler || []).forEach((k) => {
            for (const x of KN_ADIMLAR) {
                const esik = (esikler || knAyar.esik)[x.ad];
                if (!esik || !x.tut(k.status)) continue;
                if (x.ad === 'mesgul' && knYakitEsGec(k)) break;
                const dk = x.grup ? k.dkGrup : k.dk;
                if (dk == null || dk < esik) continue;
                const id = k.id + ':' + x.ad;
                if (!sim && (e.mola || {})[id] > simdi) break;
                uzun.push({ id, ad: k.ad, foto: k.foto, dk, adim: x.ad, fiil: x.fiil, neden: x.ad === 'mesgul' ? k.neden : '' });
                break;
            }
        });
    }
    uzun.sort((a, b) => b.dk - a.dk);
    return {
        type: 'JBA_KURYE_UYARI', sim: !!sim,
        eksik: eksikGoster ? { planlanan: sonuc.planlanan, aktif: sonuc.aktif, eksik: sonuc.eksik, sayi: sonuc.sayi,
            mesgul: sonuc.mola.slice().sort((a, b) => (b.dk || 0) - (a.dk || 0)) } : null,
        mola: uzun, zaman: simdi, sn: knAyar.sn,
    };
}

/* Kontrol başarısız: ilk aksaklıkta kart olduğu gibi kalır (bir sonraki kontrol
   düzeltir); üst üste ikinci hatada ya da 1 dk başarı yoksa eski kart kalkar,
   yerine gri "güncellenemiyor" notu gelir. Ses çalmaz. */
async function knHata(metin, sekmeler) {
    await knDurumYaz({ hata: metin });
    knHataSay++;
    if (knHataSay < 2 && Date.now() - knSonBasari < 60000) return;
    knSon = null;
    knOncekiImza = '';
    await knYay({ type: 'JBA_KURYE_UYARI', sim: false, eksik: null, mola: [], hata: metin, zaman: Date.now(), sn: knAyar.sn }, sekmeler);
}

async function knYay(mesaj, sekmeler) {
    for (const t of sekmeler || (await knPanoSekmeleri())) chrome.tabs.sendMessage(t.id, mesaj).catch(() => {});
}

/* Ses: uyarı yeni başladıysa hemen, sürüyorsa seçilen aralıkla */
async function knSes(mesaj) {
    if (!knAyar.sesAcik || mesaj.sim) return;
    const imza = (mesaj.eksik ? 'e' + mesaj.eksik.eksik : '') + '|' + mesaj.mola.map((m) => m.id).join(',');
    const var_ = !!(mesaj.eksik || mesaj.mola.length);
    if (!var_) { knOncekiImza = ''; return; }
    const yeni = imza !== knOncekiImza;
    knOncekiImza = imza;
    if (!yeni && Date.now() - knSonSes < knAyar.sesAralik * 60000) return;
    knSonSes = Date.now();
    if (typeof globalThis.jbaSesCal === 'function') globalThis.jbaSesCal(knAyar.ses, 2, 0);
}

async function knDurumYaz(d) {
    try { await chrome.storage.local.set({ [KN_DURUM]: Object.assign({ zaman: Date.now() }, d) }); } catch (e) { /* sessiz */ }
}

async function knKontrol(zorla) {
    if (knCalisiyor && Date.now() - knBaslangic < KN_KILIT_MS) return;
    await knAyarOku();
    if (!knAyar.acik) return;
    if (!zorla && !knMesaiMi()) return;
    if (!zorla && Date.now() - knSonKontrol < knAyar.sn * 1000) return;
    const sekmeler = await knPanoSekmeleri();
    if (!sekmeler.length) return; // uyarı gösterilecek yer yoksa istek de yok
    knCalisiyor = true;
    const no = ++knCalismaNo;
    knBaslangic = Date.now();
    knSonKontrol = Date.now();
    try {
        const o = await knOturum(sekmeler);
        if (o.hata) { await knHata(o.hata, sekmeler); return; }
        const sehir = await knSehir(o);
        // Plan saatlik; panel yalnız saat başını kabul ediyor, anlık zamanla boş dönüyor
        const saatBasi = new Date(); saatBasi.setMinutes(0, 0, 0);
        const plan = await knGetir(o, '/warehouses/courier-plan/' + sehir + '?currentDate=' + saatBasi.getTime());
        const kur = await knGetir(o, '/courier/filter', { isLoggedIn: true });
        const sonuc = knHesapla(plan, kur && kur.couriers, o.depo, Date.now());
        if (typeof globalThis.jbaFranchiseSonuc === 'function') globalThis.jbaFranchiseSonuc(true, o.yetki);
        await knIadeEkle(o, sonuc);
        await knGrupTakip(sonuc);
        if (no !== knCalismaNo) return;   // kilit aşıldı, daha yeni bir kontrol çalışıyor
        knSon = sonuc;
        knHataSay = 0;
        knSonBasari = Date.now();
        // Eksik kapandı: o durumun ertelemesi biter, yeni eksik yeniden uyarır
        if (sonuc.eksik <= 0) {
            const e = await knErteleOku();
            if (e.eksik) { e.eksik = 0; try { await chrome.storage.local.set({ [KN_ERTELE]: e }); } catch (x) { /* sessiz */ } }
        }
        const mesaj = await knUyari(knSon, false);
        await knYay(mesaj, sekmeler);
        await knSes(mesaj);
        await knDurumYaz({ planlanan: knSon.planlanan, aktif: knSon.aktif, eksik: knSon.eksik, sayi: knSon.sayi, uzunMola: mesaj.mola.length });
    } catch (e) {
        // Getir jetonu reddetti: hesapta daha yenisi varsa bir sonraki nabızda onunla denenir
        if (e && e.kod === 'oturum' && typeof globalThis.jbaFranchiseTazele === 'function' &&
            await globalThis.jbaFranchiseTazele(true)) knSonKontrol = 0;
        if (no === knCalismaNo) {
            await knHata(e && e.kod === 'oturum' ? 'Bayi oturumu geçersiz: bayi panelini Jet Barkod Asistan açıkken yenile.' : 'Kurye bilgisi okunamadı (' + String(e && e.message || e).slice(0, 40) + ').', sekmeler);
        }
    } finally {
        if (no === knCalismaNo) knCalisiyor = false;
    }
}

/* Sipariş panosu nöbetçisi her 2 sn çağırır (arka-plan/pano-nobet.js) */
globalThis.jbaKuryeNabiz = function () { knKontrol(false); };
globalThis.jbaKuryeSimdi = function () { knSonKontrol = 0; knKontrol(false); };

/* Simülasyon: her basışta rastgele. Oturum varsa deponun O ANKİ gerçek verisi
   okunur (plan, kuryeler, durumları, süreleri) ve 1-3 kuryeye uydurma bir sorun
   eklenir: toplaması uzamış, siparişi 15 dk sürmüş, uzun süredir meşgul...
   Ad ve fotoğraf yalnız ekranda kalır, hiçbir yere yazılmaz. Eşiği kapalı adım
   da simülasyonda örnek eşikle gösterilir ki her kart görülebilsin. Kart çarpıya
   basılana kadar durur. */
const KN_SIM_NEDEN = ['Yemek Molası', 'Yakıt Alımı', 'Kısa Mola', 'Araç Bakımı'];
const KN_SIM_AD = ['Örnek Kurye', 'Deneme Kurye', 'Test Kurye', 'Yedek Kurye', 'Gece Kurye', 'Hafta Sonu Kurye'];
const KN_SIM_ESIK = { mesgul: 60, toplama: 8, yolda: 15, adreste: 5, donen: 10, sipariste: 25 };
const KN_SIM_KOD = { mesgul: 200, toplama: 600, yolda: 700, adreste: 800, donen: 900 };
const knRast = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const knSec = (d) => d[Math.floor(Math.random() * d.length)];
const knKaristir = (d) => { const k = d.slice(); for (let i = k.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [k[i], k[j]] = [k[j], k[i]]; } return k; };

async function knSimGercek(sekmeler) {
    try {
        const o = await knOturum(sekmeler);
        if (o.hata) return null;
        const sehir = await knSehir(o);
        const saatBasi = new Date(); saatBasi.setMinutes(0, 0, 0);
        const plan = await knGetir(o, '/warehouses/courier-plan/' + sehir + '?currentDate=' + saatBasi.getTime());
        const kur = await knGetir(o, '/courier/filter', { isLoggedIn: true });
        const r = knHesapla(plan, kur && kur.couriers, o.depo, Date.now());
        await knGrupTakip(r);
        return r;
    } catch (e) { return null; }
}

async function knSimulasyon() {
    await knAyarOku();
    const sekmeler = await knPanoSekmeleri();
    if (!sekmeler.length) return { ok: false, metin: 'Depo panelinin sipariş ekranı açık değil.' };
    const simdi = Date.now();
    const gercek = await knSimGercek(sekmeler);
    let liste = gercek ? gercek.kuryeler.map((k) => Object.assign({}, k)) : [];
    const gercekVar = liste.length > 0;
    // Kurye yoksa ya da çok azsa örnek adlarla tamamla
    for (let i = 0; liste.length < 3 && i < KN_SIM_AD.length; i++) {
        const dk = knRast(1, 6);
        liste.push({ id: 'sim-' + i, ad: KN_SIM_AD[i], foto: '', status: knSec([100, 600, 700, 900]), bas: simdi - dk * 60000, neden: '' });
    }
    // Eşikler: kullanıcınınki, kapalı adıma örnek eşik
    const esik = Object.assign({}, KN_SIM_ESIK, knAyar.esik);
    // 1-3 kuryeye sorun, her biri farklı rastgele adımda
    const adimlar = knKaristir(KN_ADIMLAR);
    const sorunlu = knKaristir(liste).slice(0, Math.min(liste.length, knRast(1, 3)));
    sorunlu.forEach((k, i) => {
        const x = adimlar[i % adimlar.length];
        const dk = esik[x.ad] + knRast(2, Math.max(4, Math.round(esik[x.ad] * 0.8)));
        k.status = x.ad === 'sipariste' ? knSec([400, 500, 600, 700, 800]) : KN_SIM_KOD[x.ad];
        k.bas = simdi - (x.ad === 'sipariste' ? knRast(1, 4) : dk) * 60000;
        k.grupBas = x.ad === 'sipariste' ? simdi - dk * 60000 : (k.status >= 400 && k.status <= 800 ? k.bas : null);
        k.neden = k.status === 200 ? knSec(KN_SIM_NEDEN) : '';
    });
    // Kurye eksiği de görünsün: plan gerçek planın altındaysa bir fazlası
    if (!liste.some((k) => k.status === 200)) { const k = liste.find((x) => sorunlu.indexOf(x) === -1) || liste[0]; k.status = 200; k.bas = simdi - knRast(3, 20) * 60000; k.neden = knSec(KN_SIM_NEDEN); k.grupBas = null; }
    const ozet = knOzet(0, liste, simdi);
    ozet.planlanan = Math.max(gercek ? gercek.planlanan : 0, ozet.aktif + knRast(1, 2));
    ozet.eksik = Math.max(1, ozet.planlanan - ozet.aktif);
    const mesaj = await knUyari(ozet, true, esik);
    mesaj.sure = KN_SIM_MS;
    await knYay(mesaj, sekmeler);
    if (knAyar.sesAcik && typeof globalThis.jbaSesCal === 'function') globalThis.jbaSesCal(knAyar.ses, 2, 0);
    return { ok: true, metin: gercekVar ? 'Gerçek kuryelerle simülasyon' : 'Örnek kuryelerle simülasyon (franchise oturumu yok)' };
}

chrome.runtime.onMessage.addListener((m, gonderen, cevapla) => {
    if (!m || typeof m.type !== 'string') return false;
    if (m.type === 'JBA_KURYE_ERTELE') {
        (async () => {
            const e = await knErteleOku();
            const bitis = Date.now() + Math.max(1, Math.min(60, Number(m.dk) || 5)) * 60000;
            // Eksik ertelemesi o anki duruma bağlanır (eksik sayısı + meşgul kuryeler)
            if (m.tur === 'eksik') e.eksik = { bitis, eksik: knSon ? knSon.eksik : 0, mesgul: knSon ? (knSon.mola || []).map((x) => x.id) : [] };
            else if (m.tur === 'mola' && m.id) {
                e.mola = e.mola || {};
                Object.keys(e.mola).forEach((k) => { if (e.mola[k] < Date.now()) delete e.mola[k]; });
                e.mola[m.id] = bitis;
            }
            await chrome.storage.local.set({ [KN_ERTELE]: e });
            if (knSon) await knYay(await knUyari(knSon, false));
            cevapla({ ok: true });
        })();
        return true;
    }
    if (m.type === 'JBA_KURYE_ERTELE_SIFIRLA') {
        (async () => {
            await chrome.storage.local.set({ [KN_ERTELE]: { eksik: 0, mola: {} } });
            // Kartlar hemen geri gelsin; ses yeni uyarı gibi hemen çalsın
            knOncekiImza = '';
            knSonSes = 0;
            if (knSon) {
                const mesaj = await knUyari(knSon, false);
                await knYay(mesaj);
                await knSes(mesaj);
            }
            cevapla({ ok: true });
        })();
        return true;
    }
    if (m.type === 'JBA_KURYE_PANO_HAZIR') {
        (async () => { if (knSon && Date.now() - knSon.zaman < Math.max(60000, knAyar.sn * 3000)) await knYay(await knUyari(knSon, false), gonderen.tab ? [gonderen.tab] : null); })();
        return false;
    }
    if (m.type === 'JBA_KURYE_SIM') { knSimulasyon().then(cevapla, () => cevapla({ ok: false })); return true; }
    if (m.type === 'JBA_KURYE_SIMDI') {
        (async () => {
            await knAyarOku();
            if (!knAyar.acik) { cevapla({ ok: false, metin: 'Kurye uyarısı kapalı.' }); return; }
            if (!(await knPanoSekmeleri()).length) { cevapla({ ok: false, metin: 'Depo panelinin sipariş ekranı açık değil.' }); return; }
            knSonKontrol = 0;
            await knKontrol(true);
            cevapla({ ok: true });
        })();
        return true;
    }
    return false;
});

chrome.storage.onChanged.addListener((d, alan) => {
    if (alan !== 'local' || !d[KN_AYAR]) return;
    knAyarOku().then(() => {
        if (!knAyar.acik) knYay({ type: 'JBA_KURYE_UYARI', eksik: null, mola: [], zaman: Date.now() });
        else { knSonKontrol = 0; knKontrol(false); }
    });
});

// Hizmet işçisi uyursa diye dakikalık alarm (asıl tempo pano nabzı)
chrome.alarms.create('jba-kurye-nobet', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'jba-kurye-nobet') knKontrol(false); });
