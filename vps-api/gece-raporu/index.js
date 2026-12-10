/**
 * Zamanlı Telegram raporları: gece raporu, satıştan kaldırma, itirazlar
 * ============================================================================
 *
 * AYAR (vps-api/telegram-ayar.js, Telegram Raporları sayfası /telegram/)
 *   Her rapor kendi saatlerinde (gün içinde en çok 4) ve kendi seçenekleriyle.
 *
 * RAPORLAR (pencere: aynı raporun bir önceki gönderiminden bu yana, en çok 24 saat)
 *   Gece raporu      Özet kartı ve sayımlar (farklı ya da bütün ürünler,
 *                    başlama/bitiş saati, günlük sayımın paneldeki durumu)
 *   Satıştan kaldırma  Reddedilen/iptal, onay bekleyen, tamamlanan; hasar
 *                    fotoğrafı grup başına (yatay kart, yatay.js)
 *   İtirazlar        Bekleyenler ve pencerede sonuçlananlar; siparişin
 *                    içeriği, kurye ve toplayıcı (yatay kart)
 *   Sayım farkı      Yeni sayımlarda sıfırlanan, eksik, fazla çıkan ürünler
 *                    (yatay kart). siklik gün başına bir kez kontrol; daha
 *                    önce raporlanan görev gelmez (vps-api/sayim-fark.js)
 * Telegram'da albüm (sendMediaGroup); tek kart varsa sendPhoto; istenirse
 * tam kalite dosya. İçerik yoksa o rapor gitmez.
 *
 * VERİ TAZELİĞİ (Asistan)
 *   Satıştan kaldırma 10 dakikada bir, itirazlar 2 saatte bir ve itiraz
 *   raporundan önce (siparişin özeti de o sırada okunur), sayım sonuçları ve
 *   günlük sayım durumu gece raporundan 30 dk önce.
 *
 * ZAMANLAYICI
 *   Dakikada bir bakar; seçili saatten sonraki 30 dakika içinde o saatin
 *   raporu gitmemiş hesaplara gönderir (gece.gonderim: username, gun,
 *   dakika + kayma). Dakika kolonu yoksa eskisi gibi tek rapor, 01:00.
 *
 * UÇLAR
 *   GET  /api/gece-raporu/ayar        Asistan: { acik, bekleyen, foto, saatler, itirazSaatler, hesap, son }
 *   POST /api/gece-raporu/ayar        Eski Asistan penceresi: { acik?, bekleyen?, foto? }
 *   POST /api/gece-raporu/simdi       Eski Asistan penceresi: şimdi gönder (2 dk arayla, günde 10)
 *   POST /api/gece-raporu/gunluk-durum  Asistan: günlük sayımın paneldeki durumu
 *   GET  /api/telegram-ayar           Sayfa: ayar, hesaplar, sebepler, son gönderimler
 *   POST /api/telegram-ayar           Sayfa: kısmi güncelleme
 *   POST /api/telegram-ayar/onizleme  Sayfa: { rapor: gece|anlik|kaldirma|itiraz|sayim } kartların aynısı
 *   POST /api/telegram-ayar/test      Sayfa: kendine deneme gönderimi
 *   POST /api/sayim-gecmisi/yaz       Asistan'ın okuduğu sayım sonuçları
 * ============================================================================
 */
'use strict';

const telegram = require('../sayim-raporu/telegram');
const gorsel = require('../sayim-raporu/gorsel');
const kart = require('./kart');

const { S3, hasarFotosu, albumGonder, belgeGonder, kucult } = require('./paylas');
const yatay = require('./yatay');
const performansKart = require('../performans/kart');
const { siparisDuzelt } = require('../itiraz/siparis');
const { hakOku } = require('../itiraz/hak');
const siparisOku = (v) => siparisDuzelt(v);

/**
 * Aynı siparişin kayıtları art arda: grup, içindeki ilk kaydın yerine gelir
 * (liste zaten son tarihe ya da sonuç zamanına göre sıralı). Grubu olan
 * kayda ayniSiparis = gruptaki kayıt sayısı yazılır (kartta çip).
 */
function sipariseGore(liste) {
    const gruplar = new Map();
    liste.forEach((k, i) => {
        const anahtar = k.siparisId || 'tek:' + i;
        if (!gruplar.has(anahtar)) gruplar.set(anahtar, []);
        gruplar.get(anahtar).push(k);
    });
    const sonuc = [];
    for (const g of gruplar.values()) {
        g.forEach((k) => { k.ayniSiparis = g.length; });
        sonuc.push(...g);
    }
    return sonuc;
}

const HAKLAR = ['satistanKaldirma', 'itirazYazici', 'stokSayimi', 'jetBarkodAsistan'];
const BEKLEYEN = new Set([100, 150, 200, 300]);
const RED_OLAY = new Set([160, 700]);
const TAMAM_OLAY = new Set([210, 350, 500, 600]);
const ta = require('../telegram-ayar');
const kaldirmaModul = require('../kaldirma');

/* Jet Barkod'un kendi ürün kataloğu (herkese açık): ürün kimliği ve adıyla görsel */
const { katalogAl, sadeAd } = require('../katalog');
const sayimFark = require('../sayim-fark');
const duyuru = require('../duyuru');

const GUN_MS = 24 * 3600 * 1000;
/* gece.gonderim.dakika kayması (performans: 10000 / 12000) */
const KAYMA = { kaldirma: 14000, itiraz: 16000, sayim: 18000 };
// İtiraz listesi: Asistan raporun 8 dk öncesinden 12 dk sonrasına kadar 5 dk'da bir okur.
// Rapor en çok 5 dk'lık okumayla gider; yoksa 12 dk beklenir. 45 dk'dan eski okumada
// bekleyenler gösterilmez (personel o arada yazmış olabilir).
const ITIRAZ_TAZE_MS = 5 * 60000;
const ITIRAZ_BEKLE_DK = 12;
const ITIRAZ_BAYAT_MS = 45 * 60000;
const RAPOR_TURU = new Set(['gece', 'anlik', 'kaldirma', 'itiraz', 'sayim', 'duyuru']);
/* Bir rapordaki en çok kart: Telegram'a 10'arlı albümlerle gider (paylas.albumGonder) */
const AZAMI_KART = 40;

/**
 * Sayfadan gelen tarih aralığı (İstanbul günleri, en çok 62 gün):
 * { bas: 'YYYY-MM-DD', son: 'YYYY-MM-DD' } → { basGun, sonGun, bas: Date, son: Date } | null
 */
function aralikOku(v) {
    const g = (x) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
    if (!v || typeof v !== 'object') return null;
    const basGun = g(v.bas);
    const sonGun = g(v.son) || basGun;
    if (!basGun || !sonGun || sonGun < basGun) return null;
    const bas = new Date(basGun + 'T00:00:00.000+03:00');
    const son = new Date(Math.min(Date.parse(sonGun + 'T23:59:59.999+03:00'), Date.now()));
    if (!(bas < son) || son - bas > 63 * GUN_MS) return null;
    return { basGun, sonGun, bas, son };
}
const KIMLIK = /^[0-9a-f]{24}$/;

function hakAcik(pf) {
    if (!pf || typeof pf !== 'object') return false;
    return HAKLAR.some((h) => {
        const f = pf[h];
        return f === true || (f && typeof f === 'object' && f.enabled === true);
    });
}

function istanbul(t = Date.now()) {
    const p = {};
    new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(t)).forEach((x) => { p[x.type] = x.value; });
    return { gun: `${p.year}-${p.month}-${p.day}`, saat: Number(p.hour), dakika: Number(p.minute) };
}

function semaYok(e) {
    const yok = !!(e && (e.code === '3F000' || e.code === '42P01' || e.code === '42703'));
    // Kurulum eksikliği beklenen bir durum ama sorgu hatası da aynı kodu verebiliyor: günlüğe yaz
    if (yok) console.warn('gece-raporu sorgu atlandı:', e.code, String(e.message || '').slice(0, 160));
    return yok;
}

function kur(app, { pool, verifyToken, bearerOf }) {
    const sayac = new Map();

    function pencere(anahtar, sinir, ms) {
        const simdi = Date.now();
        const liste = (sayac.get(anahtar) || []).filter((t) => simdi - t < ms);
        if (liste.length >= sinir) { sayac.set(anahtar, liste); return false; }
        liste.push(simdi);
        sayac.set(anahtar, liste);
        if (sayac.size > 20000) sayac.clear();
        return true;
    }

    async function uye(req, res, next) {
        const c = verifyToken(bearerOf(req));
        if (!c || !c.username || (c.role !== 'web_user' && c.role !== 'web_admin')) {
            return res.status(401).json({ ok: false, error: 'unauthorized' });
        }
        if (!pencere('istek:' + c.username, 30, 60000)) return res.status(429).json({ ok: false, error: 'cok_istek' });
        try {
            const r = await pool.query(
                'SELECT is_active, is_admin, trial_end, premium_features FROM users WHERE username = $1 LIMIT 1',
                [c.username]
            );
            const u = r.rows[0];
            if (!u || !u.is_active || (u.trial_end && new Date() > new Date(u.trial_end))) {
                return res.status(403).json({ ok: false, error: 'hesap_kapali' });
            }
            if (!u.is_admin && !hakAcik(u.premium_features)) return res.status(403).json({ ok: false, error: 'hak_yok' });
        } catch (e) {
            console.error('gece-raporu uye:', e.message);
            return res.status(500).json({ ok: false, error: 'server_error' });
        }
        req.auth = c;
        next();
    }

    async function alicilar(username) {
        try {
            const r = await pool.query(
                `SELECT id, chat_id, tg_ad, tg_kullanici_adi FROM rapor.telegram_baglantilari WHERE username = $1 AND durum = 'aktif' ORDER BY baglandi_at`,
                [username]
            );
            return r.rows;
        } catch (e) { return []; }
    }

    /** Hesabın bütün Telegram ayarı (telegram-ayar.js); kurulum yoksa eski kolonlardan */
    async function ayarOku(u) {
        return (await ta.ayarOku(pool, u)).ayar;
    }

    // -----------------------------------------------------------------
    // Veri
    // -----------------------------------------------------------------

    /**
     * Satıştan kaldırma grupları. gk: ayar.kaldirmaRapor
     *   red      pencerede reddedilen (160) ya da iptal edilen (700)
     *   bekleyen şu an onay bekleyenler
     *   tamam    pencerede tamamlanan (210, 350, 500, 600)
     * Fotoğraf yalnız fotoğrafı seçili grupta taşınır.
     */
    /** aralikli: sayfada tarih aralığı seçildi; onay bekleyenler de o aralıkta oluşturulanlar */
    async function kaldirmaVerisi(u, bas, son, gk, aralikli) {
        const bos = { red: [], bekleyen: [], tamam: [] };
        if (!gk.red.goster && !gk.bekleyen.goster && !gk.tamam.goster) return bos;
        let r;
        try {
            r = await pool.query(
                `SELECT kayit_id, olusturma, durum, sebep, adet, veri FROM kaldirma.kayitlar
                  WHERE username = $1 AND olusturma > $2::timestamptz - interval '30 days'
                  ORDER BY olusturma`,
                [u, bas]
            );
        } catch (e) { if (semaYok(e)) return bos; throw e; }
        const tum = r.rows;
        const sebepUygun = (k) => !gk.sebepler || gk.sebepler.includes(k.sebep || 'Sebep yok');
        const fotoAl = (k, acik) => (acik && Array.isArray(k.veri && k.veri.fotolar) ? k.veri.fotolar.filter((x) => S3.test(x)).slice(0, 3) : []);
        const urunOf = (k) => ({ id: k.veri.urun && k.veri.urun.id, ad: k.veri.urun && k.veri.urun.ad, gorsel: k.veri.urun && k.veri.urun.gorsel });
        const pencereOlayi = (k, kumeler) => (Array.isArray(k.veri && k.veri.gecmis) ? k.veri.gecmis : [])
            .filter((g) => g && kumeler.has(g.durum) && g.zaman && Date.parse(g.zaman) > bas.getTime() && Date.parse(g.zaman) <= son.getTime()).pop();
        const sonuc = { red: [], bekleyen: [], tamam: [] };
        for (const k of tum) {
            if (!k.veri || !sebepUygun(k)) continue;
            const ortak = { id: k.kayit_id, urun: urunOf(k), adet: Number(k.adet) || 0, sebep: k.sebep || '', altNeden: k.veri.altNeden || '', durum: k.durum };
            const aralikta = !aralikli || (Date.parse(k.olusturma) >= bas.getTime() && Date.parse(k.olusturma) <= son.getTime());
            if (gk.bekleyen.goster && BEKLEYEN.has(k.durum) && aralikta) {
                sonuc.bekleyen.push({ ...ortak, bekliyor: true, zaman: k.olusturma, fotoAdres: fotoAl(k, gk.bekleyen.foto) });
            }
            if (gk.red.goster) {
                const olay = pencereOlayi(k, RED_OLAY);
                if (olay) {
                    const pid = k.veri.urun && (k.veri.urun.id || k.veri.urun.ad);
                    const t = Date.parse(k.olusturma);
                    // İptalden sonra aynı ürün yeniden girildiyse (depo kendisi düzeltti)
                    const yeniden = k.durum === 700 && tum.some((x) => x !== k && x.durum !== 700 &&
                        ((x.veri && x.veri.urun && (x.veri.urun.id || x.veri.urun.ad)) === pid) &&
                        Date.parse(x.olusturma) > t && Date.parse(x.olusturma) - t < 7 * GUN_MS);
                    if (!(yeniden && gk.yenidenGizle)) {
                        sonuc.red.push({ ...ortak, red: k.veri.red || null, yeniden, zaman: olay.zaman, fotoAdres: fotoAl(k, gk.red.foto) });
                    }
                }
            }
            if (gk.tamam.goster) {
                const olay = pencereOlayi(k, TAMAM_OLAY);
                if (olay && TAMAM_OLAY.has(k.durum)) sonuc.tamam.push({ ...ortak, tamam: true, zaman: olay.zaman, fotoAdres: fotoAl(k, gk.tamam.foto) });
            }
        }
        // Önce gerçek redler, sonra yeniden girilenler; her grupta en yeni üstte
        sonuc.red.sort((a, b) => (a.yeniden - b.yeniden) || (Date.parse(b.zaman) - Date.parse(a.zaman)));
        sonuc.bekleyen.sort((a, b) => Date.parse(b.zaman) - Date.parse(a.zaman));
        sonuc.tamam.sort((a, b) => Date.parse(b.zaman) - Date.parse(a.zaman));
        // Grup sınırı (0: hepsi) zamanlı rapor için; sayfada tarih aralığı seçildiyse aralığın tamamı
        const sinir = aralikli || !gk.sinir ? 400 : gk.sinir;
        Object.keys(sonuc).forEach((g) => { sonuc[g] = sonuc[g].slice(0, sinir); });
        return sonuc;
    }

    /**
     * Listenin son okunduğu an: kayıtların son görülmesi ya da hak okuması (liste boşken
     * yalnız hak gelir). { okuma: ms | null, hak: { hak, z, artis } | null }
     */
    async function itirazOkuma(u) {
        const [r, hak] = await Promise.all([
            pool.query('SELECT max(son_gorulme) AS t FROM itiraz.kayitlar WHERE username = $1', [u]).catch(() => ({ rows: [] })),
            hakOku(pool, u),
        ]);
        const t = r.rows[0] && r.rows[0].t ? new Date(r.rows[0].t).getTime() : 0;
        const h = hak && hak.z ? Date.parse(hak.z) || 0 : 0;
        return { okuma: Math.max(t, h) || null, hak };
    }

    /**
     * gi: ayar.itirazRapor. Sipariş özeti (itiraz_rapor.sql) yoksa null gelir.
     * Bekleyen: son okumada hâlâ itirazsız (100) görülen kayıtlar. Okuma 45 dk'dan
     * eskiyse bekleyen gösterilmez, bayat okumanın zamanını taşır.
     */
    async function itirazVerisi(u, bas, son, gi) {
        const { okuma, hak } = await itirazOkuma(u);
        const bayat = !okuma || Date.now() - okuma > ITIRAZ_BAYAT_MS;
        const hakTaze = hak && !bayat && Date.parse(hak.z) > Date.now() - ITIRAZ_BAYAT_MS;
        const bos = { bekleyen: [], sonuc: [], okuma, bayat: bayat && okuma ? okuma : null, hak: hakTaze ? hak.hak : null, hakArtis: hak ? hak.artis : [] };
        let b = { rows: [] };
        if (gi.bekleyen !== 'yok' && !bayat) {
            try {
                b = await pool.query(
                    `SELECT k.kayit_id, k.urun, k.sikayet, k.musteri_notu, k.son_tarih, (k.secilen_metin IS NOT NULL) AS taslak,
                            to_jsonb(k)->>'urun_id' AS urun_id, to_jsonb(k)->'siparis' AS siparis, to_jsonb(k)->>'siparis_id' AS siparis_id
                       FROM itiraz.kayitlar k
                      WHERE k.username = $1 AND k.durum = 100 AND k.son_tarih > now()
                        AND k.son_gorulme >= $3::timestamptz
                        AND ($2::boolean OR k.son_tarih < now() + interval '24 hours')
                      ORDER BY son_tarih LIMIT 30`,
                    [u, gi.bekleyen === 'hepsi', new Date(okuma - 10 * 60000).toISOString()]
                );
            } catch (e) { if (semaYok(e)) return bos; throw e; }
        }
        let s = { rows: [] };
        if (gi.sonuc) {
            try {
                s = await pool.query(
                    `SELECT k.kayit_id, k.urun, k.sikayet, k.durum, k.itiraz_metni, to_jsonb(k)->>'urun_id' AS urun_id,
                            k.durum_degisti_at AS zaman, to_jsonb(k)->'siparis' AS siparis, to_jsonb(k)->>'siparis_id' AS siparis_id
                       FROM itiraz.kayitlar k
                      WHERE k.username = $1 AND k.durum IN (300, 400) AND k.durum_degisti_at > $2 AND k.durum_degisti_at <= $3
                      ORDER BY durum_degisti_at DESC LIMIT 30`,
                    [u, bas, son]
                );
            } catch (e) { if (!semaYok(e)) throw e; }
        }
        return {
            ...bos,
            bekleyen: sipariseGore(b.rows.map((x) => ({ id: x.kayit_id, siparisId: x.siparis_id || '', urun: x.urun, urunId: x.urun_id, sikayet: x.sikayet, musteriNotu: x.musteri_notu, sonTarih: x.son_tarih, taslak: x.taslak, siparis: siparisOku(x.siparis) }))),
            sonuc: sipariseGore(s.rows.map((x) => ({ id: x.kayit_id, siparisId: x.siparis_id || '', urun: x.urun, urunId: x.urun_id, sikayet: x.sikayet, durum: x.durum, itirazMetni: x.itiraz_metni, zaman: x.zaman, siparis: siparisOku(x.siparis) }))),
        };
    }

    /**
     * Pencerede tamamlanan sayımlar. gs: ayar.gece.sayim
     * Grup: { ad, otomatik, urun, bas, bit, farklar, satirlar, panel: {toplam, tamam, bitti} | null }
     */
    async function sayimVerisi(u, bas, son, gs) {
        if (!gs.gunluk && !gs.diger) return [];
        let r;
        try {
            r = await pool.query(
                `SELECT sayim_id, otomatik, sayim_at, tamamlandi_at, urun_adi, sistem, fiziksel
                   FROM public.sayim_gecmisi
                  WHERE username = $1 AND COALESCE(tamamlandi_at, sayim_at) > $2 AND COALESCE(tamamlandi_at, sayim_at) <= $3
                  ORDER BY sayim_at, urun_adi`,
                [u, bas, son]
            );
        } catch (e) { if (semaYok(e)) return []; throw e; }
        const gruplar = new Map();
        for (const x of r.rows) {
            if (x.otomatik ? !gs.gunluk : !gs.diger) continue;
            let g = gruplar.get(x.sayim_id);
            if (!g) {
                const saat = new Date(x.sayim_at).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
                g = { ad: (x.otomatik ? 'Günlük Sayım · ' : 'Sayım · ') + saat, otomatik: !!x.otomatik, urun: 0, farklar: [], satirlar: [], at: x.sayim_at, bas: x.sayim_at, bit: null, panel: null };
                gruplar.set(x.sayim_id, g);
            }
            g.urun++;
            if (x.tamamlandi_at && (!g.bit || Date.parse(x.tamamlandi_at) > Date.parse(g.bit))) g.bit = x.tamamlandi_at;
            const fark = Math.round((Number(x.fiziksel) - Number(x.sistem)) * 1000) / 1000;
            const satir = { ad: x.urun_adi, sistem: Number(x.sistem), fiziksel: Number(x.fiziksel), fark };
            g.satirlar.push(satir);
            if (fark && Math.abs(fark) >= Math.max(gs.esik, 0.001)) g.farklar.push(satir);
        }
        let liste = [...gruplar.values()];
        // Günlük sayımın depo panelindeki durumu (Asistan rapordan önce yazar)
        const otoGunler = [...new Set(liste.filter((g) => g.otomatik).map((g) => istanbul(Date.parse(g.at)).gun))];
        if (otoGunler.length) {
            try {
                const d = await pool.query('SELECT gun::text AS gun, toplam, tamam, bitti FROM gece.gunluk_durum WHERE username = $1 AND gun = ANY($2::date[])', [u, otoGunler]);
                const m = new Map(d.rows.map((x) => [x.gun, x]));
                liste.forEach((g) => { if (g.otomatik) g.panel = m.get(istanbul(Date.parse(g.at)).gun) || null; });
            } catch (e) { if (!semaYok(e)) throw e; }
        }
        if (!gs.farksiz) liste = liste.filter((g) => g.farklar.length);
        // Günlük sayım önce; farklar büyükten küçüğe
        return liste
            .map((g) => ({
                ...g,
                farklar: g.farklar.sort((a, b) => Math.abs(b.fark) - Math.abs(a.fark)),
                satirlar: g.satirlar.sort((a, b) => (Math.abs(b.fark) - Math.abs(a.fark)) || String(a.ad).localeCompare(String(b.ad), 'tr')),
            }))
            .sort((a, b) => (b.otomatik - a.otomatik) || (Date.parse(a.at) - Date.parse(b.at)));
    }

    const kucukSaat = (dk) => ta.saatYazi(dk);
    const bosKaldirma = () => ({ red: [], bekleyen: [], tamam: [] });
    const bosItiraz = () => ({ bekleyen: [], sonuc: [] });
    const pencereMetni = (bas, son) => 'Son ' + Math.max(1, Math.round((son.getTime() - bas.getTime()) / 3600000)) + ' saat';
    const uzunGun = (t) => new Date(t).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', year: 'numeric' });
    const kisaGun = (t) => new Date(t).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long' });
    const saatDk = (t) => new Date(t).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });

    /**
     * Satıştan kaldırma kartları (yatay). o: { u, onizleme, ornek, gorseller, tarih, alt, fotoBekleMs }
     * Dönüş: { kartlar, fotoTazeleniyor } (linki hâlâ süresi geçmiş kayıt sayısı)
     */
    async function kaldirmaCiz(kd, K, o) {
        const hepsi = kd.red.concat(kd.bekleyen, kd.tamam);
        let gorseller = o.gorseller;
        if (!gorseller) {
            const urunler = [];
            const gorulen = new Set();
            hepsi.forEach((k) => {
                const id = k.urun && k.urun.id;
                if (id && KIMLIK.test(id) && /^https:\/\//.test(k.urun.gorsel || '') && !gorulen.has(id)) { gorulen.add(id); urunler.push({ id, gorsel: k.urun.gorsel }); }
            });
            gorseller = urunler.length ? await gorsel.topluGetir(urunler.slice(0, 60), o.onizleme ? 12000 : 25000) : new Map();
        }
        // Hasar fotoğrafları: yalnız fotoğrafı seçili gruplarda, bellekte. Panelin
        // linkleri ~15 dk geçerli; süresi geçenler depo panelindeki Asistan'a
        // tazeletilir (kaldirma.fotolariTazele), o kadar beklenir.
        let fotoTazeleniyor = 0;
        if (!o.ornek) {
            fotoTazeleniyor = await kaldirmaModul.fotolariTazele(pool, o.u, hepsi, o.fotoBekleMs || 0);
            // Elle gönderimde istek 60 sn'yi geçmesin (bekleme 35 + indirme 15)
            const bitis = Date.now() + (o.onizleme ? 20000 : (o.fotoBekleMs || 0) >= 100000 ? 40000 : 15000);
            const azami = 240;
            let sayi = 0;
            // Her kayıttan önce bir fotoğraf (hepsi görünsün), kalan bütçeyle ikinci ve üçüncüler
            for (const k of hepsi) k.fotolar = [];
            for (let sira = 0; sira < 3; sira++) {
                const is = hepsi.filter((k) => (k.fotoAdres || [])[sira]);
                await Promise.all([0, 1, 2, 3, 4, 5].map(async (j) => {
                    for (let i = j; i < is.length; i += 6) {
                        if (sayi >= azami || Date.now() > bitis) return;
                        is[i].fotoDenendi = true;
                        const f = await hasarFotosu(is[i].fotoAdres[sira]);
                        if (f) { is[i].fotolar[sira] = f; sayi++; }
                    }
                }));
            }
            hepsi.forEach((k) => {
                k.fotolar = k.fotolar.filter(Boolean);
                // Fotoğrafı olup gelmeyen kayıt: kartta yeri ve sebebi görünür
                if ((k.fotoAdres || []).length && !k.fotolar.length) {
                    const taze = k.fotoAdres.every((a) => kaldirmaModul.linkTaze(a, 5000));
                    k.fotoNot = !k.fotoDenendi && taze ? 'Süre yetmedi' : taze ? 'Fotoğraf açılamadı'
                        : o.onizleme && o.fotoBekleMs === 0 ? 'Tazeleniyor' : 'Depo paneli kapalı';
                }
            });
        }
        const kartlar = yatay.kaldirmaKartlari(kd, {
            tarih: o.tarih, alt: o.alt, gorseller,
            gruplar: { red: K.red.goster, bekleyen: K.bekleyen.goster, tamam: K.tamam.goster },
        });
        return { kartlar, fotoTazeleniyor };
    }

    /**
     * Anlık red/iptal kartı: zamanlı raporun "Reddedilen" grubunun aynısı,
     * hasar fotoğraflarıyla. Gerçek bildirim (kaldirma, 2 dk toplanmış redler),
     * önizleme ve deneme gönderimi bu tek işlevden geçer.
     */
    function anlikRedCiz(u, red, o = {}) {
        return kaldirmaCiz({ red, bekleyen: [], tamam: [] }, {
            red: { goster: true }, bekleyen: { goster: false }, tamam: { goster: false },
        }, {
            u, onizleme: o.onizleme, ornek: o.ornek, gorseller: o.gorseller,
            tarih: uzunGun(Date.now()), alt: 'Anlık bildirim', fotoBekleMs: o.fotoBekleMs || 0,
        });
    }
    kaldirmaModul.anlikCiziciKur(anlikRedCiz);

    /** İtiraz kartları (yatay): ürün ve sipariş görselleri katalogdan, kişi fotoğrafları bellekte */
    async function itirazCiz(it, I, o) {
        const kayitlar = it.bekleyen.concat(it.sonuc);
        // Aynı siparişin bir kaydında kişi okunmuşsa ötekine de (kurye kartta boş kalmasın)
        const kisiler = new Map();
        kayitlar.forEach((k) => { if (k.siparisId && k.siparis && k.siparis.kurye && k.siparis.kurye.ad) kisiler.set(k.siparisId, k.siparis); });
        kayitlar.forEach((k) => {
            const d = k.siparisId && kisiler.get(k.siparisId);
            if (!d || d === k.siparis) return;
            if (!k.siparis) k.siparis = d;
            else { if (!(k.siparis.kurye && k.siparis.kurye.ad)) k.siparis.kurye = d.kurye; if (!(k.siparis.toplayici && k.siparis.toplayici.ad)) k.siparis.toplayici = d.toplayici; }
        });
        let gorseller = o.gorseller;
        const kt = await katalogAl();
        const urunler = [];
        const gorulen = new Set();
        const ekle = (id, adres) => {
            if (id && KIMLIK.test(id) && /^https:\/\//.test(adres || '') && !gorulen.has(id)) { gorulen.add(id); urunler.push({ id, gorsel: adres }); }
        };
        kayitlar.forEach((k) => {
            if (!k.gorselId) {
                let id = KIMLIK.test(String(k.urunId || '')) ? k.urunId : '';
                let adres = id ? kt.id.get(id) : '';
                if (!adres) { const x = kt.ad.get(sadeAd(k.urun)); if (x) { id = x.id; adres = x.image; } }
                k.gorselId = id;
                ekle(id, adres);
            }
            if (I.siparis && k.siparis) {
                k.siparis.urunler.forEach((u) => {
                    if (!u.id) { const x = kt.ad.get(sadeAd(u.ad)); if (x) u.id = x.id; }
                    ekle(u.id, u.gorsel || kt.id.get(u.id) || '');
                });
            }
        });
        if (!gorseller) gorseller = urunler.length ? await gorsel.topluGetir(urunler.slice(0, 160), o.onizleme ? 12000 : 25000) : new Map();
        let kisiFoto = o.kisiFoto;
        if (!kisiFoto) {
            const liste = [];
            kayitlar.forEach((k) => {
                const sp = k.siparis;
                if (!sp) return;
                if (I.kurye && sp.kurye && sp.kurye.foto) liste.push({ id: k.id + ':k', foto: sp.kurye.foto });
                if (I.toplayici && sp.toplayici && sp.toplayici.foto) liste.push({ id: k.id + ':t', foto: sp.toplayici.foto });
            });
            kisiFoto = liste.length ? await performansKart.kuryeFotolari(liste, o.onizleme ? 6000 : 10000) : new Map();
        }
        return yatay.itirazKartlari(it.bekleyen, it.sonuc, {
            not: I.not, metin: I.metin, siparis: I.siparis, kurye: I.kurye, toplayici: I.toplayici, sonucAcik: I.sonuc,
            gorseller, kisiFoto, tarih: o.tarih, alt: o.alt, sonucBaslik: o.sonucBaslik, hak: it.hak,
        });
    }

    /**
     * Satıştan kaldırma raporu. secenek: { ayar, bas, dakika, onizleme, ornek }
     * Dönüş: { kartlar, baslik, tamKalite, ad }; içerik yoksa kartlar boş.
     */
    async function kaldirmaRaporu(u, son = new Date(), secenek = {}) {
        const A = secenek.ayar || await ayarOku(u);
        const K = A.kaldirmaRapor;
        // Sayfada seçilen tarih aralığı (önizleme ve Kendime Gönder); yoksa son 24 saat ya da son gönderimden bu yana
        const ar = secenek.aralik || null;
        if (ar) son = ar.son;
        const bas = ar ? ar.bas : secenek.bas || new Date(son.getTime() - GUN_MS);
        const o = secenek.ornek ? await ornekVeri(A) : null;
        const kd = o ? o.kd : await kaldirmaVerisi(u, bas, son, K, !!ar);
        if (!kd.red.length && !kd.bekleyen.length && !kd.tamam.length) return { kartlar: [], baslik: '' };
        const alt = ar ? performansKart.tarihAlti(ar.basGun, ar.sonGun) : pencereMetni(bas, son);
        const tarih = ar ? performansKart.tarihAraligi(ar.basGun, ar.sonGun) : uzunGun(son);
        const { kartlar, fotoTazeleniyor } = await kaldirmaCiz(kd, K, {
            u, onizleme: secenek.onizleme, ornek: !!o, gorseller: o && o.gorseller, tarih, alt,
            fotoBekleMs: secenek.fotoBekleMs != null ? secenek.fotoBekleMs : secenek.onizleme ? 0 : 100000,
        });
        const red = kd.red.filter((k) => !k.yeniden);
        const r = red.filter((k) => k.durum !== 700).length;
        const parca = [];
        if (r) parca.push(r + ' reddedildi');
        if (red.length - r) parca.push((red.length - r) + ' iptal edildi');
        if (kd.bekleyen.length) parca.push(kd.bekleyen.length + ' onay bekliyor');
        if (kd.tamam.length) parca.push(kd.tamam.length + ' tamamlandı');
        return {
            kartlar: kartlar.slice(0, AZAMI_KART),
            baslik: ['🗑️ Satıştan Kaldırma · ' + (ar ? tarih : kisaGun(son) + ' · ' + alt.toLocaleLowerCase('tr')), parca.join(' · ')].filter(Boolean).join('\n'),
            tamKalite: K.tamKalite, ad: 'satistan-kaldirma-' + (ar ? ar.basGun + (ar.sonGun !== ar.basGun ? '_' + ar.sonGun : '') : istanbul(son.getTime()).gun), fotoTazeleniyor,
        };
    }

    /**
     * Sayım farkı raporu: sıfırlanan, eksik ve fazla çıkan ürünler.
     * Zamanlı rapor ve aralıksız önizleme henüz raporlanmamış görevleri alır
     * (son siklik + 3 gün); aralık seçiliyse o günlerin bütün farkları.
     * Dönüş ayrıca gorevler: gönderim sonrası işaretlenecek görevler.
     */
    async function sayimFarkRaporu(u, son = new Date(), secenek = {}) {
        const A = secenek.ayar || await ayarOku(u);
        const F = A.sayimFark;
        const ar = secenek.aralik || null;
        if (ar) son = ar.son;
        const bas = ar ? ar.bas : secenek.bas || new Date(son.getTime() - F.siklik * GUN_MS);
        const v = secenek.ornek ? await sayimOrnek()
            : await sayimFark.raporVerisi(pool, u, { bas, son, tur: F.tur, yeni: !ar, geriGun: F.siklik + 3 });
        const gorevler = v.yeniMod ? v.gorevler : [];
        const tum = v.olaylar;
        const uygun = tum.filter((k) => k.durum === 'sifir' ||
            ((F.icerik === 'hepsi' || (F.icerik === 'eksik' && k.durum === 'eksik')) && Math.abs(k.fark) >= Math.max(F.esik, 0.001)));
        if (!uygun.length) return { kartlar: [], baslik: '', gorevler };
        const ozet = {
            sifir: tum.filter((k) => k.durum === 'sifir').length,
            eksik: tum.filter((k) => k.durum === 'eksik').length,
            fazla: tum.filter((k) => k.durum === 'fazla').length,
            net: Math.round(tum.reduce((t, k) => t + k.fark, 0) * 1000) / 1000,
            urun: v.urun, sayim: v.sayim,
        };
        const kt = await katalogAl();
        let gorseller = v.gorseller;
        if (!gorseller) {
            const iste = [];
            const gorulen = new Set();
            uygun.forEach((k) => {
                const adres = kt.id.get(k.p);
                if (adres && !gorulen.has(k.p)) { gorulen.add(k.p); iste.push({ id: k.p, gorsel: adres }); }
            });
            gorseller = iste.length ? await gorsel.topluGetir(iste.slice(0, 160), secenek.onizleme ? 12000 : 25000) : new Map();
        }
        const alt = ar ? performansKart.tarihAlti(ar.basGun, ar.sonGun) : v.yeniMod ? 'Son rapordan bu yana' : pencereMetni(bas, son);
        const tarih = ar ? performansKart.tarihAraligi(ar.basGun, ar.sonGun) : uzunGun(son);
        const kartlar = yatay.sayimFarkKartlari(uygun, {
            ozet, gorseller, bilgi: kt.bilgi || new Map(), barkod: F.barkod, kategori: F.kategori,
            sinir: ar ? 0 : F.sinir, tarih, alt,
        });
        const parca = [];
        if (ozet.sifir) parca.push(ozet.sifir + ' ürün sıfırlandı');
        if (ozet.eksik) parca.push(ozet.eksik + ' eksik');
        if (ozet.fazla) parca.push(ozet.fazla + ' fazla');
        return {
            kartlar: kartlar.slice(0, AZAMI_KART),
            baslik: ['📋 Sayım Farkı · ' + (ar ? tarih : kisaGun(son) + ' · ' + alt.toLocaleLowerCase('tr')), parca.join(' · ')].filter(Boolean).join('\n'),
            tamKalite: F.tamKalite, ad: 'sayim-farki-' + (ar ? ar.basGun + (ar.sonGun !== ar.basGun ? '_' + ar.sonGun : '') : istanbul(son.getTime()).gun),
            gorevler,
        };
    }

    /** Sayım farkı önizlemesi: ürün adı ve görseli katalogdan, adetler uydurma */
    async function sayimOrnek() {
        const kt = await katalogAl();
        const UYGUNSUZ = /prezervatif|kondom|okey|durex|ped\b|tampon|sigara|tütün|bira|şarap|rakı|votka|viski|cin\b|likör|jel/i;
        const adaylar = [];
        for (const x of kt.ad.values()) {
            if (x && KIMLIK.test(x.id) && x.ad && !UYGUNSUZ.test(x.ad)) adaylar.push(x);
            if (adaylar.length >= 400) break;
        }
        const simdi = Date.now();
        const ornek = [[6, 0, true], [3, 0, false], [12, 9, true], [8, 5, true], [4, 2, false], [2, 1, true], [5, 7, true], [10, 11, false]];
        const olaylar = ornek.map(([sis, fiz, o], i) => {
            const x = adaylar.length ? adaylar[(i * 41 + 7) % adaylar.length] : { id: '', ad: 'Örnek ürün ' + (i + 1) };
            return { p: x.id, ad: x.ad, sis, fiz, fark: fiz - sis, durum: sayimFark.durumu(sis, fiz), o, z: new Date(simdi - (2 + i * 3) * 3600000).toISOString() };
        });
        const iste = olaylar.filter((k) => kt.id.get(k.p)).map((k) => ({ id: k.p, gorsel: kt.id.get(k.p) }));
        const gorseller = iste.length ? await gorsel.topluGetir(iste, 12000) : new Map();
        return { olaylar, urun: 58, sayim: 2, yeniMod: true, gorevler: [], gorseller };
    }

    /** İtiraz raporu: bekleyenler ve pencerede sonuçlananlar, siparişleriyle */
    async function itirazRaporu(u, son = new Date(), secenek = {}) {
        const A = secenek.ayar || await ayarOku(u);
        const I = A.itirazRapor;
        const bas = secenek.bas || new Date(son.getTime() - GUN_MS);
        const o = secenek.ornek ? await ornekVeri(A) : null;
        const it = o ? o.itiraz : await itirazVerisi(u, bas, son, I);
        if (!it.bekleyen.length && !it.sonuc.length) {
            // Önizleme boş kalınca sebebi söyler: liste okunmadı mı, gerçekten bekleyen yok mu
            const bilgi = [
                it.bayat ? 'İtiraz listesi en son ' + kisaGun(it.bayat) + ' ' + saatDk(it.bayat) + ' okundu; bekleyenler gösterilmiyor. Franchise paneli açık bir bilgisayar gerekli.'
                    : it.okuma ? 'Yazılmamış itiraz ya da son 24 saatte sonuçlanan kayıt yok (liste ' + saatDk(it.okuma) + ' okundu); rapor bu saatte gitmez.' : '',
                it.hak != null ? 'Kalan itiraz hakkı: ' + it.hak + '.' : '',
            ].filter(Boolean).join(' ');
            return { kartlar: [], baslik: '', bilgi };
        }
        const alt = pencereMetni(bas, son);
        const kartlar = await itirazCiz(it, I, {
            onizleme: secenek.onizleme, gorseller: o && o.gorseller, kisiFoto: o ? new Map() : null,
            tarih: uzunGun(son), alt: it.okuma && !it.bayat ? alt + ' · Liste ' + saatDk(it.okuma) : alt,
            sonucBaslik: alt.toLocaleUpperCase('tr') + 'TE SONUÇLANAN',
        });
        const acil = it.bekleyen.filter((k) => Date.parse(k.sonTarih) - Date.now() < 12 * 3600000).length;
        const kabul = it.sonuc.filter((k) => k.durum === 300).length;
        const satir = ['⚖️ İtirazlar · ' + kisaGun(son) + ' · ' + alt.toLocaleLowerCase('tr')];
        if (it.hak === 0) {
            const yenilenme = it.hakArtis && it.hakArtis[0] ? ' Son yenilenme: ' + kisaGun(it.hakArtis[0].z) + ' ' + saatDk(it.hakArtis[0].z) + '.' : '';
            satir.push('Kalan itiraz hakkı 0: yeni kayda itiraz yazılamaz.' + yenilenme);
        } else if (it.hak != null) satir.push('Kalan itiraz hakkı: ' + it.hak);
        if (it.bekleyen.length) satir.push(it.bekleyen.length + ' kayıt itiraz bekliyor' + (acil ? ' (' + acil + ' kaydın süresi 12 saatten az)' : ''));
        if (it.sonuc.length) satir.push(it.sonuc.length + ' itiraz sonuçlandı: ' + kabul + ' kabul, ' + (it.sonuc.length - kabul) + ' red');
        if (it.bayat) satir.push('İtiraz listesi en son ' + kisaGun(it.bayat) + ' ' + saatDk(it.bayat) + ' okundu; bekleyenler gösterilmedi. Franchise paneli açık bir bilgisayar gerekli.');
        return {
            kartlar: kartlar.slice(0, AZAMI_KART), baslik: satir.join('\n'),
            tamKalite: I.tamKalite, ad: 'itirazlar-' + istanbul(son.getTime()).gun,
        };
    }

    /**
     * Gece raporu: özet ve sayımlar. Satıştan kaldırma ve itirazlar kendi
     * raporlarında; özet kartı yine onların sayılarını gösterir.
     * secenek: { ayar, bas, dakika (rapor saati), onizleme, ornek,
     *            birlesik: kaldırma ve itiraz kartları da (eski kurulum, tek rapor) }
     */
    async function raporHazirla(u, son = new Date(), secenek = {}) {
        const A = secenek.ayar || await ayarOku(u);
        const G = A.gece;
        const bas = secenek.bas || new Date(son.getTime() - GUN_MS);
        const ozetGerek = G.bolumler.ozet || secenek.birlesik;
        const veri = secenek.ornek ? await ornekVeri(A) : await (async () => {
            const [kd, itiraz, sayim] = await Promise.all([
                ozetGerek ? kaldirmaVerisi(u, bas, son, A.kaldirmaRapor) : bosKaldirma(),
                ozetGerek ? itirazVerisi(u, bas, son, A.itirazRapor) : bosItiraz(),
                G.bolumler.sayim || G.bolumler.ozet ? sayimVerisi(u, bas, son, G.sayim) : [],
            ]);
            let itirazSon = null;
            try {
                const r = await pool.query('SELECT max(son_gorulme) AS son FROM itiraz.kayitlar WHERE username = $1', [u]);
                itirazSon = r.rows[0] && r.rows[0].son;
            } catch (e) { /* şema yok */ }
            return { kd, itiraz, sayim, itirazSon, gorseller: null };
        })();
        const { kd, itiraz, sayim } = veri;
        const kaldirma = kd.red;
        const gun = istanbul(son.getTime()).gun;
        const saatFark = Math.max(1, Math.round((son.getTime() - bas.getTime()) / 3600000));
        const raporSaati = Number.isInteger(secenek.dakika) ? secenek.dakika : null;
        const gece = raporSaati == null || raporSaati < 6 * 60;
        const ad = gece ? 'Gece Raporu' : 'Rapor · ' + kucukSaat(raporSaati);
        const pencereYazi = 'Son ' + saatFark + ' saat';
        const gercekRed = kaldirma.filter((k) => !k.yeniden).length;
        const farkUrun = sayim.reduce((t, g) => t + g.farklar.length, 0);
        const gunluk = sayim.filter((g) => g.otomatik);

        const kartlar = [];
        if (G.bolumler.ozet) {
            kartlar.push(kart.ozetKarti({
                gun, baslik: ad, gece,
                pencere: { bas: bas.toISOString(), son: son.toISOString() },
                pencereYazi,
                kaldirmaRed: gercekRed,
                itirazBekleyen: itiraz.bekleyen.length,
                itirazKabul: itiraz.sonuc.filter((x) => x.durum === 300).length,
                itirazRed: itiraz.sonuc.filter((x) => x.durum === 400).length,
                itirazSon: veri.itirazSon,
                sayimSayisi: sayim.length,
                sayimUrun: sayim.reduce((t, g) => t + g.urun, 0),
                farkUrun,
                gunluk: gunluk.length ? {
                    urun: gunluk.reduce((t, g) => t + g.urun, 0), fark: gunluk.reduce((t, g) => t + g.farklar.length, 0),
                    panel: gunluk.find((g) => g.panel) ? gunluk.find((g) => g.panel).panel : null,
                } : null,
            }));
        }
        if (secenek.birlesik) {
            const alt = pencereMetni(bas, son);
            if (kd.red.length + kd.bekleyen.length + kd.tamam.length) {
                const kc = await kaldirmaCiz(kd, A.kaldirmaRapor, {
                    u, onizleme: secenek.onizleme, ornek: !!secenek.ornek, gorseller: veri.gorseller, tarih: uzunGun(son), alt,
                    fotoBekleMs: secenek.onizleme ? 0 : 35000,
                });
                kartlar.push(...kc.kartlar);
            }
            if (itiraz.bekleyen.length + itiraz.sonuc.length) {
                kartlar.push(...await itirazCiz(itiraz, A.itirazRapor, {
                    onizleme: secenek.onizleme, gorseller: veri.gorseller, kisiFoto: secenek.ornek ? new Map() : null,
                    tarih: uzunGun(son), alt, sonucBaslik: 'SON ' + saatFark + ' SAATTE SONUÇLANAN',
                }));
            }
        }
        if (G.bolumler.sayim && sayim.length) {
            kartlar.push(...kart.sayimKartlari(sayim, gun, {
                saatler: G.sayim.saatler, liste: G.sayim.liste, altBaslik: pencereYazi + ' · tamamlanan sayımlar', altEtiket: ad,
            }));
        }

        const satir = [];
        satir.push((gece ? '🌙 ' : '📋 ') + ad + ' · ' + kisaGun(son));
        if (G.bolumler.ozet || secenek.birlesik) {
            if (gercekRed) satir.push(gercekRed + ' satıştan kaldırma reddedildi');
            if (kd.bekleyen.length) satir.push(kd.bekleyen.length + ' satıştan kaldırma bekliyor');
            if (kd.tamam.length) satir.push(kd.tamam.length + ' satıştan kaldırma tamamlandı');
            if (itiraz.bekleyen.length) satir.push(itiraz.bekleyen.length + ' kayıt itiraz bekliyor');
            if (itiraz.sonuc.length) satir.push(itiraz.sonuc.length + ' itiraz sonuçlandı');
        }
        if (farkUrun) satir.push(farkUrun + ' üründe sayım farkı');
        if (satir.length === 1) satir.push(gece ? 'Temiz gece.' : 'Her şey yolunda.');
        return { kartlar: kartlar.slice(0, AZAMI_KART), baslik: satir.join('\n') };
    }

    /**
     * Önizleme için kurgusal veri. Ürün adları ve görselleri Jet Barkod'un
     * herkese açık kataloğundan; kayıtlar, kişiler, adetler ve saatler uydurma.
     */
    async function ornekVeri(A) {
        const kt = await katalogAl();
        const adaylar = [];
        // Önizlemede yadırganacak ürünler (kişisel bakım, alkol, tütün) seçilmez
        const UYGUNSUZ = /prezervatif|kondom|okey|durex|ped\b|tampon|sigara|tütün|bira|şarap|rakı|votka|viski|cin\b|likör|jel/i;
        for (const x of kt.ad.values()) {
            if (x && KIMLIK.test(x.id) && x.ad && !UYGUNSUZ.test(x.ad)) adaylar.push({ id: x.id, ad: x.ad, gorsel: x.image });
            if (adaylar.length >= 400) break;
        }
        const sec = (i) => adaylar.length ? adaylar[(i * 37) % adaylar.length] : { id: '', ad: 'Örnek ürün ' + (i + 1), gorsel: '' };
        const urunler = [];
        for (let i = 0; i < 20; i++) { const x = sec(i); urunler.push({ id: x.id, ad: x.ad, gorsel: x.gorsel }); }
        const gorseller = urunler.length ? await gorsel.topluGetir(urunler.filter((x) => x.id && x.gorsel).map((x) => ({ id: x.id, gorsel: x.gorsel })), 12000) : new Map();
        const simdi = Date.now();
        const once = (sa) => new Date(simdi - sa * 3600000).toISOString();
        const foto = (u) => (gorseller.get(u.id) ? [gorseller.get(u.id)] : []);
        const k = A.kaldirmaRapor;
        const sebepUygun = (s) => !k.sebepler || k.sebepler.includes(s);
        const kd = bosKaldirma();
        if (k.red.goster) {
            [[0, 'Ürün Bozuk', 700, false, null], [1, 'Son Kullanma Tarihi Geçti', 160, false, { baslik: 'Fotoğraf yetersiz', aciklama: 'Ürünün bozukluğu fotoğrafta görülmüyor.' }],
                [2, 'Ürün Bozuk', 700, true, null]].forEach(([i, sebep, durum, yeniden, red]) => {
                if (!sebepUygun(sebep) || (yeniden && k.yenidenGizle)) return;
                kd.red.push({ urun: urunler[i], adet: i + 1, sebep, altNeden: '', red, durum, yeniden, zaman: once(3 + i * 4), fotolar: k.red.foto ? foto(urunler[i]) : [] });
            });
        }
        if (k.bekleyen.goster) {
            [[3, 'Merkez Depodan Hasarlı Gelen Ürün'], [4, 'Son Kullanma Tarihi Geçti']].forEach(([i, sebep]) => {
                if (!sebepUygun(sebep)) return;
                kd.bekleyen.push({ urun: urunler[i], adet: 2, sebep, altNeden: '', durum: 200, bekliyor: true, zaman: once(6 + i), fotolar: k.bekleyen.foto ? foto(urunler[i]) : [] });
            });
        }
        if (k.tamam.goster) {
            [[5, 'Ürün Bozuk']].forEach(([i, sebep]) => {
                if (!sebepUygun(sebep)) return;
                kd.tamam.push({ urun: urunler[i], adet: 1, sebep, altNeden: '', durum: 600, tamam: true, zaman: once(9), fotolar: k.tamam.foto ? foto(urunler[i]) : [] });
            });
        }
        const it = A.itirazRapor;
        // Siparişler: hedef ürün içinde, diğerleri katalogdan; kişiler uydurma
        const siparis = (hedef, digerler, kurye, toplayici, dk) => ({
            urunler: [{ ad: urunler[hedef].ad, adet: 1, id: urunler[hedef].id }].concat(digerler.map((i, j) => ({ ad: urunler[i].ad, adet: j % 3 === 0 ? 2 : 1, id: urunler[i].id }))),
            kalem: digerler.length + 1, adet: digerler.length + 1 + Math.ceil(digerler.length / 3), teslimDk: dk, tarih: once(20),
            kurye: { ad: kurye, foto: '' }, toplayici: { ad: toplayici, foto: '' },
        });
        const itiraz = {
            bekleyen: it.bekleyen === 'yok' ? [] : [
                { id: 'ornek1', siparisId: 'o1', ayniSiparis: 2, urun: urunler[6].ad, gorselId: urunler[6].id, sikayet: 'Eksik Ürün', musteriNotu: 'Siparişte bu ürün yoktu.', sonTarih: new Date(simdi + 9 * 3600000).toISOString(), taslak: true, siparis: siparis(6, [7, 10, 11, 12, 13, 14, 15], 'Ali Yılmaz', 'Can Demir', 14) },
                { id: 'ornek2', siparisId: 'o1', ayniSiparis: 2, urun: urunler[7].ad, gorselId: urunler[7].id, sikayet: 'Bayat/Bozuk Ürün', musteriNotu: '', sonTarih: new Date(simdi + 9 * 3600000).toISOString(), taslak: false, siparis: siparis(7, [6, 10, 11, 12, 13, 14, 15], 'Ali Yılmaz', 'Can Demir', 14) },
            ].filter((x) => it.bekleyen === 'hepsi' || Date.parse(x.sonTarih) - simdi < GUN_MS),
            sonuc: it.sonuc ? [
                { id: 'ornek3', urun: urunler[8].ad, gorselId: urunler[8].id, sikayet: 'Eksik Ürün', durum: 300, zaman: once(4), siparis: siparis(8, [12, 15, 18, 1], 'Deniz Koç', 'Can Demir', 16), itirazMetni: 'Ürünler bayi sahibi tarafından eksiksiz kontrol edilerek ve sayılarak hazırlanmıştır. Gereğinin yapılmasını talep ederiz. İyi çalışmalar dileriz.' },
            ] : [],
            okuma: simdi - 2 * 60000, bayat: null, hak: 3, hakArtis: [],
        };
        const s = A.gece.sayim;
        const satirlar = [
            { ad: urunler[9].ad, sistem: 12, fiziksel: 10, fark: -2 }, { ad: urunler[10].ad, sistem: 4, fiziksel: 5, fark: 1 },
            { ad: urunler[11].ad, sistem: 8, fiziksel: 8, fark: 0 }, { ad: urunler[0].ad, sistem: 3, fiziksel: 3, fark: 0 },
        ];
        const farklar = satirlar.filter((x) => x.fark && Math.abs(x.fark) >= Math.max(s.esik, 0.001));
        let sayim = [];
        const saatAd = (iso) => new Date(iso).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
        if (s.gunluk) sayim.push({ ad: 'Günlük Sayım · ' + saatAd(once(14)), otomatik: true, urun: 50, farklar, satirlar, at: once(14), bas: once(14), bit: once(11), panel: { toplam: 50, tamam: 50, bitti: true } });
        if (s.diger) sayim.push({ ad: 'Sayım · ' + saatAd(once(5)), otomatik: false, urun: 3, farklar: [], satirlar: satirlar.slice(2), at: once(5), bas: once(5), bit: once(4.5), panel: null });
        if (!s.farksiz) sayim = sayim.filter((g) => g.farklar.length);
        return { kd, itiraz, sayim, itirazSon: new Date(simdi).toISOString(), gorseller };
    }

    /** Albüm (2-10 kart) ya da tek fotoğraf; istenirse ardından tam kalite dosya */
    async function gonder(u, rapor) {
        if (!rapor.kartlar.length) return { giden: 0, bos: true };
        const hedefler = await alicilar(u);
        if (!hedefler.length) return { giden: 0, hata: 'baglanti_yok' };
        const s = await albumGonder(pool, hedefler, rapor.kartlar, rapor.baslik, rapor.ad || 'gece-raporu');
        if (s.giden && rapor.tamKalite) await belgeGonder(pool, hedefler, rapor.kartlar, rapor.ad || 'rapor').catch(() => null);
        return s;
    }

    // -----------------------------------------------------------------
    // Zamanlayıcı: üç rapor, her biri kendi saatlerinde (30 dk pencere).
    // gece.gonderim'de dakika + kayma: gece 0, kaldırma 14000, itiraz 16000
    // (performans 10000 ve 12000). Rapor penceresi: aynı raporun bir önceki
    // gönderiminden bu yana, en çok 24 saat.
    // -----------------------------------------------------------------

    const RAPORLAR = {
        gece: { kayma: 0, bolum: (A) => A.gece, hazirla: (u, son, s) => raporHazirla(u, son, s) },
        kaldirma: { kayma: KAYMA.kaldirma, bolum: (A) => A.kaldirmaRapor, hazirla: (u, son, s) => kaldirmaRaporu(u, son, s) },
        itiraz: { kayma: KAYMA.itiraz, bolum: (A) => A.itirazRapor, hazirla: (u, son, s) => itirazRaporu(u, son, s) },
        sayim: { kayma: KAYMA.sayim, bolum: (A) => A.sayimFark, hazirla: (u, son, s) => sayimFarkRaporu(u, son, s) },
    };

    let calisiyor = false;
    let dakikaKolonu = true;
    async function geceTuru() {
        if (calisiyor || !telegram.hazirMi()) return;
        const z = istanbul();
        const simdiDk = z.saat * 60 + z.dakika;
        calisiyor = true;
        try {
            let r;
            try {
                r = await pool.query(
                    `SELECT DISTINCT u.username, u.is_admin, u.premium_features, a.acik, a.ayrinti
                       FROM users u
                       JOIN rapor.telegram_baglantilari t ON t.username = u.username AND t.durum = 'aktif'
                       LEFT JOIN gece.ayar a ON a.username = u.username
                      WHERE u.is_active AND (u.trial_end IS NULL OR u.trial_end > now())`
                );
            } catch (e) {
                if (e.code !== '42703') { if (!semaYok(e)) console.error('gece-raporu tur:', e.message); return; }
                // ayrıntı kolonu yok (telegram_ayar.sql çalışmadı): eski davranış, yalnız 01:00
                r = await pool.query(
                    `SELECT DISTINCT u.username, u.is_admin, u.premium_features, a.acik, NULL::jsonb AS ayrinti
                       FROM users u
                       JOIN rapor.telegram_baglantilari t ON t.username = u.username AND t.durum = 'aktif'
                       LEFT JOIN gece.ayar a ON a.username = u.username
                      WHERE u.is_active AND (u.trial_end IS NULL OR u.trial_end > now())`
                ).catch(() => ({ rows: [] }));
            }
            for (const u of r.rows) {
                if (!u.is_admin && !hakAcik(u.premium_features)) continue;
                let A = u.ayrinti ? ta.duzelt(u.ayrinti) : ta.duzelt({});
                if (typeof u.acik === 'boolean') A.gece.acik = u.acik;
                if (!u.ayrinti && u.acik === false) { A.kaldirmaRapor.acik = false; A.itirazRapor.acik = false; }
                for (const [tur, T] of Object.entries(RAPORLAR)) {
                    const B = T.bolum(A);
                    // Dakika kolonu yoksa üç rapor ayrı işaretlenemez: eskisi gibi tek rapor, 01:00
                    if (!dakikaKolonu && tur !== 'gece') continue;
                    if (!B.acik && !(tur === 'gece' && !dakikaKolonu)) continue;
                    const saatler = u.ayrinti ? B.saatler : [60];
                    const dakika = saatler.find((s) => simdiDk >= s && simdiDk < s + 30);
                    if (dakika == null) continue;
                    try {
                        // Sayım farkı "n günde bir": önceki n-1 günde bu rapor kontrol edildiyse bugün sırası değil
                        if (tur === 'sayim' && B.siklik > 1) {
                            const once = await pool.query(
                                `SELECT 1 FROM gece.gonderim WHERE username = $1 AND dakika >= $2 AND dakika < $2 + 1440
                                    AND gun < $3::date AND gun > $3::date - $4::int LIMIT 1`,
                                [u.username, T.kayma, z.gun, B.siklik]
                            );
                            if (once.rows.length) continue;
                        }
                        // İtiraz: Asistan'ın rapor anındaki okumasını bekle (personel o sırada yazıyor olabilir)
                        if (tur === 'itiraz' && simdiDk - dakika < ITIRAZ_BEKLE_DK) {
                            const { okuma } = await itirazOkuma(u.username);
                            if (okuma && Date.now() - okuma > ITIRAZ_TAZE_MS) continue;
                        }
                        // Önce işaretle: sunucu yarıda düşse de aynı rapor ikinci kez gitmesin
                        let isaret;
                        if (dakikaKolonu) {
                            try {
                                isaret = await pool.query(
                                    `INSERT INTO gece.gonderim (username, gun, dakika) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING 1`,
                                    [u.username, z.gun, T.kayma + dakika]
                                );
                            } catch (e) {
                                if (e.code !== '42703') throw e;
                                dakikaKolonu = false;
                                if (tur !== 'gece') continue;
                            }
                        }
                        if (!dakikaKolonu) {
                            if (dakika !== 60 || !A.gece.acik) continue;
                            isaret = await pool.query(
                                `INSERT INTO gece.gonderim (username, gun) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1`,
                                [u.username, z.gun]
                            );
                        }
                        if (!isaret.rows.length) continue;
                        const son = new Date();
                        let bas = new Date(son.getTime() - (tur === 'sayim' ? B.siklik : 1) * GUN_MS);
                        if (dakikaKolonu) {
                            const o = await pool.query(
                                `SELECT max(gonderildi) AS t FROM gece.gonderim
                                  WHERE username = $1 AND dakika >= $4 AND dakika < $4 + 1440
                                    AND NOT (gun = $2 AND dakika = $3) AND kart > 0`,
                                [u.username, z.gun, T.kayma + dakika, T.kayma]
                            );
                            const t = o.rows[0] && o.rows[0].t ? new Date(o.rows[0].t) : null;
                            if (t && t.getTime() > bas.getTime() && t.getTime() < son.getTime() - 10 * 60000) bas = t;
                        }
                        const rapor = await T.hazirla(u.username, son, { ayar: A, bas, dakika, birlesik: !dakikaKolonu });
                        const s = await gonder(u.username, rapor);
                        // Sayım farkı: gönderilen (ya da süzgece takılıp gönderilecek bir şeyi olmayan) görevler bir daha gelmez
                        if (tur === 'sayim' && (s.giden || s.bos) && rapor.gorevler) await sayimFark.raporlandi(pool, u.username, rapor.gorevler);
                        await pool.query(
                            dakikaKolonu ? 'UPDATE gece.gonderim SET kart = $4 WHERE username = $1 AND gun = $2 AND dakika = $3'
                                : 'UPDATE gece.gonderim SET kart = $3 WHERE username = $1 AND gun = $2',
                            dakikaKolonu ? [u.username, z.gun, T.kayma + dakika, s.giden ? rapor.kartlar.length : 0] : [u.username, z.gun, s.giden ? rapor.kartlar.length : 0]
                        );
                    } catch (e) {
                        console.error('gece-raporu ' + tur + ' ' + u.username + ':', e.message);
                    }
                    await new Promise((res) => setTimeout(res, 1500));
                }
            }
        } finally {
            calisiyor = false;
        }
    }
    setInterval(() => { geceTuru().catch((e) => console.error('gece-raporu:', e.message)); }, 60000).unref();

    // -----------------------------------------------------------------
    // Uçlar
    // -----------------------------------------------------------------

    /** Asistan penceresinin gösterdiği durum: eski anahtarlar, saatler, bağlı hesaplar, son gönderim */
    async function durumOku(u) {
        const [o, g, h] = await Promise.all([
            ta.ayarOku(pool, u),
            sonGonderimler(u),
            alicilar(u),
        ]);
        const e = ta.eskiKolonlar(o.ayar);
        const it = o.ayar.itirazRapor;
        const sf = o.ayar.sayimFark;
        // Asistan bu saatlerden önce sayım sonuçlarını okur: gece raporu ve sayım farkı raporu
        const sayimSaatleri = [...new Set(o.ayar.gece.saatler.concat(sf.acik ? sf.saatler : []))].sort((a, b) => a - b);
        return {
            ok: true, acik: e.acik, bekleyen: e.bekleyen, foto: e.foto, hesap: h.length,
            // saatler: gece raporu (sayım sonuçları ondan önce okunur); itirazSaatler: itirazlar ondan önce eşitlenir
            saatler: sayimSaatleri,
            itirazSaatler: it.acik ? it.saatler : [],
            hesaplar: h.map((x) => ({ ad: x.tg_ad || '', kullanici: x.tg_kullanici_adi || '' })),
            son: g.gece || null,
        };
    }

    /** Her raporun son gönderimi: { gece, kaldirma, itiraz, sayim } (dakika kolonu yoksa yalnız gece) */
    async function sonGonderimler(u) {
        try {
            const r = await pool.query(
                `SELECT gun::text AS gun, gonderildi, kart, dakika FROM gece.gonderim
                  WHERE username = $1 AND kart IS NOT NULL ORDER BY gonderildi DESC LIMIT 60`,
                [u]
            );
            const sonuc = {};
            r.rows.forEach((x) => {
                const d = Number(x.dakika);
                const tur = d >= KAYMA.sayim ? 'sayim' : d >= KAYMA.itiraz ? 'itiraz' : d >= KAYMA.kaldirma ? 'kaldirma' : d < 1440 ? 'gece' : null;
                if (tur && !sonuc[tur]) sonuc[tur] = { gun: x.gun, gonderildi: x.gonderildi, kart: x.kart };
            });
            return sonuc;
        } catch (e) {
            if (e.code !== '42703') return {};
            const r = await pool.query('SELECT gun::text AS gun, gonderildi, kart FROM gece.gonderim WHERE username = $1 AND kart IS NOT NULL ORDER BY gonderildi DESC LIMIT 1', [u])
                .catch(() => ({ rows: [] }));
            return { gece: r.rows[0] || null };
        }
    }

    app.get('/api/gece-raporu/ayar', uye, async (req, res) => {
        const u = req.auth.username;
        try {
            res.json(await durumOku(u));
        } catch (e) {
            if (semaYok(e)) return res.status(503).json({ ok: false, error: 'kurulum_bekleniyor' });
            console.error('gece-raporu ayar:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });

    /** Asistan penceresi: yalnız gönderilen eski anahtarlar değişir, ayrıntı da eşitlenir */
    app.post('/api/gece-raporu/ayar', uye, async (req, res) => {
        const b = req.body || {};
        const u = req.auth.username;
        try {
            const o = await ta.ayarOku(pool, u);
            const yazildi = await ta.ayarYaz(pool, u, ta.pencereden(o.ayar, b));
            if (!yazildi && (typeof b.bekleyen === 'boolean' || typeof b.foto === 'boolean')) {
                // Eski kurulumda bekleyen/foto kolonları da yoksa
                const kontrol = await ta.ayarOku(pool, u);
                const e = ta.eskiKolonlar(kontrol.ayar);
                if ((typeof b.bekleyen === 'boolean' && e.bekleyen !== b.bekleyen) || (typeof b.foto === 'boolean' && e.foto !== b.foto)) {
                    return res.status(503).json({ ok: false, error: 'kurulum_bekleniyor' });
                }
            }
            res.json(await durumOku(u));
        } catch (e) {
            if (semaYok(e)) return res.status(503).json({ ok: false, error: 'kurulum_bekleniyor' });
            console.error('gece-raporu ayar yaz:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });

    /** Deneme: raporu şimdi gönder (son 24 saat, kayıtlı ayarla) */
    app.post('/api/gece-raporu/simdi', uye, async (req, res) => {
        const u = req.auth.username;
        if (!telegram.hazirMi()) return res.status(503).json({ ok: false, error: 'bot_hazir_degil' });
        if (!pencere('simdi-ara:' + u, 1, 120000)) return res.status(429).json({ ok: false, error: 'cok_sik', bekleSn: 120 });
        if (!pencere('simdi-gun:' + u, 10, GUN_MS)) return res.status(429).json({ ok: false, error: 'gunluk_sinir' });
        try {
            // Eski Asistan penceresinin "Test Gönder" düğmesi: bütün içerik tek albümde
            const rapor = await raporHazirla(u, new Date(), { birlesik: true });
            const s = await gonder(u, rapor);
            if (s.bos) return res.status(409).json({ ok: false, error: 'bos' });
            if (s.hata === 'baglanti_yok') return res.status(409).json({ ok: false, error: 'baglanti_yok' });
            if (!s.giden) return res.status(502).json({ ok: false, error: 'gonderilemedi' });
            res.json({ ok: true, kart: rapor.kartlar.length, giden: s.giden });
        } catch (e) {
            console.error('gece-raporu simdi:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });

    // -----------------------------------------------------------------
    // Telegram Raporları sayfası (/telegram/)
    // -----------------------------------------------------------------

    /** Ayar + sayfanın ihtiyaç duyduğu bilgiler */
    app.get('/api/telegram-ayar', uye, async (req, res) => {
        const u = req.auth.username;
        try {
            const [o, h, g, sb, dy] = await Promise.all([
                ta.ayarOku(pool, u),
                alicilar(u),
                sonGonderimler(u),
                pool.query(
                    `SELECT COALESCE(NULLIF(sebep, ''), 'Sebep yok') AS sebep, count(*)::int AS adet FROM kaldirma.kayitlar
                      WHERE username = $1 AND olusturma > now() - interval '60 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 40`,
                    [u]
                ).catch(() => ({ rows: [] })),
                duyuru.sonGonderim(pool, u),
            ]);
            if (dy) g.duyuru = dy;
            res.json({
                ok: true, ayar: o.ayar, kurulum: o.kurulum, varsayilan: ta.duzelt({}),
                performansKatalog: require('../performans/sutunlar').katalog(),
                hesaplar: h.map((x) => ({ ad: x.tg_ad || '', kullanici: x.tg_kullanici_adi || '' })),
                son: g.gece || null,
                sonlar: g,
                sebepler: sb.rows.map((x) => ({ ad: x.sebep, adet: x.adet })),
                bot: telegram.hazirMi(),
            });
        } catch (e) {
            if (semaYok(e)) return res.status(503).json({ ok: false, error: 'kurulum_bekleniyor' });
            console.error('telegram-ayar oku:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });

    /** Kısmi güncelleme: gönderilen alanlar kayıtlı ayarın üstüne birleştirilir */
    app.post('/api/telegram-ayar', uye, async (req, res) => {
        const u = req.auth.username;
        const b = req.body || {};
        if (!b.ayar || typeof b.ayar !== 'object' || Array.isArray(b.ayar)) return res.status(400).json({ ok: false, error: 'gecersiz' });
        if (!pencere('ayar-yaz:' + u, 20, 60000)) return res.status(429).json({ ok: false, error: 'cok_istek' });
        try {
            const o = await ta.ayarOku(pool, u);
            const yeni = ta.duzelt(ta.birlestir(o.ayar, b.ayar));
            const kurulum = await ta.ayarYaz(pool, u, yeni);
            onizlemeOnbellek.clear();
            res.json({ ok: true, ayar: yeni, kurulum });
        } catch (e) {
            if (semaYok(e)) return res.status(503).json({ ok: false, error: 'kurulum_bekleniyor' });
            console.error('telegram-ayar yaz:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });

    /* Önizleme: Telegram'a gidecek kartların aynısı, 720 px'e küçültülmüş.
       Aynı ayar ve veri için 2 dk önbellekte; dakikada en çok 15. */
    const onizlemeOnbellek = new Map();
    const ONIZLEME_MS = 2 * 60 * 1000;

    app.post('/api/telegram-ayar/onizleme', uye, async (req, res) => {
        const u = req.auth.username;
        const b = req.body || {};
        const tur = RAPOR_TURU.has(b.rapor) ? b.rapor : 'gece';
        const ornek = b.veri === 'ornek';
        try {
            const o = await ta.ayarOku(pool, u);
            const A = b.ayar && typeof b.ayar === 'object' ? ta.duzelt(ta.birlestir(o.ayar, b.ayar)) : o.ayar;
            const bolum = { anlik: A.anlik, kaldirma: A.kaldirmaRapor, itiraz: A.itirazRapor, sayim: A.sayimFark, duyuru: A.duyuru, gece: A.gece }[tur];
            const aralik = tur === 'kaldirma' || tur === 'sayim' ? aralikOku(b.aralik) : null;
            const anahtar = u + '|' + tur + '|' + (ornek ? 'o' : 'g') + '|' + (aralik ? aralik.basGun + '_' + aralik.sonGun : '') + '|' + JSON.stringify(bolum);
            const eski = onizlemeOnbellek.get(anahtar);
            if (eski && Date.now() - eski.zaman < ONIZLEME_MS) return res.json(eski.sonuc);
            if (!pencere('onizleme:' + u, 15, 60000)) return res.status(429).json({ ok: false, error: 'cok_istek' });

            let sonuc;
            if (tur === 'duyuru') {
                // Son ilgili duyuru (yoksa kurgusal); saat seçimi yok, gelince gider
                const r = await duyuru.rapor(pool, u, A.duyuru, { ornek, onizleme: true });
                sonuc = {
                    ok: true, tur, baslik: r.baslik, ornek: r.ornek,
                    kartlar: r.kartlar.map((k) => 'data:image/png;base64,' + kucult(k, r.kartlar.length > 6 ? 1100 : 1600).toString('base64')),
                };
            } else if (tur === 'anlik') {
                const mesajlar = await anlikOrnek(u, A.anlik, ornek);
                sonuc = {
                    ok: true, tur,
                    fotoTazeleniyor: mesajlar.reduce((t, m) => t + (m.fotoTazeleniyor || 0), 0),
                    mesajlar: mesajlar.map(({ kartlar, fotoTazeleniyor, ...m }) => (kartlar
                        ? { ...m, kartlar: kartlar.slice(0, 4).map((x) => 'data:image/png;base64,' + kucult(x, 1600).toString('base64')) }
                        : m)),
                };
            } else {
                const dakika = bolum.saatler[0];
                const hazirla = tur === 'kaldirma' ? kaldirmaRaporu : tur === 'itiraz' ? itirazRaporu : tur === 'sayim' ? sayimFarkRaporu : raporHazirla;
                const rapor = await hazirla(u, new Date(), { ayar: A, onizleme: true, ornek, dakika, aralik });
                // Yatay kartlar geniş: önizlemede 1600 px (yazılar okunsun); çok sayfada yanıt şişmesin
                const en = tur === 'gece' ? 720 : rapor.kartlar.length > 6 ? 1100 : 1600;
                sonuc = {
                    ok: true, tur, baslik: rapor.baslik, bilgi: rapor.bilgi || '',
                    kartlar: rapor.kartlar.map((k) => 'data:image/png;base64,' + kucult(k, en).toString('base64')),
                    fotoTazeleniyor: rapor.fotoTazeleniyor || 0,
                    // Kullanılan aralık: sayfa seçtiği tarihin uygulandığını buradan doğrular
                    aralik: aralik ? { bas: aralik.basGun, son: aralik.sonGun } : null,
                };
            }
            if (onizlemeOnbellek.size > 300) onizlemeOnbellek.clear();
            // Fotoğraf tazelenirken önbelleğe alınmaz: sayfa birazdan yeniden ister
            if (!sonuc.fotoTazeleniyor) onizlemeOnbellek.set(anahtar, { zaman: Date.now(), sonuc });
            res.json(sonuc);
        } catch (e) {
            if (semaYok(e)) return res.status(503).json({ ok: false, error: 'kurulum_bekleniyor' });
            console.error('telegram-ayar onizleme:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });

    /**
     * Anlık bildirim örnekleri: seçili durumlar için birer mesaj.
     * Gerçek veride son 30 günün o durumdaki en yeni kaydı; yoksa kurgusal.
     */
    async function anlikOrnek(u, an, ornek, onizleme = true) {
        const durumlar = [];
        if (an.iptal) durumlar.push(700);
        if (an.red) durumlar.push(160);
        if (an.tamam) durumlar.push(600);
        const sonuc = [];
        for (const durum of durumlar) {
            let k = null;
            if (!ornek) {
                try {
                    const r = await pool.query(
                        `SELECT kayit_id, durum, sebep, adet, olusturma, veri FROM kaldirma.kayitlar
                          WHERE username = $1 AND durum = $2 AND olusturma > now() - interval '30 days'
                          ORDER BY olusturma DESC LIMIT 1`,
                        [u, durum]
                    );
                    if (r.rows[0]) k = { ...r.rows[0], adet: Number(r.rows[0].adet) || 0 };
                } catch (e) { if (!semaYok(e)) throw e; }
            }
            if (!k) {
                const kt = await katalogAl();
                const x = [...kt.ad.values()][durum % 97] || null;
                k = {
                    durum, sebep: durum === 160 ? 'Son Kullanma Tarihi Geçti' : 'Ürün Bozuk', adet: 2,
                    olusturma: new Date(Date.now() - 3 * 3600000).toISOString(),
                    veri: {
                        urun: { id: x ? x.id : '', ad: x ? x.ad : 'Örnek ürün', gorsel: x ? x.image : '' },
                        altNeden: '', olusturan: 'Örnek Kişi',
                        red: durum === 160 ? { baslik: 'Fotoğraf yetersiz', aciklama: '' } : null,
                    },
                    ornek: true,
                };
            }
            sonuc.push({
                durum,
                gorsel: an.gorsel && k.veri && k.veri.urun && /^https:\/\//.test(k.veri.urun.gorsel || '') ? k.veri.urun.gorsel : null,
                metin: kaldirmaModul.bildirimMetni(k, an),
                ornek: !!k.ornek,
                k,
            });
        }
        // Red ve iptal gerçekte 2 dk toplanıp tek kartla gider: önizleme de öyle
        const redler = sonuc.filter((m) => m.durum !== 600);
        const tek = sonuc.filter((m) => m.durum === 600).map(({ k, ...m }) => m);
        if (!redler.length) return tek;
        const red = redler.map(({ k }) => {
            const v = k.veri || {};
            const urun = v.urun || {};
            return {
                id: k.kayit_id || '', urun: { id: urun.id, ad: urun.ad, gorsel: urun.gorsel }, adet: Number(k.adet) || 0,
                sebep: k.sebep || '', altNeden: v.altNeden || '', durum: k.durum, red: v.red || null, yeniden: false,
                zaman: k.olusturma,
                fotoAdres: (Array.isArray(v.fotolar) ? v.fotolar : []).filter((x) => S3.test(x)).slice(0, 3),
            };
        });
        const hepsiOrnek = redler.every((m) => m.ornek);
        const { kartlar, fotoTazeleniyor } = await anlikRedCiz(u, red, { onizleme, ornek: hepsiOrnek, fotoBekleMs: onizleme ? 0 : 35000 });
        return [{ kartlar, metin: kaldirmaModul.redBasligi(red), ornek: hepsiOrnek, fotoTazeleniyor }].concat(tek);
    }

    /** Deneme gönderimi: sayfadaki (kaydedilmemiş olabilir) ayarla, kendi Telegram'ına */
    app.post('/api/telegram-ayar/test', uye, async (req, res) => {
        const u = req.auth.username;
        const b = req.body || {};
        const tur = RAPOR_TURU.has(b.rapor) ? b.rapor : 'gece';
        if (!telegram.hazirMi()) return res.status(503).json({ ok: false, error: 'bot_hazir_degil' });
        if (!pencere('simdi-ara:' + u, 1, 120000)) return res.status(429).json({ ok: false, error: 'cok_sik', bekleSn: 120 });
        if (!pencere('simdi-gun:' + u, 10, GUN_MS)) return res.status(429).json({ ok: false, error: 'gunluk_sinir' });
        try {
            const o = await ta.ayarOku(pool, u);
            const A = b.ayar && typeof b.ayar === 'object' ? ta.duzelt(ta.birlestir(o.ayar, b.ayar)) : o.ayar;
            const hedefler = await alicilar(u);
            if (!hedefler.length) return res.status(409).json({ ok: false, error: 'baglanti_yok' });
            if (tur === 'duyuru') {
                const r = await duyuru.rapor(pool, u, A.duyuru, { ornek: b.veri === 'ornek' });
                if (!r.kartlar.length) return res.status(409).json({ ok: false, error: 'bos' });
                r.baslik = '🧪 Deneme' + (r.ornek ? ' (örnek duyuru)' : '') + '\n' + r.baslik;
                const s = await gonder(u, r);
                if (!s.giden) return res.status(502).json({ ok: false, error: 'gonderilemedi' });
                return res.json({ ok: true, kart: r.kartlar.length, giden: s.giden });
            }
            if (tur === 'anlik') {
                const mesajlar = await anlikOrnek(u, A.anlik, false, false);
                if (!mesajlar.length) return res.status(409).json({ ok: false, error: 'bos' });
                let giden = 0;
                for (const m of mesajlar) {
                    if (m.kartlar) {
                        if (m.kartlar.length) {
                            const s = await albumGonder(pool, hedefler, m.kartlar, '🧪 Deneme\n' + m.metin, 'satistan-kaldirma-red');
                            giden += s.giden;
                        }
                        continue;
                    }
                    for (const h of hedefler) {
                        try {
                            if (m.gorsel) await telegram.cagir('sendPhoto', { chat_id: h.chat_id, photo: m.gorsel, caption: '🧪 Deneme\n' + m.metin });
                            else await telegram.mesaj(h.chat_id, '🧪 Deneme\n' + m.metin);
                            giden++;
                        } catch (e) {
                            try { await telegram.mesaj(h.chat_id, '🧪 Deneme\n' + m.metin); giden++; } catch (x) { /* sessiz */ }
                        }
                        await new Promise((r) => setTimeout(r, 400));
                    }
                }
                return res.json({ ok: true, giden, kart: mesajlar.length });
            }
            const hazirla = tur === 'kaldirma' ? kaldirmaRaporu : tur === 'itiraz' ? itirazRaporu : tur === 'sayim' ? sayimFarkRaporu : raporHazirla;
            const bolum = { kaldirma: A.kaldirmaRapor, itiraz: A.itirazRapor, sayim: A.sayimFark, gece: A.gece }[tur];
            // Süresi geçmiş hasar fotoğrafları için en çok 35 sn (Asistan 30 sn'de bir sorar; istek 60 sn'yi geçmesin)
            const aralik = tur === 'kaldirma' || tur === 'sayim' ? aralikOku(b.aralik) : null;
            const ar = aralik ? { bas: aralik.basGun, son: aralik.sonGun } : null;
            const is = (async () => {
                const rapor = await hazirla(u, new Date(), { ayar: A, dakika: bolum.saatler[0], fotoBekleMs: 35000, aralik });
                rapor.baslik = '🧪 Deneme\n' + rapor.baslik;
                const s = await gonder(u, rapor);
                return { rapor, s };
            })();
            // Uzun aralıkta (çok sayfa, fotoğraf bekleme) vekil sunucunun 60 sn sınırı aşılmasın:
            // 45 sn'de bitmezse "hazırlanıyor" denir, gönderim arkada sürer
            const sonuc = await Promise.race([is, new Promise((coz) => setTimeout(() => coz(null), 45000))]);
            if (!sonuc) {
                is.catch((e) => console.error('telegram-ayar test arka:', e.message));
                return res.json({ ok: true, arkada: true, aralik: ar });
            }
            const { rapor, s } = sonuc;
            if (s.bos) return res.status(409).json({ ok: false, error: 'bos' });
            if (!s.giden) return res.status(502).json({ ok: false, error: 'gonderilemedi' });
            res.json({ ok: true, kart: rapor.kartlar.length, giden: s.giden, aralik: ar });
        } catch (e) {
            console.error('telegram-ayar test:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });

    /** Asistan: günlük sayımın depo panelindeki durumu (rapordan önce) */
    app.post('/api/gece-raporu/gunluk-durum', uye, async (req, res) => {
        const b = req.body || {};
        const gun = typeof b.gun === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.gun) ? b.gun : null;
        const sayi = (v) => (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 5000 ? Number(v) : null);
        const toplam = sayi(b.toplam);
        const tamam = sayi(b.tamam);
        if (!gun || toplam == null || tamam == null) return res.status(400).json({ ok: false, error: 'gecersiz' });
        try {
            await pool.query(
                `INSERT INTO gece.gunluk_durum (username, gun, toplam, tamam, bitti) VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (username, gun) DO UPDATE SET toplam = EXCLUDED.toplam, tamam = EXCLUDED.tamam,
                     bitti = EXCLUDED.bitti, guncelleme = now()`,
                [req.auth.username, gun, toplam, Math.min(tamam, toplam), b.bitti === true]
            );
            res.json({ ok: true });
        } catch (e) {
            if (semaYok(e)) return res.status(503).json({ ok: false, error: 'kurulum_bekleniyor' });
            console.error('gunluk-durum:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });

    /** Asistan'ın gece okuduğu sayım sonuçları (Sayım Geçmişi biçimi) */
    app.post('/api/sayim-gecmisi/yaz', uye, async (req, res) => {
        const ham = Array.isArray(req.body && req.body.kayitlar) ? req.body.kayitlar.slice(0, 2000) : [];
        const sayi = (v, alt, ust) => (Number.isFinite(Number(v)) && Number(v) >= alt && Number(v) <= ust ? Number(v) : null);
        const tarih = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
        const satirlar = ham.map((k) => k && KIMLIK.test(String(k.g)) && KIMLIK.test(String(k.s)) && KIMLIK.test(String(k.p)) && tarih(k.sa) && sayi(k.sis, -1e6, 1e6) !== null && sayi(k.fiz, -1e6, 1e6) !== null ? {
            g: String(k.g), s: String(k.s), p: String(k.p),
            ad: typeof k.ad === 'string' ? k.ad.slice(0, 200) : null,
            sis: sayi(k.sis, -1e6, 1e6), fiz: sayi(k.fiz, -1e6, 1e6),
            b: sayi(k.b, 0, 100), o: k.o === true, n: sayi(k.n, 0, 5000),
            sa: tarih(k.sa), ta: tarih(k.ta),
        } : null).filter(Boolean);
        if (!satirlar.length) return res.json({ ok: true, yazilan: 0 });
        try {
            const r = await pool.query(
                `INSERT INTO public.sayim_gecmisi (username, gorev_id, sayim_id, product_id, urun_adi, sistem, fiziksel,
                                                   birim, otomatik, sayim_gorev_sayisi, sayim_at, tamamlandi_at, guncellendi_at)
                 SELECT $1, x.g, x.s, x.p, x.ad, x.sis, x.fiz, x.b, x.o, x.n, x.sa::timestamptz, x.ta::timestamptz, now()
                   FROM jsonb_to_recordset($2::jsonb) AS x(g text, s text, p text, ad text, sis numeric, fiz numeric,
                                                          b smallint, o boolean, n int, sa text, ta text)
                 ON CONFLICT (username, gorev_id) DO UPDATE SET
                    sistem = EXCLUDED.sistem, fiziksel = EXCLUDED.fiziksel, urun_adi = EXCLUDED.urun_adi,
                    tamamlandi_at = EXCLUDED.tamamlandi_at, guncellendi_at = now()`,
                [req.auth.username, JSON.stringify(satirlar)]
            );
            res.json({ ok: true, yazilan: r.rowCount });
        } catch (e) {
            if (semaYok(e)) return res.status(503).json({ ok: false, error: 'kurulum_bekleniyor' });
            console.error('sayim-gecmisi yaz:', e.message);
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });
}

module.exports = { kur };
