/**
 * Franchise duyuruları: bizi ilgilendiren yeni duyuru Telegram'a
 * ============================================================================
 *
 * AKIŞ (saatte bir; franchise paneli açılıp jeton tazelenince de, son
 * bakıştan bu yana bir saat geçtiyse)
 *   1. Franchise panelinin her sayfa açılışında kendisinin attığı
 *      GET /announcement/list isteği yinelenir (sayim-hazirligi.js'in
 *      yakaladığı jeton). Jeton yoksa ya da süresi dolduysa istek atılmaz.
 *   2. Metninde ürün kimliği geçen, süresi dolmamış ve bu bilgisayarda
 *      daha önce görülmemiş duyurular Jet Barkod'a sorulur
 *      (/api/duyuru/yeni): bu hesapta işlenmiş mi, Duyurular açık mı.
 *   3. İşlenmemişlerin ürünlerinin depodaki stoğu panelin Mevcut Stok
 *      isteğiyle okunur (POST /stocks, productIds; 100'erli).
 *   4. Duyurular stoklarıyla Jet Barkod'a bırakılır (/api/duyuru/bildir);
 *      metni sunucu ayrıştırır, stokta ürün varsa kartı çizip Telegram'a
 *      yollar. Sunucunun işlediği kimlikler burada görüldü sayılır.
 *
 * Getir'e giden yük: saatte 1 duyuru listesi; yalnız yeni duyuru varsa
 * 1 stok isteği. Ayar: Jet Barkod > Yardımcılar > Telegram Raporları > Duyurular.
 * ============================================================================
 */

const DY_ALARM = 'jba-duyuru';
const DY_API = 'https://api.flowcobalt.com';
const DY_GETIR = 'https://franchise-api-gateway.getirapi.com';
const DY_GORULEN = 'jbaDuyuruGorulen';    // { duyuruKimligi: zaman }
const DY_SON = 'jbaDuyuruSon';            // { zaman, yeni, giden }
const DY_ARA_MS = 55 * 60 * 1000;
const DY_KIMLIK = /^[0-9a-f]{24}$/;
const DY_KIMLIK_G = /\b[0-9a-f]{24}\b/g;
const DY_GORSEL = /^https:\/\/(cdn-image\.getir\.com|cdn\.getir\.com)\//;

let dyCalisiyor = false;

async function dyApi(yol, govde) {
  const al = globalThis.jbaYetkiAl;
  if (typeof al !== 'function') return { kod: 0, j: {} };
  let yetki = await al(false);
  if (!yetki) return { kod: 401, j: {} };
  for (let deneme = 0; deneme < 2; deneme++) {
    let r = null;
    try {
      r = await fetch(DY_API + yol, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + yetki.token },
        body: JSON.stringify(govde),
      });
    } catch (e) { return { kod: 0, j: {} }; }
    if (r.status === 401 && deneme === 0) { yetki = await al(true); if (!yetki) return { kod: 401, j: {} }; continue; }
    let j = {};
    try { j = await r.json(); } catch (e) { /* gövde yok */ }
    return { kod: r.status, j };
  }
  return { kod: 401, j: {} };
}

function dyJwtBitis(jeton) {
  try {
    const p = String(jeton).replace(/^Bearer\s+/i, '').split('.')[1];
    const y = JSON.parse(atob(p.replace(/-/g, '+').replace(/_/g, '/')));
    return Number.isFinite(y.exp) ? y.exp * 1000 : 0;
  } catch (e) { return 0; }
}

/** Franchise jetonu ve depo kimliği; jeton yoksa null (istek atılmaz) */
async function dyOturum() {
  let r = {};
  try { r = await chrome.storage.local.get(['getir_api_info', 'jbaSonDepo']); } catch (e) { r = {}; }
  const bilgi = r.getir_api_info;
  const jeton = bilgi && typeof bilgi.token === 'string' ? bilgi.token : '';
  if (!jeton || dyJwtBitis(jeton) < Date.now() + 60000) return null;
  let depo = bilgi && DY_KIMLIK.test(String(bilgi.warehouseId || '')) ? bilgi.warehouseId : null;
  if (!depo && DY_KIMLIK.test(String(r.jbaSonDepo || ''))) depo = r.jbaSonDepo;
  return { yetki: /^Bearer /.test(jeton) ? jeton : 'Bearer ' + jeton, depo };
}

async function dyGetir(o, yol, govde) {
  const r = await fetch(DY_GETIR + yol, {
    method: govde ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: o.yetki },
    body: govde ? JSON.stringify(govde) : undefined,
  });
  if (r.status === 401 || r.status === 403) { const h = new Error('oturum'); h.kod = 'oturum'; throw h; }
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}

const dyMetin = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? String(v.native || v.tr || v.en || '') : '');
const dyDil = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? String(v.tr || v.native || v.en || '') : '');

/** Depodaki stok: ürün kimliği → { ad, stok, aktif, gorsel }. Kaydı olmayan ürün depoda satılmıyor */
async function dyStok(o, idler) {
  const sonuc = {};
  for (let i = 0; i < idler.length; i += 100) {
    if (i) await new Promise((r) => setTimeout(r, 400));
    const parca = idler.slice(i, i + 100);
    const j = await dyGetir(o, '/stocks?offset=0&limit=' + parca.length, { productIds: parca, warehouseIds: [o.depo] });
    ((j && j.data) || []).forEach((x) => {
      const id = String(x.product || x.id || x._id || '');
      if (!DY_KIMLIK.test(id)) return;
      const gorsel = dyDil(x.squareThumbnailURL) || dyDil(x.picURL);
      sonuc[id] = {
        ad: dyDil(x.fullName) || dyDil(x.name) || '',
        stok: typeof x.available === 'number' ? Math.max(0, x.available) : null,
        aktif: x.status === undefined ? true : Number(x.status) === 1,
        gorsel: DY_GORSEL.test(gorsel) ? gorsel : '',
      };
    });
  }
  return sonuc;
}

async function dyTur(zorla) {
  if (dyCalisiyor) return;
  dyCalisiyor = true;
  try {
    let st = {};
    try { st = await chrome.storage.local.get([DY_GORULEN, DY_SON]); } catch (e) { st = {}; }
    const son = st[DY_SON] || {};
    if (!zorla && Date.now() - (son.zaman || 0) < DY_ARA_MS) return;
    const o = await dyOturum();
    if (!o) return;

    let ham;
    try { ham = await dyGetir(o, '/announcement/list'); } catch (e) { return; }
    const liste = Array.isArray(ham) ? ham : ham && Array.isArray(ham.data) ? ham.data : null;
    if (!liste) return;

    const gorulen = st[DY_GORULEN] && typeof st[DY_GORULEN] === 'object' ? st[DY_GORULEN] : {};
    const simdi = Date.now();
    const adaylar = liste
      .filter((a) => a && DY_KIMLIK.test(String(a._id || '')) && a.active !== false)
      .map((a) => ({
        id: String(a._id),
        baslik: dyMetin(a.title).slice(0, 400),
        metin: dyMetin(a.description).slice(0, 8000),
        bolum: a.department && a.department.name ? dyDil(a.department.name).slice(0, 80) : '',
        bas: a.startDate || a.createdAt || null,
        son: a.endDate || null,
      }))
      // Yalnız ürün taşıyan, süresi dolmamış ve burada görülmemiş duyurular
      .filter((a) => (a.metin.match(DY_KIMLIK_G) || []).length && !(a.son && Date.parse(a.son) < simdi) && !gorulen[a.id]);

    const bitir = async (ek) => {
      // En yeni 500 kayıt yeter: duyurular bir haftada düşüyor
      const kalan = Object.entries(gorulen).sort((a, b) => b[1] - a[1]).slice(0, 500);
      try { await chrome.storage.local.set({ [DY_GORULEN]: Object.fromEntries(kalan), [DY_SON]: { zaman: Date.now(), ...ek } }); } catch (e) { /* sessiz */ }
    };
    if (!adaylar.length) { await bitir({ yeni: 0 }); return; }

    const c = await dyApi('/api/duyuru/yeni', { idler: adaylar.map((a) => a.id) });
    // Sunucu henüz güncellenmedi ya da ulaşılamadı: hiçbiri görüldü sayılmaz, sonraki turda yeniden
    if (c.kod !== 200 || !c.j || !c.j.ok) return;
    if (!c.j.acik) { await bitir({ yeni: 0, kapali: true }); return; }
    const sunucuda = new Set(Array.isArray(c.j.yeni) ? c.j.yeni : []);
    adaylar.filter((a) => !sunucuda.has(a.id)).forEach((a) => { gorulen[a.id] = simdi; });
    const gidecek = adaylar.filter((a) => sunucuda.has(a.id)).slice(0, 15);
    if (!gidecek.length) { await bitir({ yeni: 0 }); return; }
    if (!o.depo) return;   // depo bilinmeden stok sorulamaz; panel açılınca yeniden

    const idler = [...new Set(gidecek.flatMap((a) => a.metin.match(DY_KIMLIK_G) || []))].slice(0, 300);
    let stok;
    try { stok = await dyStok(o, idler); } catch (e) { return; }
    const duyurular = gidecek.map((a) => {
      const s = {};
      (a.metin.match(DY_KIMLIK_G) || []).forEach((k) => { if (stok[k]) s[k] = stok[k]; });
      return { ...a, stok: s };
    });
    const c2 = await dyApi('/api/duyuru/bildir', { duyurular });
    let giden = 0;
    if (c2.kod === 200 && c2.j && Array.isArray(c2.j.islenen)) {
      c2.j.islenen.forEach((id) => { if (DY_KIMLIK.test(String(id))) gorulen[id] = simdi; });
      giden = Number(c2.j.gonderilen) || 0;
    } else if (c2.kod !== 400) {
      return;   // sunucu hatası: bir sonraki turda yeniden
    }
    await bitir({ yeni: gidecek.length, giden });
  } catch (e) {
    /* sessiz: bir sonraki turda yeniden */
  } finally {
    dyCalisiyor = false;
  }
}

async function dyAlarmKur() {
  try {
    const var_ = await chrome.alarms.get(DY_ALARM);
    if (!var_) chrome.alarms.create(DY_ALARM, { periodInMinutes: 60, delayInMinutes: 2 });
  } catch (e) { /* sessiz */ }
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === DY_ALARM) dyTur(false).catch(() => {}); });
chrome.runtime.onStartup.addListener(dyAlarmKur);
chrome.runtime.onInstalled.addListener(dyAlarmKur);

/* Franchise paneli açılıp jeton tazelenince: son bakış bir saatten eskiyse hemen
   (bilgisayar uykudan uyanınca ya da panel geç açılınca saat kaçmasın) */
let dyJetonZaman = null;
chrome.storage.onChanged.addListener((degisen, alan) => {
  if (alan !== 'local' || !degisen.getir_api_info) return;
  clearTimeout(dyJetonZaman);
  dyJetonZaman = setTimeout(() => { dyTur(false).catch(() => {}); }, 20000);
});

dyAlarmKur();
