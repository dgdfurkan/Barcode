#!/usr/bin/env node
/**
 * Jet Barkod Terminal Köprüsü
 * ============================================================================
 *
 * NE YAPAR
 * El terminaline (SUNMI, Getir Terminal) adb ile bağlanır ve bu bilgisayarda
 * yalnız Jet Barkod sayfalarının erişebildiği küçük bir yerel sunucu açar.
 * Sayfa ekranı okur, düğmeye dokunur, barkodu tarayıcı kanalından gönderir.
 *
 * KARAR VERMEZ
 * Hangi ekranda ne yapılacağı Siparişler sayfasında (js/terminal-oto.js).
 * Köprü yalnız cihaz işlerini yapar; bu yüzden güncellemesi nadiren gerekir.
 *
 * GÜVENLİK
 * - Yalnız 127.0.0.1'i dinler; ağdaki başka cihaz bağlanamaz.
 * - Yalnız Jet Barkod kaynaklarından gelen tarayıcı isteğine cevap verir.
 * - Parola, jeton ya da oturum bilgisi görmez, saklamaz.
 *
 * ÇALIŞTIRMA
 *   node kopru.js            (Node 16 ve üstü, ek paket gerekmez)
 *   adb bulunamazsa platform-tools klasörünü bu dosyanın yanına koyun.
 * ============================================================================
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const SURUM = '1.3.0';
const PORT = Number(process.env.JB_KOPRU_PORT) || 47123;
const UYGULAMA = 'com.getir.terminal';
const TARAYICI_YAYINI = 'com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED';
const IZINLI_KAYNAK = [
    'https://jetbarkod.com.tr',
    'https://www.jetbarkod.com.tr',
    'http://localhost:8899',
    'http://127.0.0.1:8899'
];
const KLASOR = __dirname;
const AYAR_DOSYASI = path.join(KLASOR, 'kopru-ayar.json');
const KAYIT_KLASORU = path.join(KLASOR, 'kayit');

// ---------------------------------------------------------------------------
// Kayıt
// ---------------------------------------------------------------------------

function ikiHane(n) { return String(n).padStart(2, '0'); }
function gun(d) { return d.getFullYear() + '-' + ikiHane(d.getMonth() + 1) + '-' + ikiHane(d.getDate()); }
function saat(d) { return ikiHane(d.getHours()) + ':' + ikiHane(d.getMinutes()) + ':' + ikiHane(d.getSeconds()); }

function kaydet(metin) {
    const d = new Date();
    const satir = saat(d) + '  ' + metin;
    console.log(satir);
    try {
        fs.mkdirSync(KAYIT_KLASORU, { recursive: true });
        fs.appendFileSync(path.join(KAYIT_KLASORU, gun(d) + '.log'), satir + os.EOL);
    } catch (e) { /* kayıt yazılamasa da köprü çalışır */ }
}

/* Bugünkü kaydın son satırları: sayfa sorun anında hesaptaki tanıya ekler */
function sonKayitlar() {
    try {
        const s = fs.readFileSync(path.join(KAYIT_KLASORU, gun(new Date()) + '.log'), 'utf8').split(/\r?\n/).filter(Boolean);
        return s.slice(-200);
    } catch (e) { return []; }
}

function eskiKayitlariSil() {
    try {
        const sinir = Date.now() - 7 * 864e5;
        fs.readdirSync(KAYIT_KLASORU).forEach(function (f) {
            const p = path.join(KAYIT_KLASORU, f);
            if (fs.statSync(p).mtimeMs < sinir) fs.unlinkSync(p);
        });
    } catch (e) { /* klasör yoksa sorun yok */ }
}

// ---------------------------------------------------------------------------
// Ayar (yalnız hatırlanan Wi-Fi adresi)
// ---------------------------------------------------------------------------

function ayarOku() {
    try { return JSON.parse(fs.readFileSync(AYAR_DOSYASI, 'utf8')) || {}; } catch (e) { return {}; }
}
function ayarYaz(yeni) {
    const a = Object.assign(ayarOku(), yeni);
    try { fs.writeFileSync(AYAR_DOSYASI, JSON.stringify(a, null, 2)); } catch (e) { /* yoksay */ }
    return a;
}

// ---------------------------------------------------------------------------
// adb
// ---------------------------------------------------------------------------

function adbBul() {
    const pencere = process.platform === 'win32';
    const ad = pencere ? 'adb.exe' : 'adb';
    const adaylar = [];
    if (process.env.ADB) adaylar.push(process.env.ADB);
    adaylar.push(path.join(KLASOR, 'platform-tools', ad));
    if (pencere) {
        if (process.env.LOCALAPPDATA) adaylar.push(path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', ad));
        adaylar.push('C:\\platform-tools\\' + ad);
    } else {
        adaylar.push(path.join(os.homedir(), 'Library', 'Android', 'sdk', 'platform-tools', ad));
        adaylar.push(path.join(os.homedir(), 'Android', 'Sdk', 'platform-tools', ad));
        adaylar.push('/opt/homebrew/bin/adb', '/usr/local/bin/adb', '/usr/bin/adb');
    }
    for (const a of adaylar) { try { if (fs.existsSync(a)) return a; } catch (e) { /* sonraki */ } }
    return ad; // PATH'te olabilir
}

const ADB = adbBul();

/* adb komutları sırayla: aynı anda iki ekran dökümü cihazı şaşırtıyor */
let kuyruk = Promise.resolve();
function adbHemen(args, sure) {
    return new Promise(function (coz) {
        execFile(ADB, args, { timeout: sure || 15000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
            function (hata, cikti, hataCikti) {
                coz({ tamam: !hata, cikti: String(cikti || ''), hata: hata ? String(hataCikti || hata.message || hata) : '' });
            });
    });
}
function adb(args, sure) {
    const is = kuyruk.then(function () { return adbHemen(args, sure); });
    kuyruk = is.catch(function () {});
    return is;
}

let seciliCihaz = null;   // adb -s için seri ya da ip:port
let sonCihazHatasi = '';
let kabloDurumu = '';     // kablo adb listesinde ama hazır değilse: unauthorized, offline

async function cihazlar() {
    const r = await adb(['devices'], 6000);
    if (!r.tamam) return { liste: [], hata: r.hata.includes('ENOENT') ? 'adb bulunamadı' : r.hata };
    const liste = r.cikti.split(/\r?\n/).slice(1).map(function (s) {
        const p = s.trim().split(/\s+/);
        return p.length >= 2 ? { seri: p[0], durum: p[1] } : null;
    }).filter(Boolean);
    return { liste: liste, hata: '' };
}

async function cihazSec() {
    const c = await cihazlar();
    if (c.hata) { seciliCihaz = null; sonCihazHatasi = c.hata; kabloDurumu = ''; return null; }
    const kablo = c.liste.find(function (x) { return !/:\d+$/.test(x.seri); });
    kabloDurumu = kablo && kablo.durum !== 'device' ? kablo.durum : '';
    const hazir = c.liste.filter(function (x) { return x.durum === 'device'; });
    if (!hazir.length) {
        seciliCihaz = null;
        sonCihazHatasi = c.liste.some(function (x) { return x.durum === 'unauthorized'; })
            ? 'Cihaz bu bilgisayara izin vermedi (ekrandaki soruyu onaylayın)'
            : 'Cihaz bağlı değil';
        return null;
    }
    /* Kablo varsa önce kablo: ekran okuması Wi-Fi'dan belirgin hızlı */
    const ip = ayarOku().ip;
    const usb = hazir.find(function (x) { return !/:\d+$/.test(x.seri); });
    const wifi = ip ? hazir.find(function (x) { return x.seri === ip + ':5555'; }) : null;
    const once = seciliCihaz;
    seciliCihaz = (usb || wifi || hazir[0]).seri;
    if (once && once !== seciliCihaz) kaydet('Bağlantı değişti: ' + (usb && seciliCihaz === usb.seri ? 'kablo' : 'Wi-Fi'));
    sonCihazHatasi = '';
    return seciliCihaz;
}

/* es: sırayı beklemeden, öncekilerle aynı anda. Yalnız barkod yayını için:
   Android 7'de her yayın 1 sn'den uzun sürüyor, peş peşe okutmada üst üste
   binebilir. Aralığı sayfa ayarlar. */
async function kabuk(komut, sure, ham, es) {
    if (!seciliCihaz && !(await cihazSec())) return { tamam: false, cikti: '', hata: sonCihazHatasi };
    const tur = ham ? 'exec-out' : 'shell';
    const calistir = es ? adbHemen : adb;
    let r = await calistir(['-s', seciliCihaz, tur, komut], sure);
    if (!r.tamam && /not found|offline|no devices|closed/i.test(r.hata)) {
        if (await cihazSec()) r = await calistir(['-s', seciliCihaz, tur, komut], sure);
    }
    return r;
}

/* Kabuğa giden tek parça metin: tek tırnak içinde, içindeki tek tırnak kaçışlı */
function tirnak(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }

// ---------------------------------------------------------------------------
// Wi-Fi: kopan kablo yüzünden kendiliğinden yeniden bağlanma
// ---------------------------------------------------------------------------

let baglaniyor = false;
async function wifiNobet() {
    if (baglaniyor) return;
    const c = await cihazlar();
    // Kablo takıldıysa ya da çıktıysa seçim yenilenir
    const usb = c.liste.find(function (x) { return x.durum === 'device' && !/:\d+$/.test(x.seri); });
    if (usb ? seciliCihaz !== usb.seri : (seciliCihaz && !/:\d+$/.test(seciliCihaz))) await cihazSec();
    const ip = ayarOku().ip;
    if (!ip) return;
    if (c.liste.some(function (x) { return x.seri === ip + ':5555' && x.durum === 'device'; })) return;
    baglaniyor = true;
    try {
        const r = await adb(['connect', ip + ':5555'], 6000);
        if (/connected to/i.test(r.cikti)) kaydet('Wi-Fi bağlantısı kuruldu: ' + ip);
    } finally { baglaniyor = false; }
}

async function kablosuzaGec() {
    const c = await cihazlar();
    const usb = c.liste.find(function (x) { return x.durum === 'device' && !/:\d+$/.test(x.seri); });
    if (!usb) return { tamam: false, hata: 'Kabloyla bağlı cihaz yok' };
    const ipR = await adb(['-s', usb.seri, 'shell', 'ip -f inet addr show wlan0'], 6000);
    const m = /inet (\d+\.\d+\.\d+\.\d+)/.exec(ipR.cikti);
    if (!m) return { tamam: false, hata: 'Cihaz Wi-Fi\'a bağlı değil' };
    await adb(['-s', usb.seri, 'tcpip', '5555'], 8000);
    await new Promise(function (r) { setTimeout(r, 2500); });
    const r = await adb(['connect', m[1] + ':5555'], 8000);
    ayarYaz({ ip: m[1] });
    kaydet('Kablosuza geçildi: ' + m[1] + ' (' + r.cikti.trim() + ')');
    await cihazSec();
    return { tamam: true, ip: m[1], cikti: r.cikti.trim() };
}

async function wifiBaglan(ip) {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(String(ip || ''))) return { tamam: false, hata: 'Geçersiz adres' };
    const r = await adb(['connect', ip + ':5555'], 8000);
    const tamam = /connected to/i.test(r.cikti);
    if (tamam) ayarYaz({ ip: ip });
    kaydet('Wi-Fi bağlan ' + ip + ': ' + (r.cikti.trim() || r.hata));
    await cihazSec();
    return { tamam: tamam, cikti: r.cikti.trim(), hata: tamam ? '' : (r.cikti.trim() || r.hata) };
}

// ---------------------------------------------------------------------------
// Cihaz bilgisi
// ---------------------------------------------------------------------------

let bilgiOnbellek = { zaman: 0, veri: null };

/* Bilgisayarın yerel ağ adresi: sayfa terminal adresinin ilk üç parçasını
   buradan doldurur, kullanıcı yalnız son sayıyı yazar. Ağ taranmaz. */
function yerelAg() {
    const sanal = /vethernet|virtualbox|vmware|vmnet|hyper-v|wsl|docker|loopback|bluetooth|utun|bridge|tailscale|zerotier|vpn/i;
    const ozel = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
    const adaylar = [];
    const ag = os.networkInterfaces();
    Object.keys(ag).forEach(function (ad) {
        if (sanal.test(ad)) return;
        (ag[ad] || []).forEach(function (a) {
            const ipv4 = a.family === 'IPv4' || a.family === 4;
            if (ipv4 && !a.internal && ozel.test(a.address)) adaylar.push({ ad: ad, ip: a.address });
        });
    });
    if (!adaylar.length) return null;
    const secilen = adaylar.find(function (x) { return /wi-?fi|wlan|kablosuz|wireless|ethernet|^en\d/i.test(x.ad); }) || adaylar[0];
    return { ip: secilen.ip, onek: secilen.ip.split('.').slice(0, 3).join('.') + '.' };
}

async function durum() {
    const seri = await cihazSec();
    const temel = { surum: SURUM, adb: ADB, cihaz: null, hata: sonCihazHatasi, kablo: kabloDurumu, bilgisayar: yerelAg(), kayitliIp: ayarOku().ip || '' };
    if (!seri) return temel;
    if (bilgiOnbellek.veri && bilgiOnbellek.veri.seri === seri && Date.now() - bilgiOnbellek.zaman < 15000) {
        temel.cihaz = bilgiOnbellek.veri;
        return temel;
    }
    const r = await kabuk('getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release; ' +
        'dumpsys battery | grep -E "level|powered"; dumpsys package ' + UYGULAMA + ' | grep -m1 versionName; ' +
        'ip -f inet addr show wlan0 | grep -m1 inet', 10000);
    if (!r.tamam) { temel.hata = r.hata || 'Cihaz cevap vermedi'; return temel; }
    const s = r.cikti.split(/\r?\n/).map(function (x) { return x.trim(); });
    const bul = function (re) { for (const x of s) { const m = re.exec(x); if (m) return m[1]; } return ''; };
    const veri = {
        seri: seri,
        baglanti: /:\d+$/.test(seri) ? 'wifi' : 'usb',
        uretici: s[0] || '',
        model: s[1] || '',
        android: s[2] || '',
        pil: Number(bul(/^level:\s*(\d+)/)) || null,
        sarj: s.some(function (x) { return /powered:\s*true/.test(x); }),
        usbGuc: s.some(function (x) { return /^USB powered:\s*true/.test(x); }),
        uygulama: bul(/versionName=(\S+)/),
        ip: bul(/inet (\d+\.\d+\.\d+\.\d+)/)
    };
    bilgiOnbellek = { zaman: Date.now(), veri: veri };
    temel.cihaz = veri;
    return temel;
}

// ---------------------------------------------------------------------------
// Ekran
// ---------------------------------------------------------------------------

function xmlCoz(s) {
    return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); }).replace(/&amp;/g, '&');
}

function ekranCoz(xml) {
    const ogeler = [];
    let paket = '';
    const re = /<node\b([^>]*?)\/?>/g;
    let m;
    while ((m = re.exec(xml))) {
        const a = m[1];
        const al = function (ad) { const x = new RegExp('\\s' + ad + '="([^"]*)"').exec(a); return x ? xmlCoz(x[1]) : ''; };
        if (!paket) paket = al('package');
        const t = al('text');
        const d = al('content-desc');
        const c = al('clickable') === 'true';
        if (!t && !d && !c) continue;
        const b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(al('bounds'));
        if (!b) continue;
        const s = [Number(b[1]), Number(b[2]), Number(b[3]), Number(b[4])];
        if (s[2] <= s[0] || s[3] <= s[1]) continue;
        ogeler.push({
            t: t, d: d, r: al('resource-id'), s: s, c: c,
            e: al('enabled') !== 'false',
            p: al('password') === 'true'
        });
    }
    return { paket: paket, ogeler: ogeler };
}

async function ekran() {
    const t0 = Date.now();
    // exec-out şart: shell ile /dev/tty dökümü çıktıya gelmiyor
    let r = await kabuk('uiautomator dump /dev/tty', 15000, true);
    // Ekran tam değişirken döküm boş dönebiliyor: bir kez daha
    if (r.tamam && r.cikti.indexOf('<hierarchy') === -1) r = await kabuk('uiautomator dump /dev/tty', 15000, true);
    if (!r.tamam || r.cikti.indexOf('<hierarchy') === -1) {
        return { tamam: false, hata: r.hata || 'Ekran okunamadı', sure: Date.now() - t0 };
    }
    const e = ekranCoz(r.cikti);
    return { tamam: true, paket: e.paket, ogeler: e.ogeler, sure: Date.now() - t0, zaman: Date.now() };
}

// ---------------------------------------------------------------------------
// Eylemler
// ---------------------------------------------------------------------------

async function dokun(x, y, neden) {
    x = Math.round(Number(x)); y = Math.round(Number(y));
    if (!isFinite(x) || !isFinite(y) || x < 0 || y < 0 || x > 4000 || y > 4000) return { tamam: false, hata: 'Geçersiz nokta' };
    const r = await kabuk('input tap ' + x + ' ' + y, 8000);
    kaydet('Dokun ' + x + ',' + y + (neden ? ' (' + neden + ')' : '') + (r.tamam ? '' : ' HATA ' + r.hata));
    return { tamam: r.tamam, hata: r.hata };
}

async function okut(veri, neden) {
    veri = String(veri || '');
    if (!veri || veri.length > 300 || /[^\x20-\x7e]/.test(veri) || veri.indexOf("'") !== -1) {
        return { tamam: false, hata: 'Geçersiz barkod' };
    }
    const r = await kabuk('am broadcast -a ' + TARAYICI_YAYINI + ' --es data ' + tirnak(veri), 8000, false, true);
    const tamam = r.tamam && /Broadcast completed/.test(r.cikti);
    kaydet('Okut ' + veri + (neden ? ' (' + neden + ')' : '') + (tamam ? '' : ' HATA ' + (r.hata || r.cikti)));
    return { tamam: tamam, hata: tamam ? '' : (r.hata || 'Yayın gönderilemedi') };
}

async function yenidenAc(neden) {
    await kabuk('am force-stop ' + UYGULAMA, 8000);
    await new Promise(function (r) { setTimeout(r, 1200); });
    const r = await kabuk('monkey -p ' + UYGULAMA + ' -c android.intent.category.LAUNCHER 1', 10000);
    kaydet('Uygulama yeniden açıldı' + (neden ? ' (' + neden + ')' : ''));
    return { tamam: r.tamam, hata: r.hata };
}

async function oneAl() {
    const r = await kabuk('monkey -p ' + UYGULAMA + ' -c android.intent.category.LAUNCHER 1', 10000);
    return { tamam: r.tamam, hata: r.hata };
}

// ---------------------------------------------------------------------------
// Sunucu
// ---------------------------------------------------------------------------

function cevap(res, kod, govde, kaynak) {
    const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Vary': 'Origin' };
    if (kaynak) h['Access-Control-Allow-Origin'] = kaynak;
    res.writeHead(kod, h);
    res.end(JSON.stringify(govde));
}

function govdeOku(req) {
    return new Promise(function (coz) {
        let s = '';
        req.on('data', function (p) { s += p; if (s.length > 1e5) req.destroy(); });
        req.on('end', function () { try { coz(s ? JSON.parse(s) : {}); } catch (e) { coz({}); } });
        req.on('error', function () { coz({}); });
    });
}

function bekle(ms) { return new Promise(function (r) { setTimeout(r, Math.min(Math.max(0, Number(ms) || 0), 15000)); }); }

const sunucu = http.createServer(async function (req, res) {
    const kaynak = req.headers.origin || '';
    const host = String(req.headers.host || '');
    // Yalnız yerel ad: başka bir alan adı bu köprüye yönlendirilemesin
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) { res.writeHead(403); res.end(); return; }
    if (kaynak && IZINLI_KAYNAK.indexOf(kaynak) === -1) { res.writeHead(403); res.end(); return; }
    const izinli = kaynak && IZINLI_KAYNAK.indexOf(kaynak) !== -1 ? kaynak : '';

    if (req.method === 'OPTIONS') {
        const h = {
            'Access-Control-Allow-Origin': izinli,
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
            'Access-Control-Max-Age': '600',
            'Vary': 'Origin'
        };
        if (req.headers['access-control-request-private-network']) h['Access-Control-Allow-Private-Network'] = 'true';
        res.writeHead(204, h);
        res.end();
        return;
    }
    if (!izinli) { res.writeHead(403); res.end(); return; }

    const url = new URL(req.url, 'http://127.0.0.1');
    const yol = url.pathname;
    try {
        if (req.method === 'GET' && yol === '/durum') return cevap(res, 200, await durum(), izinli);
        if (req.method === 'GET' && yol === '/ekran') {
            await bekle(url.searchParams.get('once'));
            return cevap(res, 200, await ekran(), izinli);
        }
        if (req.method === 'GET' && yol === '/kayitlar') return cevap(res, 200, { satirlar: sonKayitlar() }, izinli);
        if (req.method === 'GET' && yol === '/bekle') {
            await bekle(url.searchParams.get('ms'));
            return cevap(res, 200, { tamam: true }, izinli);
        }
        if (req.method === 'POST') {
            const g = await govdeOku(req);
            if (yol === '/dokun') return cevap(res, 200, await dokun(g.x, g.y, g.neden), izinli);
            if (yol === '/okut') return cevap(res, 200, await okut(g.veri, g.neden), izinli);
            if (yol === '/yeniden-ac') return cevap(res, 200, await yenidenAc(g.neden), izinli);
            if (yol === '/one-al') return cevap(res, 200, await oneAl(), izinli);
            if (yol === '/kablosuz') return cevap(res, 200, await kablosuzaGec(), izinli);
            if (yol === '/baglan') return cevap(res, 200, await wifiBaglan(g.ip), izinli);
            if (yol === '/kayit') { kaydet('Sayfa: ' + String(g.metin || '').slice(0, 300)); return cevap(res, 200, { tamam: true }, izinli); }
        }
        cevap(res, 404, { tamam: false, hata: 'Bilinmeyen istek' }, izinli);
    } catch (e) {
        cevap(res, 500, { tamam: false, hata: String(e && e.message || e) }, izinli);
    }
});

sunucu.on('error', function (e) {
    if (e.code === 'EADDRINUSE') console.log('Köprü zaten çalışıyor (port ' + PORT + '). Bu pencereyi kapatabilirsiniz.');
    else console.log('Köprü başlatılamadı: ' + e.message);
    process.exit(1);
});

sunucu.listen(PORT, '127.0.0.1', async function () {
    eskiKayitlariSil();
    console.log('Jet Barkod Terminal Köprüsü ' + SURUM);
    console.log('adb: ' + ADB);
    const c = await cihazlar();
    if (c.hata) {
        console.log('');
        console.log('UYARI: ' + c.hata + '.');
        console.log('Android platform-tools klasörünü bu dosyanın yanına koyun:');
        console.log('  ' + path.join(KLASOR, 'platform-tools'));
    }
    kaydet('Köprü başladı, port ' + PORT);
    console.log('Bu pencere açık kaldığı sürece köprü çalışır.');
    setInterval(wifiNobet, 10000);
    wifiNobet();
});
