#!/usr/bin/env node
/**
 * Asistan sürüm listesi: eklentiler/asistan-surum.json
 * ============================================================================
 *
 * Site, kullanıcının seçtiği Asistan klasörünü bu listeye göre günceller
 * (js/asistan-guncelle.js). Listede sürüm ve her dosyanın SHA-256 parmak izi
 * var; site yalnız değişen dosyaları indirir ve parmak izi tutmayanı yazmaz.
 *
 * eklenti-paketle.sh her çalıştığında bunu da çağırır.
 *
 *   node araclar/asistan-surum.js            listeyi yazar
 *   node araclar/asistan-surum.js --kontrol  yazmaz; bayatsa çıkış kodu 1
 * ============================================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KOK = path.resolve(__dirname, '..');
const KAYNAK = path.join(KOK, 'jet-barkod-asistan');
const HEDEF = path.join(KOK, 'eklentiler', 'asistan-surum.json');
// js/asistan-guncelle.js ile aynı kural: bu kalıba uymayan dosya siteye inmez
const YOL = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;
const COP = new Set(['.DS_Store', 'Thumbs.db']);

function gez(klasor, on, liste) {
    for (const ad of fs.readdirSync(klasor).sort()) {
        if (ad.startsWith('.') || COP.has(ad) || ad.endsWith('.swp')) continue;
        const tam = path.join(klasor, ad);
        const yol = on ? on + '/' + ad : ad;
        if (fs.statSync(tam).isDirectory()) gez(tam, yol, liste);
        else liste.push(yol);
    }
    return liste;
}

function uret() {
    const manifest = JSON.parse(fs.readFileSync(path.join(KAYNAK, 'manifest.json'), 'utf8'));
    const dosyalar = gez(KAYNAK, '', []).map(function (yol) {
        if (!YOL.test(yol)) throw new Error('Dosya adı siteden indirilemez (yalnız harf, rakam, . _ -): ' + yol);
        const t = fs.readFileSync(path.join(KAYNAK, yol));
        return { yol: yol, boy: t.length, sha: crypto.createHash('sha256').update(t).digest('hex') };
    });
    return JSON.stringify({ ad: manifest.name, surum: manifest.version, dosyalar: dosyalar }, null, 1) + '\n';
}

const yeni = uret();
const eski = fs.existsSync(HEDEF) ? fs.readFileSync(HEDEF, 'utf8') : '';

if (process.argv.includes('--kontrol')) {
    if (yeni !== eski) {
        console.error('  BAYAT    asistan-surum.json (Asistan dosyaları listeden farklı)');
        process.exit(1);
    }
    console.log('  güncel   asistan-surum.json');
    process.exit(0);
}

if (yeni === eski) {
    console.log('  güncel   asistan-surum.json');
} else {
    fs.writeFileSync(HEDEF, yeni);
    console.log('  yazıldı  asistan-surum.json (' + JSON.parse(yeni).dosyalar.length + ' dosya)');
}
