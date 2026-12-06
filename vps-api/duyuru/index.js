/**
 * Franchise duyuruları: bizi ilgilendirenler Telegram'a görsel rapor
 * ============================================================================
 *
 * Getir'e sunucu istek atmaz. Asistan (arka-plan/duyuru.js) saatte bir
 * franchise panelinin her sayfa açılışında attığı GET /announcement/list
 * isteğini yineler; yeni duyurulardaki ürün kimliklerinin depodaki stoğunu
 * panelin Mevcut Stok isteğiyle (POST /stocks, productIds) okur ve buraya
 * bırakır. Burada metin ayrıştırılır (ayristir.js), depoda stoğu olan ürün
 * varsa kart çizilir (kart.js) ve bağlı Telegram hesaplarına gider.
 *
 *   POST /api/duyuru/yeni   { idler: [duyuru kimliği] }
 *     → { ok, acik, yeni: [daha önce işlenmemiş kimlikler] }
 *   POST /api/duyuru/bildir { duyurular: [{ id, baslik, metin, bolum, bas, son,
 *                             stok: { urunKimligi: { ad, stok, aktif, gorsel } } }] }
 *     → { ok, islenen: [kimlik], gonderilen }
 *
 * Her duyuru hesap başına bir kez işlenir (birden çok bilgisayar aynı hesabı
 * çalıştırsa da). İşlenenler public.asistan_ayar'da (anahtar duyuruKayit):
 * yeni SQL gerekmez. Telegram'a gidemeyen (bot hazır değil, ağ hatası)
 * işlenmiş sayılmaz, bir sonraki turda yeniden denenir. Bağlı Telegram
 * hesabı yoksa işlenmiş sayılır (her saat stok sorulmasın).
 *
 * Ayar: Telegram Raporları > Duyurular (telegram-ayar.js, ayar.duyuru).
 * Önizleme ve Kendime Gönder son ilgili duyurularla (kayıtta en çok 4).
 * ============================================================================
 */
'use strict';

const { ayristir, KIMLIK } = require('./ayristir');
const kart = require('./kart');
const ta = require('../telegram-ayar');
const telegram = require('../sayim-raporu/telegram');
const gorsel = require('../sayim-raporu/gorsel');
const { albumGonder, belgeGonder } = require('../gece-raporu/paylas');
const { katalogAl } = require('../katalog');

const HAKLAR = ['satistanKaldirma', 'itirazYazici', 'stokSayimi', 'jetBarkodAsistan'];
const ANAHTAR = 'duyuruKayit';
const EN_COK_ISLENEN = 400;
const EN_COK_SON = 4;
const GORSEL_ADRES = /^https:\/\/(cdn-image\.getir\.com|cdn\.getir\.com)\//;

function hakAcik(pf) {
    if (!pf || typeof pf !== 'object') return false;
    return HAKLAR.some((h) => {
        const f = pf[h];
        return f === true || (f && typeof f === 'object' && f.enabled === true);
    });
}

const metinAl = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, n) : '');
const isoAl = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);

/** Tarayıcıdan gelen duyuru: bilinmeyen alan atılır */
function duyuruDuzelt(x) {
    if (!x || typeof x !== 'object' || !KIMLIK.test(String(x.id || ''))) return null;
    const stok = {};
    const ham = x.stok && typeof x.stok === 'object' ? x.stok : {};
    Object.keys(ham).slice(0, 120).forEach((k) => {
        const v = ham[k];
        if (!KIMLIK.test(k) || !v || typeof v !== 'object') return;
        const n = Number(v.stok);
        stok[k] = {
            ad: metinAl(v.ad, 200),
            stok: Number.isFinite(n) ? Math.max(0, Math.round(n * 1000) / 1000) : null,
            aktif: v.aktif !== false,
            gorsel: typeof v.gorsel === 'string' && GORSEL_ADRES.test(v.gorsel) ? v.gorsel.slice(0, 500) : '',
        };
    });
    return {
        id: x.id,
        baslik: metinAl(x.baslik, 400),
        metin: metinAl(x.metin, 8000),
        bolum: metinAl(x.bolum, 80),
        bas: isoAl(x.bas), son: isoAl(x.son),
        stok,
    };
}

/**
 * Ürünleri depodaki stoğa göre ayırır.
 * kapsam: stokta (stoğu olan) | satilan (depoda kaydı olan) | hepsi
 */
function siniflandir(a, stok, kapsam) {
    const urunler = a.urunler.map((u) => ({ ...u, stok: u.sku && stok[u.sku] ? stok[u.sku] : null }));
    const stokta = (u) => u.stok && u.stok.stok > 0;
    const uygun = kapsam === 'hepsi' ? () => true : kapsam === 'satilan' ? (u) => !!u.stok : stokta;
    const ana = urunler.filter(uygun).sort((x, y) => (stokta(y) - stokta(x)) || ((y.stok ? y.stok.stok : -1) - (x.stok ? x.stok.stok : -1)));
    const stoksuz = urunler.filter((u) => !uygun(u) && u.stok);
    return { urunler, ana, stoksuz, ilgili: ana.length > 0 };
}

/** Telegram mesajının yazısı (en çok 1024 karakter) */
function baslikYaz(a, sinif, d) {
    const I = kart.ISLEM[a.islem] || kart.ISLEM.bilgi;
    const ust = [...(a.etiketler.length ? a.etiketler : ['Duyuru']), a.kod].filter(Boolean).join(' · ');
    const satir = ['📢 ' + ust];
    const adlar = sinif.ana.map((u) => ((u.stok && u.stok.ad) || u.ad || 'Ürün') + (u.stok && u.stok.stok > 0 ? ' (' + u.stok.stok + ' adet)' : ''));
    let liste = adlar.slice(0, 6).join(', ');
    if (adlar.length > 6) liste += ' ve ' + (adlar.length - 6) + ' ürün daha';
    if (liste) satir.push((a.islem === 'muhafaza' || a.islem === 'bilgi' ? 'Depoda: ' : 'Stokta: ') + liste);
    satir.push('İşlem: ' + I.baslik);
    if (a.sebep) satir.push('Sebep: ' + a.sebep.ana + (a.sebep.alt ? ' › ' + a.sebep.alt : ''));
    if (a.sonGun) {
        const k = kart.kalan(a.sonGun.iso);
        satir.push('Son gün: ' + a.sonGun.uzun + (k ? ' (' + k.yazi.toLocaleLowerCase('tr') + ')' : ''));
    } else if (a.islem === 'imha' || a.islem === 'kaldir' || a.islem === 'iade') {
        satir.push('Son gün: hemen');
    }
    if (a.tedarikci) satir.push('Tedarikçi: ' + a.tedarikci);
    let s = satir.join('\n');
    if (s.length > 1000) s = s.slice(0, 997) + '…';
    return s;
}

/**
 * Bir duyurunun kartları. D: ayar.duyuru
 * Dönüş: { ilgili, kartlar, baslik, ad, tamKalite }
 */
async function hazirla(d, D, secenek = {}) {
    const a = ayristir({ baslik: d.baslik, metin: d.metin });
    const sinif = siniflandir(a, d.stok || {}, D.kapsam);
    if (!a.urunler.length || !sinif.ilgili) return { ilgili: false, kartlar: [], baslik: '' };
    const kt = await katalogAl().catch(() => ({ id: new Map() }));
    const iste = [];
    const gorulen = new Set();
    sinif.ana.forEach((u) => {
        if (!u.sku || gorulen.has(u.sku)) return;
        const adres = (u.stok && u.stok.gorsel) || (kt.id && kt.id.get(u.sku));
        if (!adres) return;
        gorulen.add(u.sku);
        iste.push({ id: u.sku, gorsel: adres });
    });
    const gorseller = secenek.gorseller || (iste.length ? await gorsel.topluGetir(iste.slice(0, 40), secenek.onizleme ? 12000 : 25000) : new Map());
    const kartlar = kart.duyuruKartlari(a, {
        duyuru: d, ana: sinif.ana, stoksuz: D.stoksuz ? sinif.stoksuz : [], notlar: D.notlar,
        toplamUrun: sinif.urunler.length, gorseller,
    });
    return {
        ilgili: true,
        kartlar: kartlar.slice(0, 10),
        baslik: baslikYaz(a, sinif, d),
        ad: 'duyuru-' + (a.kod ? a.kod.toLowerCase() : String(d.id).slice(-6)),
        tamKalite: D.tamKalite,
    };
}

/** Önizleme için kurgusal duyuru: ürün adları ve görselleri katalogdan, stok uydurma */
async function ornekDuyuru() {
    const kt = await katalogAl().catch(() => ({ ad: new Map() }));
    const UYGUN = /^(ayıklanmış\s+)?(dereotu|roka|maydanoz|nane|fesleğen|marul|tere|ıspanak|brokoli)(\s|$)/;
    const adaylar = [];
    for (const x of (kt.ad || new Map()).values()) {
        if (x && KIMLIK.test(x.id) && x.ad && UYGUN.test(x.ad.toLocaleLowerCase('tr'))) adaylar.push(x);
        if (adaylar.length >= 6) break;
    }
    while (adaylar.length < 3) adaylar.push({ id: '0'.repeat(23) + adaylar.length, ad: 'Örnek Yeşillik ' + (adaylar.length + 1), image: '' });
    const bugun = new Date();
    const gun = (n) => { const t = new Date(bugun.getTime() + n * 864e5); return String(t.getDate()).padStart(2, '0') + '.' + String(t.getMonth() + 1).padStart(2, '0') + '.' + t.getFullYear(); };
    const sec = adaylar.slice(0, 3);
    const metin = 'TKP000\nDeğerli Bayilerimiz,\nAşağıda bilgileri verilen Tedarikçi Firma Adı “Örnek Tarım A.Ş.” olan ürünlerin “Ürün Bozuk” başlığı altındaki “Tedarikçi/Üretici Hatası” nedeniyle satıştan kaldırılmasını rica ederiz. Ürünler merkez depoya geri gönderilmeyecek olup yerine imha edilmelidir.\n' +
        'Ürünler satıştan kaldırılırken belirtilen tedarikçiye ve paketleme tarihine göre fiziksel gözle kontrolü yapılarak hareket edilmelidir.\n!!! Farklı kasaya aktarılan ve izlenebilirliği kaybolmuş ürünler kesinlikle satıştan kaldırılmamalıdır.\n\n' +
        sec.map((x, i) => 'Ürün Adı: ' + x.ad + '\nTedarikçi Adı: Örnek Tarım A.Ş.\nSKU: ' + x.id + '\nPaketleme Tarihi : ' + gun(-2) + '\nTETT: ' + gun(i + 1)).join('\n\n');
    const stok = {};
    sec.forEach((x, i) => { stok[x.id] = { ad: x.ad, stok: [7, 0, 4][i], aktif: true, gorsel: x.image || '' }; });
    return {
        id: 'f'.repeat(24), baslik: 'Kalite Duyurusu- Satıştan Kaldırma- Örnek Tarım A.Ş.- ' + sec.map((x) => x.ad).join(', '),
        metin, bolum: 'Trust & Safety', bas: new Date(Date.now() - 2 * 3600000).toISOString(), son: new Date(Date.now() + 7 * 864e5).toISOString(), stok,
    };
}

function kur(app, { pool, verifyToken, bearerOf }) {
    const sayac = new Map();
    const bellek = new Map();      // asistan_ayar okunamazsa
    const kilitler = new Map();

    function pencere(anahtar, sinir, ms) {
        const simdi = Date.now();
        const liste = (sayac.get(anahtar) || []).filter((t) => simdi - t < ms);
        if (liste.length >= sinir) { sayac.set(anahtar, liste); return false; }
        liste.push(simdi);
        sayac.set(anahtar, liste);
        if (sayac.size > 20000) sayac.clear();
        return true;
    }

    /** Aynı hesabın iki bilgisayarı aynı anda gelirse sırayla işlenir */
    function sirayla(u, is) {
        const once = kilitler.get(u) || Promise.resolve();
        const sonraki = once.catch(() => {}).then(is);
        kilitler.set(u, sonraki);
        sonraki.finally(() => { if (kilitler.get(u) === sonraki) kilitler.delete(u); }).catch(() => {});
        return sonraki;
    }

    async function kayitOku(u) {
        try {
            const r = await pool.query('SELECT veri FROM public.asistan_ayar WHERE username = $1 AND anahtar = $2', [u, ANAHTAR]);
            const v = r.rows[0] && r.rows[0].veri;
            return { islenen: (v && v.islenen && typeof v.islenen === 'object') ? v.islenen : {}, son: Array.isArray(v && v.son) ? v.son : [] };
        } catch (e) {
            if (!bellek.has(u)) console.warn('duyuru kayit oku:', e.code || '', String(e.message || '').slice(0, 120));
            return bellek.get(u) || { islenen: {}, son: [] };
        }
    }

    async function kayitYaz(u, k) {
        // En yeni EN_COK_ISLENEN; satır 64 KB sınırının altında kalsın
        const sirali = Object.entries(k.islenen).sort((a, b) => (b[1].z || 0) - (a[1].z || 0)).slice(0, EN_COK_ISLENEN);
        const temiz = { islenen: Object.fromEntries(sirali), son: k.son.slice(0, EN_COK_SON) };
        bellek.set(u, temiz);
        if (bellek.size > 5000) bellek.clear();
        try {
            await pool.query(
                `INSERT INTO public.asistan_ayar (username, anahtar, veri) VALUES ($1, $2, $3::jsonb)
                 ON CONFLICT (username, anahtar) DO UPDATE SET veri = EXCLUDED.veri, guncellendi_at = now()`,
                [u, ANAHTAR, JSON.stringify(temiz)]
            );
        } catch (e) {
            console.warn('duyuru kayit yaz:', e.code || '', String(e.message || '').slice(0, 120));
        }
    }

    async function alicilar(u) {
        try {
            const r = await pool.query(
                `SELECT id, chat_id FROM rapor.telegram_baglantilari WHERE username = $1 AND durum = 'aktif' ORDER BY baglandi_at`,
                [u]
            );
            return r.rows;
        } catch (e) { return []; }
    }

    async function uye(req, res, next) {
        const c = verifyToken(bearerOf(req));
        if (!c || !c.username || (c.role !== 'web_user' && c.role !== 'web_admin')) {
            return res.status(401).json({ ok: false, error: 'unauthorized' });
        }
        if (!pencere('istek:' + c.username, 20, 60000)) return res.status(429).json({ ok: false, error: 'cok_istek' });
        try {
            const r = await pool.query('SELECT is_active, is_admin, trial_end, premium_features FROM users WHERE username = $1 LIMIT 1', [c.username]);
            const u = r.rows[0];
            if (!u || !u.is_active || (u.trial_end && new Date() > new Date(u.trial_end))) return res.status(403).json({ ok: false, error: 'hesap_kapali' });
            if (!u.is_admin && !hakAcik(u.premium_features)) return res.status(403).json({ ok: false, error: 'hak_yok' });
        } catch (e) {
            console.error('duyuru uye:', e.message);
            return res.status(500).json({ ok: false, error: 'server_error' });
        }
        req.auth = c;
        next();
    }

    app.post('/api/duyuru/yeni', uye, async (req, res) => {
        const u = req.auth.username;
        const idler = Array.isArray(req.body && req.body.idler) ? [...new Set(req.body.idler.filter((x) => KIMLIK.test(String(x))))].slice(0, 100) : [];
        try {
            const A = (await ta.ayarOku(pool, u)).ayar;
            const k = await kayitOku(u);
            res.json({ ok: true, acik: !!(A.duyuru && A.duyuru.acik), yeni: idler.filter((id) => !k.islenen[id]) });
        } catch (e) {
            console.error('duyuru yeni:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });

    app.post('/api/duyuru/bildir', uye, async (req, res) => {
        const u = req.auth.username;
        const gelen = (Array.isArray(req.body && req.body.duyurular) ? req.body.duyurular : []).slice(0, 20).map(duyuruDuzelt).filter(Boolean);
        if (!gelen.length) return res.status(400).json({ ok: false, error: 'gecersiz' });
        if (!pencere('bildir:' + u, 6, 60000)) return res.status(429).json({ ok: false, error: 'cok_istek' });
        try {
            const sonuc = await sirayla(u, async () => {
                const A = (await ta.ayarOku(pool, u)).ayar;
                const D = A.duyuru;
                if (!D || !D.acik) return { islenen: [], gonderilen: 0, kapali: true };
                const k = await kayitOku(u);
                const hedefler = await alicilar(u);
                const islenen = [];
                let gonderilen = 0;
                // Eskiden yeniye: Telegram'da sıra duyuruların sırasıyla aynı
                gelen.sort((x, y) => (Date.parse(x.bas || 0) || 0) - (Date.parse(y.bas || 0) || 0));
                for (const d of gelen) {
                    if (k.islenen[d.id]) { islenen.push(d.id); continue; }
                    let r;
                    try { r = await hazirla(d, D); } catch (e) {
                        console.error('duyuru hazirla:', e.message);
                        k.islenen[d.id] = { z: Date.now(), g: 0, h: 1 };
                        islenen.push(d.id);
                        continue;
                    }
                    if (!r.ilgili || !r.kartlar.length) {
                        k.islenen[d.id] = { z: Date.now(), g: 0 };
                        islenen.push(d.id);
                        continue;
                    }
                    // Önizleme ve deneme için son ilgili duyurular (metin ve yalnız bu duyurunun stoğu)
                    k.son = [{ ...d, metin: d.metin.slice(0, 6000) }].concat(k.son.filter((x) => x && x.id !== d.id)).slice(0, EN_COK_SON);
                    if (!hedefler.length) {
                        k.islenen[d.id] = { z: Date.now(), g: 0, b: 1 };
                        islenen.push(d.id);
                        continue;
                    }
                    if (!telegram.hazirMi()) break;
                    const s = await albumGonder(pool, hedefler, r.kartlar, r.baslik, r.ad);
                    if (!s.giden) break;   // ağ ya da Telegram hatası: sonraki turda yeniden
                    if (r.tamKalite) await belgeGonder(pool, hedefler, r.kartlar, r.ad).catch(() => null);
                    k.islenen[d.id] = { z: Date.now(), g: 1 };
                    islenen.push(d.id);
                    gonderilen++;
                }
                await kayitYaz(u, k);
                return { islenen, gonderilen };
            });
            res.json({ ok: true, ...sonuc });
        } catch (e) {
            console.error('duyuru bildir:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });
}

/**
 * Telegram Raporları sayfası: önizleme ve Kendime Gönder (gece-raporu/index.js).
 * Gerçek veride son ilgili duyuru; yoksa ya da örnekte kurgusal duyuru.
 * Dönüş: { kartlar, baslik, ad, tamKalite, ornek }
 */
/** Telegram Raporları sayfası için: son gönderilen duyurunun zamanı */
async function sonGonderim(pool, u) {
    try {
        const r = await pool.query('SELECT veri FROM public.asistan_ayar WHERE username = $1 AND anahtar = $2', [u, ANAHTAR]);
        const v = r.rows[0] && r.rows[0].veri;
        const z = Object.values((v && v.islenen) || {}).reduce((m, x) => (x && x.g === 1 && x.z > m ? x.z : m), 0);
        return z ? { gonderildi: new Date(z).toISOString() } : null;
    } catch (e) { return null; }
}

async function rapor(pool, u, D, secenek = {}) {
    let d = null;
    if (!secenek.ornek) {
        try {
            const r = await pool.query('SELECT veri FROM public.asistan_ayar WHERE username = $1 AND anahtar = $2', [u, ANAHTAR]);
            const v = r.rows[0] && r.rows[0].veri;
            const son = Array.isArray(v && v.son) ? v.son : [];
            d = son.map(duyuruDuzelt).filter(Boolean)[0] || null;
        } catch (e) { d = null; }
    }
    const ornek = !d;
    if (!d) d = await ornekDuyuru();
    // Önizlemede kapsam ne olursa olsun kart görünsün: örnekte stoklu ürün var
    const r = await hazirla(d, D, { onizleme: secenek.onizleme });
    return { kartlar: r.kartlar || [], baslik: r.baslik || '', ad: r.ad || 'duyuru', tamKalite: D.tamKalite, ornek };
}

module.exports = { kur, rapor, hazirla, siniflandir, duyuruDuzelt, sonGonderim };
