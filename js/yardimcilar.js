/**
 * Yardımcılar: küçük araçların giriş sayfası (/yardimcilar/)
 * ============================================================================
 *
 * Her araç kendi sayfasında yaşar; burası yalnız listeler. Araçlar gruplu
 * (Depo İşleri, Bildirimler). Hesapta açık olan araç tıklanır, kapalı olan
 * kilitli görünür. En üstte Telegram bağlantı şeridi.
 *
 * Sayfa hemen açılır: Telegram şeridi ve kartlar önce aynı boyda iskelet,
 * veri gelince içleri dolar. Şerit hiçbir durumda sonradan eklenmez ya da
 * kaldırılmaz (kayma olmasın); hak yoksa ya da okunamazsa bunu yazar.
 * Canlı durum satırları yalnız ucuz Jet Barkod çağrılarından gelir; depo
 * paneline istek gitmez. Okunamazsa satır boş kalır (yeri ayrılmış).
 * Yeni araç eklemek için GRUPLAR'a bir satır yeterli.
 * ============================================================================
 */
(function (global) {
    'use strict';

    var TELEGRAM_HAKLARI = ['satistanKaldirma', 'itirazYazici', 'stokSayimi', 'jetBarkodAsistan'];

    var GRUPLAR = [
        {
            ad: 'Depo İşleri',
            araclar: [
                {
                    kimlik: 'kaldirma',
                    hak: 'satistanKaldirma',
                    ad: 'Satıştan Kaldırma',
                    ozet: 'Kaldırılan ürünler, sebepler, iptaller ve hasar fotoğrafları.',
                    adres: '../kaldirma/',
                    renk: 'kirmizi',
                    ikon: '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>'
                },
                {
                    kimlik: 'itiraz',
                    hak: 'itirazYazici',
                    ad: 'İtiraz Yazıcı',
                    ozet: 'Depo değerlendirme kayıtları için duruma uygun itiraz metni.',
                    adres: '../itiraz/',
                    renk: 'mor',
                    ikon: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>'
                },
                {
                    kimlik: 'malKabul',
                    haklar: ['jetBarkodAsistan'],
                    ad: 'Mal Kabul Talepleri',
                    ozet: 'Transfer paletlerinde eksik, fazla, hasarlı ve transfer dışı gelen ürünler; talep yazısı hazır, formu Asistan doldurur.',
                    adres: '../mal-kabul/',
                    renk: 'sari',
                    ikon: '<path d="M2.5 7h11v8h-11zM13.5 10h4l3 3v2h-7z"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>'
                },
                {
                    kimlik: 'terminal',
                    haklar: ['jetBarkodAsistan'],
                    ad: 'Otomatik Terminal',
                    ozet: 'Sipariş gelince el terminalinde Siparişi Gördüm, banko ve ürün barkodları bilgisayardan okutulur; sen yalnız toplarsın.',
                    adres: '../terminal/',
                    renk: 'mavi',
                    ikon: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M10 6h4M10.5 18h3M10 10h4v4h-4z"/>'
                },
                {
                    kimlik: 'asistan',
                    haklar: ['jetBarkodAsistan'],
                    ad: 'Jet Barkod Asistan',
                    ozet: 'Asistan kendiliğinden güncellensin; Hızlı Bul etiketlerini (Su, Fırın, Dondurma, Donuk) ürün ve alt kategoriyle kur.',
                    adres: '../asistan/',
                    renk: 'mavi',
                    ikon: '<path d="M12 3.5 4.5 7v5c0 4.4 3.2 7.6 7.5 8.5 4.3-.9 7.5-4.1 7.5-8.5V7z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/>'
                },
                {
                    kimlik: 'sayimFark',
                    haklar: ['stokSayimi', 'jetBarkodAsistan'],
                    ad: 'Sayım Farkı',
                    ozet: 'Sıfırlanan, eksik ve fazla çıkan ürünler; tarih aralığı, barkod kopyalama, zamanlı Telegram raporu.',
                    adres: '../sifirlanan/',
                    renk: 'kirmizi',
                    ikon: '<path d="M4 20h16M6.5 16V9M11 16V5M15.5 16v-4M20 16v-8"/><path d="M4 12h5"/>'
                }
            ]
        },
        {
            ad: 'Bildirimler',
            araclar: [
                {
                    kimlik: 'telegram',
                    haklar: TELEGRAM_HAKLARI,
                    ad: 'Telegram Raporları',
                    ozet: 'Gece raporu, anlık bildirim ve gönderilen görselleri ayarla, önizle.',
                    adres: '../telegram/',
                    renk: 'mavi',
                    ikon: '<path d="m3.5 11.5 16-7-3 15-5.5-4.5z"/><path d="m11 15 8.5-10.5"/>'
                },
                {
                    kimlik: 'kaldirmaRapor',
                    haklar: TELEGRAM_HAKLARI,
                    ad: 'Satıştan Kaldırma Raporu',
                    ozet: 'Reddedilen, iptal edilen ve onay bekleyen kaldırmalar, seçtiğin saatte Telegram\'a.',
                    adres: '../telegram/?sekme=kaldirma',
                    renk: 'kirmizi',
                    ikon: '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>'
                },
                {
                    kimlik: 'itirazRapor',
                    haklar: TELEGRAM_HAKLARI,
                    ad: 'İtiraz Raporu',
                    ozet: 'İtiraz bekleyen kayıtlar siparişi, kuryesi ve kalan süresiyle Telegram\'a.',
                    adres: '../telegram/?sekme=itiraz',
                    renk: 'mor',
                    ikon: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>'
                },
                {
                    kimlik: 'sayimFarkRapor',
                    haklar: ['stokSayimi', 'jetBarkodAsistan'],
                    ad: 'Sayım Farkı Raporu',
                    ozet: 'Yeni sayımlarda sıfırlanan ve eksik çıkan ürünler; her gün, 2 ya da 3 günde bir Telegram\'a.',
                    adres: '../telegram/?sekme=sayim',
                    renk: 'kirmizi',
                    ikon: '<rect x="5.5" y="4" width="13" height="16.5" rx="2.5"/><path d="M9 4h6v3H9z"/><path d="M9 12h6M9 15.5h3.5"/>'
                },
                {
                    kimlik: 'kuryeCdi',
                    haklar: TELEGRAM_HAKLARI,
                    ad: 'Kurye CDI Raporu',
                    ozet: 'Kuryelerin günlük ya da haftalık CDI tablosu, tek görsel olarak Telegram\'a.',
                    adres: '../telegram/?sekme=kurye',
                    renk: 'mor',
                    ikon: '<circle cx="7" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M10 17h5M12 7h4l2.5 10M7 13.5 9.5 9H15"/>'
                },
                {
                    kimlik: 'dps',
                    haklar: TELEGRAM_HAKLARI,
                    ad: 'DPS Raporu',
                    ozet: 'Depo Performans Sistemi: Bayi, Kurye ve Picker DPS, kriterleriyle Telegram\'a.',
                    adres: '../telegram/?sekme=dps',
                    renk: 'mavi',
                    ikon: '<path d="M4 20h16M6.5 16v-5M11 16V7M15.5 16v-6M20 16V9"/>'
                }
            ]
        }
    ];

    var IKON_OK = '<svg class="yrd-kart__ok" viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg>';
    var IKON_KILIT = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 9V7a3.5 3.5 0 0 1 7 0v2M5 9h10v7.5H5z"/></svg>';
    var IKON_TG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3.5 11.5 16-7-3 15-5.5-4.5z"/><path d="m11 15 8.5-10.5"/></svg>';

    function el(id) { return document.getElementById(id); }

    function kacis(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    async function istek(yol, govde) {
        var a = global.jetbarkodAuth;
        if (!a || !a.apiFetch || !a.get || !a.get()) return { kod: 401, j: {} };
        try {
            var r = await a.apiFetch(yol, govde ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde) } : {});
            var j = null;
            try { j = await r.json(); } catch (e) { /* gövde yok */ }
            return { kod: r.status, j: j || {} };
        } catch (e) {
            return { kod: 0, j: {} };
        }
    }

    async function haklariYukle() {
        var p = global.premiumFeatures;
        if (!p) return null;
        try {
            if (typeof p.init === 'function') await p.init();
            if (typeof p.loadPremiumFeatures === 'function') await p.loadPremiumFeatures();
        } catch (e) { /* sessiz */ }
        return p;
    }

    function acikMi(a, p) {
        if (!p) return false;
        var l = a.haklar || [a.hak];
        return l.some(function (h) { return h && p.checkPremiumFeature(h); });
    }

    function kartCiz(a, p) {
        var acik = acikMi(a, p);
        var ic = '<span class="yrd-kart__ikon yrd-kart__ikon--' + a.renk + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + a.ikon + '</svg></span>' +
            '<span class="yrd-kart__metin"><strong>' + kacis(a.ad) + '</strong><span>' + kacis(a.ozet) + '</span>' +
            '<small class="yrd-kart__canli" id="yrdCanli_' + a.kimlik + '"></small></span>' +
            (acik ? IKON_OK : '<span class="yrd-kart__kilit">' + IKON_KILIT + 'Kapalı</span>');
        if (acik) return '<a class="yrd-kart" href="' + a.adres + '">' + ic + '</a>';
        return '<div class="yrd-kart yrd-kart--kapali" aria-disabled="true" title="Hesabında kapalı">' + ic + '</div>';
    }

    function canliYaz(kimlik, metin, tur) {
        var k = el('yrdCanli_' + kimlik);
        if (!k || !metin) return;
        k.textContent = metin;
        k.className = 'yrd-kart__canli' + (tur ? ' is-' + tur : '');
    }

    var saatYazi = function (dk) { return String(Math.floor(dk / 60)).padStart(2, '0') + ':' + String(dk % 60).padStart(2, '0'); };

    function gecenSure(iso) {
        var t = Date.parse(iso);
        if (!Number.isFinite(t)) return '';
        var dk = Math.max(0, Math.round((Date.now() - t) / 60000));
        if (dk < 1) return 'az önce';
        if (dk < 60) return dk + ' dk önce';
        var sa = Math.round(dk / 60);
        return sa < 24 ? sa + ' saat önce' : Math.round(sa / 24) + ' gün önce';
    }

    /** Telegram şeridi ve Telegram Raporları kartının durumu */
    async function telegramDurumu(p) {
        var serit = el('yrdTelegram');
        if (!acikMi({ haklar: TELEGRAM_HAKLARI }, p)) {
            seritYaz(serit, 'kapali', 'Telegram raporları kapalı', 'Satıştan Kaldırma, İtiraz Yazıcı ya da Stok Sayımı açık hesaplarda.', '<span class="yrd-tg__dugme is-pasif">Kapalı</span>');
            return;
        }
        var c = await istek('/api/telegram-ayar');
        if (c.kod !== 200 || !c.j.ok) {
            seritYaz(serit, 'hata', 'Telegram durumu okunamadı', c.kod === 404 || c.kod === 503 ? 'Sunucu güncellemesi bekleniyor.' : 'Ayarlar sayfasından bakabilirsin.', '<a class="yrd-tg__dugme" href="../telegram/">Ayarla</a>');
            return;
        }
        var j = c.j;
        var adlar = (j.hesaplar || []).map(function (h) { return h.ad || (h.kullanici ? '@' + h.kullanici : ''); }).filter(Boolean);
        var A = j.ayar || {};
        var pf = A.performans;
        // Bütün zamanlı raporların saatleri (gece, kaldırma, itiraz, DPS, Kurye CDI)
        var tum = [A.gece, A.kaldirmaRapor, A.itirazRapor, pf && pf.dps, pf && pf.kurye].filter(function (x) { return x && x.acik; })
            .reduce(function (l, x) { return l.concat(x.saatler || []); }, [])
            .filter(function (x, i, l) { return l.indexOf(x) === i; }).sort(function (a, b) { return a - b; });
        var saatler = tum.map(saatYazi).join(', ');
        var bagli = (j.hesaplar || []).length > 0;
        seritYaz(serit, bagli ? 'bagli' : 'yok', bagli ? 'Telegram bağlı' : 'Telegram bağlı değil',
            bagli ? (adlar.join(', ') || j.hesaplar.length + ' hesap') + (saatler ? ' · Rapor ' + saatler : ' · Zamanlı rapor kapalı')
                : 'Raporlar ve anlık bildirimler için bir kez bağla.',
            bagli ? '<a class="yrd-tg__dugme" href="../telegram/">Ayarla</a>' : '<button type="button" class="yrd-tg__dugme yrd-tg__dugme--ana" id="yrdBagla">Bağla</button>');
        canliYaz('telegram', saatler ? 'Sonraki rapor ' + siradaki(tum) : bagli ? 'Zamanlı rapor kapalı' : 'Telegram bağlı değil', saatler ? '' : 'uyari');
        [['kaldirmaRapor', A.kaldirmaRapor], ['itirazRapor', A.itirazRapor], ['kuryeCdi', pf && pf.kurye], ['dps', pf && pf.dps]].forEach(function (x) {
            var r = x[1];
            if (r) canliYaz(x[0], r.acik ? 'Her gün ' + (r.saatler || [600]).map(saatYazi).join(', ') : 'Zamanlı gönderim kapalı · elle gönderilebilir', r.acik ? '' : 'uyari');
        });
    }

    /** Şeridin içi; kutu hep aynı yapıda (ikon, iki satır, düğme): boy değişmez */
    function seritYaz(serit, durum, baslik, alt, dugme) {
        serit.innerHTML = '<span class="yrd-tg__ikon">' + IKON_TG + '</span>' +
            '<span class="yrd-tg__metin"><strong>' + kacis(baslik) + '</strong><span>' + kacis(alt) + '</span></span>' + dugme;
        serit.className = 'yrd-tg is-' + durum;
        serit.removeAttribute('aria-busy');
    }

    function seritIskelet() {
        return '<span class="yrd-tg__ikon yrd-iskelet"></span>' +
            '<span class="yrd-tg__metin"><span class="yrd-iskelet" style="width:120px;height:14px"></span><span class="yrd-iskelet" style="width:200px;max-width:100%;height:12px"></span></span>' +
            '<span class="yrd-tg__dugme yrd-iskelet" aria-hidden="true"></span>';
    }

    /** Kart iskeleti: gerçek kartla aynı kutu (yrd-kart min-height) */
    function kartIskelet() {
        return '<div class="yrd-kart yrd-kart--iskelet" aria-hidden="true"><span class="yrd-kart__ikon yrd-iskelet"></span>' +
            '<span class="yrd-kart__metin"><span class="yrd-iskelet" style="width:55%;height:16px"></span>' +
            '<span class="yrd-iskelet" style="width:90%;height:12px"></span><span class="yrd-iskelet" style="width:70%;height:12px"></span></span></div>';
    }

    function listeHtml(kart) {
        return GRUPLAR.map(function (g) {
            return '<section class="yrd-grup" aria-label="' + kacis(g.ad) + '"><h2>' + kacis(g.ad) + '</h2>' +
                '<div class="yrd-grup__liste">' + g.araclar.map(kart).join('') + '</div></section>';
        }).join('');
    }

    function siradaki(saatler) {
        var p = {};
        new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
            .formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
        var simdi = Number(p.hour) * 60 + Number(p.minute);
        var en = null;
        (saatler || [60]).forEach(function (s) {
            var kalan = (s - simdi + 1440) % 1440;
            if (en == null || kalan < en.kalan) en = { s: s, kalan: kalan };
        });
        return en ? saatYazi(en.s) : '01:00';
    }

    /** Satıştan Kaldırma: bugünkü kayıt sayısı ve son aktarım (yalnız Jet Barkod) */
    async function kaldirmaDurumu() {
        var gun = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
        var c = await istek('/api/kaldirma/liste?bas=' + gun + '&son=' + gun);
        if (c.kod !== 200 || !c.j.ok) return;
        var n = Array.isArray(c.j.kayitlar) ? c.j.kayitlar.length : 0;
        var son = c.j.sonEsitleme ? 'Son aktarım ' + gecenSure(c.j.sonEsitleme) : 'Henüz aktarım yok';
        canliYaz('kaldirma', (n ? 'Bugün ' + n + ' kayıt · ' : 'Bugün kayıt yok · ') + son);
    }

    async function telegramBagla() {
        var c = await istek('/api/rapor/bagla', {});
        if (c.kod === 200 && c.j.adres) {
            global.open(c.j.adres, '_blank', 'noopener');
            if (global.JBDiyalog && global.JBDiyalog.bildir) global.JBDiyalog.bildir('Telegram açıldı. Başlat\'a basınca bu sayfayı yenile.', 'bilgi', 5000);
        } else if (global.JBDiyalog && global.JBDiyalog.bildir) {
            global.JBDiyalog.bildir('Telegram bağlantısı açılamadı. Biraz sonra tekrar dene.', 'hata', 4200);
        }
    }

    /* Araçlar | Görevler. Seçim adreste (?sekme=gorevler) ve bu cihazda hatırlanır.
       Görevler ilk açılışta kurulur (js/depo-gorev.js). */
    var SEKME_ALT = {
        araclar: 'Günlük işi kısaltan araçlar. Hesabında açık olanlar kullanılabilir.',
        gorevler: 'Depodaki tekrar eden işler. Liste her sabah 08:00\'de yenilenir.'
    };

    function sekmeleriKur(kullanici) {
        var ilk = null;
        try { ilk = new URLSearchParams(global.location.search).get('sekme'); } catch (e) { ilk = null; }
        if (ilk !== 'gorevler' && ilk !== 'araclar') {
            try { ilk = localStorage.getItem('jb_yardimci_sekme'); } catch (e) { ilk = null; }
        }
        var sec = function (ad, ilkKez) {
            if (ad !== 'gorevler') ad = 'araclar';
            Array.prototype.forEach.call(document.querySelectorAll('.yrd-sekmeler [data-sekme]'), function (b) {
                b.setAttribute('aria-selected', String(b.getAttribute('data-sekme') === ad));
            });
            el('yrdAraclar').hidden = ad !== 'araclar';
            el('yrdGorev').hidden = ad !== 'gorevler';
            el('yrdAlt').textContent = SEKME_ALT[ad];
            if (ad === 'gorevler' && global.JBDepoGorev) global.JBDepoGorev.kur(el('yrdGorev'), kullanici);
            if (!ilkKez) {
                try { localStorage.setItem('jb_yardimci_sekme', ad); } catch (e) { /* yok */ }
                try {
                    var u = new URL(global.location.href);
                    if (ad === 'gorevler') u.searchParams.set('sekme', 'gorevler'); else u.searchParams.delete('sekme');
                    global.history.replaceState(global.history.state, '', u.pathname + u.search + u.hash);
                } catch (e) { /* yok */ }
            }
        };
        document.querySelector('.yrd-sekmeler').addEventListener('click', function (e) {
            var b = e.target.closest('[data-sekme]');
            if (b) sec(b.getAttribute('data-sekme'));
        });
        sec(ilk, true);
    }

    async function basla() {
        var o = null;
        try { o = (global.authUtils && global.authUtils.checkAuth()) || null; } catch (e) { o = null; }
        if (!o || !o.username) { el('yrdGiris').hidden = false; return; }
        var ad = el('headerUserName');
        if (ad) ad.textContent = o.username;
        // Sayfa hemen açılır; haklar ve durumlar gelene kadar aynı boyda iskelet
        var serit = el('yrdTelegram');
        serit.innerHTML = seritIskelet();
        serit.setAttribute('aria-busy', 'true');
        el('yrdListe').innerHTML = listeHtml(kartIskelet);
        el('yrdIcerik').hidden = false;
        sekmeleriKur(o.username);
        var p = await haklariYukle();
        el('yrdListe').innerHTML = listeHtml(function (a) { return kartCiz(a, p); });
        document.addEventListener('click', function (e) { if (e.target.closest('#yrdBagla')) telegramBagla(); });
        // Canlı satırlar arkada; sayfa onları beklemez
        telegramDurumu(p);
        if (p && p.checkPremiumFeature('satistanKaldirma')) kaldirmaDurumu();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', basla);
    else basla();
})(window);
