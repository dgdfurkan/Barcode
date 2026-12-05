#!/usr/bin/env node
'use strict';

/**
 * gorsel-gecmisi.js
 * ============================================================================
 * Katalog güncellenince (raf etiketinden yeniden çekilince) bazı ürünlerin
 * görseli değişiyor, Getir siparişleri ise eski görselle gelmeye devam
 * ediyor. Örnek: Erikli Doğal Kaynak Suyu (5 L) Kasım'da "…ERIKLI-5L-01.jpg"
 * iken yeni katalogda "0decb7d3-….jpg" oldu; sipariş hâlâ eskisini taşıyor
 * ve ürün katalogda yokmuş gibi görünüyordu.
 *
 * Bu betik products.json'un git geçmişindeki bütün sürümlerini tarar ve
 * bugünkü katalogda artık durmayan eski görsel anahtarlarını o ürünün
 * kimliğine bağlar. Anahtarın sahipleri, onu taşıyan EN SON katalog
 * sürümündeki ürünlerdir (Getir aynı görseli iki boyuta da verebiliyor; o
 * zaman ikisi de yazılır, eşleştirici adla ayırır). Bugünkü katalogda olmayan
 * ürün yazılmaz.
 *
 * Çıktı: veri/gorsel-gecmisi.js  →  window.JB_GORSEL_GECMISI = { anahtar: kimlik | [kimlik, …] }
 * js/getir-urun-eslestir.js dizini kurarken bunu da okur.
 *
 * Kullanım: node araclar/gorsel-gecmisi.js   (veri-guncelle.js de çağırır)
 * Yalnız katalogdaki herkese açık alanlar (ürün kimliği, görsel adresi).
 * ============================================================================
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execSync } = require('child_process');

const KOK = path.resolve(__dirname, '..');
const CIKTI = path.join(KOK, 'veri/gorsel-gecmisi.js');

const ctx = {};
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(KOK, 'js/getir-urun-eslestir.js'), 'utf8'), ctx);
const anahtar = ctx.JBUrunEslestir.gorselAnahtari;

const urunler = (metin) => {
    try { return (JSON.parse(metin).products || []).filter((p) => p && p.id && p.image); } catch (e) { return []; }
};

const bugun = urunler(fs.readFileSync(path.join(KOK, 'products.json'), 'utf8'));
const kimlikler = new Set(bugun.map((p) => String(p.id).toLowerCase()));
const bugunkuAnahtarlar = new Set(bugun.map((p) => anahtar(p.image)).filter(Boolean));

// Eskiden yeniye: aynı anahtarın son sahibi kazansın
const surumler = execSync('git log --format=%h -- products.json', { cwd: KOK }).toString().trim().split('\n').filter(Boolean).reverse();
const harita = new Map();
let okunan = 0;
for (const s of surumler) {
    let metin;
    try { metin = execSync('git show ' + s + ':products.json', { cwd: KOK, maxBuffer: 128 * 1024 * 1024 }).toString(); } catch (e) { continue; }
    const l = urunler(metin);
    if (!l.length) continue;
    okunan++;
    const bu = new Map();
    for (const p of l) {
        const k = anahtar(p.image);
        if (!k) continue;
        if (!bu.has(k)) bu.set(k, new Set());
        bu.get(k).add(String(p.id).toLowerCase());
    }
    bu.forEach((ids, k) => harita.set(k, ids));
}

const cikti = {};
let sayi = 0;
[...harita.keys()].sort().forEach((k) => {
    if (bugunkuAnahtarlar.has(k)) return;
    const ids = [...harita.get(k)].filter((id) => kimlikler.has(id)).sort();
    if (!ids.length) return;
    cikti[k] = ids.length === 1 ? ids[0] : ids;
    sayi++;
});

const metin = '/* araclar/gorsel-gecmisi.js üretir; elle düzenleme. Katalogda artık durmayan eski görsel → ürün kimliği. */\n' +
    'window.JB_GORSEL_GECMISI = ' + JSON.stringify(cikti) + ';\n';
fs.writeFileSync(CIKTI, metin, 'utf8');
console.log('gorsel-gecmisi: ' + okunan + ' katalog sürümü, ' + sayi + ' eski görsel, ' + Math.round(metin.length / 1024) + ' KB → veri/gorsel-gecmisi.js');
