#!/usr/bin/env node
/**
 * Sipariş satırı ↔ katalog eşleştirmesinin simülasyonu.
 *
 * Canlı sipariş beklemeden, depodaki katalog geçmişiyle ölçer:
 *   - Geçmiş: eski bir products.json "bizim katalog", bugünkü "Getir'in şu anki
 *     hali" sayılır. Her ürün, bugünkü ad ve görseliyle siparişte gelmiş gibi
 *     eşleştirilir; doğru ürün bulundu mu bakılır.
 *   - Kendi: bugünkü katalog kendisiyle (aynı görseli paylaşan boyutlar).
 *   - Takas: aynı ürünün boyutları (Erikli 1,5 L / 5 L gibi) arasında görseller
 *     yer değiştirir; ad aynı kalır ya da parantezsiz yazılır.
 *
 * Eski yol: görsel önce, tutmazsa birebir ad (js/siparisler.js eski barkodBul).
 * Yeni yol: js/getir-urun-eslestir.js.
 *
 * Çalıştır: node araclar/eslestirme-simulasyonu.js
 * Çıktıda yalnız sayılar ve ürün adları var; kimlik yazılmaz.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execSync } = require('child_process');

const KOK = path.resolve(__dirname, '..');
const ctx = { console };
ctx.globalThis = ctx;
vm.createContext(ctx);
ctx.window = ctx;
// Katalogdan düşmüş eski görseller (araclar/gorsel-gecmisi.js üretir); sayfalarda da eşleştiriciden önce yüklenir
if (fs.existsSync(path.join(KOK, 'veri/gorsel-gecmisi.js'))) vm.runInContext(fs.readFileSync(path.join(KOK, 'veri/gorsel-gecmisi.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(KOK, 'js/getir-urun-eslestir.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(KOK, 'js/getir-cdn-paste.js'), 'utf8'), ctx);
const E = ctx.JBUrunEslestir;
const G = ctx.GetirCdnPaste;

const katalog = (sur) => {
    const metin = sur
        ? execSync('git show ' + sur + ':products.json', { cwd: KOK, maxBuffer: 64 * 1024 * 1024 }).toString()
        : fs.readFileSync(path.join(KOK, 'products.json'), 'utf8');
    return JSON.parse(metin).products.filter((p) => p && p.id);
};

function eskiYol(liste) {
    const gd = G.buildGetirImageProductIndex(liste);
    const ad = new Map();
    liste.forEach((p) => { const a = E.sade(p.name); if (!ad.has(a)) ad.set(a, p); });
    return (s) => G.findProductByGetirImageUrlFromIndex(gd, s.gorsel) || ad.get(E.sade(s.ad)) || null;
}

/* Raf etiketi araması, Getir'in bugünkü haliyle (bugünkü katalog) taklit
   ediliyor: panel adla arıyor, görseli ve adı aynı olan kaydın kimliğini
   veriyor. Kimlik bizim katalogda varsa o ürün, yoksa "katalog dışı". */
let getirHali = null;
const rafSayac = { soru: 0 };
function rafEtiketi(s) {
    rafSayac.soru++;
    const k = E.satirAnahtari(s);
    const l = getirHali.get(k) || [];
    return l.length ? l[0] : null;
}

// Asistan yokken (telefon): raf etiketine sorulmaz, ilk karar kalır
function rafsizYol(liste) {
    const d = E.dizin(liste);
    return (s) => E.eslestir(s, d).urun;
}

function yeniYol(liste) {
    const d = E.dizin(liste);
    return (s) => {
        const r = E.eslestir(s, d);
        if (r.kesin) return r.urun;
        const g = rafEtiketi(s);
        if (g) {
            const k = E.eslestir({ urunId: g.id }, d);
            return k.urun || { id: g.id, name: g.name, image: g.image, katalogDisi: true };
        }
        return r.urun;
    };
}

// Aynı ad ve aynı görselle duran iki kayıt birbirinden ayırt edilemez; doğru sayılır
const ayni = (x, dogru) => !!x && (x.id === dogru.id ||
    (E.sade(x.name) === E.sade(dogru.name) && E.gorselAnahtari(x.image) === E.gorselAnahtari(dogru.image)));

function olc(ad, satirlar, yollar) {
    const sonuc = {};
    // Getir'in o anki hali: satırdaki ad + görsel hangi ürünse o
    getirHali = new Map();
    satirlar.forEach((s) => {
        const k = E.satirAnahtari(s);
        if (!getirHali.has(k)) getirHali.set(k, []);
        getirHali.get(k).push(s.dogru);
    });
    Object.keys(yollar).forEach((k) => {
        rafSayac.soru = 0;
        const bul = yollar[k];
        const r = { dogru: 0, yanlis: 0, bulunamadi: 0 };
        const ornek = [];
        satirlar.forEach((s) => {
            const x = bul(s);
            // Ad ve görseli birebir aynı iki ürün Getir'de de ayırt edilemez
            const esler = getirHali.get(E.satirAnahtari(s)) || [];
            if (!x) r.bulunamadi++;
            else if (ayni(x, s.dogru) || esler.some((e) => e.id === x.id)) r.dogru++;
            else { r.yanlis++; if (ornek.length < 4) ornek.push(s.ad + '  →  ' + x.name); }
        });
        sonuc[k] = r;
        r.ornek = ornek;
    });
    console.log('\n' + ad + ' (' + satirlar.length + ' satır, raf etiketine ' + rafSayac.soru + ' soru)');
    rafSayac.soru = 0;
    Object.keys(sonuc).forEach((k) => {
        const r = sonuc[k];
        console.log('  ' + k.padEnd(6) + ' doğru ' + r.dogru + '  yanlış ' + r.yanlis + '  bulunamadı ' + r.bulunamadi);
        r.ornek.forEach((o) => console.log('        ' + o));
    });
    return sonuc;
}

const bugun = katalog(null);
const siparis = (liste) => liste.map((p) => ({ ad: p.name, gorsel: p.image, dogru: p }));
let hata = 0;

['a2f5797', '0eb5278', '7a251be'].forEach((sur) => {
    let eski;
    try { eski = katalog(sur); } catch (e) { return; }
    const ids = new Set(eski.map((p) => p.id));
    // Katalogda hiç olmayan ürün doğru bulunamaz; onlar raf etiketine gider
    const satirlar = siparis(bugun.filter((p) => ids.has(p.id)));
    const r = olc('Geçmiş: katalog ' + sur + ', Getir bugünkü', satirlar, { eski: eskiYol(eski), rafsz: rafsizYol(eski), yeni: yeniYol(eski) });
    if (r.yeni.yanlis > r.eski.yanlis) hata++;
});

const kendi = olc('Kendi: bugünkü katalog', siparis(bugun), { eski: eskiYol(bugun), rafsz: rafsizYol(bugun), yeni: yeniYol(bugun) });
if (kendi.yeni.yanlis > 0) hata++;

// Takas: kelimeleri aynı, sayıları farklı ürün çiftleri (boyut kardeşleri)
const aile = new Map();
bugun.forEach((p) => {
    if (!p.image) return;
    const k = E.sade(p.name).split(' ').filter((t) => !/\d/.test(t)).join(' ');
    if (!aile.has(k)) aile.set(k, []);
    aile.get(k).push(p);
});
const takas = [];
const takasParantezsiz = [];
aile.forEach((l) => {
    for (let i = 0; i < l.length; i++) {
        for (let j = 0; j < l.length; j++) {
            if (i === j || !E.olcuCakisir(l[i].name, l[j].name)) continue;
            if (E.gorselAnahtari(l[i].image) === E.gorselAnahtari(l[j].image)) continue;
            takas.push({ ad: l[i].name, gorsel: l[j].image, dogru: l[i] });
            // Panel bazen ölçüyü yazmıyor ("Mantar Paket" ↔ katalogda "Mantar Paket (400 g)")
            const kisa = l[i].name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
            if (kisa !== l[i].name) takasParantezsiz.push({ ad: kisa, gorsel: l[j].image, dogru: l[i] });
        }
    }
});
const t1 = olc('Takas: boyut kardeşinin görseli, ad aynı', takas, { eski: eskiYol(bugun), rafsz: rafsizYol(bugun), yeni: yeniYol(bugun) });
const t2 = olc('Takas: boyut kardeşinin görseli, panel adı ölçüsüz', takasParantezsiz, { eski: eskiYol(bugun), rafsz: rafsizYol(bugun), yeni: yeniYol(bugun) });
if (t1.yeni.yanlis > 0 || t2.yeni.yanlis > 0) hata++;

// Sipariş adı ölçüsüz gelir (depo panelinin sipariş detayında yalnız kısa ad
// var: "Erikli Doğal Kaynak Suyu"), görsel ürünün kendi görseli
const kisaSatir = bugun
    .filter((p) => /\(/.test(p.name) && p.image)
    .map((p) => ({ ad: p.name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim(), gorsel: p.image, dogru: p }));
const t3 = olc('Sipariş: panel adı ölçüsüz, kendi görseli', kisaSatir, { eski: eskiYol(bugun), rafsz: rafsizYol(bugun), yeni: yeniYol(bugun) });
if (t3.yeni.yanlis > 0) hata++;

// Sipariş katalog yenilenmeden önceki görselle geliyor (Erikli 5 L: "…ERIKLI-5L-01.jpg"),
// ad kısa. Ürün katalogda; raf etiketine sormadan bulunmalı.
const gecmis = ctx.JB_GORSEL_GECMISI || {};
const bugunId = new Map(bugun.map((p) => [String(p.id).toLowerCase(), p]));
const eskiGorselSatir = [];
Object.keys(gecmis).forEach((k) => {
    const ids = Array.isArray(gecmis[k]) ? gecmis[k] : [gecmis[k]];
    if (ids.length !== 1) return;
    const p = bugunId.get(ids[0]);
    if (!p || !p.name) return;
    eskiGorselSatir.push({ ad: E.kisaAd(p.name), gorsel: 'https://cdn.getir.com/product/' + k + '.jpg', dogru: p });
});
if (eskiGorselSatir.length) {
    const t4 = olc('Sipariş: katalogdan düşmüş eski görsel, kısa ad', eskiGorselSatir, { eski: eskiYol(bugun), rafsz: rafsizYol(bugun), yeni: yeniYol(bugun) });
    if (t4.yeni.yanlis > 0 || t4.rafsz.yanlis > 0) hata++;
}

// Kullanıcının örneği
const su = (re) => bugun.find((p) => re.test(p.name));
// "%18" ölçü değil: kısa adın sayıları katalog adında da varsa çelişki yok
const krema = su(/^İçim %18 Yağlı Yemeklik Krema \(200 ml\)$/);
if (krema) {
    const k = olc('Örnek: "İçim %18 Yağlı Yemeklik Krema" kısa adla', [{ ad: 'İçim %18 Yağlı Yemeklik Krema', gorsel: krema.image, dogru: krema }], { rafsz: rafsizYol(bugun), yeni: yeniYol(bugun) });
    if (k.rafsz.dogru !== 1 || k.yeni.dogru !== 1) hata++;
}
const ornekler = [
    [su(/^Erikli Doğal Kaynak Suyu \(5 L\)$/), su(/^Erikli Doğal Kaynak Suyu \(1,5 L\)$/)],
    [su(/^Kuzeyden Doğal Mineralli Su \(5 L\)$/), su(/^Kuzeyden Doğal Mineralli Su \(1,5 L\)$/)]
].filter((c) => c[0] && c[1]);
const ornekSatir = [];
ornekler.forEach((c) => {
    ornekSatir.push({ ad: c[0].name, gorsel: c[1].image, dogru: c[0] });
    ornekSatir.push({ ad: c[1].name, gorsel: c[0].image, dogru: c[1] });
});
const o = olc('Örnek: Erikli ve Kuzeyden 5 L / 1,5 L görselleri yer değiştirdi', ornekSatir, { eski: eskiYol(bugun), rafsz: rafsizYol(bugun), yeni: yeniYol(bugun) });
if (o.yeni.yanlis > 0 || o.yeni.dogru !== ornekSatir.length) hata++;
// Kullanıcının örneği: sipariş "Erikli Doğal Kaynak Suyu", görsel katalog yenilenmeden önceki
const erikli = su(/^Erikli Doğal Kaynak Suyu \(5 L\)$/);
const erikliEski = Object.keys(gecmis).find((k) => /erikli-5l/.test(k));
if (erikli && erikliEski) {
    const e5 = olc('Örnek: "Erikli Doğal Kaynak Suyu" eski 5 L görseliyle', [{ ad: 'Erikli Doğal Kaynak Suyu', gorsel: 'https://cdn.getir.com/product/' + erikliEski.toUpperCase() + '.jpg', dogru: erikli }], { rafsz: rafsizYol(bugun) });
    if (e5.rafsz.dogru !== 1) hata++;
}

console.log(hata ? '\n✗ Yeni yol bir senaryoda kötüleşti' : '\n✓ Yeni yolda yanlış eşleşme yok');
process.exit(hata ? 1 : 0);
