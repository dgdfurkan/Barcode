/**
 * Jet Barkod Asistan'ı siteden güncelleme
 * ============================================================================
 *
 * NEDEN
 * Asistan Chrome mağazasında değil, klasörden ("paketlenmemiş") kurulu.
 * Chrome böyle eklentiyi kendisi güncellemiyor; her sürümde ZIP indirip
 * açmak gerekiyordu. Silip kurmak da ayarları siliyordu.
 *
 * NASIL
 * Kullanıcı Asistan'ın klasörünü bir kez seçer (Yardımcılar > Jet Barkod
 * Asistan). Chrome "düzenlemeye izin verilsin mi" diye sorar; "Her ziyarette
 * izin ver" seçilirse bir daha sormaz. Sonra Jet Barkod'un herhangi bir
 * sayfası açıldığında:
 *   1. eklentiler/asistan-surum.json okunur (paketleme betiği üretir:
 *      sürüm + her dosyanın SHA-256 parmak izi).
 *   2. Klasördeki manifest daha eskiyse yalnız DEĞİŞEN dosyalar indirilir,
 *      parmak izi tutmayan dosya yazılmaz.
 *   3. manifest.json en son yazılır: yarıda kalan güncellemede sürüm eski
 *      kalır, bir sonraki açılışta kalan dosyalar tamamlanır.
 *   4. Asistan'a "kendini yenile" denir (arka-plan/kendini-guncelle.js).
 *      Yenileme ayarları silmez; chrome.storage yalnız kaldırmada silinir.
 *
 * GÜVENLİK
 * Kaynak bugün ZIP'in indirildiği yerle aynı (jetbarkod.com.tr). Yalnız
 * listedeki dosyalar, yalnız seçilen klasörün içine yazılır; yol ".." ya da
 * gizli dosya içeremez. Klasördeki eklenti "Jet Barkod Asistan" değilse
 * hiçbir şey yazılmaz.
 *
 * JBAsistanGuncelle.destekVar() → bool
 * JBAsistanGuncelle.durum() → Promise<{destek, bagli, klasor, izin, klasorSurum}>
 * JBAsistanGuncelle.klasorSec() → Promise<{ok, sebep?, surum?}>   (tıklamayla)
 * JBAsistanGuncelle.guncelle({izinIste, ilerleme}) → Promise<sonuç>
 * JBAsistanGuncelle.otomatik() → sayfa açılışında sessiz deneme
 * ============================================================================
 */
(function (global) {
    'use strict';

    if (global.JBAsistanGuncelle) return;

    var TUTAMAK = 'asistanKlasor';
    var AD = 'Jet Barkod Asistan';
    var LISTE = '/eklentiler/asistan-surum.json';
    var KAYNAK = '/jet-barkod-asistan/';
    var KILIT = 'jb_asistan_guncelle_kilit';
    var YOL = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

    function destekVar() {
        return !!(global.isSecureContext && typeof global.showDirectoryPicker === 'function' && global.JBKv && global.crypto && global.crypto.subtle);
    }

    /** "1.0.10" > "1.0.9" */
    function buyuk(a, b) {
        var x = String(a || '0').split('.').map(Number);
        var y = String(b || '0').split('.').map(Number);
        for (var i = 0; i < Math.max(x.length, y.length); i++) {
            var p = x[i] || 0, q = y[i] || 0;
            if (p !== q) return p > q;
        }
        return false;
    }

    async function sha256(tampon) {
        var h = await global.crypto.subtle.digest('SHA-256', tampon);
        return Array.prototype.map.call(new Uint8Array(h), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    }

    async function dosyaOku(kok, yol) {
        try {
            var parca = yol.split('/');
            var ad = parca.pop();
            var d = kok;
            for (var i = 0; i < parca.length; i++) d = await d.getDirectoryHandle(parca[i]);
            var f = await (await d.getFileHandle(ad)).getFile();
            return await f.arrayBuffer();
        } catch (e) { return null; }
    }

    async function dosyaYaz(kok, yol, tampon) {
        var parca = yol.split('/');
        var ad = parca.pop();
        var d = kok;
        for (var i = 0; i < parca.length; i++) d = await d.getDirectoryHandle(parca[i], { create: true });
        var w = await (await d.getFileHandle(ad, { create: true })).createWritable();
        await w.write(tampon);
        await w.close();
    }

    async function manifestOku(kok) {
        var t = await dosyaOku(kok, 'manifest.json');
        if (!t) return null;
        try { return JSON.parse(new TextDecoder().decode(t)); } catch (e) { return null; }
    }

    async function tutamak() {
        try { return (await global.JBKv.al(TUTAMAK)) || null; } catch (e) { return null; }
    }

    async function izinDurumu(h, iste) {
        try {
            var d = await h.queryPermission({ mode: 'readwrite' });
            if (d !== 'granted' && iste) d = await h.requestPermission({ mode: 'readwrite' });
            return d;
        } catch (e) { return 'denied'; }
    }

    async function sonSurum() {
        var r = await fetch(LISTE + '?t=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) throw new Error('liste ' + r.status);
        var j = await r.json();
        if (!j || !/^\d+(\.\d+){1,3}$/.test(String(j.surum || '')) || !Array.isArray(j.dosyalar)) throw new Error('liste bozuk');
        j.dosyalar = j.dosyalar.filter(function (f) {
            return f && YOL.test(String(f.yol || '')) && String(f.yol).split('/').indexOf('..') === -1 && /^[0-9a-f]{64}$/.test(String(f.sha || ''));
        });
        if (!j.dosyalar.some(function (f) { return f.yol === 'manifest.json'; })) throw new Error('liste bozuk');
        return j;
    }

    function asistanSurumu() {
        var a = global.JetBarkodAsistan;
        return a && a.durum && a.durum.kurulu ? a.durum.surum : null;
    }

    async function durum() {
        var o = { destek: destekVar(), bagli: false, klasor: '', izin: '', klasorSurum: '' };
        if (!o.destek) return o;
        var h = await tutamak();
        if (!h) return o;
        o.bagli = true;
        o.klasor = h.name || '';
        o.izin = await izinDurumu(h, false);
        if (o.izin === 'granted') {
            var m = await manifestOku(h);
            o.klasorSurum = m && m.name === AD ? String(m.version || '') : '';
        }
        return o;
    }

    /** Kullanıcı tıklamasıyla çağrılır: Asistan klasörünü seçtirir ve doğrular */
    async function klasorSec() {
        if (!destekVar()) return { ok: false, sebep: 'destek' };
        var h;
        try {
            h = await global.showDirectoryPicker({ id: 'jb-asistan', mode: 'readwrite', startIn: 'downloads' });
        } catch (e) {
            return { ok: false, sebep: e && e.name === 'AbortError' ? 'vazgecti' : 'secilemedi' };
        }
        if ((await izinDurumu(h, true)) !== 'granted') return { ok: false, sebep: 'izin' };
        var m = await manifestOku(h);
        if (!m) return { ok: false, sebep: 'manifest-yok' };
        if (m.name !== AD) return { ok: false, sebep: 'baska-eklenti', ad: String(m.name || '').slice(0, 60) };
        await global.JBKv.koy(TUTAMAK, h);
        return { ok: true, surum: String(m.version || ''), klasor: h.name || '' };
    }

    function kilitAl() {
        try {
            var k = Number(localStorage.getItem(KILIT)) || 0;
            if (Date.now() - k < 2 * 60 * 1000) return false;
            localStorage.setItem(KILIT, String(Date.now()));
        } catch (e) { /* özel pencere: kilitsiz devam */ }
        return true;
    }
    function kilitBirak() { try { localStorage.removeItem(KILIT); } catch (e) { /* sessiz */ } }

    /** Asistan'a "klasördeki yeni sürümü yükle" der. Eski Asistan cevap vermez. */
    function yenilet(surum) {
        return new Promise(function (coz) {
            var bitti = false;
            function dinle(e) {
                if (e.source !== global || e.origin !== location.origin) return;
                var d = e.data;
                if (!d || d.type !== 'JB_ASISTAN_YENILE_SONUC') return;
                bitir(d);
            }
            function bitir(d) {
                if (bitti) return;
                bitti = true;
                global.removeEventListener('message', dinle);
                coz(d || null);
            }
            global.addEventListener('message', dinle);
            try { global.postMessage({ type: 'JB_ASISTAN_YENILE', surum: surum }, location.origin); } catch (e) { bitir(null); }
            setTimeout(function () { bitir(null); }, 5000);
        });
    }

    /**
     * @param {{izinIste?: boolean, ilerleme?: function(string)}} sec
     * @returns {Promise<{durum: 'destek'|'klasor-yok'|'izin'|'baska-eklenti'|'guncel'|'yazildi'|'hata'|'mesgul',
     *                    surum?, yazilan?, yenilendi?, metin?}>}
     */
    async function guncelle(sec) {
        sec = sec || {};
        var ilerleme = typeof sec.ilerleme === 'function' ? sec.ilerleme : function () {};
        if (!destekVar()) return { durum: 'destek' };
        var h = await tutamak();
        if (!h) return { durum: 'klasor-yok' };
        if ((await izinDurumu(h, !!sec.izinIste)) !== 'granted') return { durum: 'izin' };
        if (!kilitAl()) return { durum: 'mesgul' };
        try {
            var m = await manifestOku(h);
            if (!m) return { durum: 'klasor-yok', metin: 'Seçilen klasörde manifest.json yok.' };
            if (m.name !== AD) return { durum: 'baska-eklenti' };
            ilerleme('Son sürüm okunuyor');
            var son = await sonSurum();
            var diskSurum = String(m.version || '');
            var calisan = asistanSurumu();

            if (!buyuk(son.surum, diskSurum)) {
                // Dosyalar güncel ama Asistan eski sürümle çalışıyor olabilir (yenileme kaçtıysa)
                if (calisan && buyuk(diskSurum, calisan)) {
                    var y0 = await yenilet(diskSurum);
                    return { durum: 'guncel', surum: diskSurum, yenilendi: !!(y0 && y0.yenilendi), eskiAsistan: !y0 };
                }
                return { durum: 'guncel', surum: diskSurum };
            }

            // Değişen dosyalar: diskteki parmak izi listedekinden farklı olanlar
            var indir = [];
            for (var i = 0; i < son.dosyalar.length; i++) {
                var f = son.dosyalar[i];
                var eski = await dosyaOku(h, f.yol);
                if (eski && (await sha256(eski)) === f.sha) continue;
                indir.push(f);
            }
            var hazir = [];
            for (var j = 0; j < indir.length; j++) {
                var d = indir[j];
                ilerleme('İndiriliyor ' + (j + 1) + '/' + indir.length);
                var r = await fetch(KAYNAK + d.yol.split('/').map(encodeURIComponent).join('/') + '?v=' + son.surum + '-' + d.sha.slice(0, 8), { cache: 'no-store' });
                if (!r.ok) throw new Error(d.yol + ' indirilemedi (' + r.status + ')');
                var t = await r.arrayBuffer();
                // Sunucu henüz eski dosyayı veriyorsa (yayın sürüyor) hiçbir şey yazılmaz
                if ((await sha256(t)) !== d.sha) throw new Error(d.yol + ' parmak izi tutmadı; yayın sürüyor olabilir');
                hazir.push({ yol: d.yol, t: t });
            }
            hazir.sort(function (a, b) { return (a.yol === 'manifest.json') - (b.yol === 'manifest.json'); });
            for (var k = 0; k < hazir.length; k++) {
                ilerleme('Yazılıyor ' + (k + 1) + '/' + hazir.length);
                await dosyaYaz(h, hazir[k].yol, hazir[k].t);
            }
            var y = await yenilet(son.surum);
            // Asistan "diskteki sürüm benimkiyle aynı" diyorsa yazılan klasör Chrome'un yüklediği klasör değil
            var yanlis = !!(y && !y.yenilendi && y.sebep === 'guncel' && buyuk(son.surum, y.surum));
            return { durum: 'yazildi', surum: son.surum, yazilan: hazir.length, yenilendi: !!(y && y.yenilendi), eskiAsistan: !y, yanlisKlasor: yanlis, sebep: y && y.sebep };
        } catch (e) {
            return { durum: 'hata', metin: String(e && e.message || e).slice(0, 160) };
        } finally {
            kilitBirak();
        }
    }

    /* --------------------------------------------------------- sayfa kartı */

    var kart = null;
    var kapatAnahtari = '';
    var KART_KAPALI = 'jb_asistan_kart_kapali';
    function kartGoster(baslik, metin, dugme, eylem, kapat) {
        kapatAnahtari = kapat || '';
        if (!document.body) return;
        if (!kart) {
            kart = document.createElement('div');
            kart.setAttribute('data-jb', 'asistan-guncelle');
            kart.attachShadow({ mode: 'open' });
            document.body.appendChild(kart);
        }
        var k = kart.shadowRoot;
        k.innerHTML = '<style>' +
            ':host{all:initial}' +
            '.k{position:fixed;left:16px;bottom:16px;z-index:2147483000;width:min(360px,calc(100vw - 32px));box-sizing:border-box;' +
            'display:flex;align-items:center;gap:12px;padding:12px 12px 12px 16px;border-radius:12px;background:#fff;' +
            'border:1px solid #e4e7ec;box-shadow:0 6px 20px rgba(16,24,40,.12);font:13px/18px system-ui,-apple-system,"Segoe UI",sans-serif;color:#111827;' +
            'animation:g 180ms cubic-bezier(.22,1,.36,1)}' +
            '@keyframes g{from{opacity:0;transform:translateY(8px)}}' +
            '@media (prefers-reduced-motion:reduce){.k{animation:none}}' +
            '.m{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}' +
            '.m b{font-size:13px;font-weight:700}.m span{font-size:12px;line-height:16px;color:#667085}' +
            'button{flex:none;height:44px;padding:0 16px;border:0;border-radius:9px;background:#2563eb;color:#fff;font:700 13px system-ui,sans-serif;cursor:pointer}' +
            'button:hover{background:#1d4ed8}button:disabled{background:#98a2b3;cursor:default}' +
            '.x{width:44px;padding:0;background:transparent;color:#98a2b3;font-size:20px}.x:hover{background:#f4f6f9;color:#344054}' +
            '</style><div class="k" role="status"><div class="m"><b></b><span></span></div>' +
            (dugme ? '<button type="button" class="e"></button>' : '') + '<button type="button" class="x" aria-label="Kapat">×</button></div>';
        k.querySelector('b').textContent = baslik;
        k.querySelector('span').textContent = metin;
        k.querySelector('.x').onclick = function () {
            if (kapatAnahtari) { try { localStorage.setItem(KART_KAPALI, kapatAnahtari + '|' + Date.now()); } catch (e) { /* sessiz */ } }
            kartKapat();
        };
        if (dugme) {
            var b = k.querySelector('.e');
            b.textContent = dugme;
            b.onclick = function () { b.disabled = true; eylem(b); };
        }
    }
    function kartKapat() { if (kart) { kart.remove(); kart = null; } }

    function sonucuGoster(s) {
        if (!s) return;
        if (s.durum === 'yazildi') {
            if (s.yanlisKlasor) {
                kartGoster('Asistan başka klasörden çalışıyor', 'Yeni sürüm seçilen klasöre yazıldı ama Chrome Asistan\'ı başka klasörden yüklüyor. Yardımcılar > Jet Barkod Asistan\'dan doğru klasörü seç.', '', null);
                return;
            }
            if (s.yenilendi) kartGoster('Asistan güncellendi', 'Sürüm ' + s.surum + '. Ayarların yerinde duruyor.', '', null);
            else kartGoster('Asistan ' + s.surum + ' indirildi', 'Bir kez chrome://extensions sayfasında Asistan\'ı yeniden yükle; sonrası kendiliğinden.', '', null);
            setTimeout(kartKapat, s.yenilendi ? 6000 : 30000);
        } else if (s.durum === 'guncel' && s.eskiAsistan) {
            kartGoster('Asistan ' + s.surum + ' klasörde hazır', 'chrome://extensions sayfasında Asistan\'ı bir kez yeniden yükle.', '', null);
        } else if (s.durum === 'hata') {
            kartGoster('Asistan güncellenemedi', s.metin || 'Birazdan yeniden denenecek.', '', null);
            setTimeout(kartKapat, 10000);
        }
    }

    /** Sayfa açılışı: izin varsa sessizce güncelle; izin sorulacaksa küçük kart */
    var otomatikYapildi = false;
    async function otomatik() {
        if (otomatikYapildi || !destekVar()) return;
        otomatikYapildi = true;
        var h = await tutamak();
        if (!h) return;
        var izin = await izinDurumu(h, false);
        if (izin === 'granted') { sonucuGoster(await guncelle({})); return; }
        if (izin !== 'prompt') return;
        // İzin bu oturumda sorulmadı: yeni sürüm varsa tek tıkla güncelle
        try {
            var son = await sonSurum();
            var calisan = asistanSurumu();
            if (calisan && !buyuk(son.surum, calisan)) return;
            // "×" ile kapatılan sürüm 12 saat yeniden sorulmaz
            var kapali = '';
            try { kapali = localStorage.getItem(KART_KAPALI) || ''; } catch (e) { /* sessiz */ }
            var kp = kapali.split('|');
            if (kp[0] === son.surum && Date.now() - Number(kp[1] || 0) < 12 * 60 * 60 * 1000) return;
            kartGoster('Asistan güncellemesi hazır', 'Sürüm ' + son.surum + '. Chrome izin sorarsa "Her ziyarette izin ver" seç.', 'Güncelle', async function () {
                var s = await guncelle({ izinIste: true });
                if (s.durum === 'izin') { kartGoster('İzin verilmedi', 'Güncelleme için klasöre yazma izni gerekiyor.', '', null); return; }
                sonucuGoster(s);
                if (s.durum === 'guncel' && !s.eskiAsistan) kartKapat();
            }, son.surum);
        } catch (e) { /* liste okunamadı: sessiz */ }
    }

    global.JBAsistanGuncelle = {
        destekVar: destekVar, durum: durum, klasorSec: klasorSec, guncelle: guncelle,
        sonSurum: sonSurum, otomatik: otomatik, buyuk: buyuk, klasorUnut: function () { return global.JBKv.sil(TUTAMAK); }
    };
})(window);
