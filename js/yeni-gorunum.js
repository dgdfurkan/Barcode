/**
 * Yeni Görünüm (deneme, Sürüm 1)
 * ============================================================================
 *
 * Gerçek sayfaların üstüne giyilen katman. Yalnız bu tarayıcıda "Yeni Görünüm"
 * açıldıysa yüklenir (anahtar: localStorage `jb_yeni_gorunum`, yükleyen:
 * js/hizli-gecis.js). Kapalıyken hiçbir sayfada iz bırakmaz.
 *
 * KURALLAR
 *  - Sayfanın kendi öğesi silinmez, işlevi değiştirilmez. Eski düğme gizlense
 *    bile yerine gelen düğme ona basar; olay bağları olduğu yerde kalır.
 *  - Yerleşim css/yeni-gorunum.css'te. Burada yalnız CSS ile olmayan işler:
 *    ortak menü, sayım tablosu seçicisi, finans çubukları, sade yazılar.
 *  - Sayım kartlarının (rapid-product-card) tasarımına dokunulmaz.
 * ============================================================================
 */
(function () {
    'use strict';

    var K = document.documentElement;
    if (!K.classList.contains('yg')) return;

    // Çalışan sürüm: bu dosyanın kendi adresindeki ?v= (js/hizli-gecis.js YG)
    var SURUM = (/[?&]v=(\w+)/.exec((document.currentScript || {}).src || '') || [])[1] || '';

    var yol = location.pathname.split('/').filter(Boolean)[0] || '';
    if (yol === 'admin.html') yol = 'admin';
    K.classList.add('yg-' + yol);

    var IKON = {
        siparisler: '<path d="M4 7.5 12 3.5l8 4v9l-8 4-8-4zM4 7.5l8 4 8-4M12 11.5v9"/>',
        arama: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
        sayim: '<rect x="5" y="4.5" width="14" height="16" rx="2.5"/><path d="M9 4.5v-1h6v1M8.5 11l2 2 4-4M8.5 17h7"/>',
        ajanda: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M8 3v4M16 3v4M4 10h16"/>',
        yardimcilar: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>',
        geri: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
        ok: '<path d="m7 10 5 5 5-5"/>',
        arti: '<path d="M12 5v14M5 12h14"/>',
        tablo: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M4 10h16M10 10v9"/>',
        donus: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
        kutu: '<path d="M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8"/>',
        liste: '<rect x="5" y="4" width="14" height="16" rx="2.5"/><path d="M9 9h6M9 13h6M9 17h3"/>',
        ayar: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
        cikis: '<path d="M10 4.5H6A1.5 1.5 0 0 0 4.5 6v12A1.5 1.5 0 0 0 6 19.5h4M15 8l4 4-4 4M19 12H9.5"/>',
        saat: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
        yenile: '<path d="M20 12a8 8 0 1 1-2.5-5.8M20 4v4.5h-4.5"/>'
    };
    function svg(ad) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + IKON[ad] + '</svg>'; }

    var ANA = [['siparisler', 'Siparişler'], ['arama', 'Ürün Arama', 'Arama'], ['sayim', 'Sayım'], ['ajanda', 'Ajanda'], ['yardimcilar', 'Yardımcılar']];
    var ALT_SAYFA = {
        kaldirma: ['Satıştan Kaldırma', 'yardimcilar'], terminal: ['Otomatik Terminal', 'yardimcilar'], asistan: ['Jet Barkod Asistan', 'yardimcilar'],
        itiraz: ['İtiraz Yazıcı', 'yardimcilar'], telegram: ['Telegram Raporları', 'yardimcilar'], 'mal-kabul': ['Mal Kabul Talepleri', 'yardimcilar'],
        sifirlanan: ['Sayım Farkı', 'yardimcilar'], hesaplama: ['Hesaplama', 'arama'], 'dusuk-stok': ['Stoğu Düşük', 'arama'], eksikler: ['Raftaki Eksikler', 'arama']
    };
    var anaMi = ANA.some(function (a) { return a[0] === yol; });
    var ustSayfa = anaMi ? yol : (ALT_SAYFA[yol] || [])[1];
    var ad = anaMi ? ANA.filter(function (a) { return a[0] === yol; })[0][1] : (ALT_SAYFA[yol] || [''])[0];
    if (anaMi) K.classList.add('yg-ana');
    // Sayfa parçaları yerine oturana kadar içerik gösterilmez: açılışta kayma olmaz
    var bekle = yol === 'sayim' || yol === 'arama';
    if (bekle) K.classList.add('yg-bekle');

    function el(id) { return document.getElementById(id); }
    function sec(s, k) { return (k || document).querySelector(s); }
    function hepsi(s, k) { return Array.prototype.slice.call((k || document).querySelectorAll(s)); }
    function kacis(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function oge(etiket, sinif, ic) { var e = document.createElement(etiket); e.className = sinif; if (ic) e.innerHTML = ic; return e; }

    function hesap() {
        try {
            var o = JSON.parse(localStorage.getItem('userSession') || 'null') || {};
            return { ad: o.username || '', yer: o.company || '' };
        } catch (e) { return { ad: '', yer: '' }; }
    }
    function basHarf(s) {
        var p = String(s || '').trim().split(/[\s._-]+/).filter(Boolean);
        return ((p[0] || 'J').charAt(0) + (p.length > 1 ? p[p.length - 1].charAt(0) : (p[0] || 'JB').charAt(1))).toLocaleUpperCase('tr');
    }

    // ------------------------------------------------------------------
    // Ortak menü: üstte çubuk, telefonda altta beş sekme
    // ------------------------------------------------------------------

    var menu = null, hesapDugme = null;

    function menuyuKur() {
        if (yol === 'admin' || sec('.yg-ust')) return;
        var h = hesap();
        var ust = oge('div', 'yg-ust',
            '<div class="yg-ust__ic">' +
                (anaMi ? '' : '<a class="yg-geri" href="/' + ustSayfa + '/" aria-label="Geri">' + svg('geri') + '</a>') +
                '<a class="yg-marka" href="/arama/"><img src="/assets/logo.png" alt=""><b>Jet Barkod</b></a>' +
                '<span class="yg-baslik">' + kacis(ad) + '</span>' +
                '<nav class="yg-yol" aria-label="Sayfalar">' + ANA.map(function (a) {
                    return '<a href="/' + a[0] + '/" data-yg-sekme="' + a[0] + '"' + (a[0] === ustSayfa ? ' class="yg-secili"' + (anaMi ? ' aria-current="page"' : '') : '') + '>' + svg(a[0]) + '<span>' + a[1] + '</span>' + rozet(a[0]) + '</a>';
                }).join('') + '</nav>' +
                '<div class="yg-sag"><button type="button" class="yg-guncelle" hidden>Güncelle</button><span class="yg-zil"></span>' +
                '<button type="button" class="yg-hesap" aria-haspopup="menu" aria-expanded="false" aria-label="Hesap ve ayarlar"><b>' + kacis(h.ad) + '</b><i>' + kacis(basHarf(h.ad)) + '</i></button></div>' +
            '</div>');
        document.body.insertBefore(ust, document.body.firstChild);
        hesapDugme = sec('.yg-hesap', ust);
        guncelleDugme = sec('.yg-guncelle', ust);
        guncelleDugme.addEventListener('click', guncelle);
        hesapDugme.addEventListener('click', function (e) { e.stopPropagation(); menu ? menuKapat() : menuAc(); });
        if (anaMi) {
            var alt = oge('nav', 'yg-alt', ANA.map(function (a) {
                return '<a href="/' + a[0] + '/" data-yg-sekme="' + a[0] + '"' + (a[0] === yol ? ' class="yg-secili" aria-current="page"' : '') + '><i>' + svg(a[0]) + rozet(a[0]) + '</i><span>' + (a[2] || a[1]) + '</span></a>';
            }).join(''));
            alt.setAttribute('aria-label', 'Sayfalar');
            hap = oge('b', 'yg-hap', '<i></i>');
            hap.setAttribute('aria-hidden', 'true');
            alt.insertBefore(hap, alt.firstChild);
            hapSira = sira(yol);
            hap.style.setProperty('--sira', hapSira);
            alt.addEventListener('touchstart', function () { /* Safari :active'i ancak dinleyici varsa uygular */ }, { passive: true });
            document.body.insertBefore(alt, ust.nextSibling);
            // Açık sayfanın sekmesine basınca sayfa yenilenmez, en üste döner
            [ust, alt].forEach(function (n) {
                n.addEventListener('click', function (e) {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || !e.target.closest('a.yg-secili')) return;
                    e.preventDefault();
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                });
            });
        }
        if (window.JBSekme) window.JBSekme.dinle(sekmeYaz, hap && { yer: hapYer, gir: function (dan) { hapGit(hapSira, dan); } });
    }

    /* Kabukta (js/kabuk.js) menü hep aynı kalır: basılan sekme hemen seçilir,
       paketlenmemiş sipariş sayısı her sayfada Siparişler'in üstünde durur. */
    function rozet(a) { return a === 'siparisler' && window.JBSekme && yol !== 'siparisler' ? '<em class="yg-rozet" aria-hidden="true"></em>' : ''; }
    var sonSayi = null;

    /* Alt çubuğun işareti sekmeden sekmeye kayar. Kabukta her sayfanın kendi
       çubuğu var: giden ve gelen sayfa aynı hareketi aynı anda oynatır, göz tek
       çubuk görür. Hareket yalnız transform; sayfa o sırada yüklense de akar. */
    var hap = null, hapSira = -1, hapOynayan = [];
    var HAP_MS = 280, HAP_EGRI = 'cubic-bezier(.4, 0, .2, 1)';   // motion.css --motion-ease-standard
    function sira(ad) { return ANA.findIndex(function (a) { return a[0] === ad; }); }
    function hucre() { return (window.innerWidth - 8) / ANA.length; }
    /** İşaretin ekranda şu an durduğu yer, sekme sırası cinsinden (yoldaysa ara değer). */
    function hapYer() {
        if (!hap || !hap.offsetParent) return null;
        return hapSira + new DOMMatrixReadOnly(getComputedStyle(hap).transform).m41 / hucre();
    }
    function hapGit(yeni, dan) {
        if (!hap || yeni < 0) return;
        hapOynayan.forEach(function (a) { a.cancel(); });
        hapOynayan = [];
        hapSira = yeni;
        hap.style.setProperty('--sira', yeni);
        var fark = dan == null ? 0 : dan - yeni, pay = Math.min(1, Math.abs(fark));
        if (pay < 0.02 || !hap.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var ikon = sec('.yg-alt [data-yg-sekme="' + ANA[yeni][0] + '"] svg');
        hapOynayan = [
            hap.animate([{ transform: 'translateX(' + fark * hucre() + 'px)' }, { transform: 'translateX(0)' }], { duration: HAP_MS, easing: HAP_EGRI }),
            hap.firstChild.animate([{ transform: 'scale(1)' }, { transform: 'scale(' + (1 + 0.22 * pay) + ', ' + (1 - 0.1 * pay) + ')', offset: 0.42 }, { transform: 'scale(1)' }], { duration: HAP_MS, easing: 'ease-in-out' }),
            ikon.animate([{ transform: 'scale(' + (1 - 0.16 * pay) + ')' }, { transform: 'scale(1)' }], { duration: HAP_MS, easing: 'cubic-bezier(.34, 1.4, .64, 1)' })
        ];
        /* Kareleri biz sayıyoruz: iPhone yeni sayfayı ekrana koyarken birkaç kare
           atlıyor, kendi hâline bırakılan hareketin ilk yarısı görünmüyordu.
           Kareler düzene girene kadar (en çok 160 ms) işaret yerinde bekler,
           sonra geciken kare en çok 24 ms sayılır: hareket atlamaz. */
        var oynayan = hapOynayan, t = 0, onceki = null, ilk = null, duzgun = 0;
        oynayan.forEach(function (a) { a.pause(); });
        requestAnimationFrame(function adim(simdi) {
            if (oynayan !== hapOynayan) return;
            var ara = onceki === null ? 99 : simdi - onceki;
            onceki = simdi;
            if (ilk === null) ilk = simdi;
            if (duzgun < 3 && simdi - ilk < 160) duzgun = ara < 22 ? duzgun + 1 : 0;
            else t += Math.min(24, Math.max(0, ara));
            if (t >= HAP_MS) { oynayan.forEach(function (a) { a.cancel(); }); hapOynayan = []; return; }
            oynayan.forEach(function (a) { a.currentTime = t; });
            requestAnimationFrame(adim);
        });
    }

    function sekmeYaz(d) {
        var yeniSira = sira(d.sekme);
        // Arkadaki sayfanın işareti kendi yerine sessizce döner
        if (hap && yeniSira !== hapSira) hapGit(yeniSira, window.JBSekme.onde() ? hapYer() : null);
        hepsi('[data-yg-sekme]').forEach(function (a) {
            var s = a.getAttribute('data-yg-sekme') === d.sekme;
            if (a.classList.contains('yg-secili') !== s) a.classList.toggle('yg-secili', s);
        });
        hepsi('.yg-rozet').forEach(function (r) {
            r.textContent = d.sayi > 99 ? '99+' : (d.sayi || '');
            r.classList.toggle('yg-var', d.sayi > 0);
            var a = r.closest('a');
            d.sayi ? a.setAttribute('aria-label', 'Siparişler, ' + d.sayi + ' sipariş paketlenmedi') : a.removeAttribute('aria-label');
            if (sonSayi != null && d.sayi > sonSayi) { r.classList.remove('yg-yeni'); void r.offsetWidth; r.classList.add('yg-yeni'); }
        });
        sonSayi = d.sayi;
        if (d.bayat) yeniVar();
    }

    /* Yeni sürüm: sayfa kendiliğinden yenilenmez, üstte "Güncelle" çıkar.
       Çalışan sürüm hesap menüsünün altında yazar; menü açılınca sunucudaki
       sürüm sorulur. */
    var guncelleDugme = null, yeniSurum = false, guncelleniyor = false;
    function yeniVar() {
        if (yeniSurum) return;
        yeniSurum = true;
        if (guncelleDugme) guncelleDugme.hidden = false;
        surumDurumu();
    }
    function guncelle(e) {
        if (e) e.stopPropagation();
        if (guncelleniyor) return;
        guncelleniyor = true;
        hepsi('.yg-guncelle').forEach(function (b) { b.textContent = 'İniyor'; b.setAttribute('aria-busy', 'true'); });
        if (window.JBSekme) window.JBSekme.yenile(); else if (window.JBGuncelle) window.JBGuncelle(); else location.reload();
    }
    /** 20261229g -> 29.12.7 (gün, ay, o günün kaçıncı yayını) */
    function surumAdi(v) {
        var m = /^\d{4}(\d\d)(\d\d)([a-z])$/.exec(v);
        return m ? +m[2] + '.' + m[1] + '.' + (m[3].charCodeAt(0) - 96) : v;
    }
    function surumSatiri() {
        var s = oge('div', 'yg-menu__surum', '<span>Sürüm ' + kacis(surumAdi(SURUM)) + '</span><em role="status"></em><button type="button" class="yg-guncelle" hidden>Güncelle</button>');
        sec('.yg-guncelle', s).addEventListener('click', guncelle);
        return s;
    }
    function surumDurumu(yazi) {
        var s = menu && sec('.yg-menu__surum', menu);
        if (!s) return;
        sec('em', s).textContent = yeniSurum ? '' : (yazi || '');
        sec('.yg-guncelle', s).hidden = !yeniSurum;
    }
    function surumSor() {
        surumDurumu('Bakılıyor');
        fetch('/yardimcilar/', { cache: 'no-store' }).then(function (y) { return y.ok ? y.text() : ''; }).then(function (t) {
            var m = /hizli-gecis\.js\?v=(\w+)/.exec(t);
            if (m && m[1] !== SURUM) yeniVar();
            surumDurumu(m ? 'Güncel' : '');
        }).catch(function () { surumDurumu('Bağlantı yok'); });
    }

    /* Eski üst çubukta kalan işler (Ayarlar, Odak, Stoğu Düşük, Çıkış...) hesap
       menüsünde: satıra basınca sayfanın kendi düğmesine basılır. */
    var MENUDE_YOK = /^(headerCountingPageBtn|headerAgendaPageBtn|headerOrdersPageBtn|headerRemovalPageBtn|hamburgerMenuBtn|backToSearchBtn|ajandaZilBtn|ajandaZilMobilBtn)$/;
    var MENU_ADI = { countingVersionSwitch: 'Sayım, Öbür Tasarım', lowStockPageBtn: 'Stoğu Düşük', headerLowStockPageBtn: 'Stoğu Düşük', openSettingsBtn: 'Ayarlar' };

    function menuSatirlari() {
        var sira = [], cikis = null;
        hepsi('body > header button, body > header a').forEach(function (d) {
            if (d.hasAttribute('data-yeni-gorunum') || MENUDE_YOK.test(d.id) || d.classList.contains('hidden') || d.hidden || d.disabled) return;
            if (d.closest('[hidden]')) return;
            var hr = d.getAttribute('href') || '';
            if (/(^|\/)(arama|siparisler|sayim|ajanda|yardimcilar)\/?$/.test(hr) && d.id !== 'countingVersionSwitch') return;
            var metin = MENU_ADI[d.id] || (d.textContent || '').replace(/\s+/g, ' ').trim() || d.getAttribute('aria-label') || d.title;
            if (!metin) return;
            if (/logout/i.test(d.id)) { cikis = d; return; }
            sira.push({ d: d, metin: metin });
        });
        // Sayfanın kendi çubuğunda olmayanlar: her sayfanın menüsü aynı olsun
        if (yol !== 'arama') {
            [['dusuk-stok', 'Stoğu Düşük', 'kutu'], ['eksikler', 'Raftaki Eksikler', 'liste'], ['arama', 'Ayarlar', 'ayar']].forEach(function (x) {
                if (x[0] === yol || sira.some(function (y) { return y.metin === x[1]; })) return;
                sira.push({ git: '/' + x[0] + '/' + (x[0] === 'arama' ? '#ayarlar' : ''), metin: x[1], ikon: svg(x[2]) });
            });
        }
        if (!cikis && window.authUtils && typeof window.authUtils.logout === 'function') cikis = { click: function () { window.authUtils.logout(); }, getAttribute: function () { return null; } };
        var ekle = el('mobileAddProductBtn');
        if (ekle) sira.unshift({ d: ekle, metin: 'Ürün Ekle' });
        return { sira: sira, cikis: cikis };
    }

    function menuAc() {
        var h = hesap(), l = menuSatirlari();
        var kalan = '';
        if (el('trialCountdownValue1') && /\d/.test(el('trialCountdownValue1').textContent)) {
            kalan = ['trialCountdownValue1', 'trialCountdownLabel1', 'trialCountdownValue2', 'trialCountdownLabel2'].map(function (x) { return (el(x) || {}).textContent || ''; }).join(' ').trim();
        }
        menu = oge('div', 'yg-menu',
            '<div class="yg-menu__bas"><i>' + kacis(basHarf(h.ad)) + '</i><span><b>' + kacis(h.ad || 'Hesap') + '</b>' +
            (h.yer || kalan ? '<small>' + kacis([h.yer, kalan ? 'Kalan süre ' + kalan : ''].filter(Boolean).join(' · ')) + '</small>' : '') + '</span></div>');
        menu.setAttribute('role', 'menu');
        l.sira.forEach(function (x) { menu.appendChild(satir(x)); });
        if (l.sira.length) menu.appendChild(oge('hr', ''));
        var don = oge('button', 'yg-menu__satir', svg('donus') + '<span>Eski Görünüme Dön</span>');
        don.type = 'button'; don.setAttribute('role', 'menuitem');
        don.addEventListener('click', function () { window.JBYeniGorunum.kapat(); });
        menu.appendChild(don);
        if (l.cikis) menu.appendChild(satir({ d: l.cikis, metin: 'Çıkış Yap', ikon: svg('cikis'), tur: ' yg-menu__satir--cikis' }));
        if (SURUM) menu.appendChild(surumSatiri());
        sec('.yg-ust').appendChild(menu);
        if (SURUM) surumSor();
        hesapDugme.setAttribute('aria-expanded', 'true');
        document.addEventListener('click', disTik);
        document.addEventListener('keydown', tus);
    }
    function satir(x) {
        if (x.git) {
            var a0 = oge('a', 'yg-menu__satir', x.ikon + '<span>' + kacis(x.metin) + '</span>');
            a0.href = x.git; a0.setAttribute('role', 'menuitem');
            return a0;
        }
        var ikon = x.ikon || (sec('svg', x.d) ? sec('svg', x.d).outerHTML : '');
        var b = oge('button', 'yg-menu__satir' + (x.tur || ''), ikon + '<span>' + kacis(x.metin) + '</span>');
        b.type = 'button'; b.setAttribute('role', 'menuitem');
        var basili = x.d.getAttribute('aria-pressed');
        if (basili != null) {
            b.setAttribute('role', 'menuitemcheckbox'); b.setAttribute('aria-checked', basili);
            b.insertAdjacentHTML('beforeend', '<em class="yg-anahtar' + (basili === 'true' ? ' yg-acik' : '') + '"></em>');
        }
        b.addEventListener('click', function (e) {
            e.stopPropagation();
            x.d.click();
            if (basili == null) { menuKapat(); return; }
            var a = x.d.getAttribute('aria-pressed') === 'true';
            b.setAttribute('aria-checked', String(a)); sec('.yg-anahtar', b).classList.toggle('yg-acik', a);
        });
        return b;
    }
    function menuKapat() {
        if (!menu) return;
        var m = menu; menu = null;
        m.classList.add('yg-kapaniyor');
        setTimeout(function () { m.remove(); }, 140);
        hesapDugme.setAttribute('aria-expanded', 'false');
        document.removeEventListener('click', disTik);
        document.removeEventListener('keydown', tus);
    }
    function disTik(e) { if (menu && !menu.contains(e.target)) menuKapat(); }
    function tus(e) { if (e.key === 'Escape') { menuKapat(); hesapDugme.focus(); } }

    // ------------------------------------------------------------------
    // Yazılar: uzun ve süslü cümleler yerine kısa, ne olduğu belli olanlar
    // ------------------------------------------------------------------

    var YAZI = {
        'Grid': 'Izgara',
        'Finansal Analiz': 'Finans',
        'Toplam Depo Değeri': 'Depodaki Ürünler', 'Toplam Sistem Değeri': 'Sistemdeki Ürünler', 'Kar/Zarar': 'Kâr / Zarar', 'Ürün Sayısı': 'Sayılan Ürün',
        'Toplam Sayılan': 'Sayılan', 'Fazla Ürün': 'Fazla', 'Eksik Ürün': 'Eksik',
        'Depoda eksik': 'Eksik', 'Depoda fazla': 'Fazla', 'Net (depo − sistem)': 'Kâr / Zarar', 'TL etki': '',
        'Hangi ürünler eksik?': 'Eksik Ürünler', 'Hangi ürünler fazla?': 'Fazla Ürünler', 'Stok Özeti': 'Eksik ve Fazla',
        'Barkodları göster': 'Barkodları Göster', 'Barkodları gizle': 'Barkodları Gizle',
        'Senkronize Et': 'Sistem Stoğunu Getir', 'Depo stoku girilen ürünler için sistem stoklarını çek': 'Sayılan ürünlerin sistemdeki adedi', 'Depo stoku girilen ürünler için sistem stoklarını getir': 'Sayılan ürünlerin sistemdeki adedi',
        'Günlük işi kısaltan araçlar. Hesabında açık olanlar kullanılabilir.': 'Depo işleri ve raporlar',
        'Kaldırılan ürünler, sebepler, iptaller ve hasar fotoğrafları.': 'Kaldırılan ürünler, sebepleri ve fotoğrafları',
        'Depo değerlendirme kayıtları için duruma uygun itiraz metni.': 'Değerlendirme kayıtlarına itiraz metni hazırlar',
        'Transfer paletlerinde eksik, fazla, hasarlı ve transfer dışı gelen ürünler; talep yazısı hazır, formu Asistan doldurur.': 'Transferde eksik, fazla ya da hasarlı gelen ürünler',
        'Sipariş gelince el terminalinde Siparişi Gördüm, banko ve ürün barkodları bilgisayardan okutulur; sen yalnız toplarsın.': 'Gelen siparişi el terminalinde okutur',
        'Asistan kendiliğinden güncellensin; Hızlı Bul etiketlerini (Su, Fırın, Dondurma, Donuk) ürün ve alt kategoriyle kur.': 'Eklentinin güncellemesi ve Hızlı Bul etiketleri',
        'Sıfırlanan, eksik ve fazla çıkan ürünler; tarih aralığı, barkod kopyalama, zamanlı Telegram raporu.': 'Sayımda sıfırlanan, eksik ve fazla çıkan ürünler',
        'Gece raporu, anlık bildirim ve gönderilen görselleri ayarla, önizle.': 'Hangi rapor, saat kaçta gitsin',
        'Reddedilen, iptal edilen ve onay bekleyen kaldırmalar, seçtiğin saatte Telegram\'a.': 'Reddedilen, iptal edilen ve onay bekleyenler',
        'İtiraz bekleyen kayıtlar siparişi, kuryesi ve kalan süresiyle Telegram\'a.': 'İtiraz bekleyen kayıtlar ve kalan süreleri',
        'Yeni sayımlarda sıfırlanan ve eksik çıkan ürünler; her gün, 2 ya da 3 günde bir Telegram\'a.': 'Yeni sayımlarda sıfırlanan ve eksik çıkanlar',
        'Kuryelerin günlük ya da haftalık CDI tablosu, tek görsel olarak Telegram\'a.': 'Kuryelerin günlük ve haftalık CDI tablosu',
        'Depo Performans Sistemi: Bayi, Kurye ve Picker DPS, kriterleriyle Telegram\'a.': 'Bayi, kurye ve toplayıcı puanları',
        'Fırın çıkışları hariç. Depo panelinden 10 dakikada bir güncellenir.': 'Fırın çıkışları hariç, 10 dakikada bir yenilenir',
        'Depo raflarınızı oluşturun, ürün ekleyin ve eksik adetleri sepette toplayın.': 'Rafını ekle, eksik ürünleri yaz, hepsini sepette topla.',
        'Hazırlanan siparişi bul, ürünleri eksiksiz bankoya getir.': '',
        'Eklenti açıkken ve franchise sayfası açıkken bu liste güncellenir.': 'Bilgisayarda Asistan ve bayi paneli açıkken yenilenir',
        'Düşük stok listesi': 'Stoğu Düşük Ürünler', 'Listeyi yenile': 'Listeyi Yenile',
        'Sipariş gelince el terminalinde Siparişi Gördüm\'e basılır, boş banko ve ürün barkodları bilgisayardan okutulur. Ürünleri sen toplarsın; durum telefondaki Siparişler sayfasının üstünde görünür.': 'Sipariş gelince Siparişi Gördüm\'e basar, bankoyu ve ürünleri okutur. Sen ürünleri toplarsın.',
        'Kendiliğinden güncelleme, Hızlı Bul etiketleri ve fırın pişirme simülasyonu. Ayarların hesabında yedekli; güncelleme hiçbirini silmez.': 'Eklentiyi güncelle, Hızlı Bul etiketlerini düzenle, fırın pişirmeyi dene.',
        'Telegram\'a giden görselleri buradan ayarla, göndermeden önce gör.': 'Hangi raporun saat kaçta gideceğini seç.',
        'Kurye hak edişi: paketler, not, km desteği ve avans. Girdiklerin yalnız bu cihazda kalır.': 'Kuryelerin aylık hak edişi. Yazdıkların yalnız bu cihazda durur.',
        'Günün transfer paletlerinde eksik, fazla, hasarlı ve transfer dışı gelen ürünler. Talep yazısı hazır gelir; formu Asistan doldurur, GÖNDER\'e sen basarsın.': 'Transferde eksik, fazla ya da hasarlı gelen ürünler. Formu Asistan doldurur, göndermek sende.',
        'Panelde tamamlanan sayımlarda sistemle sayılan adet arasındaki farklar. Sıfırlanan ürünler önce gelir.': 'Tamamlanan sayımlarda eksik ve fazla çıkan ürünler.',
        'Fırın çıkışları hariç. Depo panelinden 10 dakikada bir güncellenir.': 'Fırın çıkışları hariç, 10 dakikada bir yenilenir',
        'İlk açılışta tüm tablolar seçilidir. İşaret kaldırılan tablolar özetden çıkar. Birden fazla tabloda aynı ürün satırları birleştirilir.': 'İşaretli tablolar hesaba katılır. Aynı ürün birden çok tablodaysa toplanır.',
        '🚀 Getir API\'den Tüm Ürünleri Çek': 'Bütün Ürünleri Çek', 'Getir API\'den tüm ürünleri çekip products.json formatına dönüştürün': 'Listeyi baştan indirir',
        'HTML tablo formatındaki ürün verilerini analiz edin ve products.json\'a ekleyin': 'Sitedeki ürün listesi buradan yenilenir',
        'Kullanıcı Yönetimi': 'Hesaplar', 'Config': 'Sunucu Ayarı', 'IP Analizi': 'Girişler', 'Ürün İçe Aktarma': 'Ürün Listesi', 'Test Süresi Dolacak': 'Süresi Dolacak'
    };

    function yaziDuzelt(kok) {
        if (kok.nodeType === 3) { yaziDugumu(kok); return; }
        if (kok.nodeType !== 1 || /^(SCRIPT|STYLE|TEXTAREA|SVG)$/i.test(kok.tagName)) return;
        var g = document.createTreeWalker(kok, NodeFilter.SHOW_TEXT), d;
        while ((d = g.nextNode())) yaziDugumu(d);
    }
    function yaziDugumu(d) {
        var m = d.nodeValue;
        if (m.length > 260) return;
        var s = m.replace(/\s+/g, ' ').trim();
        if (s && Object.prototype.hasOwnProperty.call(YAZI, s)) {
            var y = YAZI[s];
            if (y !== s) d.nodeValue = m.replace(m.trim(), y);
        }
    }

    // ------------------------------------------------------------------
    // Sayfalar
    // ------------------------------------------------------------------

    var RAF = '<svg class="yg-raf" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4v16M19 4v16M5 9h14M5 16h14"/></svg>';
    var SEPET = '<svg class="yg-raf" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h2l2 10h9l2-7H7"/><circle cx="9.5" cy="19" r="1"/><circle cx="16" cy="19" r="1"/></svg>';

    var SAYFA = {
        eksikler: function () {
            hepsi('.sm-tab-icon, .sm-empty-icon').forEach(function (e) {
                var m = e.textContent.trim();
                if (m === '📦') e.innerHTML = RAF; else if (m === '🛒') e.innerHTML = SEPET;
            });
        },

        arama: function () {
            // Izgara / Liste: telefonda sonuç başlığının yanında, arama kutusu en üstte
            var t = sec('.view-toggle-container'), b = sec('#resultsSection .bg-secondary-50 > div'), ana = t && t.parentNode;
            if (t && b) {
                var dar = matchMedia('(max-width: 700px)');
                var yer = function () { (dar.matches ? b : ana).appendChild(t); };
                yer(); dar.addEventListener('change', yer);
            }
            ['ajandaZilBtn', 'ajandaZilMobilBtn'].forEach(function (id) { var z = el(id); if (z) sec('.yg-zil').appendChild(z); });
        },

        sayim: function () {
            var tb = el('tabSayim');
            if (!tb || tb.closest('.yg-sekme')) return;
            var cubuk = tb.parentNode.parentNode;
            cubuk.classList.add('yg-sekme');
            cubuk.insertBefore(oge('h1', 'yg-h1', 'Sayım'), cubuk.firstChild);

            // Tablo seçici: tek düğme. Liste, sayfanın kendi açılır listesi.
            var ac = el('sayimGeneralTableDropdownBtn'), kart = sec('#sayimActiveTableHost > .skeleton-content');
            var sekme = el('sayimTabGeneralBtn') && el('sayimTabGeneralBtn').parentNode;
            if (ac && kart && sekme) {
                var kap = ac.parentNode;
                kap.classList.add('yg-secici');
                ac.appendChild(oge('span', 'yg-secici__ic', '<i>' + svg('tablo') + '</i><span><b></b><small></small></span>' + svg('ok')));
                kart.appendChild(kap);
                sekme.classList.add('yg-tur');
                kart.appendChild(sekme);
                var yeni = oge('button', 'yg-secici__ekle', svg('arti') + '<span>Yeni Tablo</span>');
                yeni.type = 'button';
                yeni.addEventListener('click', function () { ac.click(); if (el('createTableBtn')) el('createTableBtn').click(); });
                el('sayimGeneralTableDropdown').appendChild(yeni);

                var yaz = function () {
                    var a = (el('sayimActiveTableTitle') || {}).textContent || '', s = ((el('sayimActiveTableProductCount') || {}).textContent || '').replace(/^[·\s]+/, '');
                    var z = ((el('activeTableLastCount') || {}).textContent || '').replace(/\s+/g, ' ').trim();
                    var alt = [s, /\d/.test(z) ? 'Son sayım ' + z : ''].filter(Boolean).join(' · ');
                    var b = sec('.yg-secici__ic b', ac), k = sec('.yg-secici__ic small', ac);
                    if (b.textContent !== a) b.textContent = a;
                    if (k.textContent !== alt) k.textContent = alt;
                    ac.title = 'Sayım tablosunu değiştir';
                };
                yaz();
                ['sayimActiveTableTitle', 'sayimActiveTableProductCount', 'activeTableLastCount'].forEach(function (id) {
                    if (el(id)) new MutationObserver(yaz).observe(el(id), { childList: true, characterData: true, subtree: true });
                });
            }

            [['manualProductInputWrapper', 'yg-ekle'], ['syncStocksBtn', 'yg-sistem']].forEach(function (x) {
                var k = el(x[0]) && el(x[0]).closest('.bg-white');
                if (k) k.classList.add(x[1]);
            });
            [['cameraScanBtn', 'Kamera'], ['terminalScanBtn', 'Terminal'], ['getirCdnPasteBtn', 'Görsel']].forEach(function (x) {
                if (el(x[0])) el(x[0]).insertAdjacentHTML('beforeend', '<span class="yg-dad">' + x[1] + '</span>');
            });

            var rapor = el('financialExecutiveReport');
            if (rapor) { new MutationObserver(function () { finansCiz(rapor); }).observe(rapor, { childList: true }); finansCiz(rapor); }
        },

        admin: function () {
            var K2 = ['kisi', 'sohbet', 'giris', 'yenile', 'sunucu', 'liste', 'ayar'];
            var Y = {
                kisi: '<circle cx="9" cy="8.5" r="3.5"/><path d="M3 19c.5-3.5 2.8-5.5 6-5.5s5.5 2 6 5.5M16 5.5a3.3 3.3 0 0 1 0 6.2M18 14c1.7.8 2.7 2.5 3 5"/>',
                sohbet: '<path d="M4 5.5h16v11H10l-5 4v-4H4z"/>', giris: '<path d="M12 3.5 5 6.5V12c0 4.5 3 7.5 7 8.5 4-1 7-4 7-8.5V6.5z"/>',
                yenile: '<path d="M20 12a8 8 0 1 1-2.5-5.8M20 4v4.5h-4.5"/>', sunucu: '<rect x="4" y="5" width="16" height="6" rx="2"/><rect x="4" y="13" width="16" height="6" rx="2"/><path d="M8 8h.01M8 16h.01"/>',
                liste: '<path d="M12 4v10M8 10l4 4 4-4M5 19h14"/>', ayar: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'
            };
            hepsi('.adm-sidebar-nav .tab-button').forEach(function (b, i) {
                if (K2[i]) b.insertAdjacentHTML('afterbegin', '<svg class="yg-adm" viewBox="0 0 24 24" aria-hidden="true">' + Y[K2[i]] + '</svg>');
            });
            var foot = sec('.adm-sidebar-foot');
            if (foot) {
                var d = oge('button', 'yg-menu__satir', svg('donus') + '<span>Eski Görünüme Dön</span>');
                d.type = 'button'; d.addEventListener('click', function () { window.JBYeniGorunum.kapat(); });
                foot.insertBefore(d, foot.lastElementChild);
            }
        }
    };

    /* Finans: her ürünün altında depo ile sistemin farkını gösteren çubuk,
       üstte eksik ile fazlanın payı. Sayılar sayfanın yazdığı sayılardır. */
    function sayi(s) {
        var m = String(s || '').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
        var n = parseFloat(m);
        return isFinite(n) ? n : null;
    }
    function finansCiz(kok) {
        var kutu = kok.firstElementChild;
        if (!kutu || kutu.dataset.yg) return;
        kutu.dataset.yg = '1';
        kutu.classList.add('yg-fr');
        var bolum = Array.prototype.slice.call(kutu.children);
        if (bolum[0]) bolum[0].classList.add('yg-fr__bas');
        if (bolum[1]) {
            bolum[1].classList.add('yg-fr__ozet');
            var t = hepsi(':scope > div', bolum[1]).map(function (d) { var p = d.lastElementChild; return Math.abs(sayi(p && p.firstChild && p.firstChild.nodeValue) || 0); });
            var top = (t[0] || 0) + (t[1] || 0);
            var son = bolum[1].children[2];
            if (son) son.insertAdjacentHTML('beforeend', '<div class="yg-pay" aria-hidden="true">' + (top ? '<i style="flex:' + (t[0] / top) + '"></i><i style="flex:' + (t[1] / top) + '"></i>' : '') + '</div>');
        }
        if (bolum[2]) {
            bolum[2].classList.add('yg-fr__liste');
            hepsi(':scope > div', bolum[2]).forEach(function (s, i) {
                s.classList.add(i ? 'yg-fazla' : 'yg-eksik');
                hepsi(':scope > .space-y-2 > div', s).forEach(function (k) {
                    k.classList.add('yg-fu');
                    var g = k.children[1]; if (!g) return;
                    g.classList.add('yg-fu__ic');
                    var st = g.children[1], pr = g.children[2];
                    if (st) st.classList.add('yg-fu__stok');
                    if (pr) pr.classList.add('yg-fu__para');
                    var q = hepsi('strong', st || g).map(function (x) { return sayi(x.textContent); });
                    if (q[0] == null || q[1] == null) return;
                    var ust = Math.max(q[0], q[1], 0) || 1, az = Math.max(0, Math.min(q[0], q[1]));
                    st.insertAdjacentHTML('afterend', '<div class="yg-oran" aria-hidden="true"><i style="flex:' + (az / ust) + '"></i><i style="flex:' + (1 - az / ust) + '"></i></div>');
                });
            });
        }
        for (var i = 3; i < bolum.length; i++) bolum[i].classList.add('yg-fr__ek');
        yaziDuzelt(kutu);
    }

    // ------------------------------------------------------------------
    // Kurulum
    // ------------------------------------------------------------------

    if (!window.JBYeniGorunum) {
        // admin.html hizli-gecis.js kullanmıyor
        window.JBYeniGorunum = { acik: true, kapat: function () { try { localStorage.removeItem('jb_yeni_gorunum'); } catch (e) { /* kapalı */ } location.reload(); } };
    }

    function govde(is) {
        if (document.body) { is(); return; }
        var g = new MutationObserver(function () { if (document.body) { g.disconnect(); is(); } });
        g.observe(K, { childList: true });
    }

    govde(function () {
        menuyuKur();
        // Yazılar ekrana gelmeden değişsin: öğe eklendikçe bakılır
        new MutationObserver(function (l) {
            for (var i = 0; i < l.length; i++) {
                if (l[i].type === 'characterData') { yaziDugumu(l[i].target); continue; }
                for (var j = 0; j < l[i].addedNodes.length; j++) yaziDuzelt(l[i].addedNodes[j]);
            }
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });

    function hazir() {
        yaziDuzelt(document.body);
        try { if (SAYFA[yol]) SAYFA[yol](); } catch (e) { console.warn('Yeni görünüm:', e); }
        K.classList.remove('yg-bekle');
        if (window.JBSekme) window.JBSekme.hazir();
        if (yol === 'arama') {
            var ayarAc = function () { setTimeout(function () { if (el('settingsBtn')) el('settingsBtn').click(); }, 60); };
            if (location.hash === '#ayarlar') {
                history.replaceState(history.state, '', location.pathname);
                if (document.readyState === 'complete') ayarAc(); else window.addEventListener('load', ayarAc, { once: true });
            }
            // Sayfa kabukta zaten açıkken başka sayfadan Ayarlar'a basıldı
            window.addEventListener('jb-sekme-hedef', function (e) { if (e.detail === '#ayarlar') ayarAc(); });
        }
        if (yol === 'arama') {
            // Zil, ajanda hakkı okununca kuruluyor: gelince üst çubuğa taşınır
            var zb = new MutationObserver(function () {
                var a = el('ajandaZilBtn'), b = el('ajandaZilMobilBtn'), y = sec('.yg-zil');
                if (a && a.parentNode !== y) y.appendChild(a);
                if (b && b.parentNode !== y) y.appendChild(b);
                if (a && b) zb.disconnect();
            });
            var bas = sec('body > header');
            if (bas) zb.observe(bas, { childList: true, subtree: true });
        }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hazir); else hazir();
})();
