/**
 * Fırın Pişirme simülatörü (/asistan/#firin) ve Asistan sayfası sekmeleri
 * ============================================================================
 *
 * Asistan'ın yeni fırın yöntemini bir gün boyunca oynatır. Hesap, Asistan'ın
 * kendi motoru (jet-barkod-asistan/ortak/firin-motor.js): burada ne görülürse
 * kontrol panelindeki fırın bildiriminde de o söylenir.
 *
 * DÜNYA (bu dosya)
 *   Raf, donuk, partiler. Satış ilk giren ilk çıkar (en eski partiden).
 *   Talep dakikalara dağıtılır; raf boşken gelen talep "kaçan satış".
 *   Panel görünümü Getir gibi: pişen saat dilimine göre, satış dilime göre.
 *   23:30 gün sonu: rafta kalan atığa (Asistan Fırın Sesi aynı saatte hatırlatır).
 *
 * ASİSTAN
 *   Her dakika gozlem → cikislar → plan. "Asistan'a Uy" önerileri anında uygular
 *   (dilim hazırlığı fırına koyma saatinde); bildirim gelince oynatma 4 sn bekler.
 *   "Kendim Yaparım" yeni öneri gelince durur; uygulamak ya da elle pişirmek,
 *   atığa çıkmak kullanıcıda.
 *
 * SENARYO OLAYLARI
 *   Hazır senaryolar kendi olaylarıyla gelir (toplu satış, fazla pişirme, yanık).
 *   Kurgula rastgele ürün, satış karakteri ve olay seçer; her birinin yanında
 *   Asistan'dan ne beklendiği yazar. Hepsi kurgusal.
 *
 * Belirlenimci: senaryo + ayar + tohum + elle işlem günlüğü aynı günü verir.
 * Geri sarma günü 07:00'den yeniden hesaplar. Senaryolar kurgusal.
 * ============================================================================
 */
(function (global) {
    'use strict';

    var M = global.FirinMotor;
    var kok = document.getElementById('asPanelFirin');
    var sekmeKok = document.getElementById('asSekmeler');
    if (!kok || !sekmeKok) return;

    var DK = 60000;
    var BAS = 7 * 60;                 // 07:00
    var UZUN = 17 * 60 - 1;           // 07:00 → 23:59 (24:00 ertesi gün: defter sıfırlanır)
    var GUN_SONU = 23 * 60 + 30;
    var SATIS_SON = GUN_SONU - BAS;   // gün sonu çıkışından sonra fırın ürünü satılmaz
    var EN_COK_URUN = 8;
    var UYGULANAN_DK = 30;            // "uygulandı" satırı bu kadar dakika görünür
    var HIZLAR = [2, 5, 10, 20];      // gerçek 1 saniyede geçen dakika
    var BEKLE_MS = 4000;              // Asistan'a Uy: bildirim gelince oynatma bu kadar bekler

    var ETIKET = { danger: 'ACİL PİŞİR', cikis: 'ATIĞA ÇIK', hazirlik: 'DİLİM HAZIRLIĞI', ek: 'EK PİŞİR', sinir: 'SINIR DOLDU', oneri: 'ÖNERİ EKSİK', fazla: 'FAZLA PİŞİRİLDİ', gunsonu: 'GÜN SONU' };
    var TUR_YAZI = { hazirlik: 'dilim hazırlığı', dilim: 'öneri eksiği', ek: 'ek pişirme', cikis: 'atığa çıkış', gunsonu: 'gün sonu çıkışı' };

    /* olaylar: [saat, tür, ürün, adet, not]; tür sat | pisir | cikar */
    var SENARYO = [
        { id: 'ornek', ad: 'Örnek Gün', urunler: [
            { ad: 'Simit', oneri: [80, 40, 40, 20], talep: [88, 44, 36, 14], donuk: 400 },
            { ad: 'Patatesli Rulo Börek', oneri: [17, 10, 8, 4], talep: [2, 9, 6, 1], donuk: 120 },
            { ad: 'Peynirli Poğaça', oneri: [30, 20, 20, 10], talep: [27, 21, 14, 5], donuk: 200 },
            { ad: 'Tereyağlı Kruvasan', oneri: [12, 8, 8, 4], talep: [10, 6, 9, 2], donuk: 80 },
            { ad: 'Taze Baget', oneri: [10, 6, 6, 2], talep: [8, 7, 3, 0], donuk: 60 }
        ], olaylar: [
            ['08:35', 'sat', 'Simit', 12, 'Ofis kahvaltısı, toplu sipariş'],
            ['09:10', 'pisir', 'Peynirli Poğaça', 6, 'Personel fazladan pişirdi'],
            ['09:50', 'cikar', 'Tereyağlı Kruvasan', 2, 'Tepside yandı'],
            ['11:20', 'sat', 'Patatesli Rulo Börek', 4, 'Öğle öncesi toplu alım'],
            ['13:40', 'cikar', 'Simit', 3, 'Ezilmiş paket'],
            ['15:15', 'sat', 'Peynirli Poğaça', 8, 'Okul çıkışı'],
            ['17:30', 'pisir', 'Simit', 10, 'Akşam için erken pişirildi'],
            ['19:05', 'sat', 'Taze Baget', 5, 'Akşam yemeği alışverişi'],
            ['21:15', 'sat', 'Tereyağlı Kruvasan', 3, 'Gece siparişi']
        ] },
        { id: 'simit', ad: 'Yoğun Simit', urunler: [
            { ad: 'Simit', oneri: [80, 40, 40, 20], talep: [100, 52, 44, 22], donuk: 400 }
        ], olaylar: [
            ['09:20', 'sat', 'Simit', 20, 'Okul servisi, toplu alım'],
            ['14:10', 'cikar', 'Simit', 4, 'Tepside yandı'],
            ['18:45', 'sat', 'Simit', 15, 'Maç öncesi yoğunluk']
        ] },
        { id: 'borek', ad: 'Az Satan Börek', urunler: [
            { ad: 'Patatesli Rulo Börek', oneri: [17, 10, 0, 0], talep: [2, 3, 0, 0], donuk: 100 }
        ], olaylar: [
            ['10:30', 'sat', 'Patatesli Rulo Börek', 2, 'Tek müşteri, 2 adet']
        ] },
        { id: 'bos', ad: 'Boş', urunler: [] }
    ];

    /* Kurgula havuzu: ad, dilim önerisi aralıkları, donuk (kurgusal) */
    var HAVUZ = [
        { ad: 'Simit', oneri: [[60, 90], [30, 45], [30, 45], [14, 24]], donuk: 400 },
        { ad: 'Peynirli Poğaça', oneri: [[20, 34], [14, 24], [14, 24], [6, 12]], donuk: 200 },
        { ad: 'Zeytinli Poğaça', oneri: [[12, 22], [8, 16], [8, 16], [4, 8]], donuk: 150 },
        { ad: 'Patatesli Rulo Börek', oneri: [[10, 18], [6, 12], [4, 10], [2, 5]], donuk: 120 },
        { ad: 'Ispanaklı Rulo Börek', oneri: [[6, 12], [4, 8], [4, 8], [2, 4]], donuk: 80 },
        { ad: 'Tereyağlı Kruvasan', oneri: [[8, 14], [6, 10], [6, 10], [2, 5]], donuk: 80 },
        { ad: 'Çikolatalı Kruvasan', oneri: [[6, 12], [4, 8], [6, 10], [2, 4]], donuk: 60 },
        { ad: 'Taze Baget', oneri: [[6, 12], [4, 8], [4, 8], [0, 3]], donuk: 60 },
        { ad: 'Sade Açma', oneri: [[10, 18], [6, 12], [6, 10], [2, 6]], donuk: 120 },
        { ad: 'Ciabatta', oneri: [[4, 8], [3, 6], [3, 6], [0, 2]], donuk: 40 }
    ];
    /* Satış karakteri: talep = öneri × çarpan (± sapma) */
    var KARAKTER = [
        { id: 'denk', ad: 'önerisi kadar satıyor', carp: [1, 1, 1, 1], sap: 0.15, bek: 'Az atık, ek pişirme nadir' },
        { id: 'az', ad: 'az satıyor', carp: [0.45, 0.45, 0.45, 0.45], sap: 0.2, bek: 'Süresi dolunca ATIĞA ÇIK' },
        { id: 'cok', ad: 'çok satıyor', carp: [1.35, 1.35, 1.35, 1.35], sap: 0.15, bek: 'EK PİŞİR, sınır dolunca satış kaçar' },
        { id: 'ogle', ad: 'öğlen patlıyor', carp: [0.8, 1.7, 0.9, 0.7], sap: 0.15, bek: '12-16 diliminde EK PİŞİR' },
        { id: 'aksam', ad: 'akşam patlıyor', carp: [0.7, 0.8, 1.5, 1.6], sap: 0.15, bek: 'Sabah partisinden atık, akşam EK PİŞİR' }
    ];
    var KURGU_OLAY = [
        { tur: 'sat', ad: 'toplu satış', notlar: ['Toplu sipariş', 'Okul servisi', 'Ofis kahvaltısı', 'Maç öncesi yoğunluk'], bek: 'Raf düşer; boşalırsa ACİL ya da EK PİŞİR' },
        { tur: 'pisir', ad: 'fazla pişirme', notlar: ['Personel fazladan pişirdi', 'Erken pişirildi'], bek: 'Satılmayan kısmı süresi dolunca ATIĞA ÇIK' },
        { tur: 'cikar', ad: 'atığa çıkış', notlar: ['Tepside yandı', 'Yere düştü', 'Ezilmiş paket'], bek: 'Raf azalır; gerekirse EK PİŞİR' }
    ];

    var AYAR_GRUP = [
        { alan: 'omur', baslik: 'Atık Süresi', secenek: [[240, '4 saat'], [270, '4,5 saat'], [300, '5 saat']] },
        { alan: 'hazirlik', baslik: 'Dilim Hazırlığı', secenek: [[10, '10 dk önce'], [20, '20 dk önce'], [30, '30 dk önce']] },
        { alan: 'tolerans', baslik: 'Ek Pişirme Sınırı', secenek: [[0, 'Yok'], [10, '%10'], [20, '%20'], [30, '%30']] },
        { alan: 'esik', baslik: 'Ek Pişirme Ne Zaman', secenek: [[0, 'Bitince'], [1, '1 kalınca'], [2, '2 kalınca']] },
        { alan: 'ileri', baslik: 'Ek Pişirme Ne Kadar', secenek: [[15, '15 dk satışı'], [20, '20 dk satışı'], [30, '30 dk satışı']] }
    ];

    var IKON = {
        oynat: '<svg class="fs-dolu" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4.2v11.6c0 .6.7 1 1.2.6l8.6-5.8a.7.7 0 0 0 0-1.2L7.2 3.6c-.5-.4-1.2 0-1.2.6z"/></svg>',
        dur: '<svg class="fs-dolu" viewBox="0 0 20 20" aria-hidden="true"><rect x="5" y="4" width="3.5" height="12" rx="1"/><rect x="11.5" y="4" width="3.5" height="12" rx="1"/></svg>',
        basa: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10a6 6 0 1 0 1.8-4.3"/><path d="M4 3.8v3.6h3.6"/></svg>',
        sonraki: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 4.5l7 5.5-7 5.5z"/><path d="M15 4.5v11"/></svg>',
        karistir: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h2.5c1.6 0 2.6.7 3.5 2l2 3c.9 1.3 1.9 2 3.5 2H17M3 14h2.5c1 0 1.7-.3 2.3-.8M12.2 6.8c.6-.5 1.3-.8 2.3-.8H17M15 4l2 2-2 2M15 12l2 2-2 2"/></svg>',
        sil: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg>',
        arti: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>',
        eksi: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12"/></svg>',
        tik: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 9.8"/></svg>',
        zar: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.5" y="3.5" width="13" height="13" rx="3"/><path d="M7.2 7.2h.01M12.8 7.2h.01M10 10h.01M7.2 12.8h.01M12.8 12.8h.01" stroke-width="2.4"/></svg>',
        saat: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="M10 6.5V10l2.5 1.5"/></svg>',
        kum: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 3.5h8M6 16.5h8M7 3.5v1.5c0 2 3 3.5 3 5s-3 3-3 5v1.5M13 3.5v1.5c0 2-3 3.5-3 5s3 3 3 5v1.5"/></svg>',
        fifo: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.5" y="4" width="9" height="3" rx="1"/><rect x="3.5" y="8.5" width="9" height="3" rx="1"/><rect x="3.5" y="13" width="9" height="3" rx="1"/><path d="M16 14.5v-9M13.8 7.7L16 5.5l2.2 2.2"/></svg>',
        ekle: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="M10 7v6M7 10h6"/></svg>',
        kar: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v14M4 6.5l12 7M4 13.5l12-7"/></svg>',
        raf: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6.5h14M3 13.5h14M5 4v13M15 4v13"/></svg>'
    };
    /* Olay ve ölçü simgeleri */
    var SIMGE = {
        satis: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7h10l-1 9H6zM8 7V5.5a2 2 0 0 1 4 0V7"/></svg>',
        pisir: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3c.5 2.5 4 4 4 8a4 4 0 0 1-8 0c0-1.6.8-2.8 1.6-3.6.2 1.4.9 2.2 1.6 2.4C9 8 9.4 5 10 3z"/></svg>',
        ek: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 5v10M5 10h10"/></svg>',
        cikar: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 6h11M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6"/></svg>',
        bos: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4l7 12H3zM10 9v3M10 14.2v.01"/></svg>',
        dilim: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="M10 7v3l2 1.5"/></svg>',
        kacan: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="M7.8 7.8l4.4 4.4M12.2 7.8l-4.4 4.4"/></svg>',
        uyum: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><circle cx="10" cy="10" r="2.5"/></svg>'
    };

    /* Ürün çizimleri: kurgusal, satır içi SVG (gerçek ürün fotoğrafı yok). k kabuk, h hamur, l çizgi, n susam, d çörek otu */
    var GORSEL = {
        simit: '<path class="k" fill-rule="evenodd" d="M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zm0 5a3.5 3.5 0 1 1 0 7a3.5 3.5 0 1 1 0-7z"/>' +
            '<path class="l" d="M5.6 9.4a7 7 0 0 1 3.6-4"/>' +
            [[18, 12, 90], [15.9, 16.6, 140], [11, 17.9, 190], [6.8, 15, 240], [6.4, 10, 290], [10, 6.4, 340], [15, 6.8, 30]].map(function (n) {
                return '<ellipse class="n" cx="' + n[0] + '" cy="' + n[1] + '" rx="1" ry=".55" transform="rotate(' + n[2] + ' ' + n[0] + ' ' + n[1] + ')"/>';
            }).join(''),
        pogaca: '<path class="k" d="M3 17.5C3 11.7 7 7.5 12 7.5s9 4.2 9 10z"/><rect class="h" x="2.5" y="17" width="19" height="2.5" rx="1.25"/>' +
            '<path class="l" d="M7 11.2c1.2-1.3 2.8-2 4.4-2.1"/>' +
            '<circle class="d" cx="12.5" cy="11.6" r=".7"/><circle class="d" cx="15.6" cy="13" r=".7"/><circle class="d" cx="9.8" cy="14.2" r=".7"/><circle class="d" cx="13.4" cy="15.2" r=".7"/>',
        borek: '<circle class="k" cx="12" cy="12" r="8.5"/>' +
            '<path class="l" d="M12 12.2c.9-.2 1.4.7.9 1.4-.8 1.1-2.6.8-3.1-.5-.7-1.8.8-3.6 2.7-3.7 2.6-.1 4.3 2.6 3.6 5-.8 2.9-4.3 4.2-6.9 2.8"/>',
        kruvasan: '<path class="k" d="M2.6 15.8c.4-1.6 1.6-2.6 3-2.8l1.4-.2c.6-2.6 2.6-4.6 5-4.6s4.4 2 5 4.6l1.4.2c1.4.2 2.6 1.2 3 2.8-.9.9-2.3 1.2-3.6.8l-1-.3c-.9 1.3-2.4 2.2-4.8 2.2s-3.9-.9-4.8-2.2l-1 .3c-1.3.4-2.7.1-3.6-.8z"/>' +
            '<path class="l" d="M9.4 9.4c.6 2.2.6 4.6 0 7M14.6 9.4c-.6 2.2-.6 4.6 0 7M6.6 13c.6.9.9 2 .9 3.1M17.4 13c-.6.9-.9 2-.9 3.1"/>',
        baget: '<rect class="k" x="1.8" y="9" width="20.4" height="6" rx="3" transform="rotate(-35 12 12)"/>' +
            '<path class="l" d="M7 16.4l1.8-3.1M11.1 13.6l1.8-3.1M15.2 10.7L17 7.6"/>',
        ekmek: '<path class="k" d="M3 17.5v-4.2C3 9.8 6.6 7.5 12 7.5s9 2.3 9 5.8v4.2a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>' +
            '<path class="l" d="M8 10.5c1.2 1 1.6 2.2 1.4 3.4M12.4 9.8c1.2 1 1.6 2.2 1.4 3.4M16.6 10.6c1 .9 1.3 1.9 1.1 3"/>',
        genel: '<path class="k" d="M3 17.5C3 11.7 7 7.5 12 7.5s9 4.2 9 10z"/><rect class="h" x="2.5" y="17" width="19" height="2.5" rx="1.25"/>' +
            '<path class="l" d="M7 11.2c1.2-1.3 2.8-2 4.4-2.1"/>'
    };
    function gorselTur(ad) {
        var a = String(ad || '').toLocaleLowerCase('tr');
        if (/simit|gevrek|açma|acma/.test(a)) return 'simit';
        if (/b[öo]rek/.test(a)) return 'borek';
        if (/kruvasan|croissant|milf[öo]y|[çc][öo]rek/.test(a)) return 'kruvasan';
        if (/baget|pide/.test(a)) return 'baget';
        if (/ekmek|ciabatta|tombul|rustik/.test(a)) return 'ekmek';
        if (/po[ğg]a[çc]a/.test(a)) return 'pogaca';
        return 'genel';
    }
    function gorsel(ad) { return '<span class="fs-gorsel" aria-hidden="true"><svg viewBox="0 0 24 24">' + GORSEL[gorselTur(ad)] + '</svg></span>'; }

    var T0 = (function () { var t = new Date(); t.setHours(0, 0, 0, 0); return t.getTime(); })();
    function an(m) { return T0 + (BAS + m) * DK; }
    function saat(m) { return M.dkYazi(BAS + m); }
    function el(id) { return document.getElementById(id); }
    function kacir(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
    }
    function tam(v, ust) { var n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, ust || 9999) : 0; }
    function ilkCumle(s) { var x = /^[^.]*\./.exec(s || ''); return x ? x[0] : (s || ''); }
    function sureYazi(dk) { dk = Math.max(0, Math.round(dk)); var s = Math.floor(dk / 60), d = dk % 60; return s ? s + ' sa' + (d ? ' ' + d + ' dk' : '') : d + ' dk'; }

    // ------------------------------------------------------------------
    // Durum
    // ------------------------------------------------------------------

    var d = {
        kurulu: false,
        senaryo: 'ornek',
        urunler: [],          // düzenleyicideki ham değerler
        liste: [],            // adı tekil, sayıları temiz
        tohum: 1,
        ayar: null,
        oto: true,
        gunluk: [],           // elle işlemler { m, tur: 'satir'|'pisir'|'cikar', ad, n, r }
        W: null,
        surum: 0,
        calisiyor: false, hiz: 5, birikim: 0, sonKare: 0, kare: 0, bekle: 0, bekleNo: 0, bekleCizilen: -1,
        tahmin: null, olcek: [],
        elleUrun: '', elleAdet: 1, gid: 0, olayFiltre: 'hepsi', satisKaynak: 'talep', notZaman: 0, kayitZaman: 0,
        izler: [], satirImza: '', olayImza: '', oncekiAnahtar: {}, yeniVurgu: {},
        siradaki: null, siradakiAnahtar: '',
        kurgu: null, kurguNo: 0       // Kurgula: { no, satirlar: [{ ad, metin, bek, m }] }
    };

    function senaryoYukle(id) {
        var s = SENARYO.filter(function (x) { return x.id === id; })[0] || SENARYO[0];
        d.senaryo = s.id;
        d.urunler = s.urunler.map(function (u) { return { ad: u.ad, oneri: u.oneri.slice(), talep: u.talep.slice(), donuk: u.donuk }; });
        return s;
    }

    /* Senaryonun hazır olayları günlüğe: [saat, tür, ürün, adet, not] */
    function olayDiz(l) {
        return (l || []).map(function (o) {
            var p = o[0].split(':');
            return { m: Number(p[0]) * 60 + Number(p[1]) - BAS, tur: o[1], ad: o[2], n: o[3], not: o[4] || '', yc: false, id: ++d.gid };
        });
    }

    function listeKur() {
        var gorulen = {};
        d.liste = d.urunler.map(function (x, i) {
            var ad = String(x.ad || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Ürün ' + (i + 1);
            var kok_ = ad, n = 2;
            while (gorulen[ad.toLocaleLowerCase('tr')]) ad = kok_ + ' ' + n++;
            gorulen[ad.toLocaleLowerCase('tr')] = 1;
            return {
                ad: ad,
                oneri: [0, 1, 2, 3].map(function (j) { return tam(x.oneri[j], 999); }),
                talep: [0, 1, 2, 3].map(function (j) { return tam(x.talep[j], 999); }),
                donuk: tam(x.donuk, 9999)
            };
        });
    }

    // ------------------------------------------------------------------
    // Talep: dilimin talebi dakikalara (tohumlu, dilim ortası biraz yoğun)
    // ------------------------------------------------------------------

    function karma(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
    function rastgele(tohum) {
        var a = tohum >>> 0;
        return function () {
            a = (a + 0x6D2B79F5) >>> 0;
            var t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    function talepDiz(ad, talep, tohum) {
        var a = new Uint16Array(UZUN + 1);
        for (var j = 0; j < 4; j++) {
            var bas = M.DILIM[j].bas * 60 - BAS;
            var boy = Math.min(240, SATIS_SON - bas);
            var r = rastgele(karma(ad + '|' + j + '|' + tohum));
            for (var i = 0; i < talep[j]; i++) {
                var x = r() < 0.6 ? r() : (r() + r()) / 2;
                a[bas + Math.min(boy - 1, Math.floor(x * boy))]++;
            }
        }
        return a;
    }

    // ------------------------------------------------------------------
    // Dünya
    // ------------------------------------------------------------------

    function dunyaKur() {
        return {
            m: -1, D: null, cl: [], cid: 0, olay: [], ov: 0, satir: [], yeni: [], uygulanan: [], bildirim: 0, vurgu: [],
            u: d.liste.map(function (x) {
                return {
                    ad: x.ad, oneri: x.oneri, donuk: x.donuk, raf: 0, ps: [0, 0, 0, 0, 0, 0], satis: [0, 0, 0, 0],
                    satilan: 0, pisen: 0, atik: 0, kacan: 0, partiler: [], seri: new Int16Array(UZUN + 1),
                    kacanM: [], cikisM: [], tal: d.satisKaynak === 'elle' ? new Uint16Array(UZUN + 1) : talepDiz(x.ad, x.talep, d.tohum), bos: null
                };
            })
        };
    }
    function urunBul(W, ad) { for (var i = 0; i < W.u.length; i++) if (W.u[i].ad === ad) return W.u[i]; return null; }

    function olayEkle(W, m, tur, ad, metin, alt, gid) {
        var o = { m: m, tur: tur, ad: ad, metin: metin, alt: alt || '', kacan: 0, gid: gid || 0 };
        W.olay.push(o);
        W.ov++;
        return o;
    }

    /* Panelin gördüğü: pişen saat dilimine göre (04-08 dahil), satış dilime göre */
    function gorus(W) {
        return W.u.map(function (x) {
            var p = x.ps;
            return { ad: x.ad, raf: x.raf, donuk: x.donuk, oneri: x.oneri, satis: x.satis,
                pisen: [p[1] + p[2], p[3], p[4], p[5]], pisenHam: p[0] + p[1] + p[2] + p[3] + p[4] + p[5] };
        });
    }

    function partiYazi(l) { return l.map(saat).join(' ve ') + (l.length > 1 ? ' partilerinden' : ' partisinden'); }

    /* Bir adet satış (en eski partiden); raf boşsa kaçar. Aynı dakikadaki satışlar tek olayda toplanır */
    function sat(W, x, m, gid, not) {
        if (x.raf <= 0) {
            x.kacan++;
            x.kacanM.push(m);
            if (x.bos) { x.bos.kacan++; x.bos.alt = x.bos.kacan + ' satış kaçtı'; W.ov++; }
            return 0;
        }
        x.raf--;
        x.satilan++;
        var j = M.dilimNo(BAS + m);
        if (j >= 0 && j <= 3) x.satis[j]++;
        var pm = null;
        for (var i = 0; i < x.partiler.length; i++) {
            var p = x.partiler[i];
            if (p.k > 0) { p.k--; if (!p.k) p.son = m; pm = p.m; break; }
        }
        var o = W.olay[W.olay.length - 1];
        if (!o || o.tur !== 'satis' || o.m !== m || o.ad !== x.ad || o.gid !== (gid || 0)) {
            o = olayEkle(W, m, 'satis', x.ad, '', '', gid);
            o.n = 0;
            o.pm = [];
        }
        o.n++;
        if (pm !== null && o.pm.indexOf(pm) < 0) o.pm.push(pm);
        o.metin = o.n + ' satıldı';
        o.alt = (gid ? (not || 'Senin satışın') + ' · ' : '') + (o.pm.length ? partiYazi(o.pm) + ' · ' : '') + 'rafta ' + x.raf;
        W.ov++;
        if (!x.raf) x.bos = olayEkle(W, m, 'bos', x.ad, 'rafı boşaldı', '');
        return 1;
    }

    /* Yeni parti üç izden birine: boş iz, yoksa en eski partinin izi (çubuklar zamanla yer değiştirmez) */
    function izSec(x, m) {
        var dolu = [null, null, null], son = [-1, -1, -1], i;
        x.partiler.forEach(function (p) {
            if (p.son == null) { if (dolu[p.iz] === null || p.m < dolu[p.iz]) dolu[p.iz] = p.m; }
            else if (p.son > son[p.iz]) son[p.iz] = p.son;
        });
        for (i = 0; i < 3; i++) if (dolu[i] === null && son[i] < m) return i;
        for (i = 0; i < 3; i++) if (dolu[i] === null) return i;
        var en = 0;
        for (i = 1; i < 3; i++) if (dolu[i] < dolu[en]) en = i;
        return en;
    }

    function pisir(W, x, n, m, tur, alt, gid) {
        n = Math.min(tam(n), x.donuk);
        if (n <= 0) return 0;
        x.donuk -= n;
        x.raf += n;
        x.pisen += n;
        x.ps[Math.floor((BAS + m) / 240)] += n;
        x.partiler.push({ m: m, a: n, k: n, son: null, cikis: 0, iz: izSec(x, m), ek: null });
        x.bos = null;
        olayEkle(W, m, tur === 'ek' ? 'ek' : 'pisir', x.ad, n + ' pişirildi', alt, gid);
        return n;
    }

    function cikar(W, x, n, m, alt, gid) {
        n = Math.min(tam(n), x.raf);
        if (n <= 0) return 0;
        x.raf -= n;
        x.atik += n;
        var kalan = n;
        for (var i = 0; i < x.partiler.length && kalan > 0; i++) {
            var p = x.partiler[i];
            if (p.k <= 0) continue;
            var y = Math.min(p.k, kalan);
            p.k -= y; p.cikis += y; kalan -= y;
            if (!p.k) p.son = m;
        }
        // Satıştan Kaldırma kaydı: Asistan atığı buradan sayar
        W.cl.push({ id: 's' + (++W.cid), ad: x.ad, adet: n, zaman: an(m) });
        x.cikisM.push({ m: m, n: n });
        if (!x.raf) x.bos = null;
        olayEkle(W, m, 'cikar', x.ad, n + ' atığa çıkıldı', alt, gid);
        return n;
    }

    function gozle(W, m) {
        W.D = M.gozlem(W.D, gorus(W), an(m), d.ayar);
        W.D = M.cikislar(W.D, W.cl, an(m));
    }

    /* Yeni partinin ek olup olmadığı motorun defterinden: aynı dakikadaki parçaların hepsi ekse */
    function ekIsaretle(W, m) {
        W.u.forEach(function (x) {
            var k = W.D && W.D.u[x.ad];
            x.partiler.forEach(function (p) {
                if (p.m !== m || p.ek !== null || !k) return;
                var parca = k.p.filter(function (q) { return Math.abs(q.z - an(m)) <= DK; });
                p.ek = parca.length > 0 && parca.every(function (q) { return q.e && !q.b; });
            });
        });
    }

    function planla(W, m) {
        var satir = M.plan(gorus(W), W.D, d.ayar, an(m));
        if (BAS + m < GUN_SONU) return satir;
        // 23:30 sonrası pişirme yok; rafta kalan gün sonu atığı
        return W.u.filter(function (x) { return x.raf > 0; }).map(function (x) {
            return { ad: x.ad, raf: x.raf, donuk: x.donuk, pisir: 0, cikar: x.raf, tur: 'gunsonu', seviye: 'gunsonu',
                sebep: '23:30 gün sonu: rafta kalan atığa çıkılır.', dilim: 3, oneri: 0, ekler: [0, 0, 0, 0] };
        });
    }

    function anahtar(r) { return r.ad + '|' + r.tur + '|' + (r.cikar > 0 ? 'c' : '') + (r.pisir > 0 ? 'p' : ''); }
    function eylemli(r) { return r.tur !== 'sinir' && (r.cikar > 0 || r.pisir > 0); }

    function pisirNedeni(r) {
        if (r.tur === 'hazirlik') return M.dkYazi(M.DILIM[r.dilim].bas * 60) + ' dilimi hazırlığı';
        if (r.tur === 'dilim') return 'Dilim önerisi eksikti';
        if (r.tur === 'ek') {
            var sinir = Math.ceil(r.oneri * d.ayar.tolerans / 100);
            return 'Ek pişirme ' + ((r.ekler ? r.ekler[r.dilim] : 0) + r.pisir) + '/' + sinir;
        }
        return 'Asistan önerisi';
    }

    function miktarYazi(r) {
        if (r.cikar > 0 && !(r.pisir > 0)) return r.cikar + ' Adet Atığa Çıkılacak';
        if (r.cikar > 0) return r.cikar + ' Çıkar · ' + r.pisir + ' Pişir';
        if (r.tur === 'sinir') return 'Raf Boş';
        if (r.tur === 'fazla') return 'Ekleme Yapma';
        if (r.donukYok) return 'Donukta Stok Yok';
        return r.pisir + ' Adet Pişirilecek';
    }

    /* Bir öneri satırını uygula: önce çıkış (en eski parti), sonra pişirme */
    function satirUygula(W, r, m, gid) {
        var x = urunBul(W, r.ad);
        if (!x) return false;
        var c = r.cikar > 0 ? cikar(W, x, r.cikar, m, r.tur === 'gunsonu' ? 'Gün sonu, rafta kalan' : ilkCumle(r.sebep), gid) : 0;
        var p = r.pisir > 0 ? pisir(W, x, r.pisir, m, r.tur, pisirNedeni(r), gid) : 0;
        if (!c && !p) return false;
        if (W.kayit) W.kayit.push({ m: m, tur: 'satir', ad: r.ad, yc: !!r.yc });
        W.uygulanan.push({ m: m, ad: r.ad, tur: r.tur, seviye: r.seviye, sebep: r.sebep, c: c, p: p, dilim: r.dilim,
            cp: c ? r.cikisPartileri : null, yd: r.yeniDilim, cikisNeden: r.cikisNeden,
            miktar: [c ? c + ' atığa çıkıldı' : '', p ? p + ' pişirildi' : ''].filter(Boolean).join(' · ') });
        return true;
    }

    function sonOlay(W, gid, tur) {
        for (var i = W.olay.length - 1; i >= 0 && i >= W.olay.length - 4; i--) if (W.olay[i].gid === gid && W.olay[i].tur === tur) return W.olay[i];
        return null;
    }

    /* Kullanıcının olayı. Yapılamayan (raf ya da donuk boş) olay da listede kalır ki silinebilsin */
    function uygula(W, g, m) {
        if (g.tur === 'satir') {
            // "Uygula": o dakikada Asistan bu ürün için ne diyorsa o (adet sabit değil; öncesi değişirse öneri de değişir)
            var s_ = null;
            W.satir.forEach(function (x) { if (!s_ && x.ad === g.ad && eylemli(x)) s_ = x; });
            if (s_ && g.yc) s_ = Object.assign({}, s_, { pisir: 0 });
            if (s_ && satirUygula(W, s_, m, g.id)) return true;
            olayEkle(W, m, 'dilim', g.ad, 'öneri uygulanamadı', 'Bu saatte Asistan bu ürün için bir şey demiyor', g.id);
            return false;
        }
        var x = urunBul(W, g.ad);
        if (!x) return false;
        var n = tam(g.n, 999);
        if (g.tur === 'sat') {
            var satilan = 0;
            for (var i = 0; i < n; i++) satilan += sat(W, x, m, g.id, g.not);
            if (satilan < n) {
                var o = satilan ? sonOlay(W, g.id, 'satis') : null;
                if (o) o.alt += ' · ' + (n - satilan) + ' kaçtı';
                else olayEkle(W, m, 'bos', x.ad, (n - satilan) + ' satış kaçtı', (g.not || 'Senin satışın') + ' · raf boş', g.id);
            }
            return true;
        }
        var kim = g.not || 'Senin işlemin';
        var ok = g.tur === 'cikar' ? cikar(W, x, n, m, kim, g.id) : pisir(W, x, n, m, 'elle', kim, g.id);
        if (!ok) olayEkle(W, m, 'dilim', x.ad, g.tur === 'cikar' ? 'atığa çıkılamadı' : 'pişirilemedi',
            kim + ' · ' + (g.tur === 'cikar' ? 'rafta ürün yok' : 'donukta ürün yok'), g.id);
        return !!ok;
    }

    /* Asistan'ın tepkisi: plan; Asistan'a Uy'da öneri hemen uygulanır (dilim hazırlığı fırına koyma saatinde).
       Bildirim: uygulamadan ÖNCEKİ planda yeni çıkan eylemli satır ya da Asistan'a uyulurken yapılan işlem.
       Oynatma bildirimde bekler; "Sıradaki" de bu listeden. */
    function tepki(W, m, oto) {
        var dk = BAS + m, satir = planla(W, m), oldu = false;
        var once = {}, yeni = [];
        W.satir.forEach(function (r) { once[anahtar(r)] = 1; });
        satir.forEach(function (r) {
            if (!eylemli(r) || once[anahtar(r)]) return;
            yeni.push(anahtar(r));
            W.yeni.push({ m: m, ad: r.ad, tur: r.tur, c: r.cikar > 0, p: r.pisir > 0 });
        });
        if (oto) {
            satir.forEach(function (r) {
                if (r.tur === 'hazirlik' && dk < r.koyma) r = Object.assign({}, r, { pisir: 0, yc: r.pisir > 0 });
                if (satirUygula(W, r, m)) oldu = true;
            });
            if (oldu) { gozle(W, m); ekIsaretle(W, m); satir = planla(W, m); }
        }
        if (yeni.length || oldu) { W.bildirim++; W.vurgu = yeni; }
        W.satir = satir;
    }

    /* Kullanıcının olayı uygulanır; Asistan aynı dakikada görür ve tepki verir */
    function olayUygula(W, g, m, oto) {
        var ok = uygula(W, g, m);
        if (W.kayit && g.tur !== 'satir') W.kayit.push(g);
        gozle(W, m);
        ekIsaretle(W, m);
        tepki(W, m, oto);
        return ok;
    }

    /* Bir dakika: talepten satış, Asistan gözler ve tepki verir, sonra kullanıcının o dakikadaki olayları (eklendiği sırayla).
       Canlı eklenen olay da aynı sırayla işlenir: geri sarıp yeniden oynatınca gün birebir aynı gelir. */
    function adim(W, oto) {
        var m = ++W.m, dk = BAS + m;
        if (dk % 240 === 0 && dk >= 480 && dk < 1440) olayEkle(W, m, 'dilim', '', M.dkYazi(dk) + '-' + M.dkYazi(dk + 240) + ' dilimi başladı', '');
        W.u.forEach(function (x) { for (var i = x.tal[m]; i > 0; i--) sat(W, x, m, 0); });
        gozle(W, m);
        tepki(W, m, oto);
        for (var i = 0; i < d.gunluk.length; i++) {
            var g = d.gunluk[i];
            if (g.m === m && !(oto && g.tur === 'satir')) olayUygula(W, g, m, oto);
        }
        W.u.forEach(function (x) { x.seri[m] = x.raf; });
    }

    function kos(hedef, oto) {
        var W = dunyaKur();
        while (W.m < hedef) adim(W, oto);
        return W;
    }

    // ------------------------------------------------------------------
    // Ölçüler
    // ------------------------------------------------------------------

    function olc(W) {
        var s = { satilan: 0, atik: 0, kacan: 0, ek: 0, pisen: 0, oneri: 0, uyan: 0, talep: 0 };
        var dk = BAS + W.m;
        W.u.forEach(function (x) {
            s.satilan += x.satilan; s.atik += x.atik; s.kacan += x.kacan; s.pisen += x.pisen;
            var k = W.D && W.D.u[x.ad];
            for (var j = 0; j < 4; j++) {
                if (k) s.ek += k.ek[j];
                if (dk < M.DILIM[j].bas * 60) continue;   // dilim başlamadı
                s.oneri += x.oneri[j];
                s.uyan += k ? Math.min(x.oneri[j], k.at[j]) : 0;
            }
        });
        s.uyum = s.oneri ? Math.round(s.uyan / s.oneri * 100) : null;
        s.atikOran = s.pisen ? Math.round(s.atik / s.pisen * 100) : 0;
        s.talep = s.satilan + s.kacan;
        return s;
    }

    /* Asistan'a uyulursa gün sonu; şerit ölçeği de buradan (oynarken ölçek oynamaz) */
    function tahminKur() {
        var W = kos(UZUN, true);
        d.tahmin = olc(W);
        d.olcek = W.u.map(function (x) {
            var en = Math.ceil(Math.max.apply(null, x.oneri) * (1 + d.ayar.tolerans / 100));
            for (var m = 0; m <= UZUN; m++) if (x.seri[m] > en) en = x.seri[m];
            return Math.max(4, en);
        });
    }

    function tahminTazele() {
        var once = d.olcek.join(',');
        tahminKur();
        if (d.olcek.join(',') !== once) izlerKur();
        tahminCiz();
    }

    // ------------------------------------------------------------------
    // Kayıt: kurduğun senaryo bu tarayıcıda kalır
    // ------------------------------------------------------------------

    var KAYIT = 'jbFirinSim1';
    function kaydet() {
        clearTimeout(d.kayitZaman);
        d.kayitZaman = setTimeout(function () {
            try {
                localStorage.setItem(KAYIT, JSON.stringify({ s: d.senaryo, u: d.urunler, a: d.ayar, t: d.tohum, k: d.satisKaynak, o: d.oto, g: d.gunluk, gid: d.gid, ku: d.kurgu, ol: 1 }));
            } catch (e) { /* depolama kapalı ya da dolu */ }
        }, 300);
    }
    function yukle() {
        try {
            var k = JSON.parse(localStorage.getItem(KAYIT) || 'null');
            if (!k || !Array.isArray(k.u)) return false;
            var dort = function (l, ust) { return [0, 1, 2, 3].map(function (j) { return tam(l && l[j], ust); }); };
            d.senaryo = SENARYO.some(function (x) { return x.id === k.s; }) ? k.s : k.s === 'kurgu' ? 'kurgu' : '';
            d.urunler = k.u.slice(0, EN_COK_URUN).map(function (u) {
                return { ad: String((u && u.ad) || '').slice(0, 40), oneri: dort(u && u.oneri, 999), talep: dort(u && u.talep, 999), donuk: tam(u && u.donuk, 9999) };
            });
            d.ayar = M.temiz(Object.assign({}, k.a, { ad: 'yeni' }));
            d.tohum = tam(k.t, 9973) || 1;
            d.satisKaynak = k.k === 'elle' ? 'elle' : 'talep';
            d.oto = k.o !== false;
            d.gunluk = (Array.isArray(k.g) ? k.g : []).filter(function (g) {
                if (g && g.tur === 'satir' && !g.ad && g.r) g.ad = g.r.ad;
                return g && typeof g.m === 'number' && g.m >= 0 && g.m <= UZUN && /^(sat|pisir|cikar|satir)$/.test(g.tur) && typeof g.ad === 'string';
            }).map(function (g) { return { m: g.m, tur: g.tur, ad: g.ad, n: tam(g.n, 999), yc: !!g.yc, id: tam(g.id, 1e9), not: String(g.not || '').slice(0, 60) }; }).slice(0, 3000);
            d.gid = tam(k.gid, 1e9);
            d.gunluk.forEach(function (g) { if (g.id > d.gid) d.gid = g.id; });
            d.gunluk.forEach(function (g) { if (!g.id) g.id = ++d.gid; });
            d.kurgu = kurguTemiz(k.ku);
            d.kurguNo = d.kurgu ? d.kurgu.no : 0;
            if (d.senaryo === 'kurgu' && !d.kurgu) d.senaryo = '';
            // Olaysız eski kayıt: hazır senaryonun olayları bir kez eklenir
            var hazir = SENARYO.filter(function (x) { return x.id === d.senaryo; })[0];
            if (!k.ol && hazir && !d.gunluk.length) d.gunluk = olayDiz(hazir.olaylar);
            return true;
        } catch (e) { return false; }
    }

    function kurguTemiz(k) {
        if (!k || !Array.isArray(k.satirlar)) return null;
        return { no: tam(k.no, 1e6) || 1, satirlar: k.satirlar.slice(0, 16).map(function (x) {
            x = x || {};
            return { ad: String(x.ad || '').slice(0, 40), metin: String(x.metin || '').slice(0, 80), bek: String(x.bek || '').slice(0, 80),
                m: typeof x.m === 'number' && x.m >= 0 && x.m <= UZUN ? x.m : null };
        }) };
    }

    // ------------------------------------------------------------------
    // Kurgula: rastgele ürün, satış karakteri ve olaylar; her birinin beklenen sonucu
    // ------------------------------------------------------------------

    function kurgula() {
        durdur();
        var r = rastgele((Date.now() ^ Math.imul(d.kurguNo + 1, 2654435761)) >>> 0);
        var aralik = function (a) { return a[0] + Math.floor(r() * (a[1] - a[0] + 1)); };
        var karistir = function (l) {
            l = l.slice();
            for (var i = l.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var t = l[i]; l[i] = l[j]; l[j] = t; }
            return l;
        };
        var urunler = karistir(HAVUZ).slice(0, 2 + Math.floor(r() * 3));
        var kar = karistir(KARAKTER);
        var secim = urunler.map(function (u, i) { return kar[i % kar.length]; });
        // En az bir ürün belirgin olsun: az satan (atık) ya da çok satan (ek pişirme)
        if (!secim.some(function (k) { return k.id === 'az' || k.id === 'cok'; })) secim[0] = KARAKTER[r() < 0.5 ? 1 : 2];
        d.urunler = urunler.map(function (u, i) {
            var k = secim[i];
            var oneri = u.oneri.map(aralik);
            return { ad: u.ad, oneri: oneri, donuk: u.donuk,
                talep: oneri.map(function (o, j) { return Math.max(0, Math.round(o * k.carp[j] * (1 + (r() * 2 - 1) * k.sap))); }) };
        });
        var satirlar = d.urunler.map(function (u, i) { return { ad: u.ad, metin: secim[i].ad, bek: secim[i].bek, m: null }; });
        d.gunluk = [];
        var say = 3 + Math.floor(r() * 3);
        for (var n = 0; n < say; n++) {
            var t = KURGU_OLAY[Math.floor(r() * KURGU_OLAY.length)];
            var i = Math.floor(r() * d.urunler.length);
            // Çok satanın rafı çoğu zaman boş: atığa çıkış başka ürüne
            if (t.tur === 'cikar' && secim[i].id === 'cok') i = (i + 1) % d.urunler.length;
            var u = d.urunler[i];
            var m = (80 + Math.floor(r() * 161) * 5);            // 08:20-21:40, 5 dk adım
            var j = Math.max(0, Math.min(3, M.dilimNo(BAS + m)));
            var adet = t.tur === 'sat' ? Math.max(3, Math.round(u.oneri[j] * (0.3 + r() * 0.4)))
                : t.tur === 'pisir' ? 3 + Math.floor(r() * 6) : 1 + Math.floor(r() * 3);
            var not = t.notlar[Math.floor(r() * t.notlar.length)];
            d.gunluk.push({ m: m, tur: t.tur, ad: u.ad, n: adet, not: not, yc: false, id: ++d.gid });
            satirlar.push({ ad: u.ad, metin: adet + ' ' + t.ad + ' · ' + not, bek: t.bek, m: m });
        }
        d.gunluk.sort(function (a, b) { return a.m - b.m; });
        satirlar.sort(function (a, b) { return (a.m === null ? -1 : a.m) - (b.m === null ? -1 : b.m); });
        d.kurguNo++;
        d.kurgu = { no: d.kurguNo, satirlar: satirlar };
        d.senaryo = 'kurgu';
        d.tohum = 1 + Math.floor(r() * 9973);
        d.W = null;
        ustCiz();
        urunlerCiz();
        senaryoDegisti(true);
        git(0);
    }

    // ------------------------------------------------------------------
    // Oynatma
    // ------------------------------------------------------------------

    function git(m) {
        m = Math.max(0, Math.min(UZUN, Math.round(m)));
        if (!d.W || m < d.W.m) d.W = kos(m, d.oto);
        else while (d.W.m < m) adim(d.W, d.oto);
        ciz();
    }

    function yenidenHesapla() {
        var m = d.W ? d.W.m : 0;
        d.surum++;
        d.W = kos(m, d.oto);
        ciz();
    }

    function eylemAnahtarlari(W) {
        var a = {};
        W.satir.forEach(function (r) { if (eylemli(r)) a[anahtar(r)] = 1; });
        return a;
    }
    function yeniGeldi(once, sonra) { for (var k in sonra) if (!once[k]) return true; return false; }

    function kare(t) {
        d.kare = 0;
        if (!d.calisiyor) return;
        if (d.bekle) {
            // Bildirim: okunsun diye bekle, sonra kaldığı yerden (birikim sıfır, zıplama yok)
            if (performance.now() < d.bekle) { d.kare = requestAnimationFrame(kare); return; }
            d.bekle = 0;
            d.sonKare = t;
            d.yeniVurgu = {};
        }
        var gecen = d.sonKare ? Math.min(250, t - d.sonKare) : 0;
        d.sonKare = t;
        d.birikim += gecen * d.hiz / 1000;
        var n = Math.floor(d.birikim);
        d.birikim -= n;
        var W = d.W, once = eylemAnahtarlari(W), dur = false;
        while (n-- > 0 && W.m < UZUN) {
            var b0 = W.bildirim;
            adim(W, d.oto);
            if (!d.oto) {
                var sonra = eylemAnahtarlari(W);
                if (yeniGeldi(once, sonra)) { dur = true; vurgula(once, sonra); break; }
                once = sonra;
            } else if (W.bildirim > b0 && W.m < UZUN) {
                bekleBasla(W);
                break;
            }
        }
        if (dur || W.m >= UZUN) durdur();
        ciz();
        if (d.calisiyor) d.kare = requestAnimationFrame(kare);
    }

    function bekleBasla(W) {
        // Kare zamanı arka planda eski kalabilir: süre gerçek saatten
        d.bekle = performance.now() + BEKLE_MS;
        d.bekleNo++;
        d.birikim = 0;
        d.yeniVurgu = {};
        W.vurgu.forEach(function (k) { d.yeniVurgu[k] = 1; });
    }

    function vurgula(once, sonra) {
        d.yeniVurgu = {};
        for (var k in sonra) if (!once[k]) d.yeniVurgu[k] = 1;
    }

    function oynat() {
        if (d.calisiyor) return;
        if (!d.W.u.length) return;
        if (d.W.m >= UZUN) d.W = kos(0, d.oto);
        d.yeniVurgu = {};
        d.calisiyor = true;
        d.bekle = 0;
        d.sonKare = 0;
        d.birikim = 0;
        d.kare = requestAnimationFrame(kare);
        ciz();
    }
    function durdur() {
        if (d.kare) cancelAnimationFrame(d.kare);
        d.kare = 0;
        d.bekle = 0;
        if (!d.calisiyor) return;
        d.calisiyor = false;
        ciz();
    }

    /* Sonraki öneri: yeni bir öneri çıkana ya da Asistan'a uyulurken bir işlem yapılana kadar ileri */
    function sonraki() {
        durdur();
        var W = d.W;
        if (!W.u.length) return;
        var once = eylemAnahtarlari(W), islem = W.uygulanan.length;
        while (W.m < UZUN) {
            adim(W, d.oto);
            var sonra = eylemAnahtarlari(W);
            if (yeniGeldi(once, sonra)) { if (!d.oto) vurgula(once, sonra); break; }
            if (d.oto && W.uygulanan.length > islem) break;
            once = sonra;
        }
        ciz();
    }

    /* Elle olay şimdiki dakikaya eklenir. Sonraki olaylar silinmez: geri sarıp araya olay eklenebilir */
    function elleIslem(g) {
        durdur();
        var W = d.W;
        if (!W || W.m < 0) return;
        var x = g.ad ? urunBul(W, g.ad) : null;
        if (g.tur === 'cikar' && x && x.raf <= 0) { elleNot('Rafta ' + x.ad + ' yok, atığa çıkılacak bir şey yok.'); return; }
        if (g.tur === 'pisir' && x && x.donuk <= 0) { elleNot('Donukta ' + x.ad + ' kalmadı.'); return; }
        g.m = W.m;
        g.id = ++d.gid;
        d.gunluk.push(g);
        olayUygula(W, g, W.m, d.oto);
        W.u.forEach(function (y) { y.seri[W.m] = y.raf; });
        d.yeniVurgu = {};
        tahminTazele();
        kaydet();
        ciz();
    }

    function olaySil(id) {
        durdur();
        d.gunluk = d.gunluk.filter(function (g) { return g.id !== id; });
        var m = d.W ? d.W.m : 0;
        d.surum++;
        d.W = kos(m, d.oto);
        tahminTazele();
        kaydet();
        ciz();
    }

    function modDegis(oto) {
        if (d.oto === oto) return;
        durdur();
        if (!oto && d.W) {
            // Asistan'a uyulan buraya kadarki gün elle günlüğe geçer: geri sarınca aynı gün gelir
            var simdi = d.W.m;
            var gelecek = d.gunluk.filter(function (g) { return g.m > simdi && g.tur !== 'satir'; });
            d.gunluk = otoGunlugu(simdi).concat(gelecek);
        } else {
            d.gunluk = d.gunluk.filter(function (g) { return g.tur !== 'satir'; });
        }
        d.oto = oto;
        yenidenHesapla();
        kaydet();
    }

    /* Asistan'a uyulan günün işlemleri, kullanıcının olaylarıyla aynı sırada elle günlüğüne */
    function otoGunlugu(hedef) {
        var W = dunyaKur();
        W.kayit = [];
        while (W.m < hedef) adim(W, true);
        W.kayit.forEach(function (g) { if (!g.id) g.id = ++d.gid; });
        return W.kayit;
    }

    // ------------------------------------------------------------------
    // Sıradaki öneri (durunca, boş listede)
    // ------------------------------------------------------------------

    function siradakiBul() {
        var W = d.W;
        var k = d.surum + ':' + W.m + ':' + d.gunluk.length + ':' + (d.oto ? 1 : 0);
        if (d.siradakiAnahtar === k) return d.siradaki;
        d.siradakiAnahtar = k;
        d.siradaki = null;
        var K = kos(W.m, d.oto), say = K.yeni.length;
        while (K.m < UZUN && K.m < W.m + 600) {
            adim(K, d.oto);
            if (K.yeni.length > say) { d.siradaki = K.yeni[say]; break; }
        }
        return d.siradaki;
    }

    // ------------------------------------------------------------------
    // Çizim
    // ------------------------------------------------------------------

    function hapGrubu(ad, etiket, secenekler, secili, sinif) {
        return '<div class="fs-haplar' + (sinif ? ' ' + sinif : '') + '" role="radiogroup" aria-label="' + kacir(etiket) + '" data-grup="' + ad + '">' +
            secenekler.map(function (s) {
                var acik = String(s[0]) === String(secili);
                return '<button type="button" class="fs-hap-d" role="radio" data-deger="' + kacir(s[0]) + '" aria-checked="' + acik + '" tabindex="' + (acik ? 0 : -1) + '">' +
                    (s[2] ? s[2] + '<span class="fs-hap-d__ad">' + kacir(s[1]) + '</span>' : kacir(s[1])) + '</button>';
            }).join('') + '</div>';
    }

    function kural(ikon, baslik, alt, id) {
        return '<li><span class="fs-kural__ikon">' + ikon + '</span><span class="fs-kural__yazi"><strong>' + baslik + '</strong>' +
            '<small' + (id ? ' id="' + id + '"' : '') + '>' + alt + '</small></span></li>';
    }

    function iskelet() {
        kok.innerHTML =
            '<section class="as-kart" aria-labelledby="fsBaslik">' +
                '<div class="as-kart__bas"><div class="as-kart__baslik"><h2 id="fsBaslik">Fırın Pişirme Simülasyonu</h2>' +
                '<p>Yeni yöntem bir gün boyunca. Hesap Asistan\'ın kendi motoru: burada ne görürsen panelde de o çıkar.</p></div></div>' +
                '<ul class="fs-kurallar">' +
                    kural(IKON.saat, 'Dilimden Önce Pişir', 'Öneri dilim başlamadan fırında') +
                    kural(IKON.kum, '<span id="fsKural2"></span>', 'En erken dilimi bitince çıkar') +
                    kural(IKON.fifo, 'Önce Eski Satılır', 'Satış en eski partiden düşer') +
                    kural(IKON.ekle, 'Az Kalınca Ekle', '', 'fsKural4') +
                '</ul>' +
            '</section>' +

            '<section class="as-kart" aria-label="Simülasyon">' +
                '<div class="fs-ust">' +
                    '<div class="fs-grup"><span class="fs-etiket">Senaryo</span><div class="fs-senaryo"><div id="fsSenaryo"></div>' +
                        '<button type="button" class="fs-kurgula" id="fsKurgula" aria-pressed="false" title="Rastgele bir gün kurgula">' + IKON.zar + '<span>Kurgula</span></button></div></div>' +
                    '<div class="fs-grup"><span class="fs-etiket">Kim Uygular</span><div id="fsMod"></div></div>' +
                    '<div class="fs-grup"><span class="fs-etiket">Satışlar</span><div id="fsSatis"></div></div>' +
                '</div>' +
                '<div class="fs-kurgu" id="fsKurgu" hidden></div>' +
                '<div class="fs-oynatici">' +
                    '<div class="fs-saat"><button type="button" class="fs-saat__dugme" id="fsSaat" title="Saati yaz">07:00</button>' +
                        '<input type="text" class="fs-saat__gir" id="fsSaatGir" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="09:30" aria-label="Saat yaz, örneğin 09:30" hidden>' +
                        '<span id="fsDilim"></span></div>' +
                    '<div class="fs-kontrol">' +
                        '<button type="button" class="as-dugme fs-ikon" id="fsBasa" aria-label="Başa dön" title="Başa dön">' + IKON.basa + '</button>' +
                        '<button type="button" class="as-dugme as-dugme--ana fs-oynat" id="fsOynat"></button>' +
                        '<button type="button" class="as-dugme" id="fsSonraki" title="Bir sonraki öneriye git">' + IKON.sonraki + '<span>Sonraki Öneri</span></button>' +
                    '</div>' +
                    '<div class="fs-hiz"><span class="fs-etiket">1 Saniyede</span><div id="fsHiz"></div></div>' +
                '</div>' +
                '<div class="fs-elle" id="fsElle"></div>' +
                '<div class="fs-olcu" id="fsOlcu"></div>' +
                '<div class="fs-govde">' +
                    '<div class="fs-sol">' +
                        '<div class="fs-lejant" aria-hidden="true">' +
                            '<span><i class="is-alan"></i>Raf</span>' +
                            '<span><i style="color:var(--mavi)"></i>Rafta parti</span>' +
                            '<span><i style="color:var(--mor)"></i>Ek pişirme</span>' +
                            '<span><i style="color:var(--yesil)"></i>Satılıp bitti</span>' +
                            '<span><i style="color:var(--kirmizi)"></i>Atığa çıktı</span>' +
                            '<span><i class="is-cizgi"></i>Atık saatine kalan</span>' +
                            '<span><i class="is-tik"></i>Kaçan satış</span>' +
                        '</div>' +
                        '<div class="fs-zaman" id="fsZaman"></div>' +
                    '</div>' +
                    '<aside class="fs-sag" aria-labelledby="fsSagBaslik">' +
                        '<div class="fs-sag__bas"><h3 class="fs-baslik3" id="fsSagBaslik">Asistan Ne Diyor</h3><span class="fs-not" id="fsSagNot"></span>' +
                            '<button type="button" class="fs-bekle" id="fsBekle" hidden title="Beklemeden devam et">' + IKON.sonraki + '<span>Devam Et</span></button></div>' +
                        '<div class="fs-oneriler" id="fsOneriler"></div>' +
                    '</aside>' +
                '</div>' +
                '<div class="fs-olaylar">' +
                    '<div class="fs-sag__bas fs-olaylar__bas"><h3 class="fs-baslik3">Olaylar</h3><div id="fsOlayFiltre"></div></div>' +
                    '<ol id="fsOlaylar"></ol>' +
                '</div>' +
            '</section>' +

            '<section class="as-kart" aria-labelledby="fsAyarBaslik">' +
                '<div class="as-kart__bas"><div class="as-kart__baslik"><h2 id="fsAyarBaslik">Senaryo ve Ayarlar</h2>' +
                '<p>Sayıları değiştir, gün yeniden hesaplanır. Talep: müşterinin istediği adet.</p></div>' +
                '<button type="button" class="as-dugme as-dugme--kucuk" id="fsKaristir" title="Satış saatlerini yeniden dağıt">' + IKON.karistir + '<span>Başka Gün</span></button></div>' +
                '<div class="fs-ayar__govde">' +
                    '<div class="fs-urunler" id="fsUrunler"></div>' +
                    '<div class="fs-ayarlar" id="fsAyarlar"></div>' +
                '</div>' +
            '</section>';
    }

    function ustCiz() {
        el('fsSenaryo').innerHTML = hapGrubu('senaryo', 'Senaryo', SENARYO.map(function (s) { return [s.id, s.ad]; }), d.senaryo);
        el('fsKurgula').setAttribute('aria-pressed', d.senaryo === 'kurgu' ? 'true' : 'false');
        kurguCiz();
        el('fsMod').innerHTML = hapGrubu('mod', 'Kim uygular', [['oto', 'Asistan\'a Uy'], ['elle', 'Kendim Yaparım']], d.oto ? 'oto' : 'elle');
        el('fsHiz').innerHTML = hapGrubu('hiz', 'Hız', HIZLAR.map(function (h) { return [h, h + ' dk']; }), d.hiz);
        el('fsSatis').innerHTML = hapGrubu('satis', 'Satışlar', [['talep', 'Talepten'], ['elle', 'Yalnız Elle']], d.satisKaynak);
        el('fsOlayFiltre').innerHTML = hapGrubu('olayFiltre', 'Olay süzgeci', [['hepsi', 'Hepsi'], ['satissiz', 'Satış Hariç'], ['benim', 'Benim']], d.olayFiltre);
        el('fsKural2').textContent = M.omurYazi(d.ayar.omur).replace(' saat', ' Saatte Atık');
        el('fsKural4').textContent = d.ayar.tolerans
            ? (d.ayar.esik ? 'Raf ' + d.ayar.esik + ' kalınca' : 'Raf bitince') + ', en çok %' + d.ayar.tolerans
            : 'Ek pişirme kapalı';
    }

    function kurguCiz() {
        var k = el('fsKurgu');
        var acik = d.senaryo === 'kurgu' && !!d.kurgu;
        k.hidden = !acik;
        if (!acik) { if (k.innerHTML) k.innerHTML = ''; return; }
        k.innerHTML = '<div class="fs-kurgu__bas"><span class="fs-etiket">Kurgu ' + d.kurgu.no + '</span><span class="fs-not">İzle: Asistan beklenen gibi mi?</span></div>' +
            '<ul class="fs-kurgu__liste">' + d.kurgu.satirlar.map(function (x) {
                var ic = (x.m === null ? gorsel(x.ad) : '<time>' + saat(x.m) + '</time>') +
                    '<span class="fs-kurgu__yazi"><span><b>' + kacir(x.ad) + '</b> ' + kacir(x.metin) + '</span><small>' + kacir(x.bek) + '</small></span>';
                return '<li>' + (x.m === null ? '<div class="fs-kurgu__satir">' + ic + '</div>'
                    : '<button type="button" class="fs-kurgu__satir fs-kurgu__git" data-m="' + x.m + '" title="O saate git">' + ic + '</button>') + '</li>';
            }).join('') + '</ul>';
    }

    function urunlerCiz() {
        var h = d.urunler.map(function (u, i) {
            var pr = M.program(u.ad);
            var satir = function (alan, etiket) {
                return '<span>' + etiket + '</span>' + [0, 1, 2, 3].map(function (j) {
                    return '<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="3" autocomplete="off" data-i="' + i + '" data-alan="' + alan + '" data-j="' + j + '" value="' + tam(u[alan][j], 999) + '" aria-label="' +
                        kacir((u.ad || 'Ürün') + ', ' + etiket + ' ' + M.dkYazi(M.DILIM[j].bas * 60)) + '">';
                }).join('');
            };
            return '<div class="fs-urun" data-i="' + i + '">' +
                '<div class="fs-urun__bas">' +
                    '<label class="fs-girdi fs-ad"><span>Ürün</span><input type="text" maxlength="40" autocomplete="off" data-i="' + i + '" data-alan="ad" value="' + kacir(u.ad) + '"></label>' +
                    '<label class="fs-girdi fs-donuk"><span>Donuk</span><input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" data-i="' + i + '" data-alan="donuk" value="' + tam(u.donuk, 9999) + '"></label>' +
                    '<button type="button" class="fs-sil" data-sil="' + i + '" aria-label="' + kacir((u.ad || 'Ürün') + ' sil') + '" title="Ürünü sil">' + IKON.sil + '</button>' +
                '</div>' +
                '<div class="fs-tablo"><span></span>' + [0, 1, 2, 3].map(function (j) {
                    return '<span class="is-saat">' + String(M.DILIM[j].bas).padStart(2, '0') + '-' + String(M.DILIM[j].son).padStart(2, '0') + '</span>';
                }).join('') + satir('oneri', 'Öneri') + satir('talep', 'Talep') + '</div>' +
                '<p class="fs-program" data-program="' + i + '">' + programYazi(pr) + '</p>' +
            '</div>';
        }).join('');
        if (d.satisKaynak === 'elle') h = '<p class="fs-urun-not">Satışlar yalnız elle: talep sayıları kullanılmıyor. Üstten Talepten seçersen geri gelir.</p>' + h;
        el('fsUrunler').classList.toggle('is-elle', d.satisKaynak === 'elle');
        h += '<button type="button" class="fs-ekle" id="fsEkle"' + (d.urunler.length >= EN_COK_URUN ? ' disabled' : '') + '>' + IKON.arti + '<span>Ürün Ekle</span></button>';
        el('fsUrunler').innerHTML = h;
    }

    function programYazi(pr) {
        return pr.p ? 'Kılavuz: ' + pr.ad + ', ' + pr.p + ' · ' + (pr.coz ? pr.coz + ' dk çözdür, ' : '') + pr.dk + ' dk pişir · tepside ' + pr.tepsi
            : 'Kılavuzda programı yok: 15 dk sayılır.';
    }

    function ayarlarCiz() {
        var a = d.ayar;
        var h = AYAR_GRUP.map(function (g) {
            return '<div class="fs-ayar"><span class="fs-etiket">' + g.baslik + '</span>' + hapGrubu('ayar-' + g.alan, g.baslik, g.secenek, a[g.alan]) + '</div>';
        }).join('');
        h += '<button type="button" class="as-anahtar" role="switch" id="fsDilimSonu" aria-checked="' + (a.dilimSonu ? 'true' : 'false') + '">' +
            '<span class="as-anahtar__ray"></span><span>Dilimde hiç satılmadıysa dilim sonunda çıkar</span></button>';
        h += '<div class="fs-tahmin" id="fsTahmin"></div>';
        el('fsAyarlar').innerHTML = h;
        tahminCiz();
    }

    function tahminCiz() {
        var t = d.tahmin, kutu = el('fsTahmin');
        if (!kutu || !t) return;
        kutu.innerHTML = '<span class="fs-etiket">Asistan\'a Uyulursa Gün Sonu</span>' +
            '<div class="fs-tahmin__sayilar">' +
                '<div><b>' + t.atik + '</b><span>Atık' + (t.pisen ? ', %' + t.atikOran : '') + '</span></div>' +
                '<div><b>' + t.kacan + '</b><span>Kaçan satış</span></div>' +
                '<div><b>' + t.ek + '</b><span>Ek pişirme</span></div>' +
            '</div>' +
            '<p>' + (t.talep ? t.satilan + ' / ' + t.talep + ' talep karşılandı.' : 'Talep yok.') +
            (t.atik && !t.kacan ? ' Atık çoğunlukla öneriden: öneri talepten fazla.' : '') + '</p>';
    }

    function saatEtiketleri() {
        var h = '<span class="fs-eksen__saat is-ilk" style="left:0">07</span>';
        for (var s = 8; s <= 24; s += 2) {
            var x = Math.min(100, (s * 60 - BAS) / UZUN * 100);
            h += '<span class="fs-eksen__saat' + (s % 4 === 0 ? ' is-ana' : ' is-ara') + (s === 24 ? ' is-son' : '') + '" style="left:' + x.toFixed(3) + '%">' + String(s).padStart(2, '0') + '</span>';
        }
        return h;
    }

    function bantlar() {
        var s = '<rect class="fs-bant fs-bant--once" x="0" y="0" width="' + (480 - BAS) + '" height="64"/>';
        for (var j = 0; j < 4; j++) {
            var x0 = M.DILIM[j].bas * 60 - BAS;
            s += '<rect class="fs-bant' + (j % 2 ? ' fs-bant--tek' : '') + '" x="' + x0 + '" y="0" width="' + Math.min(240, UZUN - x0) + '" height="64"/>';
        }
        return s;
    }

    function yY(v, ymax) { return (40 - Math.min(v, ymax) / ymax * 36).toFixed(1); }

    function izlerKur() {
        var W = d.W, z = el('fsZaman');
        var h = '<div class="fs-etk fs-etk--eksen"><span>Saat</span></div>' +
            '<div class="fs-eksen" id="fsEksen" role="slider" tabindex="0" aria-label="Simülasyon saati" aria-valuemin="0" aria-valuemax="' + UZUN + '">' +
            saatEtiketleri() + '<span class="fs-eksen__ray"><span class="fs-eksen__dolu"></span></span><span class="fs-eksen__tut"></span></div>';
        if (!W.u.length) {
            h += '<div class="fs-izbos"><strong>Senaryoda ürün yok</strong><span>Aşağıdan ürün ekle, öneri ve talebini yaz.</span>' +
                '<button type="button" class="as-dugme as-dugme--kucuk" data-git-ekle>' + IKON.arti + '<span>Ürün Ekle</span></button></div>';
        }
        W.u.forEach(function (x, i) {
            var ymax = d.olcek[i] || 4;
            var hedef = '';
            for (var j = 0; j < 4; j++) {
                if (!x.oneri[j]) continue;
                var x0 = M.DILIM[j].bas * 60 - BAS, y = yY(x.oneri[j], ymax);
                hedef += '<line class="fs-hedef" x1="' + x0 + '" x2="' + Math.min(UZUN, x0 + 240) + '" y1="' + y + '" y2="' + y + '"/>';
            }
            h += '<div class="fs-etk">' + gorsel(x.ad) + '<div class="fs-etk__yazi"><strong title="' + kacir(x.ad) + '">' + kacir(x.ad) + '</strong><span data-raf></span></div></div>' +
                '<div class="fs-iz" data-i="' + i + '" title="Dokun, o saate git">' +
                    '<svg viewBox="0 0 ' + UZUN + ' 64" preserveAspectRatio="none" aria-hidden="true">' + bantlar() + hedef +
                    '<path class="fs-alan" d=""/><path class="fs-cizgi" d=""/><g class="fs-kacan"></g><g class="fs-partiler"></g></svg>' +
                    '<div class="fs-rozetler"></div>' +
                '</div>';
        });
        z.innerHTML = h;
        d.izler = W.u.map(function (x, i) {
            var iz = z.querySelector('.fs-iz[data-i="' + i + '"]');
            return {
                alan: iz.querySelector('.fs-alan'), cizgi: iz.querySelector('.fs-cizgi'), kacan: iz.querySelector('.fs-kacan'),
                partiler: iz.querySelector('.fs-partiler'), rozet: iz.querySelector('.fs-rozetler'),
                raf: iz.previousElementSibling.querySelector('[data-raf]'), rafImza: '', w: null, kacanSay: -1, cikisSay: -1, partiImza: '', m: -2
            };
        });
    }

    /* Motorun atık saati: aynı dakikadaki parçaların en erkeni (ömür, en erken dilim sonu; satışsızsa dilim sonu) */
    function atikSaati(W, x, p) {
        var k = W.D && W.D.u[x.ad], en = null;
        if (k) k.p.forEach(function (q) {
            if (q.k <= 0 || Math.abs(q.z - an(p.m)) > DK) return;
            var b = (M.bitis(q, x.satis, d.ayar, T0) - T0) / DK - BAS;
            if (en === null || b < en) en = b;
        });
        if (en === null) en = p.m + d.ayar.omur;
        return Math.min(en, GUN_SONU - BAS);
    }

    function izCiz(x, r, i, W) {
        var ymax = d.olcek[i] || 4;
        if (r.w !== W) { r.w = W; r.kacanSay = -1; r.cikisSay = -1; r.partiImza = ''; r.m = -2; }
        if (r.m !== W.m) {
            r.m = W.m;
            var s = x.seri, son = Math.min(UZUN, W.m + 1);
            var c = 'M0 ' + yY(s[0], ymax);
            for (var m = 1; m <= W.m; m++) if (s[m] !== s[m - 1]) c += 'H' + m + 'V' + yY(s[m], ymax);
            c += 'H' + son;
            r.cizgi.setAttribute('d', c);
            r.alan.setAttribute('d', c + 'V40H0Z');
        }
        if (r.kacanSay !== x.kacanM.length) {
            r.kacanSay = x.kacanM.length;
            var k = '', onceki = -1;
            x.kacanM.forEach(function (m) { if (m !== onceki) k += '<line x1="' + (m + 0.5) + '" x2="' + (m + 0.5) + '" y1="34" y2="42"/>'; onceki = m; });
            r.kacan.innerHTML = k;
        }
        // Partiler: canlı olanlar her dakika uzar
        var pi = W.m + ':' + x.partiler.length + ':' + x.raf;
        if (r.partiImza !== pi) {
            r.partiImza = pi;
            var p = '';
            x.partiler.forEach(function (q) {
                var y = 46 + q.iz * 6, bitti = q.son != null;
                var bit = bitti ? Math.max(q.son, q.m + 1) : W.m + 1;
                var sinif = bitti ? (q.cikis ? 'atik' : 'satildi') : (q.ek ? 'ek' : 'rafta');
                var satilan = q.a - q.k - q.cikis;
                var bilgi = saat(q.m) + ' partisi: ' + q.a + ' pişti, ' + satilan + ' satıldı' + (q.cikis ? ', ' + q.cikis + ' atık' : '') + (bitti ? '' : ', ' + q.k + ' rafta');
                p += '<rect class="fs-p fs-p--' + sinif + '" x="' + q.m + '" y="' + y + '" width="' + Math.max(1, bit - q.m) + '" height="4"><title>' + kacir(bilgi) + '</title></rect>';
                if (!bitti) {
                    var b = atikSaati(W, x, q);
                    if (b > bit) p += '<line class="fs-hayal" x1="' + bit + '" x2="' + b + '" y1="' + (y + 2) + '" y2="' + (y + 2) + '"/>';
                }
            });
            r.partiler.innerHTML = p;
        }
        if (r.cikisSay !== x.cikisM.length) {
            r.cikisSay = x.cikisM.length;
            r.rozet.innerHTML = x.cikisM.map(function (c) {
                var yuzde = c.m / UZUN * 100;
                return '<span class="fs-rozet' + (yuzde > 92 ? ' is-sag' : yuzde < 6 ? ' is-sol' : '') + '" style="left:' + yuzde.toFixed(2) + '%">−' + c.n + '</span>';
            }).join('');
        }
        var ri = x.raf + '|' + x.donuk;
        if (r.rafImza !== ri) {
            r.rafImza = ri;
            r.raf.innerHTML = '<span class="fs-mini" title="Rafta">' + IKON.raf + '<b>' + x.raf + '</b></span><span class="fs-mini" title="Donukta">' + IKON.kar + x.donuk + '</span>';
        }
    }

    function olcuCiz(W) {
        var s = olc(W);
        var kutular = [
            ['Atık', s.atik, s.pisen ? '%' + s.atikOran + ' pişenin' : '', s.atik ? 'is-kotu' : (s.pisen ? 'is-iyi' : ''), 'cikar'],
            ['Satılan', s.satilan, s.talep ? s.talep + ' talepten' : '', '', 'satis'],
            ['Kaçan Satış', s.kacan, '', s.kacan ? 'is-kotu' : '', 'kacan'],
            ['Ek Pişirme', s.ek, '', '', 'ek'],
            ['Öneriye Uyum', s.uyum === null ? '-' : '%' + s.uyum, s.oneri ? s.uyan + ' / ' + s.oneri : '', '', 'uyum']
        ];
        var imza = JSON.stringify(kutular);
        if (imza === d.olcuImza) return;
        d.olcuImza = imza;
        el('fsOlcu').innerHTML = kutular.map(function (k) {
            return '<div class="fs-olc fs-olc--' + k[4] + ' ' + k[3] + '"><span>' + SIMGE[k[4]] + k[0] + '</span><strong>' + k[1] + '</strong><small>' + kacir(k[2]) + '</small></div>';
        }).join('');
    }

    function dilimYazi(W) {
        var dk = BAS + W.m;
        if (W.m >= UZUN) return 'Gün bitti';
        if (dk >= GUN_SONU) return 'Gün sonu: fırın ürünü satılmaz';
        if (dk < 480) return '08:00 dilimine ' + sureYazi(480 - dk);
        var j = M.dilimNo(dk);
        return M.dkYazi(M.DILIM[j].bas * 60) + '-' + M.dkYazi(M.DILIM[j].son * 60) + ' dilimi · ' + sureYazi(M.DILIM[j].son * 60 - dk) + ' kaldı';
    }

    /* Kartın tek satırlık nedeni; tam metin title'da */
    function kisaNeden(r) {
        if (r.tur === 'gunsonu') return 'Gün sonu, rafta kalan';
        var p = [];
        if (r.seviye === 'danger') p.push('Raf boş');
        if (r.cikar > 0) p.push(String(r.cikisNeden || ilkCumle(r.sebep)).replace(/\.$/, ''));
        if (r.tur === 'hazirlik') p.push(M.dkYazi(M.DILIM[r.dilim].bas * 60) + ' dilimi' + (BAS + d.W.m >= r.koyma ? ', hemen fırına' : ', fırına ' + M.dkYazi(r.koyma)));
        else if (r.tur === 'dilim') p.push('Dilim önerisi eksik');
        else if (r.tur === 'ek') p.push((r.raf ? 'Rafta ' + r.raf : 'Raf bitti') + ', ek ' + ((r.ekler ? r.ekler[r.dilim] : 0) + r.pisir) + '/' + Math.ceil(r.oneri * d.ayar.tolerans / 100));
        else if (r.tur === 'sinir') p.push(r.donuk ? 'Ek pişirme sınırı doldu' : 'Donuk da bitti');
        else if (r.tur === 'fazla') p.push(String(r.fazlaCumle || 'Fazla pişirildi').replace(/\.$/, ''), 'ekleme yapma');
        if (r.donukYok) p.push('Donukta yok');
        else if (r.pisir > 0 && r.program && r.program.p) p.push(r.program.p + ', ' + r.program.dk + ' dk');
        return p.join(' · ');
    }

    /* Uygulanmış kartın nedeni */
    function uygNeden(u) {
        if (u.tur === 'gunsonu') return 'Gün sonu, rafta kalan';
        var p = [];
        if (u.c) p.push(String(u.cikisNeden || ilkCumle(u.sebep)).replace(/\.$/, ''));
        if (u.p) p.push(u.tur === 'hazirlik' && u.dilim >= 0 ? M.dkYazi(M.DILIM[u.dilim].bas * 60) + ' dilimi hazırlığı'
            : u.tur === 'ek' ? 'Ek pişirme' : u.tur === 'dilim' ? 'Dilim önerisi eksikti' : 'Asistan önerisi');
        return p.join(' · ');
    }

    /* Atık tablosu: hangi saatte kaç pişti, kaçı satıldı, kaçı atık; altında yeni dilimin pişirmesi */
    function atikHtml(P, y, pisir, tur, uyg) {
        if (!P || !P.length) return '';
        var h = '<div class="fs-atik"><table><thead><tr><th>Pişti</th><th>Adet</th><th>Satıldı</th><th>Atık</th></tr></thead><tbody>' +
            P.map(function (g) {
                return '<tr><th>' + (g.tahmini ? '~' : '') + M.saatYazi(g.z) + '</th><td>' + g.pisen + '</td><td>' + g.satilan + '</td><td class="is-atik">' + g.kalan + '</td></tr>';
            }).join('') + '</tbody></table>';
        if (y && y.j >= 0 && y.j <= 3) {
            var deger = pisir > 0 ? '<b class="is-pisir">+' + pisir + (tur === 'ek' ? ' ek' : '') + (uyg ? ' pişti' : ' pişir') + '</b>'
                : !y.oneri ? '<b>Öneri yok</b>'
                : y.pisen >= y.oneri ? '<b class="is-tamam">' + IKON.tik + y.pisen + ' / ' + y.oneri + ' pişti</b>'
                : '<b class="is-pisir">Donukta yok</b>';
            h += '<div class="fs-atik__dilim"><span>' + M.dkYazi(M.DILIM[y.j].bas * 60) + '-' + M.dkYazi(M.DILIM[y.j].son * 60) + ' dilimi</span>' + deger + '</div>';
        }
        return h + '</div>';
    }

    function sayilarHtml(c, p, pYazi) {
        if (!c && !p) return '';
        return '<div class="fs-oneri__sayilar">' + (c ? '<span class="is-cikar"><b>−' + c + '</b>atık</span>' : '') +
            (p ? '<span class="is-pisir"><b>+' + p + '</b>' + pYazi + '</span>' : '') + '</div>';
    }

    function oneriHtml(r, uyg, yeni) {
        var sev = r.seviye;
        var hap = uyg ? 'UYGULANDI · ' + saat(r.m) : (ETIKET[sev] || 'ÖNERİ');
        var neden = uyg ? uygNeden(r) : kisaNeden(r);
        var sayilar = uyg ? sayilarHtml(r.c, r.p, 'pişti') : sayilarHtml(r.cikar, r.pisir, r.tur === 'hazirlik' && BAS + d.W.m < r.koyma ? 'pişecek' : 'pişir');
        var eylem = !uyg && !d.oto && eylemli(r)
            ? '<div class="fs-oneri__eylem"><button type="button" class="as-dugme as-dugme--kucuk as-dugme--ana" data-uygula="' + kacir(anahtar(r)) + '">Uygula</button></div>' : '';
        return '<article class="fs-oneri fs-oneri--' + kacir(sev) + (uyg ? ' is-uygulandi' : '') + (yeni ? ' is-yeni' : '') + '" data-anahtar="' + kacir(uyg ? 'u|' + r.m + '|' + r.ad : anahtar(r)) + '"' +
            ' aria-label="' + kacir(hap + ': ' + r.ad + (uyg ? ', ' + r.miktar : ', ' + miktarYazi(r))) + '">' +
            gorsel(r.ad) +
            '<div class="fs-oneri__govde"><span class="fs-hap">' + kacir(hap) + '</span>' +
            '<strong class="fs-oneri__ad">' + kacir(r.ad) + '</strong>' + sayilar +
            (uyg ? atikHtml(r.cp, r.yd, r.p, r.tur, true) : atikHtml(r.cikisPartileri, r.yeniDilim, r.pisir, r.tur, false)) +
            (neden ? '<p title="' + kacir(r.sebep || '') + '">' + kacir(neden) + '</p>' : '') + eylem + '</div></article>';
    }

    function onerilerCiz(W) {
        var bekleyen = W.satir;
        var uyg = W.uygulanan.filter(function (u) { return u.m <= W.m && W.m - u.m < UYGULANAN_DK; }).slice(-6).reverse();
        var sira = !bekleyen.length && !d.calisiyor && W.m < UZUN && W.u.length ? siradakiBul() : null;
        var bk = d.bekle ? d.bekleNo : 0;
        var imza = JSON.stringify([bekleyen.map(function (r) { return [anahtar(r), r.pisir, r.cikar, r.sebep, BAS + W.m >= (r.koyma || 0)]; }), uyg.map(function (u) { return [u.m, u.ad, u.miktar]; }),
            d.oto, d.calisiyor, sira, W.m >= UZUN, W.u.length, Object.keys(d.yeniVurgu).join(','), bk]);
        if (imza === d.satirImza) return;
        d.satirImza = imza;
        var kutu = el('fsOneriler');
        var h = bekleyen.map(function (r) { return oneriHtml(r, false, !!d.yeniVurgu[anahtar(r)]); }).join('');
        if (!bekleyen.length) {
            var alt = !W.u.length ? 'Senaryoya ürün ekle.'
                : W.m >= UZUN ? 'Gün bitti. Başa dönüp ayarları değiştirerek yeniden dene.'
                : sira ? 'Sıradaki: ' + saat(sira.m) + ' · ' + sira.ad + ', ' + (sira.c ? 'atığa çıkış' + (sira.p ? ' ve pişirme' : '') : (TUR_YAZI[sira.tur] || 'öneri'))
                : d.calisiyor ? 'Asistan rafı izliyor.' : 'Bugün başka öneri yok.';
            h += '<div class="fs-bos">' + IKON.tik + '<strong>Şu an yapılacak bir şey yok</strong><span>' + kacir(alt) + '</span></div>';
        }
        if (uyg.length) h += '<span class="fs-etiket fs-ara">Son Uygulananlar</span>' + uyg.map(function (u) { return oneriHtml(u, true, !!bk && u.m === W.m); }).join('');
        // Yeni gelen satırlar kısa bir girişle; aynı kalanlar yerinde
        var once = d.oncekiAnahtar;
        kutu.innerHTML = h;
        var simdi = {};
        Array.prototype.forEach.call(kutu.querySelectorAll('.fs-oneri'), function (a) {
            var k = a.getAttribute('data-anahtar');
            simdi[k] = 1;
            if (!once[k] && !d.ilkCizim) a.classList.add('is-gir');
        });
        d.oncekiAnahtar = simdi;
        el('fsSagNot').textContent = d.oto ? 'Anında uygulanır' : 'Yeni öneride durur';
    }

    function olaylarCiz(W) {
        var imza = W.ov + ':' + W.olay.length + ':' + d.surum + ':' + d.olayFiltre + ':' + (W === d.sonOlayW) + (d.olayFiltre === 'benim' ? ':' + W.m + ':' + d.gunluk.length : '');
        if (imza === d.olayImza) return;
        d.olayImza = imza;
        d.sonOlayW = W;
        var f = d.olayFiltre;
        var liste = W.olay.filter(function (o) { return f === 'benim' ? !!o.gid : f === 'satissiz' ? o.tur !== 'satis' : true; }).slice(-200).reverse();
        // Benim: saatine gelinmemiş olaylar da (silinebilsin)
        var ileride = f === 'benim' ? d.gunluk.filter(function (g) { return g.m > W.m; }).sort(function (a, b) { return b.m - a.m; }).map(function (g) {
            var n = tam(g.n, 999);
            return { m: g.m, gid: g.id, ad: g.ad, gelecek: true,
                tur: { sat: 'satis', pisir: 'pisir', cikar: 'cikar' }[g.tur] || 'pisir',
                metin: g.tur === 'sat' ? n + ' satış' : g.tur === 'pisir' ? n + ' pişirme' : g.tur === 'cikar' ? n + ' atığa çıkış' : 'Asistan önerisi uygulanacak',
                alt: (g.not ? g.not + ' · ' : '') + 'ileride' };
        }) : [];
        liste = ileride.concat(liste);
        el('fsOlaylar').innerHTML = liste.length ? liste.map(function (o) {
            return '<li class="fs-olay fs-olay--' + o.tur + (o.gid ? ' is-benim' : '') + (o.gelecek ? ' is-gelecek' : '') + '">' +
                '<button type="button" class="fs-olay__git" data-m="' + o.m + '"><time>' + saat(o.m) + '</time><i>' + (SIMGE[o.tur] || SIMGE.dilim) + '</i><span>' +
                (o.ad ? '<b>' + kacir(o.ad) + '</b> ' : '') + kacir(o.metin) + (o.alt ? '<small>' + kacir(o.alt) + '</small>' : '') + '</span></button>' +
                (o.gid ? '<button type="button" class="fs-olay__sil" data-sil-olay="' + o.gid + '" aria-label="Bu olayı sil" title="Sil">' + IKON.sil + '</button>' : '') +
                '</li>';
        }).join('') : '<li class="fs-olay-bos">' + (f === 'benim'
            ? 'Henüz olay eklemedin. Saati seç, ürünü seç; Sat, Pişir ya da Atığa Çık.'
            : 'Oynat\'a bas: satışlar, pişirmeler ve çıkışlar burada akar.') + '</li>';
    }

    function elleCiz() {
        var kutu = el('fsElle'), W = d.W, var_ = !!(W && W.u.length);
        if (var_ && !urunBul(W, d.elleUrun)) d.elleUrun = W.u[0].ad;
        var kapali = var_ ? '' : ' disabled';
        kutu.innerHTML =
            '<div class="fs-elle__bas"><span class="fs-etiket">Olay Ekle</span><span class="fs-not" id="fsElleNot" aria-live="polite"></span></div>' +
            '<div class="fs-elle__govde">' +
                (var_ ? hapGrubu('elle', 'Ürün', W.u.map(function (x) { return [x.ad, x.ad, gorsel(x.ad)]; }), d.elleUrun, 'fs-elle__urunler')
                      : '<div class="fs-elle__yok">Önce senaryoya ürün ekle.</div>') +
                '<div class="fs-adim"><button type="button" data-adim="-1" aria-label="Azalt"' + kapali + '>' + IKON.eksi + '</button>' +
                '<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="3" id="fsElleAdet" value="' + d.elleAdet + '" aria-label="Adet"' + kapali + '>' +
                '<button type="button" data-adim="1" aria-label="Artır"' + kapali + '>' + IKON.arti + '</button></div>' +
                '<div class="fs-elle__dugmeler">' +
                    '<button type="button" class="as-dugme as-dugme--kucuk" data-elle="sat"' + kapali + '>Sat</button>' +
                    '<button type="button" class="as-dugme as-dugme--kucuk" data-elle="pisir"' + kapali + '>Pişir</button>' +
                    '<button type="button" class="as-dugme as-dugme--kucuk as-dugme--tehlike" data-elle="cikar"' + kapali + '>Atığa Çık</button>' +
                '</div>' +
            '</div>';
        d.elleNotYazi = '';
        elleNotCiz();
    }

    function elleNotCiz() {
        var n = el('fsElleNot');
        if (!n || d.notZaman || !d.W) return;
        var y = 'Saat ' + saat(Math.max(0, d.W.m)) + ' için eklenir.';
        if (y !== d.elleNotYazi) { d.elleNotYazi = y; n.textContent = y; }
    }
    function elleNot(metin) {
        var n = el('fsElleNot');
        if (!n) return;
        clearTimeout(d.notZaman);
        n.textContent = metin;
        n.classList.add('is-uyari');
        d.notZaman = setTimeout(function () { d.notZaman = 0; d.elleNotYazi = ''; n.classList.remove('is-uyari'); elleNotCiz(); }, 2400);
    }

    /* Saat: dokun, yaz (0930, 9:30, 21), Enter */
    function saatCoz(v) {
        var t = String(v || '').replace(/[^\d:.]/g, '').replace('.', ':');
        var r = /^(\d{1,2}):(\d{1,2})$/.exec(t) || /^(\d{1,2})(\d{2})$/.exec(t) || /^(\d{1,2})$/.exec(t);
        if (!r) return null;
        var h = Number(r[1]), dk = Number(r[2] || 0);
        if (h === 24 && dk === 0) { h = 23; dk = 59; }
        if (h > 23 || dk > 59) return null;
        return Math.max(0, Math.min(UZUN, h * 60 + dk - BAS));
    }
    function saatAc() {
        durdur();
        var b = el('fsSaat'), g = el('fsSaatGir');
        g.value = b.textContent;
        b.hidden = true;
        g.hidden = false;
        g.focus();
        g.select();
    }
    function saatKapat(uygula_, odak) {
        var b = el('fsSaat'), g = el('fsSaatGir');
        if (g.hidden) return;
        var m = uygula_ ? saatCoz(g.value) : null;
        g.hidden = true;
        b.hidden = false;
        if (odak) b.focus();
        if (m !== null) { d.yeniVurgu = {}; git(m); }
    }

    function ciz() {
        var W = d.W;
        if (!W) return;
        var m = Math.max(0, W.m);
        el('fsZaman').style.setProperty('--s', (m / UZUN).toFixed(5));
        el('fsSaat').textContent = saat(m);
        el('fsDilim').textContent = dilimYazi(W);
        var eksen = el('fsEksen');
        if (eksen) { eksen.setAttribute('aria-valuenow', m); eksen.setAttribute('aria-valuetext', saat(m)); }
        var oyn = el('fsOynat');
        var etiket = d.calisiyor ? 'Duraklat' : W.m >= UZUN ? 'Yeniden' : 'Oynat';
        if (oyn.getAttribute('data-durum') !== etiket) {
            oyn.setAttribute('data-durum', etiket);
            oyn.innerHTML = (d.calisiyor ? IKON.dur : IKON.oynat) + '<span>' + etiket + '</span>';
        }
        oyn.disabled = !W.u.length;
        bekleCiz(oyn);
        el('fsSonraki').disabled = !W.u.length || W.m >= UZUN;
        W.u.forEach(function (x, i) { if (d.izler[i]) izCiz(x, d.izler[i], i, W); });
        olcuCiz(W);
        onerilerCiz(W);
        olaylarCiz(W);
        elleNotCiz();
        d.ilkCizim = false;
    }

    /* Bildirim beklemesi: Oynat düğmesinde ve Asistan başlığında geri sayım çubuğu, Devam Et beklemeyi keser */
    function bekleCiz(oyn) {
        var bk = d.calisiyor && d.bekle > 0, bd = el('fsBekle');
        if (bd.hidden === bk) { bd.hidden = !bk; el('fsSagNot').hidden = bk; }
        var no = bk ? d.bekleNo : -1;
        if (d.bekleCizilen === no) return;
        d.bekleCizilen = no;
        [bd, oyn].forEach(function (k) {
            var i = k.querySelector('.fs-sayac');
            if (i) i.remove();
            if (!bk) return;
            i = document.createElement('i');
            i.className = 'fs-sayac';
            i.style.animationDuration = BEKLE_MS + 'ms';
            k.appendChild(i);
        });
    }

    // ------------------------------------------------------------------
    // Değişiklikler
    // ------------------------------------------------------------------

    var hesapZaman = 0;
    function senaryoDegisti(hemen) {
        clearTimeout(hesapZaman);
        var calis = function () {
            durdur();
            listeKur();
            d.gunluk = d.gunluk.filter(function (g) { return d.liste.some(function (x) { return x.ad === g.ad; }); });
            tahminKur();
            var m = d.W ? d.W.m : 0;
            d.surum++;
            d.W = kos(m, d.oto);
            izlerKur();
            elleCiz();
            kurguCiz();
            tahminCiz();
            ciz();
            kaydet();
        };
        if (hemen) calis(); else hesapZaman = setTimeout(calis, 180);
    }

    function senaryoSec(id) {
        var s = senaryoYukle(id);
        d.kurgu = null;
        d.gunluk = olayDiz(s.olaylar);
        d.W = null;
        ustCiz();
        urunlerCiz();
        senaryoDegisti(true);
        git(0);
    }

    function ayarDegisti() {
        durdur();
        ustCiz();
        senaryoDegisti(true);
    }

    function hapSec(grup, deger) {
        if (grup === 'senaryo') { senaryoSec(deger); return; }
        if (grup === 'mod') { modDegis(deger === 'oto'); ustCiz(); elleCiz(); ciz(); return; }
        if (grup === 'satis') { d.satisKaynak = deger === 'elle' ? 'elle' : 'talep'; ustCiz(); urunlerCiz(); senaryoDegisti(true); return; }
        if (grup === 'olayFiltre') { d.olayFiltre = deger; ustCiz(); ciz(); return; }
        if (grup === 'hiz') { d.hiz = Number(deger); ustCiz(); return; }
        if (grup === 'elle') { d.elleUrun = deger; elleCiz(); return; }
        if (grup.indexOf('ayar-') === 0) {
            var alan = grup.slice(5);
            var a = Object.assign({}, d.ayar);
            a[alan] = Number(deger);
            d.ayar = M.temiz(a);
            ayarlarCiz();
            ayarDegisti();
            var b = el('fsAyarlar').querySelector('[data-grup="' + grup + '"] [aria-checked="true"]');
            if (b) b.focus();
        }
    }

    function olaylar() {
        kok.addEventListener('click', function (e) {
            var b = e.target.closest('button');
            if (!b || !kok.contains(b)) return;
            var grup = b.closest('[data-grup]');
            if (grup && b.classList.contains('fs-hap-d')) { hapSec(grup.getAttribute('data-grup'), b.getAttribute('data-deger')); return; }
            if (b.id === 'fsOynat') { if (d.calisiyor) durdur(); else oynat(); return; }
            if (b.id === 'fsBekle') { if (d.bekle) d.bekle = 1; return; }
            if (b.id === 'fsKurgula') { kurgula(); return; }
            if (b.classList.contains('fs-kurgu__git')) { durdur(); d.yeniVurgu = {}; git(Number(b.getAttribute('data-m'))); return; }
            if (b.id === 'fsBasa') { durdur(); d.yeniVurgu = {}; git(0); return; }
            if (b.id === 'fsSonraki') { d.yeniVurgu = {}; sonraki(); return; }
            if (b.id === 'fsKaristir') { d.tohum = (d.tohum % 9973) + 1; senaryoDegisti(true); return; }
            if (b.id === 'fsDilimSonu') {
                d.ayar = M.temiz(Object.assign({}, d.ayar, { dilimSonu: !d.ayar.dilimSonu }));
                b.setAttribute('aria-checked', d.ayar.dilimSonu ? 'true' : 'false');
                ayarDegisti();
                return;
            }
            if (b.id === 'fsEkle' || b.hasAttribute('data-git-ekle')) {
                if (d.urunler.length >= EN_COK_URUN) return;
                d.urunler.push({ ad: 'Ürün ' + (d.urunler.length + 1), oneri: [10, 6, 6, 2], talep: [8, 6, 4, 2], donuk: 100 });
                d.senaryo = '';
                ustCiz();
                urunlerCiz();
                senaryoDegisti(true);
                var girdi = el('fsUrunler').querySelector('.fs-urun:last-of-type input[data-alan="ad"]');
                if (girdi) { girdi.focus({ preventScroll: true }); girdi.select(); girdi.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
                return;
            }
            if (b.hasAttribute('data-sil')) {
                d.urunler.splice(Number(b.getAttribute('data-sil')), 1);
                d.senaryo = '';
                ustCiz();
                urunlerCiz();
                senaryoDegisti(true);
                return;
            }
            if (b.hasAttribute('data-uygula')) {
                var k = b.getAttribute('data-uygula');
                var r = d.W.satir.filter(function (x) { return anahtar(x) === k; })[0];
                if (r) elleIslem({ tur: 'satir', ad: r.ad });
                return;
            }
            if (b.hasAttribute('data-adim')) {
                d.elleAdet = Math.max(1, Math.min(999, d.elleAdet + Number(b.getAttribute('data-adim'))));
                el('fsElleAdet').value = d.elleAdet;
                return;
            }
            if (b.hasAttribute('data-elle')) {
                elleIslem({ tur: b.getAttribute('data-elle'), ad: d.elleUrun, n: d.elleAdet });
                return;
            }
            if (b.hasAttribute('data-sil-olay')) { olaySil(Number(b.getAttribute('data-sil-olay'))); return; }
            if (b.id === 'fsSaat') { saatAc(); return; }
            if (b.classList.contains('fs-olay__git')) { durdur(); d.yeniVurgu = {}; git(Number(b.getAttribute('data-m'))); }
        });

        // Hap grupları: ok tuşlarıyla gezinme (radiogroup)
        kok.addEventListener('keydown', function (e) {
            var b = e.target.closest && e.target.closest('.fs-hap-d');
            if (!b) return;
            var ok = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
            if (!ok) return;
            var dugmeler = Array.prototype.slice.call(b.parentNode.querySelectorAll('.fs-hap-d'));
            var i = (dugmeler.indexOf(b) + ok + dugmeler.length) % dugmeler.length;
            e.preventDefault();
            var grup = b.parentNode.getAttribute('data-grup');
            hapSec(grup, dugmeler[i].getAttribute('data-deger'));
            var yeni = kok.querySelector('[data-grup="' + grup + '"] [data-deger="' + dugmeler[i].getAttribute('data-deger').replace(/"/g, '\\"') + '"]');
            if (yeni) yeni.focus();
        });

        // Senaryo düzenleyici
        el('fsUrunler').addEventListener('input', function (e) {
            var g = e.target;
            var i = Number(g.getAttribute('data-i')), alan = g.getAttribute('data-alan');
            var u = d.urunler[i];
            if (!u || !alan) return;
            if (alan === 'ad') {
                u.ad = g.value;
                var p = el('fsUrunler').querySelector('[data-program="' + i + '"]');
                if (p) p.textContent = programYazi(M.program(g.value));
            } else {
                var temiz = g.value.replace(/\D/g, '');
                if (temiz !== g.value) g.value = temiz;
                if (alan === 'donuk') u.donuk = Number(temiz) || 0;
                else u[alan][Number(g.getAttribute('data-j'))] = Number(temiz) || 0;
            }
            if (d.senaryo) { d.senaryo = ''; ustCiz(); }
            senaryoDegisti(false);
        });
        el('fsUrunler').addEventListener('focusout', function (e) {
            // Boş bırakılan sayı 0 görünsün
            var g = e.target;
            if (g.matches && g.matches('input[inputmode="numeric"]') && g.value === '') g.value = '0';
        });
        kok.addEventListener('input', function (e) {
            if (e.target.id !== 'fsElleAdet') return;
            var t = e.target.value.replace(/\D/g, '');
            if (t !== e.target.value) e.target.value = t;
            d.elleAdet = Math.max(1, Math.min(999, Number(t) || 1));
        });

        // Zaman ekseni: sürükle ya da ok tuşları; şeride dokununca o saate
        var z = el('fsZaman');
        var surukle = null, bekleyenM = null, kareIstek = 0;
        var dakikaBul = function (e, hedef) {
            var r = hedef.getBoundingClientRect();
            return Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * UZUN);
        };
        var istekle = function (m) {
            bekleyenM = m;
            if (kareIstek) return;
            kareIstek = requestAnimationFrame(function () { kareIstek = 0; if (bekleyenM !== null) git(bekleyenM); bekleyenM = null; });
        };
        z.addEventListener('pointerdown', function (e) {
            var eksen = e.target.closest('.fs-eksen');
            if (!eksen || e.button > 0) return;
            e.preventDefault();
            durdur();
            d.yeniVurgu = {};
            surukle = e.pointerId;
            eksen.setPointerCapture(e.pointerId);
            eksen.focus({ preventScroll: true });
            istekle(dakikaBul(e, eksen));
        });
        z.addEventListener('pointermove', function (e) {
            if (surukle !== e.pointerId) return;
            istekle(dakikaBul(e, el('fsEksen')));
        });
        var birak = function (e) { if (surukle === e.pointerId) surukle = null; };
        z.addEventListener('pointerup', birak);
        z.addEventListener('pointercancel', birak);
        z.addEventListener('click', function (e) {
            var iz = e.target.closest('.fs-iz');
            if (!iz) return;
            durdur();
            d.yeniVurgu = {};
            git(dakikaBul(e, iz));
        });
        z.addEventListener('keydown', function (e) {
            if (e.target.id !== 'fsEksen') return;
            var m = d.W.m, adimlar = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 60, PageDown: -60 };
            if (adimlar[e.key]) m += adimlar[e.key] * (e.shiftKey && Math.abs(adimlar[e.key]) === 1 ? 10 : 1);
            else if (e.key === 'Home') m = 0;
            else if (e.key === 'End') m = UZUN;
            else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (d.calisiyor) durdur(); else oynat(); return; }
            else return;
            e.preventDefault();
            durdur();
            d.yeniVurgu = {};
            git(m);
        });

        var saatGir = el('fsSaatGir');
        saatGir.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); saatKapat(true, true); }
            else if (e.key === 'Escape') { e.preventDefault(); saatKapat(false, true); }
        });
        saatGir.addEventListener('input', function () {
            var t = saatGir.value.replace(/[^\d:.]/g, '');
            if (t !== saatGir.value) saatGir.value = t;
        });
        saatGir.addEventListener('blur', function () { saatKapat(true, false); });

        document.addEventListener('visibilitychange', function () { if (document.hidden) durdur(); });
    }

    function kur() {
        if (d.kurulu) return;
        M = global.FirinMotor;
        if (!M) { kok.innerHTML = '<div class="as-kart"><div class="fs-bos"><strong>Simülasyon yüklenemedi</strong><span>Sayfayı yenile.</span></div></div>'; return; }
        d.kurulu = true;
        d.ayar = M.temiz({ ad: 'yeni' });
        d.ilkCizim = true;
        iskelet();
        if (!yukle()) d.gunluk = olayDiz(senaryoYukle('ornek').olaylar);
        ustCiz();
        urunlerCiz();
        ayarlarCiz();
        olaylar();
        listeKur();
        tahminKur();
        d.W = kos(0, d.oto);
        izlerKur();
        elleCiz();
        tahminCiz();
        ciz();
    }

    // ------------------------------------------------------------------
    // Sekmeler
    // ------------------------------------------------------------------

    var sekmeler = Array.prototype.slice.call(sekmeKok.querySelectorAll('[role="tab"]'));
    function sekmeAc(ad, odakla) {
        sekmeler.forEach(function (b) {
            var acik = b.getAttribute('data-sekme') === ad;
            b.setAttribute('aria-selected', acik ? 'true' : 'false');
            b.tabIndex = acik ? 0 : -1;
            var panel = el(b.getAttribute('aria-controls'));
            if (panel) panel.hidden = !acik;
            if (acik && odakla) b.focus();
        });
        if (ad === 'firin') kur(); else if (d.kurulu) durdur();
        var hash = ad === 'firin' ? '#firin' : (location.hash === '#etiketler' ? '#etiketler' : '');
        if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash);
    }
    sekmeKok.addEventListener('click', function (e) {
        var b = e.target.closest('[role="tab"]');
        if (b) sekmeAc(b.getAttribute('data-sekme'));
    });
    sekmeKok.addEventListener('keydown', function (e) {
        var i = sekmeler.indexOf(document.activeElement);
        if (i < 0) return;
        var j = e.key === 'ArrowRight' ? (i + 1) % sekmeler.length : e.key === 'ArrowLeft' ? (i - 1 + sekmeler.length) % sekmeler.length
            : e.key === 'Home' ? 0 : e.key === 'End' ? sekmeler.length - 1 : -1;
        if (j < 0) return;
        e.preventDefault();
        sekmeAc(sekmeler[j].getAttribute('data-sekme'), true);
    });
    global.addEventListener('hashchange', function () {
        if (location.hash === '#firin') sekmeAc('firin');
        else if (location.hash === '#etiketler') sekmeAc('genel');
    });
    if (location.hash === '#firin') sekmeAc('firin');
})(window);
