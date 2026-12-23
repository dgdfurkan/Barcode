/**
 * Sipariş satırının Getir kaydı: raf etiketinin ürün araması
 * ============================================================================
 *
 * Asistan'ın depo panelinde yaptığı aramanın (jet-barkod-asistan/sayfa-koprusu.js
 * urunSec, urunAraSayfa) sunucu kopyası; seçim kuralları AYNI kalmalı. Asistan'ı
 * olmayan ya da cevap alamayan cihaz /api/depo-panel { islem: 'urun' } ile sorar.
 *
 * POST /v3/products/filter?offset=<0|10|20>&limit=10, panelin kendi gövdesi.
 * İlk sayfada bulunamazsa sonraki iki sayfa da okunur. Sonuç bellekte: bulunan
 * 24 saat, bulunamayan 10 dakika; aynı ürün her cihazdan yeniden sorulmaz.
 * ============================================================================
 */
'use strict';

const VAR_MS = 24 * 60 * 60 * 1000;
const YOK_MS = 10 * 60 * 1000;
const EN_COK = 3000;
const SAYFA_ARA_MS = 700;
const HARF_TR = { 'ı': 'i', 'ğ': 'g', 'ü': 'u', 'ş': 's', 'ö': 'o', 'ç': 'c' };
const bellek = new Map();

function sadeAd(m) {
    return String(m == null ? '' : m).toLocaleLowerCase('tr').normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[ığüşöçâîû]/g, (x) => HARF_TR[x] || x)
        .replace(/(\d)[.,](\d)/g, '$1$2').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function gorselAnahtari(adres) {
    if (!adres) return '';
    const s = String(adres).trim().toLowerCase().split('#')[0].split('?')[0];
    return (s.split('/').pop() || '').replace(/\.(jpe?g|png|gif|webp|avif)$/i, '').replace(/_[a-z]{2}_\d+$/i, '');
}

function picAnahtarlari(pic) {
    const l = pic && typeof pic === 'object' ? Object.values(pic).filter((x) => typeof x === 'string') : (typeof pic === 'string' ? [pic] : []);
    return l.map(gorselAnahtari).filter(Boolean);
}

function urunAdi(u) {
    const f = u && u.fullName;
    return String((f && typeof f === 'object' ? (f.tr || f.en) : f) || '');
}

function urunBarkodlari(u) {
    return (Array.isArray(u && u.barcodes) ? u.barcodes : [])
        .map((x) => String(typeof x === 'string' ? x : (x && (x.barcode || x.code)) || '').trim())
        .filter((x) => /^[0-9A-Za-z,.\-]{3,40}$/.test(x))
        .sort((x, y) => (/^\d{13}$/.test(y) ? 1 : 0) - (/^\d{13}$/.test(x) ? 1 : 0));
}

function tekUrun(l) {
    if (!l.length) return null;
    const ilk = sadeAd(urunAdi(l[0]));
    if (!l.every((u) => sadeAd(urunAdi(u)) === ilk)) return null;
    const sirali = l.slice().sort((x, y) => urunBarkodlari(y).length - urunBarkodlari(x).length);
    return { urun: sirali[0], barkodlar: [...new Set(sirali.flatMap(urunBarkodlari))] };
}

function sec(l, ad, gorsel, tam) {
    const gk = gorselAnahtari(gorsel);
    const sa = sadeAd(ad);
    const kisa = /\(/.test(String(ad)) ? '' : sa;
    const ikisi = [], gorselle = [], adla = [], kisayla = [];
    l.forEach((u) => {
        if (!u) return;
        const g = gk && picAnahtarlari(u.picURL).includes(gk);
        const n = sa && sadeAd(urunAdi(u)) === sa;
        if (g && n) ikisi.push(u); else if (g) gorselle.push(u); else if (n) adla.push(u);
        else if (kisa && sadeAd(urunAdi(u).replace(/\([^()]*\)/g, ' ')) === kisa) kisayla.push(u);
    });
    return tekUrun(ikisi) || tekUrun(gorselle) || (adla.length === 1 ? tekUrun(adla) : null) ||
        (kisayla.length === 1 && tam ? tekUrun(kisayla) : null);
}

function sade(s) {
    if (!s) return null;
    const id = String(s.urun.id || s.urun._id || '').toLowerCase();
    if (!/^[a-f0-9]{24}$/.test(id)) return null;
    const p = s.urun.picURL;
    const pic = p && typeof p === 'object' ? (p.tr || p.en || '') : (p || '');
    return {
        id,
        ad: urunAdi(s.urun).slice(0, 200),
        gorsel: /^https:\/\//.test(pic) ? String(pic).slice(0, 400) : '',
        barkodlar: s.barkodlar.slice(0, 16)
    };
}

/**
 * @param {{ad: string, gorsel?: string}} veri
 * @param {(istek: {yol, yontem, govde}) => Promise<Response>} sor  panele tek istek
 * @returns {Promise<{hata?: 'gecersiz'|'oturum'|'panel', durum?: number, urun?: object|null}>}
 */
async function ara(veri, sor) {
    const ad = String((veri && veri.ad) || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const gorsel = String((veri && veri.gorsel) || '').slice(0, 400);
    if (ad.length < 2) return { hata: 'gecersiz' };
    const anahtar = gorselAnahtari(gorsel) + '|' + sadeAd(ad);
    const k = bellek.get(anahtar);
    if (k && Date.now() - k.t < (k.u ? VAR_MS : YOK_MS)) return { urun: k.u };

    let hepsi = [], bulunan = null;
    for (let ofset = 0; ofset <= 20; ofset += 10) {
        if (ofset) await new Promise((c) => setTimeout(c, SAYFA_ARA_MS));
        const r = await sor({
            yol: `/v3/products/filter?offset=${ofset}&limit=10`,
            yontem: 'POST',
            govde: {
                fields: '_id barcodes picURL fullName',
                includeDefaultFields: false,
                status: [0, 1, 2, 3, 4],
                searchFilterOptions: { fullName: true, barcodes: true, id: true },
                keyword: ad,
                language: 'tr'
            }
        });
        if (r.status === 401 || r.status === 403) return { hata: 'oturum' };
        if (!r.ok) return { hata: 'panel', durum: r.status };
        const j = await r.json().catch(() => null);
        if (!j || !j.data || !Array.isArray(j.data.products)) return { hata: 'panel', durum: r.status };
        const l = j.data.products;
        hepsi = hepsi.concat(l);
        bulunan = sade(sec(hepsi, ad, gorsel, l.length < 10));
        if (bulunan || l.length < 10) break;
    }
    if (bellek.size >= EN_COK) bellek.delete(bellek.keys().next().value);
    bellek.set(anahtar, { u: bulunan, t: Date.now() });
    return { urun: bulunan };
}

module.exports = { ara, sec, _bellek: bellek };
