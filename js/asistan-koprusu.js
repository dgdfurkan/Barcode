/**
 * Jet Barkod. Asistan eklentisi köprüsü (site tarafı).
 * ============================================================================
 *
 * Eklentinin `site-koprusu.js` dosyasıyla konuşur. İki işi var:
 *
 *   1. Eklenti kurulu mu, hangi sürüm. Premium özellikler sayfasındaki
 *      kart bunu kullanıp "Kurulu" rozetini gösteriyor.
 *   2. Kullanıcının hangi modüllere hakkı olduğunu eklentiye bildirmek.
 *      Eklenti bu listeyi yerel deposuna yazıyor, kapalı modülü hiç
 *      başlatmıyor. Premium kilidi ilk kez gerçekten işliyor: eskiden
 *      ZIP kimdeyse özellik onda kalıyordu.
 *
 * GÜVENLİK
 * `postMessage` sayfadaki her betiğe açık. Gelen mesajda kaynak sayfanın
 * kendi kaynağı olmak zorunda, `event.source` de pencerenin kendisi.
 * Giden mesajlarda hedef kaynak `'*'` değil, yine kendi kaynağımız.
 * ============================================================================
 */
(function (global) {
    'use strict';

    /**
     * Premium hakkı ile eklenti modülü eşlemesi.
     * Yeni modül eklenince tek değişecek yer burası.
     */
    var ESLEME = {
        // Şemsiye hak: tek başına bütün modülleri açar.
        jetBarkodAsistan: ['topluKopyalama', 'sayimKopyalama', 'stokBarkodlari',
                           'hizliBul', 'firinPisirme', 'firinUyari', 'dusukStok',
                           'sayimHazirligi', 'rafEtiketi', 'urunCekici', 'kaldirma',
                           'itiraz', 'gunlukSayim'],
        // Tek tek verilmiş eski haklar da kendi modülünü açmaya devam ediyor.
        bulkCopy: ['topluKopyalama', 'sayimKopyalama'],
        getirStockBarcodesExtension: ['stokBarkodlari'],
        siparisUrunArama: ['hizliBul'],
        firinPisirme: ['firinPisirme', 'firinUyari'],
        lowStockAlert: ['dusukStok'],
        stokSenkron: ['sayimHazirligi'],
        satistanKaldirma: ['kaldirma'],
        itirazYazici: ['itiraz'],
        stokSayimi: ['gunlukSayim']
    };

    var durum = { kurulu: false, surum: null, kimlik: null };
    var dinleyiciler = [];

    function haberVer() {
        dinleyiciler.forEach(function (d) {
            try { d(durum); } catch (e) { console.warn('Asistan dinleyicisi:', e); }
        });
    }

    function gonder(veri) {
        try { global.postMessage(veri, location.origin); } catch (e) { /* sessiz */ }
    }

    /** Kullanıcının açık haklarından modül listesi çıkarır. */
    function acikModuller() {
        var liste = [];
        Object.keys(ESLEME).forEach(function (hak) {
            var acik = false;
            try {
                acik = !!(global.premiumFeatures &&
                          global.premiumFeatures.checkPremiumFeature(hak));
            } catch (e) { acik = false; }
            if (acik) liste = liste.concat(ESLEME[hak]);
        });
        // Aynı modül iki haktan da gelmiş olabilir.
        return liste.filter(function (m, i) { return liste.indexOf(m) === i; });
    }

    function moduleriBildir() {
        if (!durum.kurulu) return;
        gonder({ type: 'JB_ASISTAN_MODULLER', moduller: acikModuller() });
        yetkiBildir();
    }

    /**
     * Oturum jetonunu eklentiye verir. Eklenti depo panelinden topladığı
     * siparişleri bizim API'mize bu jetonla yazıyor; site sekmesi kapalıyken
     * de yazabilmesi için jetonu kendi tarafında saklıyor.
     */
    function yetkiBildir() {
        if (!durum.kurulu) return;
        try {
            var oturum = global.authUtils && global.authUtils.checkAuth();
            var jeton = global.authUtils && global.authUtils.getToken && global.authUtils.getToken();
            if (!oturum || !oturum.username || !jeton) return;
            gonder({ type: 'JB_SIPARIS_YETKI', token: jeton, username: oturum.username });
        } catch (e) { /* sessiz */ }
    }

    /* Asistan'lı bilgisayarda sessiz işler: Asistan güncellemesi ve Hızlı Bul
       etiket dizini (js/asistan-arka.js). Telefona hiç inmez. */
    function arkaYukle() {
        if (global.__jbAsistanArka || document.querySelector('script[data-jb-arka]')) return;
        var s = document.createElement('script');
        s.src = '/js/asistan-arka.js?v=20261206a';
        s.async = true;
        s.setAttribute('data-jb-arka', '');
        (document.head || document.documentElement).appendChild(s);
    }

    global.addEventListener('message', function (e) {
        if (e.source !== global) return;
        if (e.origin !== location.origin) return;
        var d = e.data;
        if (!d || typeof d.type !== 'string') return;

        if (d.type === 'JB_ASISTAN_HAZIR') {
            var ilkKez = !durum.kurulu;
            durum.kurulu = true;
            durum.surum = d.surum || null;
            durum.kimlik = d.kimlik || null;
            haberVer();
            /* Kurulu olduğunu yeni öğrendiysek hak listesini hemen gönder.
               `JB_ASISTAN_YALNIZ_JETON` sayfaları (sayım, ajanda...) hak
               listesine dokunmuyor: orada haklar geç yükleniyor, eksik bir
               liste eklentideki modülleri kapatabilirdi. Yalnız jeton. */
            if (ilkKez) arkaYukle();
            if (ilkKez && !global.JB_ASISTAN_YALNIZ_JETON) moduleriBildir();
            /* Eklenti her selam verdiğinde jetonu yeniden ver. Eklenti
               güncellenip yeniden kurulunca kendi deposu sıfırlanıyor;
               sayfa açık kalsa bile jeton ona yeniden ulaşmalı. */
            else yetkiBildir();
        }
    });

    /* JETON TAZELİĞİ
       Site jetonu kendisi yeniliyor (js/auth-token.js). Eskiden eklentiye
       yalnız sayfa açılışında veriliyordu; site günlerce açık kalınca
       eklentideki kopyanın süresi doluyor ve depo panelinden gelen
       siparişler hiçbir uyarı olmadan duruyordu. Artık jeton her
       değiştiğinde, başka sekme değiştirdiğinde, sekmeye dönüldüğünde ve
       on dakikada bir yeniden veriliyor. Mesaj küçük, maliyeti yok. */
    global.addEventListener('jb:jeton-degisti', yetkiBildir);
    global.addEventListener('storage', function (e) {
        if (e && e.key === 'jb_token') yetkiBildir();
    });
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') yetkiBildir();
    });
    setInterval(yetkiBildir, 10 * 60 * 1000);

    global.JetBarkodAsistan = {
        durum: durum,
        /** Kurulu mu diye sorar; eklenti varsa kısa süre içinde cevap gelir. */
        sor: function () { gonder({ type: 'JB_ASISTAN_SOR' }); },
        /** Haklar değişince çağır: eklenti listesini tazeler. */
        moduleriBildir: moduleriBildir,
        /** Durum değişince haber alır. Anında bir kez de çağrılır. */
        dinle: function (f) {
            dinleyiciler.push(f);
            try { f(durum); } catch (e) { /* sessiz */ }
            return function () {
                var i = dinleyiciler.indexOf(f);
                if (i > -1) dinleyiciler.splice(i, 1);
            };
        }
    };

    // Eklenti bizden önce de sonra da yüklenmiş olabilir. O yüzden hem
    // hemen soruyoruz hem de eklentinin kendi selamını dinliyoruz.
    global.JetBarkodAsistan.sor();
    global.addEventListener('load', function () { global.JetBarkodAsistan.sor(); });
})(window);
