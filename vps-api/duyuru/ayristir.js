/**
 * Franchise duyurusunun metninden ürünler, tarihler, sebep ve yapılacak iş
 * ============================================================================
 *
 * Duyuru metni düz yazı. Kalite duyurularında her ürün ayrı blok:
 *
 *   Ürün Adı: ...
 *   Tedarikçi Adı: ...
 *   SKU: <24 haneli kimlik>
 *   Paketleme Tarihi : GG.AA.YYYY
 *   TETT: GG.AA.YYYY           (tavsiye edilen tüketim tarihi)
 *   P.No: ...                  (parti; bazen SKT, Üretim Tarihi)
 *
 * Operasyon duyurularında (dolap dışında muhafaza gibi) satır başına
 * "<kimlik> <ürün adı>". Giriş paragrafı Getir'de kopyala-yapıştırla bazen
 * başka ürünü anıyor; esas olan ürün bloklarıdır, giriş yalnız sebep,
 * yapılacak iş ve son gün için okunur.
 *
 * Bilinmeyen satır atılmaz: "Anahtar: değer" biçimindeyse ürünün ek
 * bilgisine girer, kartta görünür.
 * ============================================================================
 */
'use strict';

const KIMLIK = /^[0-9a-f]{24}$/;
const KIMLIK_G = /\b[0-9a-f]{24}\b/g;
const TARIH = /(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{4})/;
const TR_AY = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

const kucuk = (s) => String(s || '').toLocaleLowerCase('tr');
const sade = (s) => String(s == null ? '' : s)
    .replace(/[   ⁠​‌‍﻿]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();

/** 'GG.AA.YYYY' → { iso: 'YYYY-MM-DD', metin: 'GG.AA.YYYY', uzun: '7 Aralık' } | null */
function tarihOku(s) {
    const m = TARIH.exec(String(s || ''));
    if (!m) return null;
    const g = Number(m[1]);
    const a = Number(m[2]);
    const y = Number(m[3]);
    if (!(g >= 1 && g <= 31 && a >= 1 && a <= 12 && y >= 2000 && y <= 2100)) return null;
    const iki = (n) => String(n).padStart(2, '0');
    const buYil = new Date().getFullYear();
    return {
        iso: y + '-' + iki(a) + '-' + iki(g),
        metin: iki(g) + '.' + iki(a) + '.' + y,
        uzun: g + ' ' + TR_AY[a - 1] + (y !== buYil ? ' ' + y : ''),
    };
}

/** Bütün harfleri büyük cümle okunmuyor: ilk harfi büyük, gerisi küçük */
function cumleYap(s) {
    const t = sade(s);
    const harf = t.replace(/[^\p{L}]/gu, '');
    if (harf.length < 8) return t;
    const buyuk = harf.replace(/[^\p{Lu}]/gu, '').length;
    if (buyuk / harf.length < 0.7) return t;
    const k = t.toLocaleLowerCase('tr').replace(/\b(tett|skt|sku|sap)\b/g, (x) => x.toLocaleUpperCase('tr'));
    return k.charAt(0).toLocaleUpperCase('tr') + k.slice(1);
}

/* Ürün bloğundaki anahtarlar; sıra önemli (ilk eşleşen) */
const ALANLAR = [
    ['ad', /^ürün\s*ad[ıi]/i],
    ['tedarikci', /^(tedarikçi|tedarikci|üretici)(\s*firma)?(\s*ad[ıi])?/i],
    ['sku', /^(sku|ürün\s*(id|kodu|kimliği)|id)\b/i],
    ['paketleme', /^paketleme(\s*tarihi)?/i],
    ['tett', /^(tett|tavsiye\s*edilen)/i],
    ['skt', /^(skt|son\s*kullanma)/i],
    ['uretim', /^üretim(\s*tarihi)?/i],
    ['parti', /^(p\.?\s*no|parti(\s*no)?|lot(\s*no)?|seri\s*no)/i],
    ['barkod', /^barkod/i],
];
const TARIHLI = new Set(['paketleme', 'tett', 'skt', 'uretim']);

function anahtarDeger(satir) {
    const m = /^([^:]{2,40}?)\s*:\s*(.+)$/.exec(satir);
    if (!m) return null;
    return { anahtar: sade(m[1]), deger: sade(m[2]) };
}

/** Ürün blokları; blok "Ürün Adı:" ile başlar, boş satır ya da yeni blokla biter */
function urunBloklari(satirlar) {
    const urunler = [];
    let u = null;
    for (const ham of satirlar) {
        const satir = sade(ham);
        if (!satir) { u = null; continue; }
        const ad = anahtarDeger(satir);
        if (ad && ALANLAR[0][1].test(kucuk(ad.anahtar))) {
            u = { ad: ad.deger, ek: [] };
            urunler.push(u);
            continue;
        }
        if (!u || !ad) continue;
        const alan = ALANLAR.find(([, re]) => re.test(kucuk(ad.anahtar)));
        if (!alan) { if (u.ek.length < 4) u.ek.push({ ad: ad.anahtar.slice(0, 30), deger: ad.deger.slice(0, 60) }); continue; }
        const [k] = alan;
        if (k === 'sku') {
            const m = /[0-9a-f]{24}/.exec(ad.deger);
            if (m) u.sku = m[0];
        } else if (TARIHLI.has(k)) {
            u[k] = tarihOku(ad.deger) || { iso: null, metin: ad.deger.slice(0, 30), uzun: ad.deger.slice(0, 30) };
        } else if (!u[k]) {
            u[k] = ad.deger.slice(0, 120);
        }
    }
    return urunler.filter((x) => x.ad || x.sku);
}

/** "<kimlik> <ad>" ya da "<ad> - <kimlik>" satırları */
function listeSatirlari(satirlar) {
    const l = [];
    for (const ham of satirlar) {
        const s = sade(ham);
        let m = /^([0-9a-f]{24})\s*[-–:)]?\s*(.{2,160})$/.exec(s);
        if (m && !/[0-9a-f]{24}/.test(m[2])) { l.push({ sku: m[1], ad: sade(m[2]) }); continue; }
        m = /^(.{2,160}?)\s*[-–:(]\s*([0-9a-f]{24})\)?$/.exec(s);
        if (m) l.push({ sku: m[2], ad: sade(m[1]) });
    }
    return l;
}

const tirnak = '[“”"\'‘’«»]';
function sebepOku(metin) {
    const t = sade(metin.replace(/\n/g, ' '));
    let m = new RegExp(tirnak + '\\s*([^“”"]{2,60}?)\\s*' + tirnak + '\\s*başlığı\\s*altındaki\\s*' + tirnak + '\\s*([^“”"]{2,60}?)\\s*' + tirnak, 'i').exec(t);
    if (m) return { ana: sade(m[1]), alt: sade(m[2]) };
    m = new RegExp(tirnak + '\\s*([^“”"]{2,60}?)\\s*' + tirnak + '\\s*başlığından', 'i').exec(t);
    if (m) return { ana: sade(m[1]), alt: '' };
    m = new RegExp(tirnak + '\\s*([^“”"]{2,60}?)\\s*' + tirnak + '\\s*nedeniyle', 'i').exec(t);
    if (m) return { ana: sade(m[1]), alt: '' };
    return null;
}

/** imha | iade | kaldir | muhafaza | bilgi */
function islemOku(metin, baslik) {
    const t = (baslik + ' ' + metin).toLocaleLowerCase('tr');
    const imhaYok = /imha\s*edilmemeli/.test(t);
    if (!imhaYok && (/geri\s*gönderilmeyecek/.test(t) || /imha\s*edil(meli|ecek)/.test(t))) return 'imha';
    if (/merkez\s*depoya\s*(geri\s*)?(gönder|iade)/.test(t) || /geri\s*çağırma/.test(t)) return 'iade';
    if (/satıştan\s*kaldır/.test(t)) return 'kaldir';
    if (/dolap\s*dışında/.test(t)) return 'muhafaza';
    return 'bilgi';
}

/* Önemli not sayılan cümleler */
const ONEMLI = /yalnızca|sadece|kesinlikle|yansıtılacak|kontrol(ü)?\s*yapılarak|kullanılmamalı|imha\s*edilmemeli|çöpe|tutanak|beklenmesi|devam\s*edilmeli|zarar\s*görmemeli|bütünlüğü/i;
const ATLA = /rica\s*ederiz|değerli\s*bayi|teşekkür|iyi\s*çalışmalar|ürün\s*ad[ıi]\s*:/i;

function notlarOku(metin) {
    const govde = metin.split(/\n\s*\n/).filter((p) => !/ürün\s*ad[ıi]\s*:/i.test(p)).join('\n');
    const cumleler = govde
        .split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}0-9!])/u)
        .map((s) => sade(s).replace(/^!+\s*/, '').replace(/^\d+\s*[.)]\s*/, '').replace(/^notlar\s*:?\s*/i, ''))
        .filter((s) => s.length > 20 && ONEMLI.test(kucuk(s)) && !ATLA.test(kucuk(s)));
    // "Yalnızca", "kesinlikle" geçenler önce: yanlış ürünü toplatmayan cümleler
    const KESIN = /yalnızca|sadece|kesinlikle|imha\s*edilmemeli|çöpe/;
    cumleler.sort((a, b) => (KESIN.test(kucuk(b)) ? 1 : 0) - (KESIN.test(kucuk(a)) ? 1 : 0));
    const goruldu = new Set();
    const l = [];
    for (const c of cumleler) {
        const k = c.toLocaleLowerCase('tr').slice(0, 60);
        if (goruldu.has(k)) continue;
        goruldu.add(k);
        let s = cumleYap(c);
        if (s.length > 240) s = s.slice(0, 237).trimEnd() + '…';
        l.push(s);
        if (l.length >= 6) break;
    }
    return l;
}

/** Başlığın tür parçaları: "Kalite Duyurusu", "Satıştan Kaldırma", "Değişiklik/Kalite Duyurusu" */
function etiketler(baslik) {
    return sade(baslik).split(/\s*[-–]\s*/).map(sade)
        .filter((p) => /duyuru|kaldırma|değişiklik|geri\s*çağırma|muhafaza|uyarı|bilgilendirme/.test(kucuk(p)) && p.length <= 40)
        .slice(0, 3);
}

/**
 * @param {{ baslik: string, metin: string }} d
 * @returns {{ kod, etiketler, sebep, islem, sonGun, notlar, tedarikci, urunler: Array }}
 */
function ayristir(d) {
    const baslik = sade(d && d.baslik);
    const metin = String((d && d.metin) || '').replace(/\r/g, '');
    const satirlar = metin.split('\n');

    const urunler = urunBloklari(satirlar);
    const sku = new Set(urunler.map((u) => u.sku).filter(Boolean));
    listeSatirlari(satirlar).forEach((x) => {
        if (sku.has(x.sku)) return;
        sku.add(x.sku);
        urunler.push({ sku: x.sku, ad: x.ad, ek: [] });
    });
    // Blok ya da liste dışında geçen kimlikler: adı yok, stok yanıtından gelir
    (metin.match(KIMLIK_G) || []).forEach((k) => {
        if (sku.has(k)) return;
        sku.add(k);
        urunler.push({ sku: k, ad: '', ek: [] });
    });

    const kodM = /\b(TKP\s*-?\s*\d{2,})\b/i.exec(metin) || /\b(TKP\s*-?\s*\d{2,})\b/i.exec(baslik);
    const sonM = /(\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})\s*(tarihine|tarihi)\s*kadar/i.exec(metin);
    const tedM = new RegExp('tedarikçi\\s*firma\\s*adı\\s*' + tirnak + '\\s*([^“”"]{2,80}?)\\s*' + tirnak, 'i').exec(metin);
    const tedarikciler = [...new Set(urunler.map((u) => u.tedarikci).filter(Boolean))];

    return {
        kod: kodM ? kodM[1].replace(/\s|-/g, '').toLocaleUpperCase('tr') : '',
        etiketler: etiketler(baslik),
        sebep: sebepOku(metin),
        islem: islemOku(metin, baslik),
        sonGun: sonM ? tarihOku(sonM[1]) : null,
        notlar: notlarOku(metin),
        tedarikci: tedarikciler.length === 1 ? tedarikciler[0] : tedarikciler.length ? '' : (tedM ? sade(tedM[1]) : ''),
        urunler: urunler.slice(0, 60),
    };
}

/** Metindeki bütün ürün kimlikleri (Asistan'ın stok sorgusu bunlarla) */
function kimlikler(metin) {
    return [...new Set(String(metin || '').match(KIMLIK_G) || [])];
}

module.exports = { ayristir, kimlikler, tarihOku, cumleYap, KIMLIK };
