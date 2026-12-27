/**
 * Ürün listesi: panel satırını products.json biçimine çevirme ve korumalar
 * ============================================================================
 * Saf fonksiyonlar; sunucu (index.js) ve yayın betiği (araclar/katalog-yayinla.js)
 * aynı dosyayı kullanır, liste iki kez aynı kurallarla denetlenir.
 *
 * `donustur`, admin sayfasındaki "Raf Etiketlerini Çek"in dönüştürücüsüyle
 * (Asistan arka-plan/raf-etiketi.js convertShelfLabelToProductFormat) aynı
 * sonucu verir. Tek fark: raf alanı her zaman "-" yazılır, depo herkese açık.
 * ============================================================================
 */
'use strict';

const KIMLIK = /^[0-9a-f]{24}$/;
const GORSEL = /^https:\/\/([a-z0-9-]+\.)*(getir\.com|getirapi\.com|placeholder\.com)\//;

const KATEGORI_IPUCU = [
    ['yoğurt', 'Süt Ürünleri'], ['süt', 'Süt Ürünleri'], ['peynir', 'Süt Ürünleri'], ['ekmek', 'Fırın'],
    ['su', 'İçecek'], ['cola', 'İçecek'], ['çay', 'İçecek'], ['kahve', 'İçecek'],
    ['meyve', 'Meyve & Sebze'], ['sebze', 'Meyve & Sebze'],
];

const ATLA = new Set([
    'yoğurt', 'yogurt', 'sade', 'tam', 'yarım', 'yağlı', 'yagli', 'kaymaksız', 'kaymaksiz',
    'çay', 'cay', 'su', 'ekmek', 'peynir', 'peyniri', 'süt', 'sütü',
    'meyve', 'sebze', 'kahve', 'cola', 'kola', 'içecek', 'icecek',
    'ürün', 'nektarı', 'nektari', 'suyu', 'yağ', 'yag', 'yağı',
    'un', 'şeker', 'seker', 'tuz', 'makarna', 'pirinç', 'pirinc',
    'bulgur', 'mercimek', 'nohut', 'fasulye', 'salça', 'salca',
    'sirke', 'sos', 'bisküvi', 'biskuvi', 'çikolata', 'cikolata',
    'gofret', 'kraker', 'kek', 'cips', 'kuruyemiş', 'dondurma',
    'kağıt', 'kagit', 'havlu', 'bez', 'deterjan', 'sabun',
    'şampuan', 'sampuan', 'duş', 'dus', 'jel', 'jeli',
    'diş', 'dis', 'macun', 'macunu', 'fırça', 'firca', 'meyvesuyu',
]);

const temizMetin = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>\u2028\u2029]/g, ' ').trim().slice(0, n);

/** [kimlik, ad, görsel, [barkod]] → products.json kaydı; geçersizse null */
function donustur(satir) {
    if (!Array.isArray(satir)) return null;
    const id = String(satir[0] || '').toLowerCase();
    const ad = temizMetin(satir[1], 300);
    if (!KIMLIK.test(id) || !ad || ad.includes('http')) return null;
    const gorsel = typeof satir[2] === 'string' && GORSEL.test(satir[2]) ? satir[2].slice(0, 500) : '';
    const kodlar = (Array.isArray(satir[3]) ? satir[3] : []).slice(0, 60)
        .map((b) => temizMetin(b, 60)).filter((b) => b && !b.includes('http') && !b.includes('://'));

    const kucuk = ad.toLowerCase();
    const ipucu = KATEGORI_IPUCU.find((k) => kucuk.includes(k[0]));
    const kelimeler = ad.split(/\s+/);
    const marka = /^[A-ZÇĞİÖŞÜ]/.test(kelimeler[0]) ? kelimeler[0] : '';
    const boy = ad.match(/\(([^)]+)\)$/) || ad.match(/\(([^)]+)\)/);
    let cesit = '';
    const on = (ad.includes('(') ? ad.split('(')[0].trim() : ad).split(/\s+/);
    for (let i = on.length - 1; on.length > 1 && i >= 0; i--) {
        const sade = on[i].toLowerCase().replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c');
        if (!ATLA.has(sade) && /^[A-ZÇĞİÖŞÜ]/.test(on[i]) && on[i] !== marka) { cesit = on[i]; break; }
    }
    return {
        id, name: ad, category: ipucu ? ipucu[1] : 'Genel', brand: marka, description: ad, image: gorsel,
        barcodes: kodlar.map((code, i) => ({ code, size: i === 0 && boy ? boy[1].trim() : '', type: 'CUSTOM', variant: i === 0 ? cesit : '' })),
        shelf: '-', price: null, stock: null,
    };
}

const kodlari = (u) => (Array.isArray(u.barcodes) ? u.barcodes : []).map((b) => String((b && b.code) || '')).filter(Boolean).sort().join('|');

/** Yeni liste eskisine göre: kaç yeni, değişen, düşen */
function karsilastir(eski, yeni) {
    const e = new Map((eski || []).filter((u) => u && u.id).map((u) => [String(u.id).toLowerCase(), u]));
    const o = { sayi: yeni.length, eski: e.size, yeni: 0, degisen: 0, dusen: 0, adDegisen: 0, barkodGiden: 0 };
    const var_ = new Set();
    yeni.forEach((u) => {
        var_.add(u.id);
        const x = e.get(u.id);
        if (!x) { o.yeni++; return; }
        const ad = String(x.name || '') !== u.name;
        const kod = kodlari(x) !== kodlari(u);
        if (ad) o.adDegisen++;
        if (kodlari(x) && !kodlari(u)) o.barkodGiden++;
        if (ad || kod || String(x.image || '') !== u.image) o.degisen++;
    });
    e.forEach((u, id) => { if (!var_.has(id)) o.dusen++; });
    return o;
}

/**
 * Neler değişti: admin sayfasındaki "17 yeni, 37 değişen" penceresi.
 * Ölçü `karsilastir` ile aynı; sayılar birbirini tutar.
 */
function farklar(eski, yeni) {
    const e = new Map((eski || []).filter((u) => u && u.id).map((u) => [String(u.id).toLowerCase(), u]));
    const kod = (u) => (Array.isArray(u.barcodes) ? u.barcodes : []).map((b) => String((b && b.code) || '')).filter(Boolean);
    const kisa = (u) => ({ id: String(u.id).toLowerCase(), ad: String(u.name || ''), gorsel: String(u.image || ''), kod: kod(u) });
    const o = { yeni: [], degisen: [], dusen: [] };
    const var_ = new Set();
    yeni.forEach((u) => {
        var_.add(u.id);
        const x = e.get(u.id);
        if (!x) { o.yeni.push(kisa(u)); return; }
        const k = kisa(u);
        if (String(x.name || '') !== u.name) k.eskiAd = String(x.name || '');
        if (String(x.image || '') !== u.image) k.eskiGorsel = String(x.image || '');
        if (kodlari(x) !== kodlari(u)) {
            const a = kod(x), b = kod(u);
            k.eklenen = b.filter((c) => !a.includes(c));
            k.silinen = a.filter((c) => !b.includes(c));
        }
        if ('eskiAd' in k || 'eskiGorsel' in k || k.eklenen) o.degisen.push(k);
    });
    e.forEach((u, id) => { if (!var_.has(id)) o.dusen.push(kisa(u)); });
    return o;
}

/**
 * Korumalar. Boş dizi: yayınlanabilir. Doluysa liste bekletilir, site eski
 * listeyle çalışmaya devam eder; admin isterse yine de yayınlar.
 */
function sakincalar(o, gecersiz = 0) {
    const s = [];
    if (!o.eski) s.push('Sitedeki liste okunamadı, karşılaştırılamadı');
    if (o.sayi < 1000) s.push('Listede yalnız ' + o.sayi + ' ürün var');
    if (o.dusen > Math.max(50, o.eski * 0.01)) s.push(o.dusen + ' ürün listeden düşmüş');
    if (o.barkodGiden > 50) s.push(o.barkodGiden + ' ürünün barkodu boş gelmiş');
    if (o.eski && o.adDegisen > o.eski * 0.1) s.push(o.adDegisen + ' ürünün adı değişmiş');
    if (o.eski && o.degisen > o.eski * 0.3) s.push(o.degisen + ' ürün birden değişmiş');
    if (gecersiz > 20) s.push(gecersiz + ' satır okunamadı');
    return s;
}

/** Dışarıdan gelen hazır liste biçimi (yayın betiği): bozuk kayıt varsa hata metni */
function bicimHatasi(liste) {
    if (!Array.isArray(liste) || !liste.length) return 'liste boş';
    const gorulen = new Set();
    for (const u of liste) {
        const d = u && donustur([u.id, u.name, u.image, (u.barcodes || []).map((b) => b && b.code)]);
        if (!d || JSON.stringify(d) !== JSON.stringify(u)) return 'bozuk kayıt';
        if (gorulen.has(u.id)) return 'aynı ürün iki kez';
        gorulen.add(u.id);
    }
    return '';
}

module.exports = { donustur, karsilastir, farklar, sakincalar, bicimHatasi, KIMLIK };
