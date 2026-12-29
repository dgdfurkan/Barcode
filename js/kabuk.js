/**
 * Kabuk (Yeni Görünüm): sekmeler arasında gezerken sayfalar açık kalır
 * ============================================================================
 *
 * SORUN
 * Alttaki sekmeye basınca tarayıcı sayfayı kapatıp öbürünü baştan açıyordu.
 * Sayım'da açık ürün, yazılmakta olan adet, Siparişler'de açık sipariş gidiyordu.
 *
 * ÇÖZÜM
 * İlk açılan sayfa kabuk olur, her sayfa kendi çerçevesinde bir kez açılır.
 * Sekmeye basınca yalnız çerçeveler yer değiştirir; sayfa olduğu yerde durur.
 * Sayfaların kendisi değişmedi: menüyü yine kendileri çiziyor
 * (js/yeni-gorunum.js), kabuk yalnız hangisinin göründüğünü bilir.
 *
 * Kabuğu js/hizli-gecis.js kurar; yalnız Yeni Görünüm açıkken ve oturum
 * varken. Çerçevedeki sayfa kabukla `window.JBSekme` üzerinden konuşur.
 *
 * GÖRÜNÜRLÜK
 * Arkadaki sayfa kendini gizli sanır (`document.hidden`): bekleyen kayıtlarını
 * hemen yazar, yoklamasını ve canlı kanalını durdurur, dönünce tazelenir. Bu,
 * sayfaların tarayıcı sekmesi arkaya düştüğünde zaten yaptığı iştir.
 * Siparişler hep görünür sayılır: yeni sipariş her sekmede sayaçta görünsün.
 *
 * KAPATMAK GEREKİRSE: js/hizli-gecis.js içindeki `kabukOlur` false yapılır.
 * ============================================================================
 */
(function () {
    'use strict';

    var ANA = ['siparisler', 'arama', 'sayim', 'ajanda', 'yardimcilar'];
    var UST = {
        kaldirma: 'yardimcilar', terminal: 'yardimcilar', asistan: 'yardimcilar', itiraz: 'yardimcilar', telegram: 'yardimcilar',
        'mal-kabul': 'yardimcilar', sifirlanan: 'yardimcilar', hesaplama: 'arama', 'dusuk-stok': 'arama', eksikler: 'arama'
    };
    var HEP_ACIK = 'siparisler';
    var BEKLE_MS = 1200;                 // sayfa bu kadar sürede hazır olmazsa olduğu hâliyle gösterilir
    var HAZIRLA_MS = 2500;               // Siparişler arkada, ilk sayfa oturduktan sonra açılır
    var BAYAT_DOKUNMA_MS = 30 * 60 * 1000;
    var TAZE_SOR_MS = 5 * 60 * 1000;
    var BOSTA_MS = 2500;                 // öbür sekmeler ancak bu kadar süre dokunulmayınca arkada açılır
    var KULLANIM_MS = 3 * 24 * 3600 * 1000;   // bu süredir girilmeyen sekme arkada açılmaz
    var ACILIS_MS = 10000;               // uygulama açıldıktan sonra, dokunulmadıysa kendisi yenilenebilir
    var ALT_SINIR = 3;                   // aynı anda açık duran yardımcı sayfa sayısı

    var kap = null;
    var cerceve = {};
    var altSon = {};                     // bir sekmeden ayrılırken açık olan yardımcı sayfa
    var aktif = '', hedef = '', sayi = 0;

    function adi(yol) {
        var m = /^\/([a-z-]+)\/(?:index\.html)?$/.exec(yol);
        return m && (ANA.indexOf(m[1]) !== -1 || UST[m[1]]) ? m[1] : '';
    }
    function gorunur(ad) { return !document.hidden && (ad === aktif || ad === HEP_ACIK); }
    function her(is) { Object.keys(cerceve).forEach(function (a) { is(cerceve[a]); }); }
    function sessiz(is) { try { return is(); } catch (e) { return undefined; } }

    // ------------------------------------------------------------------
    // Çerçeveler
    // ------------------------------------------------------------------

    function olustur(ad, adres) {
        var e = document.createElement('iframe');
        var c = { ad: ad, el: e, win: null, hazir: false, dokunuldu: false, sonZ: Date.now(), katman: 0, bayat: false, haber: null, bildir: null, hap: null };
        cerceve[ad] = c;
        e.title = ad;
        e.setAttribute('tabindex', '-1');
        e.addEventListener('load', function () { yuklendi(c); });
        e.src = adres;
        kap.appendChild(e);
        izYaz();
        return c;
    }

    function kaldir(c) {
        if (cerceve[c.ad] === c) delete cerceve[c.ad];
        c.el.remove();
        izYaz();
    }

    /** Asistan açık sayfaları buradan okur (site-koprusu.js). */
    function izYaz() { document.documentElement.setAttribute('data-jb-kabuk', Object.keys(cerceve).join(' ')); }

    function yuklendi(c) {
        if (cerceve[c.ad] !== c) return;
        var konum = sessiz(function () { return c.el.contentWindow.location.href; });
        if (!konum || konum === 'about:blank') {
            // Tarayıcının hata sayfası: bağlantı yok ve sayfanın kopyası da yok
            var vardi = aktif && aktif !== c.ad;
            kaldir(c);
            if (hedef === c.ad) hedef = aktif;
            if (vardi) { isaretle(aktif); uyar('Sayfa açılamadı. Bağlantı gelince yeniden dene.'); }
            return;
        }
        var u = new URL(konum), ad = adi(u.pathname);
        if (ad === c.ad) { hazirOldu(c); return; }
        // Sayfa kendini başka yere götürdü (giriş, yönetim, eski tasarım)
        if (!ad) { location.replace(u.href); return; }
        kaldir(c);
        gec(ad, u.href, true);
    }

    function hazirOldu(c) {
        if (c.hazir) return;
        c.hazir = true;
        baslikIzle(c);
        if (aktif === c.ad) document.title = c.win.document.title;
        if (hedef === c.ad && aktif !== c.ad) goster(c, c.yaz !== false);
    }

    function baslikIzle(c) {
        sessiz(function () {
            var t = c.win.document.querySelector('title');
            if (t) new c.win.MutationObserver(function () { if (aktif === c.ad) document.title = c.win.document.title; }).observe(t, { childList: true });
        });
    }

    /* Yardımcı sayfalardan en eskisi kapanır; ana sekmeler hep açık kalır. */
    function fazlayiKapat() {
        var alt = Object.keys(cerceve).filter(function (a) { return UST[a] && a !== aktif && a !== hedef; })
            .sort(function (a, b) { return cerceve[a].sonZ - cerceve[b].sonZ; });
        while (alt.length > ALT_SINIR - 1) {
            var ad = alt.shift();
            if (altSon[UST[ad]] === ad) delete altSon[UST[ad]];
            kaldir(cerceve[ad]);
        }
    }

    // ------------------------------------------------------------------
    // Geçiş
    // ------------------------------------------------------------------

    function git(adres) {
        var u = new URL(adres, location.href);
        var ad = u.origin === location.origin ? adi(u.pathname) : '';
        if (!ad) { location.href = u.href; return; }
        var ozel = !!(u.search || u.hash);
        // Sekmesine dönülen yardımcı sayfa da bırakıldığı yerde bulunsun
        if (!ozel && ad !== aktif && UST[aktif] !== ad && altSon[ad] && cerceve[altSon[ad]]) {
            ad = altSon[ad];
            u = new URL('/' + ad + '/', location.href);
        }
        gec(ad, u.href, true, ozel);
    }

    function gec(ad, adres, yaz, ozel) {
        var c = cerceve[ad];
        if (c && c.bayat && ad !== aktif && Date.now() - c.sonZ > BAYAT_DOKUNMA_MS && !yarimIs(c)) { kaldir(c); c = null; }
        if (!c) c = olustur(ad, adres);
        else if (ozel) hedefeGit(c, new URL(adres));
        hedef = ad;
        c.yaz = yaz;
        isaretle(ad);
        if (c.hazir) { goster(c, yaz); return; }
        setTimeout(function () { if (hedef === ad && aktif !== ad && cerceve[ad] === c) goster(c, yaz); }, BEKLE_MS);
    }

    /** Açık pencere ya da yazılmış ama kaydedilmemiş bir kutu varsa sayfa yenilenmez. */
    function yarimIs(c) {
        if (c.katman > 0) return true;
        var v = sessiz(function () {
            return [].some.call(c.win.document.querySelectorAll('input, textarea'), function (g) {
                return !/^(hidden|checkbox|radio|button|submit)$/.test(g.type) && g.value !== g.defaultValue && g.offsetParent;
            });
        });
        return v !== false;   // okunamadıysa da dokunma
    }

    /** Açık sayfaya adresle gelindi: #ayarlar haber verilir, ?kayit= gibi istek sayfayı o adresle açar. */
    function hedefeGit(c, u) {
        if (!c.win) return;
        if (!u.search) {
            sessiz(function () { c.win.dispatchEvent(new c.win.CustomEvent('jb-sekme-hedef', { detail: u.hash })); });
            return;
        }
        c.hazir = false;
        c.win.location.replace(u.href);
    }

    function goster(c, yaz) {
        var once = cerceve[aktif];
        if (once === c) return;
        var hapYeri = once && once.hap ? sessiz(once.hap.yer) : null;
        if (once) {
            if (UST[once.ad] && UST[once.ad] !== (UST[c.ad] || c.ad)) altSon[UST[once.ad]] = once.ad;
            else if (UST[once.ad]) delete altSon[UST[once.ad]];
            else delete altSon[once.ad];
            once.sonZ = Date.now();
        }
        aktif = hedef = c.ad;
        c.sonZ = Date.now();
        c.goruldu = true;
        c.el.inert = false;
        kullanimYaz(c.ad);
        c.el.classList.add('acik');
        if (once) {
            once.el.classList.remove('acik');
            sessiz(function () { var o = once.win.document.activeElement; if (o && o !== once.win.document.body) o.blur(); });
        }
        if (c.hap) sessiz(function () { c.hap.gir(hapYeri); });
        document.title = sessiz(function () { return c.win.document.title; }) || document.title;
        gecmisYaz(yaz);
        sessiz(function () { c.win.focus(); });
        /* Sayfalara haber, yeni sekme ekrana çizildikten sonra: ayrılan sayfa
           kayıtlarını yazarken geçiş beklemesin. */
        requestAnimationFrame(function () {
            setTimeout(function () {
                if (once && once.haber) sessiz(once.haber);
                if (c.haber) sessiz(c.haber);
                isaretle(aktif);
                fazlayiKapat();
            }, 0);
        });
    }

    /* Basılan sekme hemen seçili görünsün; çerçeveler kendi menüsünü çiziyor. */
    function isaretle(ad) {
        var ana = UST[ad] || ad;
        her(function (c) {
            if (c.bildir) sessiz(function () { c.bildir({ sekme: c.ad === aktif ? ana : (UST[c.ad] || c.ad), sayi: sayi, bayat: bayatVar() }); });
        });
    }
    function bayatVar() { return Object.keys(cerceve).some(function (a) { return cerceve[a].bayat; }); }

    // ------------------------------------------------------------------
    // Geri tuşu
    //
    // Her sekme geçişi ve sayfanın açtığı her pencere (JBSekme.gecmis) geçmişte
    // bir kayıt. Geri önce ekrandaki pencereyi kapatır, pencere yoksa bir önceki
    // sekmeye döner.
    // ------------------------------------------------------------------

    /* iPhone'da ana ekrandan açılan uygulamada geri tuşu yok, yalnız sistemin
       "kenardan geri" hareketi var. Geçmişte kayıt bulursa sayfanın eski resmini
       kendisi kaydırıyor: siparişten parmakla çıkarken aynı anda öbür sekmeye de
       geçiyordu. Orada kayıt biriktirilmez; açık pencereyi `kenarDinle` kapatır. */
    var TEK_KAYIT = navigator.standalone === true;
    var KENAR = 24, KENAR_YOL = 60;

    var OTURUM = Date.now();
    var girdi = [], yer = 0;

    function simdi() { return { a: aktif, k: cerceve[aktif] ? cerceve[aktif].katman : 0 }; }
    function ayni(x, y) { return !!(x && y && x.a === y.a && x.k === y.k); }

    function gecmisYaz(ekle) {
        var y = simdi();
        if (TEK_KAYIT || ayni(girdi[yer], y)) ekle = false;
        // Kapanan pencerenin boşta kalan kaydı yeniden kullanılır: geçmiş şişmez
        else if (ekle && ayni(girdi[yer], girdi[yer - 1])) ekle = false;
        if (ekle) { yer++; girdi.length = yer; }
        girdi[yer] = y;
        var durum = { jbk: OTURUM, i: yer }, yol = '/' + aktif + '/';
        sessiz(function () { ekle ? history.pushState(durum, '', yol) : history.replaceState(durum, '', yol); });
    }

    function katmanKapat(c) {
        if (!c || c.katman <= 0) return;
        c.katman--;
        sonDokunma = Date.now();   // telefonun geri tuşunda dokunma olayı gelmez; kapanırken arkada sayfa açılmasın
        sessiz(function () { c.win.dispatchEvent(new c.win.PopStateEvent('popstate', { state: null })); });
    }

    /** Sol kenardan sağa çekiş açık pencereyi kapatır. Hareketi sayfa kendisi
        yürütüyorsa (sipariş) karışılmaz. Kaydırmayı bekletmez: hepsi pasif. */
    function kenarDinle(win, c) {
        var k = null, pasif = { passive: true };
        win.addEventListener('touchstart', function (e) {
            var t = e.touches[0];
            k = e.touches.length === 1 && c.katman > 0 && t.clientX < KENAR ? { x: t.clientX, y: t.clientY } : null;
        }, pasif);
        win.addEventListener('touchmove', function (e) { if (k && e.defaultPrevented) k = null; }, pasif);
        win.addEventListener('touchcancel', function () { k = null; }, pasif);
        win.addEventListener('touchend', function (e) {
            var t = e.changedTouches[0], dx = k ? t.clientX - k.x : 0;
            if (k && dx > KENAR_YOL && dx > 1.4 * Math.abs(t.clientY - k.y)) { katmanKapat(c); if (c.ad === aktif) gecmisYaz(false); }
            k = null;
        }, pasif);
    }

    window.addEventListener('popstate', function (e) {
        var d = e.state;
        if (!d || d.jbk !== OTURUM || !girdi[d.i]) {
            // Kabuk yenilenmeden önceki kayıt: adresi hangi sayfaysa o açılır
            var ad = adi(location.pathname);
            girdi = []; yer = 0;
            if (ad && ad !== aktif) gec(ad, location.href, false); else gecmisYaz(false);
            return;
        }
        var geri = d.i < yer, c = cerceve[aktif], g = girdi[d.i];
        yer = d.i;
        if (geri && c && c.katman > 0) {
            katmanKapat(c);
            if (g.a !== aktif) { yer++; girdi.length = yer; girdi[yer] = simdi(); history.pushState({ jbk: OTURUM, i: yer }, '', '/' + aktif + '/'); } else gecmisYaz(false);
            return;
        }
        if (g.a !== aktif) { gec(g.a, '/' + g.a + '/', false); return; }
        if (!geri) { gecmisYaz(false); return; }
        // Aynı sekmenin boşta kalmış kayıtları: hepsi bir adımda geçilir
        for (var i = yer - 1; i >= 0; i--) if (girdi[i] && girdi[i].a !== aktif) { history.go(i - yer); return; }
        gecmisYaz(false);
    });

    // ------------------------------------------------------------------
    // Çerçevedeki sayfanın gördüğü yüz: window.JBSekme
    // ------------------------------------------------------------------

    function baglan(win) {
        var c = null;
        her(function (x) { if (x.el.contentWindow === win) c = x; });
        if (!c) return null;
        var ad = adi(win.location.pathname);
        if (ad !== c.ad) return null;
        c.win = win;
        c.hazir = false; c.dokunuldu = false; c.katman = 0; c.bayat = false; c.haber = c.bildir = c.hap = null;
        ['pointerdown', 'keydown', 'touchend', 'wheel'].forEach(function (t) {
            win.addEventListener(t, function () { c.dokunuldu = true; c.sonZ = sonDokunma = Date.now(); }, { capture: true, passive: true });
        });
        if (TEK_KAYIT) kenarDinle(win, c);
        return {
            gorunur: function () { return gorunur(c.ad); },
            onde: function () { return c.ad === aktif; },
            /** Uygulama arkaya düşmedi, yalnız sekme değişti. */
            sekmeGecisi: function () { return !document.hidden; },
            git: git,
            hazir: function () { hazirOldu(c); },
            gorunurlukDinle: function (is) { c.haber = is; },
            dinle: function (is, hap) { c.bildir = is; c.hap = hap || null; is({ sekme: UST[c.ad] || c.ad, sayi: sayi, bayat: bayatVar() }); },
            sayiYaz: function (n) { if (n !== sayi) { sayi = n; isaretle(hedef || aktif); } },
            yenile: function () { window.JBGuncelle('/' + aktif + '/'); },
            gecmis: {
                state: null,
                pushState: function () { c.katman++; if (c.ad === aktif) gecmisYaz(true); },
                replaceState: function () { /* pencere aynı kayıtta el değiştirdi */ },
                back: function () { setTimeout(function () { katmanKapat(c); if (c.ad === aktif) gecmisYaz(false); }, 0); }
            }
        };
    }

    // ------------------------------------------------------------------
    // Yeni sürüm
    //
    // Uygulama açıkken çıkan yeni sürüm üstte "Güncelle" düğmesiyle söylenir.
    // Kendiliğinden yalnız telefonda ve iki durumda geçilir: uygulama yeni
    // açılmış, henüz dokunulmamış; ya da yarım saattir dokunulmamış ve hiçbir
    // sayfada açık pencere, yazılmış kutu yok. Bunun dışında ekrandaki sayfa
    // asla yenilenmez: kalınan yer kaybolmasın.
    // ------------------------------------------------------------------

    var acilisZ = Date.now(), sonDokunma = 0;

    function kendiGecer() {
        if (document.hidden || !matchMedia('(pointer: coarse)').matches || !bayatVar()) return false;
        var an = Date.now();
        if (an - (sessiz(function () { return +sessionStorage.getItem('jb_kendi_z'); }) || 0) < 60000) return false;
        if (!sonDokunma) return an - acilisZ < ACILIS_MS || bosta(an - acilisZ);
        return bosta(an - sonDokunma);
    }
    function bosta(ms) {
        return ms > BAYAT_DOKUNMA_MS && !Object.keys(cerceve).some(function (a) { return yarimIs(cerceve[a]); });
    }
    function gerekirseGec() {
        if (!kendiGecer()) return;
        sessiz(function () { sessionStorage.setItem('jb_kendi_z', Date.now()); });
        window.JBYenidenAc();   // haber geldiyse yeni sürüm inmiştir; koşul şimdi bakıldı, beklenmez
    }

    function sw() { return navigator.serviceWorker && navigator.serviceWorker.controller; }

    function surumBak() {
        if (document.hidden || !sw()) return;
        sw().postMessage({ tur: 'jb-hazirla', ekrandaki: '/' + aktif + '/', sayfalar: Object.keys(cerceve).map(function (a) { return '/' + a + '/'; }) });
    }
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', function (e) {
        var c = e.data && e.data.tur === 'jb-sayfa-degisti' && cerceve[adi(e.data.yol)];
        if (!c) return;
        // Arkada açılmış ama hiç görülmemiş sayfa hemen yeni sürümle açılır
        if (c.ad !== aktif && c.ad !== hedef && !c.goruldu && !c.dokunuldu && c.win && !yarimIs(c)) { c.hazir = false; c.win.location.reload(); return; }
        c.bayat = true;
        isaretle(hedef || aktif);
        gerekirseGec();
    });
    setInterval(surumBak, TAZE_SOR_MS);
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) return;
        gerekirseGec();
        setTimeout(surumBak, 600);
    });

    // ------------------------------------------------------------------
    // Kısa uyarı
    // ------------------------------------------------------------------

    var uyariZ = null;
    function uyar(metin) {
        var u = document.getElementById('kabukUyari');
        u.textContent = metin;
        u.className = 'acik';
        clearTimeout(uyariZ);
        uyariZ = setTimeout(function () { u.className = ''; }, 4000);
    }

    // ------------------------------------------------------------------
    // Açılış
    // ------------------------------------------------------------------

    window.JBKabuk = { baglan: baglan, git: git };

    function arkadaHazirla() {
        if (cerceve[HEP_ACIK]) return;
        if (navigator.connection && navigator.connection.saveData) return;
        var hak = sessiz(function () { return cerceve[aktif].win.premiumFeatures.checkPremiumFeature('siparisTakibi'); });
        if (hak === false) return;
        olustur(HEP_ACIK, '/' + HEP_ACIK + '/');
    }

    /* Bu cihazda kullanılan öbür sekmeler de sırayla arkada açılır: ilk dokunuş
       sayfanın yüklenmesini beklemesin. Ekrandaki sayfa takılmasın diye yalnız
       parmak ekranda değilken, teker teker. Yarım kalmış sayım varken Sayım
       açılmaz: yazılan adet görülmeden harcanır, uygulama kapanırsa kaybolurdu. */
    var SIRADAKI = ['arama', 'sayim', 'ajanda'];

    function kullanimOku() {
        var k = sessiz(function () { return JSON.parse(localStorage.getItem('jb_sekme_son')); });
        if (k) return k;
        // İlk kez: üçü de kullanılıyor sayılır, girilmeyen üç gün sonra düşer
        k = {};
        SIRADAKI.forEach(function (a) { k[a] = Date.now(); });
        sessiz(function () { localStorage.setItem('jb_sekme_son', JSON.stringify(k)); });
        return k;
    }
    function kullanimYaz(ad) {
        if (SIRADAKI.indexOf(ad) === -1) return;
        sessiz(function () { var k = kullanimOku(); k[ad] = Date.now(); localStorage.setItem('jb_sekme_son', JSON.stringify(k)); });
    }

    function siradakiniAc() {
        if (navigator.connection && navigator.connection.saveData || navigator.deviceMemory < 3) return;
        var k = kullanimOku(), an = Date.now();
        var ad = SIRADAKI.filter(function (a) {
            return !cerceve[a] && an - (k[a] || 0) < KULLANIM_MS && !(a === 'sayim' && sessiz(function () { return localStorage.getItem('jb_sayim_yarim'); }));
        })[0];
        if (!ad) return;
        var bekleyen = Object.keys(cerceve).some(function (a) { return !cerceve[a].hazir; });
        // Sipariş ya da pencere açıkken de beklenir: tam o anda çıkılırsa hareket takılıyordu
        if (cerceve[aktif] && cerceve[aktif].katman > 0) bekleyen = true;
        if (!bekleyen && !document.hidden && navigator.onLine !== false && an - sonDokunma > BOSTA_MS) {
            var c = olustur(ad, '/' + ad + '/');
            c.el.inert = true;      // arkadaki sayfa açılırken imleci kendine çekmesin; gösterilince kalkar
        }
        setTimeout(siradakiniAc, BOSTA_MS);
    }

    /* Kabuk görünen alandan uzun kalmasın: eski Android tarayıcıları adres
       çubuğunu (100dvh bilmiyor), bazıları alttaki tuşları yüksekliğe katıyor;
       alt çubuk ekranın dışında kalıyordu. iPhone'da ölçü doğru, dokunulmaz. */
    function boyUydur() {
        if (!document.documentElement.classList.contains('jb-pay')) return;
        kap.style.height = '';
        if (kap.offsetHeight > window.innerHeight + 1) kap.style.height = window.innerHeight + 'px';
    }

    window.JBKabukBasla = function () {
        kap = document.getElementById('kabuk');
        boyUydur();
        window.addEventListener('resize', boyUydur);
        var ad = adi(location.pathname), adres = location.href;
        hedef = ad;
        var ac = function () {
            if (cerceve[ad]) return;
            var c = olustur(ad, adres);
            // İlk sayfa beklenmeden görünür: açılış perdesi onun içinde
            goster(c, false);
        };
        /* Yenile'ye basıldı: saklı kopya değil, sunucudaki sayfa açılmalı.
           sw.js'e haber verilir; cevap gelmezse bekletmez. */
        var yenilendi = sessiz(function () { return performance.getEntriesByType('navigation')[0].type === 'reload'; });
        if (yenilendi && sw()) {
            var k = new MessageChannel();
            k.port1.onmessage = ac;
            sw().postMessage({ tur: 'jb-taze', yol: location.pathname }, [k.port2]);
            setTimeout(ac, 300);
        } else ac();

        /* iPhone klavyesi kapanınca kabuk yukarı kaymış kalabiliyor */
        window.addEventListener('scroll', function () { if (window.scrollY && !(window.visualViewport && window.visualViewport.height < window.innerHeight - 80)) window.scrollTo(0, 0); }, { passive: true });
        document.addEventListener('DOMContentLoaded', function () {
            var p = document.querySelector('plaintext');
            if (p) p.remove();
        });
        window.addEventListener('load', function () { setTimeout(arkadaHazirla, HAZIRLA_MS); setTimeout(siradakiniAc, HAZIRLA_MS + BOSTA_MS); });
    };
})();
