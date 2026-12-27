#!/usr/bin/env node
'use strict';

/**
 * katalog-yayinla.js
 * ============================================================================
 * Kendiliğinden çekilen ürün listesini siteye koyar. GitHub'daki iş çalıştırır
 * (.github/workflows/urun-listesi.yml, 15 dakikada bir); elle de çalışır.
 *
 *   1. Sunucudaki son listenin kimliği veri/katalog-surum.json'dakiyle aynıysa
 *      hiçbir şey yapmadan biter.
 *   2. Liste iner; parmak izi, ürün sayısı ve her kaydın biçimi denetlenir.
 *   3. Sunucudaki korumalar burada depodaki products.json'a göre BİR DAHA
 *      işletilir (vps-api/katalog-oto/denetle.js). Takılırsa yayınlanmaz;
 *      admin "Yine de Yayınla" dediyse geçer.
 *   4. veri-guncelle.js dosyaları yazar, sayfaların sürümünü artırır.
 *
 * Commit ve push bu betikte değil, iş dosyasında. Çıkış: 0 (bitti ya da
 * yapacak iş yok), 1 (liste denetimden geçmedi, hiçbir dosya değişmedi).
 * ============================================================================
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { karsilastir, sakincalar, bicimHatasi } = require('../vps-api/katalog-oto/denetle');

const KOK = path.resolve(__dirname, '..');
const API = process.env.KATALOG_API || 'https://api.flowcobalt.com';
const SURUM = path.join(KOK, 'veri', 'katalog-surum.json');

/** GitHub işinin sonraki adımları okur */
function bildir(ad, deger) {
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, ad + '=' + deger + '\n');
}
function dur(m) { console.error('❌ Yayınlanmadı: ' + m); process.exit(1); }

async function al(yol) {
    const r = await fetch(API + '/api/katalog-oto/' + yol, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error('http ' + r.status);
    return r.text();
}

(async () => {
    let son;
    try { son = JSON.parse(await al('son')); } catch (e) { console.log('Sunucuya ulaşılamadı (' + e.message + '), sonraki turda bakılır.'); return; }
    let sitede = '';
    try { sitede = JSON.parse(fs.readFileSync(SURUM, 'utf8')).id; } catch (e) { /* ilk yayın */ }
    if (!son.id || son.id === sitede) { console.log('Yeni liste yok.'); return; }
    if (!/^[0-9a-f]{16}$/.test(son.id)) dur('kimlik bozuk');

    const metin = await al('liste/' + son.id);
    if (crypto.createHash('sha256').update(metin).digest('hex') !== son.sha) dur('parmak izi tutmuyor');
    const liste = JSON.parse(metin).products;
    const bozuk = bicimHatasi(liste);
    if (bozuk) dur(bozuk);
    if (liste.length !== son.sayi) dur('ürün sayısı tutmuyor');

    const o = karsilastir(JSON.parse(fs.readFileSync(path.join(KOK, 'products.json'), 'utf8')).products, liste);
    const s = sakincalar(o);
    if (s.length && son.onayli !== true) dur(s.join(', '));

    const gecici = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'katalog-')), 'products.json');
    fs.writeFileSync(gecici, metin, 'utf8');
    execFileSync(process.execPath, [path.join(__dirname, 'veri-guncelle.js'), gecici], { stdio: 'inherit' });
    fs.writeFileSync(SURUM, JSON.stringify({ id: son.id, sayi: liste.length }) + '\n', 'utf8');
    const ozet = liste.length + ' ürün (' + o.yeni + ' yeni, ' + o.degisen + ' değişen' + (o.dusen ? ', ' + o.dusen + ' düşen' : '') + ')';
    bildir('yeni', 'evet');
    bildir('ozet', ozet);
    console.log('✅ Yazıldı: ' + ozet);
})().catch((e) => dur(e.message));
