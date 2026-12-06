/**
 * Duyuru kartı: Sayım Farkı ve Kurye CDI ile aynı yatay görünüm
 * ============================================================================
 *
 * Tasarım 1920 birim, çıktı 3840 px. Üstte duyurunun türü ve yapılacak iş,
 * özet şeridinde son gün, işlem, sebep ve depodaki stok; altında stokta olan
 * her ürün ayrı satır (görsel, panel adı, duyurudaki adı, tedarikçi,
 * paketleme / TETT / SKT / parti, depodaki adet), stokta olmayanlar tek
 * satırda, en altta duyurunun önemli notları.
 *
 * Ürün görseli yalnız çizim için bellekte gelir.
 * ============================================================================
 */
'use strict';

const { araclar } = require('../kaldirma/kart');
const { yatay } = require('../performans/kart');
const { parcalar } = require('../gece-raporu/yatay');

const { genislik, kirp, ikiSatir, yazi, adetYaz, OLCU } = araclar;
const { C, P, TASARIM, genislikKur, ustBant } = yatay;
const { satirlar, cip, gorselKutu, ozetSeridi, bolumBandi, sayfala } = parcalar;

const IC = TASARIM - 2 * P;
const GUN_MS = 24 * 3600 * 1000;

const ISLEM = {
    imha: { baslik: 'Satıştan Kaldır, İmha Et', kisa: 'İmha', renk: C.kirmizi, zemin: '#ffe4e6' },
    iade: { baslik: 'Satıştan Kaldır, Merkeze Gönder', kisa: 'Merkeze İade', renk: C.turuncu, zemin: '#fef3c7' },
    kaldir: { baslik: 'Satıştan Kaldır', kisa: 'Satıştan Kaldır', renk: C.kirmizi, zemin: '#ffe4e6' },
    muhafaza: { baslik: 'Dolap Dışında Muhafaza', kisa: 'Dolap Dışı', renk: C.mavi, zemin: C.maviZemin },
    bilgi: { baslik: 'Duyuru', kisa: 'Bilgi', renk: C.mavi, zemin: C.maviZemin },
};

const buyuk = (s) => String(s || '').toLocaleUpperCase('tr');

function istanbulGun(t = Date.now()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(t));
}

/** Son güne kalan: { yazi: '4 GÜN KALDI', acil } */
function kalan(iso) {
    if (!iso) return null;
    const bugun = Date.parse(istanbulGun() + 'T00:00:00Z');
    const hedef = Date.parse(iso + 'T00:00:00Z');
    if (!Number.isFinite(hedef)) return null;
    const gun = Math.round((hedef - bugun) / GUN_MS);
    if (gun < 0) return { yazi: 'SÜRE DOLDU', acil: true, gun };
    if (gun === 0) return { yazi: 'BUGÜN', acil: true, gun };
    if (gun === 1) return { yazi: 'YARIN', acil: true, gun };
    return { yazi: gun + ' GÜN KALDI', acil: gun <= 2, gun };
}

function uzunTarih(iso) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    return new Date(t).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long' });
}

function saatYaz(iso) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    return new Date(t).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

/** "Ayıklanmış Dereotu" ile "Ayıklanmış Dereotu Paket (50 g)" aynı ürün sayılır: ikinci ad yazılmaz */
function farkliAd(a, b) {
    const s = (x) => String(x || '').toLocaleLowerCase('tr').replace(/\(.*?\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const x = s(a);
    const y = s(b);
    if (!x || !y) return false;
    return !(x.includes(y) || y.includes(x));
}

/**
 * @param {object} a ayristir() çıktısı, urunler her biri { ..., stok: {ad, stok, aktif} | null, durum }
 * @param {object} s { duyuru: { baslik, bolum, bas, son }, ana: [ürün], stoksuz: [ürün], notlar: bool,
 *                    gorseller: Map(sku → Buffer), altSag }
 * @returns {Buffer[]} PNG kartlar
 */
function duyuruKartlari(a, s) {
    genislikKur(TASARIM);
    const gorseller = s.gorseller || new Map();
    const I = ISLEM[a.islem] || ISLEM.bilgi;
    const d = s.duyuru || {};
    const ana = s.ana || [];
    const stoksuz = s.stoksuz || [];
    const tedarikciTek = a.tedarikci || '';

    // ---- ürün satırı
    const H = 188;
    function urunCiz(p, y, u) {
        const x = P;
        p.push(`<rect x="${x}" y="${y}" width="${IC}" height="${H}" rx="24" fill="${C.kart}" stroke="${C.cizgi}"/>`);
        p.push(`<rect x="${x}" y="${y + 28}" width="6" height="${H - 56}" rx="3" fill="${I.renk}"/>`);
        gorselKutu(p, x + 26, y + 26, 136, gorseller.get(u.sku));
        const sagG = 280;
        const mx = x + 190;
        const mG = IC - 190 - sagG - 32;
        const bizimAd = (u.stok && u.stok.ad) || u.ad || 'Ürün';
        const ad = ikiSatir(OLCU.govdeKalin, bizimAd, 27, mG);
        ad.forEach((t, j) => p.push(yazi(mx, y + 52 + j * 34, t, { boy: 27, agirlik: 600, renk: C.yazi })));
        let ay = y + 52 + ad.length * 34;
        const ek = [];
        if (u.ad && farkliAd(u.ad, bizimAd)) ek.push('Duyuruda: ' + u.ad);
        if (u.tedarikci && u.tedarikci !== tedarikciTek) ek.push(u.tedarikci);
        if (ek.length) {
            p.push(yazi(mx, ay - 4, kirp(OLCU.govde, ek.join(' · '), 19, mG), { boy: 19, renk: C.sonuk }));
        }
        // Tarih ve parti çipleri: en önemli iki tarih renkli
        const cipler = [];
        if (u.paketleme) cipler.push(['Paketleme ' + u.paketleme.metin, C.orta, C.cizgiAcik]);
        if (u.uretim) cipler.push(['Üretim ' + u.uretim.metin, C.orta, C.cizgiAcik]);
        if (u.tett) cipler.push(['TETT ' + u.tett.metin, C.turuncu, C.turuncuZemin]);
        if (u.skt) cipler.push(['SKT ' + u.skt.metin, C.kirmizi, C.kirmiziZemin]);
        if (u.parti) cipler.push(['Parti ' + u.parti, C.mor, C.morZemin]);
        (u.ek || []).forEach((e) => cipler.push([e.ad + ' ' + e.deger, C.orta, C.cizgiAcik]));
        let cx = mx;
        const cy = y + H - 58;
        for (const [m, renk, zemin] of cipler) {
            const w = genislik(OLCU.govdeKalin, m, 18) + 28;
            if (cx + w > mx + mG) break;
            cip(p, cx, cy, m, renk, zemin, 18);
            cx += w + 10;
        }
        // Sağda depodaki adet
        const sx = x + IC - 32;
        const st = u.stok;
        if (st && Number.isFinite(st.stok)) {
            p.push(yazi(sx, y + 94, adetYaz(st.stok), { boy: 64, aile: 'Manrope', agirlik: 800, renk: st.stok > 0 ? C.yazi : C.soluk, hiza: 'end' }));
            p.push(yazi(sx, y + 128, st.stok > 0 ? 'adet stokta' : 'stok yok', { boy: 19, agirlik: 600, renk: C.sonuk, hiza: 'end' }));
            if (st.aktif === false) {
                const m = 'Satışa kapalı';
                const w = genislik(OLCU.govdeKalin, m, 16) + 28;
                cip(p, sx - w, y + 144, m, C.kirmizi, C.kirmiziZemin, 16);
            }
        } else {
            p.push(yazi(sx, y + 104, 'Depoda yok', { boy: 22, agirlik: 600, renk: C.soluk, hiza: 'end' }));
        }
    }

    const ogeler = [];
    if (ana.length) {
        ogeler.push({ baslik: true, h: 40 + 14 + 4, ciz: (p, y) => bolumBandi(p, y, a.islem === 'muhafaza' || a.islem === 'bilgi' ? 'DEPODAKİ ÜRÜNLER' : 'STOKTA OLAN, ÇIKARILACAK', ana.length, I.renk, I.zemin) });
        ana.forEach((u) => ogeler.push({ h: H + 14, ciz: (p, y) => urunCiz(p, y, u) }));
        ogeler.push({ h: 14, ciz: () => {} });
    }

    // ---- stokta olmayanlar: tek satır çipler
    if (stoksuz.length) {
        const adlar = stoksuz.map((u) => kirp(OLCU.govdeKalin, (u.stok && u.stok.ad) || u.ad || 'Ürün', 18, 520));
        const satir = [];
        let cur = [];
        let w = 0;
        adlar.forEach((m) => {
            const g = genislik(OLCU.govdeKalin, m, 18) + 28 + 10;
            if (w + g > IC && cur.length) { satir.push(cur); cur = []; w = 0; }
            cur.push(m);
            w += g;
        });
        if (cur.length) satir.push(cur);
        ogeler.push({ baslik: true, h: 40 + 14 + 4, ciz: (p, y) => bolumBandi(p, y, 'DUYURUDA AMA STOKTA YOK', stoksuz.length, C.sonuk, C.cizgiAcik) });
        satir.slice(0, 3).forEach((l) => ogeler.push({
            h: 50,
            ciz: (p, y) => { let cx = P; l.forEach((m) => { cx += cip(p, cx, y, m, C.sonuk, C.kart, 18) + 10; }); },
        }));
        ogeler.push({ h: 18, ciz: () => {} });
    }

    // ---- önemli notlar
    const notlar = s.notlar === false ? [] : (a.notlar || []);
    if (notlar.length) {
        ogeler.push({ baslik: true, h: 40 + 14 + 4, ciz: (p, y) => bolumBandi(p, y, 'DİKKAT', notlar.length, C.turuncu, '#fef3c7') });
        notlar.forEach((n) => {
            const l = satirlar(OLCU.govde, n, 22, IC - 64, 2);
            const h = l.length * 32 + 16;
            ogeler.push({
                h,
                ciz: (p, y) => {
                    p.push(`<circle cx="${P + 14}" cy="${y + 15}" r="5" fill="${C.turuncu}"/>`);
                    l.forEach((t, j) => p.push(yazi(P + 36, y + 23 + j * 32, t, { boy: 22, renk: C.orta })));
                },
            });
        });
    }

    // ---- özet şeridi
    const kutular = [];
    const k = a.sonGun ? kalan(a.sonGun.iso) : null;
    if (a.sonGun) {
        kutular.push({ ad: 'SON GÜN' + (k ? ' · ' + k.yazi : ''), deger: a.sonGun.uzun, renk: k && k.acil ? C.kirmizi : C.turuncu });
    } else if (a.islem === 'imha' || a.islem === 'kaldir' || a.islem === 'iade') {
        kutular.push({ ad: 'SON GÜN', deger: 'Hemen', renk: C.kirmizi });
    } else if (d.son) {
        kutular.push({ ad: 'DUYURU BİTİŞİ', deger: uzunTarih(d.son) });
    }
    kutular.push({ ad: 'İŞLEM', deger: I.kisa, renk: I.renk });
    if (a.sebep) kutular.push({ ad: a.sebep.alt ? 'SEBEP · ' + buyuk(a.sebep.ana) : 'SEBEP', deger: a.sebep.alt || a.sebep.ana });
    const toplamStok = ana.reduce((t, u) => t + (u.stok && u.stok.stok > 0 ? u.stok.stok : 0), 0);
    const tumu = ana.length + stoksuz.length;
    kutular.push({ ad: 'STOKTAKİ ÜRÜN', deger: ana.filter((u) => u.stok && u.stok.stok > 0).length + ' / ' + (s.toplamUrun || tumu), vurgu: true });
    kutular.push({ ad: 'DEPODAKİ ADET', deger: adetYaz(toplamStok) });

    const etiket = [...(a.etiketler.length ? a.etiketler : [d.bolum === 'Operations' ? 'Operasyon Duyurusu' : 'Duyuru']), a.kod].filter(Boolean).map(buyuk).join(' · ');
    const altChip = kirp(OLCU.govdeKalin, tedarikciTek || (d.bolum === 'Trust & Safety' ? 'Kalite' : d.bolum === 'Operations' ? 'Operasyon' : d.bolum) || 'Franchise Duyurusu', 20, 640);
    const ust = (p, ilk) => {
        let y = ustBant(p, { etiket: kirp(OLCU.govdeKalin, etiket, 18, 1000), baslik: I.baslik + (ilk ? '' : ' (devam)'), tarih: uzunTarih(d.bas) || ' ', alt: altChip });
        if (ilk) y = ozetSeridi(p, y, kutular.slice(0, 6));
        return y;
    };
    if (!ogeler.length) ogeler.push({ h: 40, ciz: () => {} });
    return sayfala(ogeler, ust, 'Jet Barkod · Duyurular', (d.bas ? 'Yayın ' + saatYaz(d.bas) + ' · ' : '') + (s.altSag || 'jetbarkod.com.tr'));
}

module.exports = { duyuruKartlari, ISLEM, kalan, uzunTarih };
