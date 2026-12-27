/**
 * Ürün listesi kendiliğinden: seçilen gün ve saatte raf etiketlerinden yenilenir
 * ============================================================================
 *
 * AKIŞ
 *   1. Admin sayfasında günler, saat ve çeken hesap seçilir.
 *   2. O hesabın Asistan'ı (arka-plan/katalog-oto.js) birkaç dakikada bir
 *      /gorev'e sorar. Saat geldiyse iş ona verilir; aynı anda tek bilgisayar.
 *   3. Asistan açık depo paneli sekmesinden etiketleri sayfa sayfa okur,
 *      /parca ile buraya bırakır, /bitir der.
 *   4. Liste burada denetlenir (denetle.js). Sakınca varsa bekletilir, site
 *      eski listeyle kalır. Yoksa /son'da görünür.
 *   5. GitHub'daki iş (.github/workflows/urun-listesi.yml) 15 dakikada bir /son'a
 *      bakar; yeni liste varsa bir kez daha denetleyip siteye koyar.
 *   6. Burası siteyi yoklar; liste gerçekten yayına girince Telegram'a yazar.
 *
 * Sunucuda GitHub anahtarı YOK: sunucu yalnız listeyi sunar, yayını GitHub
 * kendisi yapar. Getir'e sunucudan istek gitmez.
 *
 * Kayıt: veri/katalog-oto/ (durum.json, liste-<id>.json, fark-<id>.json). SQL gerekmez.
 * Liste zaten sitede herkese açık products.json'la aynı alanları taşır;
 * raf bilgisi alınmaz.
 * ============================================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { donustur, karsilastir, farklar, sakincalar } = require('./denetle');
const telegram = require('../sayim-raporu/telegram');

const KLASOR = process.env.KATALOG_OTO_KLASOR || path.join(__dirname, '..', 'veri', 'katalog-oto');
const SITE = process.env.KATALOG_OTO_SITE || 'https://jetbarkod.com.tr';
const TR_MS = 3 * 3600 * 1000;
const GUN_MS = 86400000;
const DK = 60000;
const KIRA_MS = 4 * DK;             // bu kadar ses çıkmazsa iş yarıda kalmış sayılır
const DENEME_ARA_MS = 10 * DK;
const EN_COK_DENEME = 8;
const ISTEK_MS = 20 * DK;           // "Şimdi Çek"e bu sürede cevap gelmezse bırakılır
const UYARI_MS = 90 * DK;           // saatinden bu kadar sonra hâlâ yoksa haber verilir
const YAYIN_UYARI_MS = 5 * 3600 * 1000;
const EN_COK_URUN = 40000;
const EN_COK_GECMIS = 20;
const IS_KIMLIK = /^[0-9a-z]{16}$/;

const SEBEP = {
    panel: 'depo paneli açık değildi',
    oturum: 'depo panelinin oturumu düşmüştü',
    eksik: 'panel listenin tamamını vermedi',
    yarim: 'çekme yarıda kaldı',
    sunucu: 'liste kaydedilemedi',
};
const sebepYazi = (s) => SEBEP[s] || (/^http \d{3}$/.test(String(s)) ? 'panel hata verdi (' + s + ')' : 'panele ulaşılamadı');

/** En son geçen seçili gün ve saat (ms). gunler: 0 pazar … 6 cumartesi, saat: gün içinde dakika */
function sonSlot(ayar, simdi) {
    const bugun = Math.floor((simdi + TR_MS) / GUN_MS);
    for (let g = 0; g < 8; g++) {
        const gun = bugun - g;
        const z = gun * GUN_MS - TR_MS + ayar.saat * DK;
        if (z <= simdi && ayar.gunler.includes(new Date(gun * GUN_MS).getUTCDay())) return z;
    }
    return 0;
}

function siradaki(ayar, simdi) {
    if (!ayar.acik || !ayar.gunler.length) return 0;
    const bugun = Math.floor((simdi + TR_MS) / GUN_MS);
    for (let g = 0; g < 8; g++) {
        const gun = bugun + g;
        const z = gun * GUN_MS - TR_MS + ayar.saat * DK;
        if (z > simdi && ayar.gunler.includes(new Date(gun * GUN_MS).getUTCDay())) return z;
    }
    return 0;
}

const bosDurum = () => ({
    ayar: { acik: false, hesap: '', gunler: [1, 3, 5], saat: 23 * 60 + 30, z: 0 },
    adaylar: {}, slot: { z: 0, deneme: 0, son: 0, tamam: false, uyari: false, sebep: '' },
    istek: null, is: null, son: null, bekleyen: null, gecmis: [],
});

/** Admin'den gelen ayar; geçersizse null */
function ayarDuzelt(x, adaylar) {
    if (!x || typeof x !== 'object') return null;
    const gunler = [...new Set((Array.isArray(x.gunler) ? x.gunler : []).map(Number))].filter((g) => Number.isInteger(g) && g >= 0 && g <= 6).sort();
    const saat = Number(x.saat);
    const hesap = String(x.hesap || '');
    if (!Number.isInteger(saat) || saat < 0 || saat >= 1440) return null;
    if (hesap && !Object.prototype.hasOwnProperty.call(adaylar, hesap)) return null;
    if (x.acik === true && (!gunler.length || !hesap)) return null;
    return { acik: x.acik === true, hesap, gunler, saat };
}

const say = (n) => Number(n || 0).toLocaleString('tr-TR');

function kur(app, { pool, verifyToken, bearerOf, saatAl = Date.now, telegramYolla, zamanlayici = true, dakikaSinir = 90 }) {
    let D = bosDurum();
    const parcalar = new Map();     // iş kimliği → Map(ürün → satır); yalnız bellekte
    const sayac = new Map();
    let yayinBakiliyor = false;

    fs.mkdirSync(KLASOR, { recursive: true });
    const dosya = (ad) => path.join(KLASOR, ad);
    try { D = Object.assign(bosDurum(), JSON.parse(fs.readFileSync(dosya('durum.json'), 'utf8'))); } catch (e) { /* ilk açılış */ }
    if (D.is) { D.is = null; D.slot.sebep = 'yarim'; }   // servis çekme sırasında yeniden başladı

    /** Yarım dosya kalmasın: önce yana yazılır, sonra yer değiştirir */
    function yaz(ad, metin) {
        fs.writeFileSync(dosya(ad + '.yeni'), metin, 'utf8');
        fs.renameSync(dosya(ad + '.yeni'), dosya(ad));
    }
    function kaydet() {
        try { yaz('durum.json', JSON.stringify(D)); } catch (e) { console.error('katalog-oto kayit:', e.message); }
    }
    function listeTemizle() {
        const kalan = new Set([D.son && D.son.id, D.bekleyen && D.bekleyen.id].filter(Boolean).map((id) => 'liste-' + id + '.json'));
        const anilan = new Set(D.gecmis.map((g) => 'fark-' + g.id + '.json'));
        fs.readdirSync(KLASOR).filter((f) => /^fark-[0-9a-z]{16}\.json$/.test(f) && !anilan.has(f)).forEach((f) => fs.unlinkSync(dosya(f)));
        fs.readdirSync(KLASOR).filter((f) => /^liste-[0-9a-z]{16}\.json$/.test(f) && !kalan.has(f)).forEach((f) => fs.unlinkSync(dosya(f)));
    }
    function gecmiseYaz(k) {
        const i = D.gecmis.findIndex((x) => x.id === k.id);
        if (i >= 0) D.gecmis[i] = Object.assign(D.gecmis[i], k); else D.gecmis.unshift(k);
        D.gecmis = D.gecmis.slice(0, EN_COK_GECMIS);
    }

    async function haber(metin) {
        if (telegramYolla) return telegramYolla(D.ayar.hesap, metin);
        if (!D.ayar.hesap || !telegram.hazirMi()) return;
        let l = [];
        try {
            l = (await pool.query(`SELECT chat_id FROM rapor.telegram_baglantilari WHERE username = $1 AND durum = 'aktif' ORDER BY baglandi_at`, [D.ayar.hesap])).rows;
        } catch (e) { return; }
        for (const h of l) { try { await telegram.mesaj(h.chat_id, metin); } catch (e) { console.warn('katalog-oto telegram:', telegram.temizle(e.message)); } }
    }

    function pencere(anahtar, sinir) {
        const simdi = Date.now();
        const l = (sayac.get(anahtar) || []).filter((t) => simdi - t < DK);
        if (sayac.size > 5000) sayac.clear();
        if (l.length >= sinir) { sayac.set(anahtar, l); return false; }
        l.push(simdi); sayac.set(anahtar, l);
        return true;
    }

    /** Sırası gelen iş: 'elle', 'zaman' ya da '' */
    function sira(simdi) {
        if (!D.ayar.hesap) return '';
        if (D.istek) return 'elle';
        if (!D.ayar.acik) return '';
        const z = sonSlot(D.ayar, simdi);
        if (!z || z < D.ayar.z) return '';     // ayar bu saatten sonra değişti: sıradaki gün beklenir
        if (D.slot.z !== z) D.slot = { z, deneme: 0, son: 0, tamam: false, uyari: false, sebep: '' };
        if (D.slot.tamam || D.slot.deneme >= EN_COK_DENEME || simdi - D.slot.son < DENEME_ARA_MS) return '';
        return 'zaman';
    }

    function kiraBak(simdi) {
        if (D.is && simdi - D.is.son > KIRA_MS) isBitir('yarim', simdi);
        if (D.istek && !D.is && simdi - D.istek.z > ISTEK_MS) { isBitirElle(simdi, 'bilgisayar ya da Asistan cevap vermedi'); kaydet(); }
    }

    /** Olmayan deneme: saatli işse sonra yeniden denenir, elle istendiyse söylenir */
    function isBitir(sebep, simdi) {
        const is = D.is;
        if (!is) return;
        parcalar.delete(is.id);
        D.is = null;
        if (is.tur === 'elle') D.istek = null; else { D.slot.son = simdi; D.slot.sebep = sebep; }
        gecmiseYaz({ id: is.id, z: simdi, tur: is.tur, durum: 'olmadi', sebep: sebepYazi(sebep) });
        kaydet();
    }

    async function sitedekiListe() {
        for (let i = 0; i < 3; i++) {
            const c = new AbortController();
            const t = setTimeout(() => c.abort(), 30000);
            try {
                const r = await fetch(SITE + '/products.json?t=' + Date.now(), { signal: c.signal });
                if (r.ok) { const j = await r.json(); if (Array.isArray(j.products)) return j.products; }
            } catch (e) { /* yeniden dene */ } finally { clearTimeout(t); }
            await new Promise((r) => setTimeout(r, 1500));
        }
        return [];
    }

    // ------------------------------------------------------------------
    // Asistan
    // ------------------------------------------------------------------
    async function uye(req, res, next) {
        const c = verifyToken(bearerOf(req));
        if (!c || !c.username || (c.role !== 'web_user' && c.role !== 'web_admin')) return res.status(401).json({ ok: false, error: 'unauthorized' });
        if (!pencere('u:' + c.username, dakikaSinir)) return res.status(429).json({ ok: false, error: 'cok_istek' });
        try {
            const u = (await pool.query('SELECT is_active, is_admin, trial_end, premium_features FROM users WHERE username = $1 LIMIT 1', [c.username])).rows[0];
            if (!u || !u.is_active || (u.trial_end && new Date() > new Date(u.trial_end))) return res.status(403).json({ ok: false, error: 'hesap_kapali' });
            const h = u.premium_features && u.premium_features.jetBarkodAsistan;
            if (!u.is_admin && !(h === true || (h && h.enabled === true))) return res.status(403).json({ ok: false, error: 'hak_yok' });
        } catch (e) {
            console.error('katalog-oto uye:', e.message);
            return res.status(500).json({ ok: false, error: 'server_error' });
        }
        req.auth = c;
        next();
    }
    /** Yalnız işi alan hesap parça bırakabilir */
    function isiMi(req, res) {
        const id = String((req.body && req.body.id) || '');
        if (D.is && D.is.id === id && D.is.hesap === req.auth.username && parcalar.has(id)) { D.is.son = saatAl(); return true; }
        res.status(409).json({ ok: false, error: 'is_yok' });
        return false;
    }

    app.post('/api/katalog-oto/gorev', uye, (req, res) => {
        const simdi = saatAl();
        const b = req.body || {};
        const u = req.auth.username;
        const yeniAday = !D.adaylar[u];
        D.adaylar[u] = {
            z: simdi, surum: String(b.surum || '').replace(/[^0-9.]/g, '').slice(0, 12), panel: b.panel === true,
        };
        if (yeniAday) kaydet();
        kiraBak(simdi);
        if (u !== D.ayar.hesap) return res.json({ ok: true, cek: false, sonraSn: 1800 });
        const tur = D.is ? '' : sira(simdi);
        if (!tur) return res.json({ ok: true, cek: false, sonraSn: 120 });
        if (b.panel !== true) {
            if (tur === 'zaman') D.slot.sebep = 'panel';
            else isBitirElle(simdi, SEBEP.panel);
            kaydet();
            return res.json({ ok: true, cek: false, sonraSn: 120 });
        }
        const id = crypto.randomBytes(8).toString('hex');
        D.is = { id, tur, hesap: u, bas: simdi, son: simdi, alinan: 0, toplam: 0 };
        if (tur === 'zaman') { D.slot.deneme++; D.slot.son = simdi; }
        parcalar.set(id, new Map());
        kaydet();
        res.json({ ok: true, cek: true, id });
    });
    function isBitirElle(simdi, sebep) {
        D.istek = null;
        gecmiseYaz({ id: crypto.randomBytes(8).toString('hex'), z: simdi, tur: 'elle', durum: 'olmadi', sebep });
    }

    app.post('/api/katalog-oto/parca', uye, (req, res) => {
        if (!isiMi(req, res)) return;
        const m = parcalar.get(D.is.id);
        const l = Array.isArray(req.body.urunler) ? req.body.urunler.slice(0, 1000) : [];
        l.forEach((s) => { if (Array.isArray(s) && s[0] && m.size < EN_COK_URUN) m.set(String(s[0]).toLowerCase().slice(0, 24), s); });
        D.is.alinan = m.size;
        D.is.toplam = Math.max(0, Math.min(EN_COK_URUN, Number(req.body.toplam) || 0));
        res.json({ ok: true, alinan: m.size });
    });

    app.post('/api/katalog-oto/hata', uye, (req, res) => {
        if (!isiMi(req, res)) return;
        isBitir(String(req.body.sebep || '').slice(0, 20), saatAl());
        res.json({ ok: true });
    });

    app.post('/api/katalog-oto/bitir', uye, async (req, res) => {
        if (!isiMi(req, res)) return;
        const is = D.is;
        const m = parcalar.get(is.id);
        const toplam = Number(req.body.toplam) || 0;
        // Panelin söylediği toplamdan bir ürün bile eksikse liste sayılmaz
        if (!toplam || m.size < toplam) { isBitir('eksik', saatAl()); return res.json({ ok: true, durum: 'eksik' }); }
        parcalar.delete(is.id);
        try {
            const urunler = [];
            let gecersiz = 0;
            m.forEach((s) => { const u = donustur(s); if (u) urunler.push(u); else gecersiz++; });
            const sitede = await sitedekiListe();
            const o = karsilastir(sitede, urunler);
            const s = sakincalar(o, gecersiz);
            const metin = JSON.stringify({ products: urunler });
            const kayit = { id: is.id, z: saatAl(), tur: is.tur, sayi: urunler.length, ozet: o, sha: crypto.createHash('sha256').update(metin).digest('hex') };
            const ayni = !o.yeni && !o.degisen && !o.dusen;
            if (!ayni) {
                yaz('liste-' + is.id + '.json', metin);
                if (o.eski) yaz('fark-' + is.id + '.json', JSON.stringify(farklar(sitede, urunler)));
            }
            if (D.is && D.is.id === is.id) D.is = null;
            if (is.tur === 'elle') D.istek = null; else D.slot.tamam = true;
            if (ayni) {
                gecmiseYaz({ id: is.id, z: kayit.z, tur: is.tur, durum: 'ayni', ozet: o });
                await haber('✅ Ürün Listesi\n' + say(o.sayi) + ' ürün çekildi, değişen bir şey yok.');
            } else if (s.length) {
                D.bekleyen = Object.assign(kayit, { sakinca: s });
                gecmiseYaz({ id: is.id, z: kayit.z, tur: is.tur, durum: 'bekletildi', ozet: o, sebep: s.join(', ') });
                await haber('⚠️ Ürün Listesi Bekletiliyor\n' + s.join('\n') + '.\nSite eski listeyle çalışıyor. Admin sayfasından bakıp istersen yine de yayınlayabilirsin.');
            } else {
                yayinaVer(kayit);
            }
            kaydet();
            listeTemizle();
            res.json({ ok: true, durum: ayni ? 'ayni' : s.length ? 'bekletildi' : 'yayinda' });
        } catch (e) {
            console.error('katalog-oto bitir:', e.message);
            D.is = is;
            isBitir('sunucu', saatAl());
            res.status(500).json({ ok: false, error: 'server_error' });
        }
    });

    function yayinaVer(kayit, onayli) {
        D.son = { id: kayit.id, z: saatAl(), sayi: kayit.sayi, sha: kayit.sha, ozet: kayit.ozet, onayli: !!onayli, yayinda: 0, uyari: false };
        D.bekleyen = null;
        gecmiseYaz({ id: kayit.id, z: kayit.z, tur: kayit.tur, durum: 'yukleniyor', ozet: kayit.ozet, sebep: '' });
    }

    // ------------------------------------------------------------------
    // Yayın (herkese açık: liste zaten sitede duran products.json ile aynı alanlar)
    // ------------------------------------------------------------------
    app.get('/api/katalog-oto/son', (req, res) => {
        res.set('Cache-Control', 'no-store');
        res.json(D.son ? { ok: true, id: D.son.id, sayi: D.son.sayi, sha: D.son.sha, onayli: D.son.onayli } : { ok: true, id: null });
    });
    app.get('/api/katalog-oto/liste/:id', (req, res) => {
        const id = String(req.params.id);
        if (!IS_KIMLIK.test(id) || !D.son || D.son.id !== id) return res.status(404).json({ ok: false, error: 'yok' });
        if (!pencere('liste', 20)) return res.status(429).json({ ok: false, error: 'cok_istek' });
        res.type('application/json').sendFile(dosya('liste-' + id + '.json'), (e) => { if (e && !res.headersSent) res.status(404).json({ ok: false, error: 'yok' }); });
    });

    /** Liste gerçekten sitede mi: haber ancak o zaman gider */
    async function yayinBak() {
        if (yayinBakiliyor || !D.son || D.son.yayinda) return;
        yayinBakiliyor = true;
        const son = D.son;
        try {
            let id = '';
            const c = new AbortController();
            const t = setTimeout(() => c.abort(), 15000);
            try {
                const r = await fetch(SITE + '/veri/katalog-surum.json?t=' + Date.now(), { signal: c.signal });
                if (r.ok) id = String((await r.json()).id || '');
            } catch (e) { /* sonra yine bakılır */ } finally { clearTimeout(t); }
            if (D.son !== son) return;
            const o = son.ozet;
            if (id === son.id) {
                son.yayinda = saatAl();
                gecmiseYaz({ id: son.id, durum: 'yayinda' });
                kaydet();
                await haber('✅ Ürün Listesi Güncellendi\n' + say(o.sayi) + ' ürün: ' + say(o.yeni) + ' yeni, ' + say(o.degisen) + ' değişen' + (o.dusen ? ', ' + say(o.dusen) + ' düşen' : '') + '.');
            } else if (!son.uyari && saatAl() - son.z > YAYIN_UYARI_MS) {
                son.uyari = true;
                gecmiseYaz({ id: son.id, sebep: 'siteye yüklenmesi gecikti' });
                kaydet();
                await haber('⚠️ Ürün Listesi\nListe çekildi ama siteye henüz yüklenemedi. Site eski listeyle çalışıyor.');
            }
        } finally { yayinBakiliyor = false; }
    }

    async function nobet() {
        const simdi = saatAl();
        kiraBak(simdi);
        if (D.ayar.acik && !D.is) {
            sira(simdi);
            const s = D.slot;
            if (s.z && s.z === sonSlot(D.ayar, simdi) && s.z >= D.ayar.z && !s.tamam && !s.uyari && simdi - s.z > UYARI_MS) {
                s.uyari = true;
                const a = D.adaylar[D.ayar.hesap];
                const sesYok = !a || a.z < s.z;
                kaydet();
                await haber('⚠️ Ürün listesi çekilemedi: ' + (sesYok ? 'bilgisayar ya da Asistan kapalıydı' : sebepYazi(s.sebep)) + '.\nSite eski listeyle çalışıyor. Bilgisayar ve depo paneli açılınca kendiliğinden yeniden denenir.');
            }
        }
        await yayinBak();
    }

    // ------------------------------------------------------------------
    // Admin
    // ------------------------------------------------------------------
    function admin(req, res, next) {
        const c = verifyToken(bearerOf(req));
        if (!c || !c.username) return res.status(401).json({ ok: false, error: 'unauthorized' });
        if (!c.is_admin) return res.status(403).json({ ok: false, error: 'forbidden' });
        next();
    }
    const gorunum = () => {
        const simdi = saatAl();
        kiraBak(simdi);
        return {
            ok: true, simdi, ayar: { acik: D.ayar.acik, hesap: D.ayar.hesap, gunler: D.ayar.gunler, saat: D.ayar.saat },
            siradaki: siradaki(D.ayar, simdi),
            adaylar: Object.entries(D.adaylar).filter((x) => simdi - x[1].z < 30 * GUN_MS).sort((a, b) => b[1].z - a[1].z).slice(0, 20)
                .map(([ad, x]) => ({ ad, z: x.z, surum: x.surum, panel: x.panel })),
            istek: D.istek ? D.istek.z : 0,
            is: D.is ? { bas: D.is.bas, alinan: D.is.alinan, toplam: D.is.toplam } : null,
            bekleyen: D.bekleyen ? { id: D.bekleyen.id, sakinca: D.bekleyen.sakinca, ozet: D.bekleyen.ozet } : null,
            gecmis: D.gecmis.slice(0, 8),
        };
    };
    app.get('/api/katalog-oto/ayar', admin, (req, res) => res.json(gorunum()));
    app.get('/api/katalog-oto/fark/:id', admin, (req, res) => {
        const id = String(req.params.id);
        if (!IS_KIMLIK.test(id)) return res.status(404).json({ ok: false, error: 'yok' });
        res.type('application/json').sendFile(dosya('fark-' + id + '.json'), (e) => { if (e && !res.headersSent) res.status(404).json({ ok: false, error: 'yok' }); });
    });
    app.post('/api/katalog-oto/ayar', admin, (req, res) => {
        const a = ayarDuzelt(req.body, D.adaylar);
        if (!a) return res.status(400).json({ ok: false, error: 'gecersiz' });
        D.ayar = Object.assign(a, { z: saatAl() });
        kaydet();
        res.json(gorunum());
    });
    app.post('/api/katalog-oto/simdi', admin, (req, res) => {
        if (!D.ayar.hesap) return res.status(400).json({ ok: false, error: 'hesap_yok' });
        if (!D.is && !D.istek) { D.istek = { z: saatAl() }; kaydet(); }
        res.json(gorunum());
    });
    app.post('/api/katalog-oto/bekleyen', admin, (req, res) => {
        const b = D.bekleyen;
        if (!b || b.id !== String((req.body && req.body.id) || '')) return res.status(409).json({ ok: false, error: 'yok' });
        if (req.body.yayinla === true) yayinaVer(b, true);
        else { D.bekleyen = null; gecmiseYaz({ id: b.id, durum: 'vazgecildi' }); }
        kaydet();
        listeTemizle();
        res.json(gorunum());
    });

    if (zamanlayici) setInterval(() => { nobet().catch((e) => console.error('katalog-oto nobet:', e.message)); }, 5 * DK).unref();
    return { nobet, durum: () => D };
}

module.exports = { kur, sonSlot, siradaki, ayarDuzelt };
