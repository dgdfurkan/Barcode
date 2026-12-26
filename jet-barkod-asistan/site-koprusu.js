/**
 * Jet Barkod Asistan. Site köprüsü.
 * ============================================================================
 *
 * Yalnızca jetbarkod.com.tr'de (ve yerel geliştirmede) çalışır. İki işi var:
 *
 *   1. Sayfaya "eklenti kurulu" diye haber verir. Premium özellikler
 *      sayfasındaki kart bunu görüp "Kurulu" rozetini gösteriyor.
 *   2. Sayfanın gönderdiği açık modül listesini yerel depoya yazar.
 *      Yükleyici bu listeyi okuyup kapalı modülü hiç başlatmıyor.
 *      Premium kilidi ilk kez gerçekten çalışıyor: eskiden ZIP kimdeyse
 *      özellik onda kalıyordu, artık admin kapattığı an kapanıyor.
 *
 * GÜVENLİK
 * `postMessage` iki yönlü bir kapı, sayfadaki her betik yazabilir. Bu
 * yüzden yalnızca `JB_` önekli mesajlar okunuyor, `event.source` pencerenin
 * kendisi olmak zorunda ve kaynak beyaz listeye karşı denetleniyor. Giden
 * mesajlarda hedef kaynak `'*'` değil, sayfanın kendi kaynağı.
 * ============================================================================
 */
(function (global) {
    'use strict';

    // Arka plan bu dosyayı açık sekmelere yeniden sokabiliyor (arka-plan.js).
    // Köprü zaten varsa ikinci kez kurulmaz, yoksa sayfanın her isteği iki kez
    // giderdi; yalnız yeniden selam verilir.
    if (global.__jbaSiteKoprusu) { global.__jbaSiteKoprusu(); return; }

    var LISTE_ANAHTARI = 'jbaAcikModuller';
    var SURUM = (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '0';

    var IZINLI = [
        'https://jetbarkod.com.tr',
        'https://www.jetbarkod.com.tr',
        'http://localhost',
        'http://127.0.0.1'
    ];

    function kaynakIzinliMi(kaynak) {
        for (var i = 0; i < IZINLI.length; i++) {
            if (kaynak === IZINLI[i] || kaynak.indexOf(IZINLI[i] + ':') === 0) return true;
        }
        return false;
    }

    var HEDEF = kaynakIzinliMi(location.origin) ? location.origin : null;
    if (!HEDEF) return;

    function gonder(veri) {
        try { global.postMessage(veri, HEDEF); } catch (e) { /* sessiz */ }
    }

    function merhaba() {
        gonder({ type: 'JB_ASISTAN_HAZIR', surum: SURUM, kimlik: chrome.runtime.id });
        /*
         * Kimliği sorulmadan da duyuruyoruz. `site-yardimci.js` sayfanın
         * dünyasında document_start'ta çalışıyor ve PING'i biz yüklenmeden
         * gönderebiliyor; o durumda sorusu cevapsız kalıyordu. Duyuru
         * yapınca yükleme sırası önemsiz hâle geliyor.
         */
        gonder({ type: 'GETIR_EXTENSION_PONG', extensionId: chrome.runtime.id });
    }

    global.addEventListener('message', function (e) {
        if (e.source !== global) return;
        if (!kaynakIzinliMi(e.origin)) return;
        var d = e.data;
        if (!d || typeof d.type !== 'string') return;

        // Düşük Stok mesajları JB_ önekli değil; eski adlar korunuyor.
        if (d.type.indexOf('LOW_STOCK') === 0 || d.type === 'CLEAR_LOW_STOCK' ||
            d.type === 'SAVE_MANUAL_TOKEN' || d.type === 'GET_MANUAL_TOKEN_STATUS' ||
            d.type === 'REQUEST_LOW_STOCK_REFRESH') {
            // Bizim kendi yaydığımız sonuç mesajları geri dönmesin.
            if (d.type === 'LOW_STOCK_LIST_UPDATE') return;
            if (dusukStokAktar(d)) return;
        }

        if (YONETICI_ESLEME[d.type]) {
            if (yoneticiAktar(d)) return;
        }

        if (d.type.indexOf('GETIR_') === 0) {
            if (d.type === 'GETIR_EXTENSION_PONG' || d.type === 'GETIR_API_INFO_RESULT') return;
            if (sktAktar(d)) return;
        }

        if (d.type.indexOf('JB_') !== 0) return;

        // Sayfa "orada mısın" diye soruyor.
        if (d.type === 'JB_ASISTAN_SOR') {
            merhaba();
            return;
        }

        /* Sayfa Jet Barkod oturum jetonunu veriyor. Jetonu biz aramıyoruz;
           site kendi isteğiyle aktarıyor ve yalnız kendi API'mize gidiyor.
           Site kapalıyken de sipariş yazabilmemiz bu sayede. */
        if (d.type === 'JB_SIPARIS_YETKI' && d.token && d.username) {
            arkaPlana({ type: 'JBA_SIPARIS_YETKI', token: d.token, username: d.username },
                function (y) { gonder({ type: 'JB_SIPARIS_YETKI_TAMAM', ok: !!(y && y.ok) }); });
            return;
        }

        /* Siparişler sayfası ürünü gelmemiş sipariş gördü. Depo paneli
           sekmesi açıksa oradaki eklenti bu kimlikleri öncelikli çekiyor.
           Telefonda ya da eklentisiz bilgisayarda bu mesaj boşa gider,
           zararı yok: veri yine de depo panelinin açık olduğu makineden
           yazılıp herkese ulaşır. */
        if (d.type === 'JB_SIPARIS_URUN_EKSIK' && Array.isArray(d.siparisler)) {
            arkaPlana({ type: 'JBA_SIPARIS_URUN_EKSIK', siparisler: d.siparisler.slice(0, 40) });
            return;
        }

        /* Sayım sayfası: Finans > Sayım Oluştur ve Satış Kontrolü'nün satış
           saatleri. İş açık depo paneli sekmesinde yapılır (arka-plan/panel-is.js). */
        if (d.type === 'JB_PANEL_IS') {
            // Asistan yenilenince sayfada kalan eski köprü susar, yenisi cevaplar
            if (!chrome.runtime || !chrome.runtime.id) return;
            gonder({ type: 'JB_PANEL_IS_ALINDI', no: d.no });
            arkaPlana({ type: 'JBA_PANEL_IS', no: String(d.no || ''), is: String(d.is || ''), depo: String(d.depo || ''), veri: d.veri || {} }, function (y) {
                var koptu = chrome.runtime.lastError;
                gonder({ type: 'JB_PANEL_IS_SONUC', no: d.no, sonuc: y || { ok: false, sebep: 'asistan', belirsiz: !!koptu } });
            });
            return;
        }

        /* Sayım Geçmişi: sayfa tarih aralığını veriyor, arka plan depo
           panelinin sayım sonuçlarını okuyor. Olaylar aşağıda geri yayılıyor. */
        if (d.type === 'JB_SAYIM_GECMISI_ISTEK') {
            arkaPlana({
                type: 'JBA_SAYIM_GECMISI',
                warehouseId: String(d.warehouseId || ''),
                baslangic: String(d.baslangic || ''),
                bitis: String(d.bitis || ''),
                otomatik: d.otomatik !== false,
                bilinen: d.bilinen && typeof d.bilinen === 'object' ? d.bilinen : {}
            }, function (y) {
                gonder({
                    type: 'JB_SAYIM_GECMISI_KABUL',
                    ok: !!(y && y.ok),
                    hata: (y && y.hata) || (y ? null : 'Asistan yanıt vermedi')
                });
            });
            return;
        }
        /* Satıştan Kaldırma sayfasındaki "Şimdi Güncelle": depo paneli bu
           bilgisayarda açıksa liste hemen aktarılır (arka-plan/kaldirma-nobet.js) */
        /* İtiraz Yazıcı "Panelde Doldur": taslak franchise-v2 kaydına taşınır,
           formu kullanıcı yerleştirir ve Kaydet'e kendisi basar (arka-plan/itiraz.js) */
        /* Satıştan Kaldırma detayı: süresi geçmiş fotoğraf linkinin tazesi */
        if (d.type === 'JB_KALDIRMA_FOTO_ISTE') {
            var fno = String(d.no || '').slice(0, 40);
            arkaPlana({ type: 'JBA_KALDIRMA_FOTO', id: String(d.id || '').slice(0, 40) }, function (y) {
                var l = y && Array.isArray(y.adresler) ? y.adresler.filter(function (u) {
                    return typeof u === 'string' && /^https:\/\/getir-stock\.s3\.[a-z0-9-]+\.amazonaws\.com\//.test(u);
                }).slice(0, 4) : null;
                gonder({ type: 'JB_KALDIRMA_FOTO_SONUC', no: fno, adresler: l, sebep: (y && y.sebep) || null });
            });
            return;
        }
        if (d.type === 'JB_ITIRAZ_DOLDUR') {
            arkaPlana({
                type: 'JBA_ITIRAZ_DOLDUR',
                kayitId: String(d.kayitId || '').slice(0, 40),
                metin: String(d.metin || '').slice(0, 2000),
                sebep: String(d.sebep || '').slice(0, 140)
            }, function (y) {
                gonder({
                    type: 'JB_ITIRAZ_DOLDUR_SONUC',
                    ok: !!(y && y.ok),
                    metin: String((y && y.metin) || (y ? '' : 'Jet Barkod Asistan yanıt vermedi.')).slice(0, 200)
                });
            });
            return;
        }
        /* Mal Kabul Talepleri "Talep Formunda Hazırla": Depo Talep Merkezi formu yan
           sekmede açılır ve doldurulur; GÖNDER'e kullanıcı basar (arka-plan/talep-formu.js) */
        if (d.type === 'JB_TALEP_DOLDUR' && d.taslak && typeof d.taslak === 'object') {
            arkaPlana({ type: 'JBA_TALEP_DOLDUR', taslak: d.taslak }, function (y) {
                gonder({
                    type: 'JB_TALEP_DOLDUR_SONUC',
                    ok: !!(y && y.ok),
                    metin: String((y && y.metin) || (y ? '' : 'Jet Barkod Asistan yanıt vermedi.')).slice(0, 200)
                });
            });
            return;
        }
        /* Mal Kabul "depo paneli oturumu yok": bu bilgisayardaki panelden jeton hemen gönderilir */
        if (d.type === 'JB_DEPO_OTURUM_TAZELE') {
            var dno = String(d.no || '').slice(0, 40);
            arkaPlana({ type: 'JBA_DEPO_JETON_TAZELE' }, function (y) {
                gonder({ type: 'JB_DEPO_OTURUM_SONUC', no: dno, ok: !!(y && y.ok), sebep: String((y && y.sebep) || (y ? '' : 'asistan')).slice(0, 40) });
            });
            return;
        }
        /* Siparişte / yapıştırmada katalog dışı ürün: raf etiketinin ürün
           aramasıyla kimlik ve barkod (arka-plan/getir-urun.js) */
        if (d.type === 'JB_GETIR_URUN_ARA' && Array.isArray(d.satirlar)) {
            var gno = String(d.no || '').slice(0, 40);
            var istenen = d.satirlar.slice(0, 12).map(function (s) {
                return {
                    anahtar: String((s && s.anahtar) || '').slice(0, 200),
                    ad: String((s && s.ad) || '').slice(0, 160),
                    gorsel: /^https:\/\//.test(String((s && s.gorsel) || '')) ? String(s.gorsel).slice(0, 400) : ''
                };
            });
            arkaPlana({ type: 'JBA_GETIR_URUN_ARA', satirlar: istenen }, function (y) {
                var l = y && Array.isArray(y.sonuclar) ? y.sonuclar.slice(0, 12).map(function (r) {
                    var u = r && r.urun;
                    return {
                        anahtar: String((r && r.anahtar) || '').slice(0, 200),
                        urun: u ? {
                            id: /^[a-f0-9]{24}$/.test(String(u.id || '')) ? String(u.id) : '',
                            ad: String(u.ad || '').slice(0, 200),
                            gorsel: /^https:\/\//.test(String(u.gorsel || '')) ? String(u.gorsel).slice(0, 400) : '',
                            barkodlar: (Array.isArray(u.barkodlar) ? u.barkodlar : []).map(String).filter(function (b) { return /^[0-9A-Za-z,.\-]{3,40}$/.test(b); }).slice(0, 8)
                        } : null
                    };
                }).filter(function (r) { return r.anahtar && (!r.urun || r.urun.id); }) : [];
                gonder({ type: 'JB_GETIR_URUN_SONUC', no: gno, ok: !!(y && y.ok), sonuclar: l, sebep: String((y && y.sebep) || (y ? '' : 'asistan')).slice(0, 40) });
            });
            return;
        }
        /* Mal Kabul: hasar talebinin araç plakası (arka-plan/talep-formu.js iadePlakasi) */
        if (d.type === 'JB_IADE_PLAKA_ISTE' && /^\d{4}-\d{2}-\d{2}$/.test(String(d.gun || ''))) {
            var pno = String(d.no || '').slice(0, 40);
            arkaPlana({ type: 'JBA_IADE_PLAKA', gun: String(d.gun) }, function (y) {
                var l = y && Array.isArray(y.plakalar) ? y.plakalar.slice(0, 3).map(function (p) {
                    return { plaka: String((p && p.plaka) || '').slice(0, 12), saat: String((p && p.saat) || '').slice(0, 30) };
                }).filter(function (p) { return /^\d{2}[A-ZÇĞİÖŞÜ]{1,3}\d{2,5}$/.test(p.plaka); }) : null;
                gonder({ type: 'JB_IADE_PLAKA_SONUC', no: pno, ok: !!(y && y.ok), plakalar: l, sebep: String((y && y.sebep) || (y ? '' : 'asistan')).slice(0, 40) });
            });
            return;
        }
        if (d.type === 'JB_URUN_BILGI_ISTE' && Array.isArray(d.idler)) {
            var uno = String(d.no || '').slice(0, 40);
            arkaPlana({ type: 'JBA_URUN_BILGI', idler: d.idler.slice(0, 100) }, function (y) {
                var l = y && Array.isArray(y.urunler) ? y.urunler.slice(0, 100).map(function (u) {
                    return {
                        id: String((u && u.id) || '').slice(0, 24),
                        ad: String((u && u.ad) || '').slice(0, 200),
                        barkod: String((u && u.barkod) || '').slice(0, 40),
                        gorsel: /^https:\/\//.test(String((u && u.gorsel) || '')) ? String(u.gorsel).slice(0, 400) : ''
                    };
                }) : null;
                gonder({ type: 'JB_URUN_BILGI_SONUC', no: uno, ok: !!(y && y.ok), urunler: l, sebep: String((y && y.sebep) || (y ? '' : 'Jet Barkod Asistan yanıt vermedi.')).slice(0, 200) });
            });
            return;
        }
        if (d.type === 'JB_KALDIRMA_TAZELE') {
            arkaPlana({ type: 'JBA_KALDIRMA_TAZELE' }, function (y) {
                gonder({
                    type: 'JB_KALDIRMA_SONUC',
                    ok: !!(y && y.ok),
                    metin: String((y && y.metin) || (y ? '' : 'Jet Barkod Asistan yanıt vermedi.')).slice(0, 200)
                });
            });
            return;
        }
        if (d.type === 'JB_SAYIM_GECMISI_DURDUR') {
            arkaPlana({ type: 'JBA_SAYIM_GECMISI_DURDUR' }, function () {});
            return;
        }

        /* Site Asistan klasörüne yeni sürümü yazdı (js/asistan-guncelle.js).
           Arka plan klasördeki sürüm çalışandan yeniyse eklentiyi yeniden
           yükler; ayarlar silinmez. Cevap yenilemeden önce gelir. */
        if (d.type === 'JB_ASISTAN_YENILE') {
            arkaPlana({ type: 'JBA_KENDINI_YENILE' }, function (y) {
                gonder({ type: 'JB_ASISTAN_YENILE_SONUC', yenilendi: !!(y && y.yenilendi), surum: y && y.surum, sebep: y && y.sebep });
            });
            return;
        }

        // Hızlı Bul etiketleri hesapta değişti: dizini hemen indir
        if (d.type === 'JB_ETIKET_GUNCELLENDI') {
            arkaPlana({ type: 'JBA_ETIKET_YENILE' }, function (y) {
                gonder({ type: 'JB_ETIKET_GUNCELLENDI_TAMAM', ok: !!(y && y.ok), adet: y && y.adet, sebep: y && y.sebep });
            });
            return;
        }

        // Sayfa açık modül listesini bildiriyor.
        if (d.type === 'JB_ASISTAN_MODULLER' && Array.isArray(d.moduller)) {
            var temiz = d.moduller.filter(function (x) { return typeof x === 'string'; });
            try {
                var yaz = {};
                yaz[LISTE_ANAHTARI] = temiz;
                chrome.storage.local.set(yaz, function () {
                    gonder({ type: 'JB_ASISTAN_MODULLER_TAMAM', adet: temiz.length });
                });
            } catch (err) { /* sessiz */ }
        }
    });

    // ==================================================================
    // Düşük Stok Uyarısı aktarımı
    //
    // Mesaj adları eski eklentiden birebir korundu. Site tarafında
    // `dusuk-stok/index.html` bu adları dinliyor; değiştirseydik
    // onu da elden geçirmek gerekirdi.
    // ==================================================================

    // LOW_STOCK_MARK_DONE mesajı kullanıcı adı taşımıyor. Eski eklenti
    // bunu `window.authUtils` üzerinden okumaya çalışıyordu ama içerik
    // betiği yalıtılmış dünyada; sayfanın `authUtils` nesnesini hiç
    // göremiyordu. Adı LOW_STOCK_INIT'ten hatırlayıp kullanıyoruz.
    var sonKullanici = null;

    try {
        chrome.runtime.onMessage.addListener(function (m) {
            if (m && m.type === 'LOW_STOCK_LIST_UPDATE') {
                gonder({ type: 'LOW_STOCK_LIST_UPDATE', list: m.list || [], username: m.username });
            }
            if (m && m.type === 'JBA_PANEL_IS_ASAMA') {
                gonder({ type: 'JB_PANEL_IS_ASAMA', is: m.is, asama: m.asama });
            }
            if (m && m.type === 'JBA_SAYIM_GECMISI_OLAY') {
                var olay = {};
                for (var k in m) { if (Object.prototype.hasOwnProperty.call(m, k)) olay[k] = m[k]; }
                olay.type = 'JB_SAYIM_GECMISI_OLAY';
                gonder(olay);
            }
        });
    } catch (e) { /* sessiz */ }

    function arkaPlana(istek, cevapla) {
        try { chrome.runtime.sendMessage(istek, cevapla); }
        catch (e) { cevapla(null); }
    }

    function dusukStokAktar(d) {
        if (d.type === 'LOW_STOCK_INIT' && d.payload) {
            if (d.payload.username) sonKullanici = d.payload.username;
            arkaPlana({ type: 'LOW_STOCK_INIT', payload: d.payload }, function (y) {
                if (y && y.username !== undefined) {
                    gonder({ type: 'LOW_STOCK_LIST_UPDATE', list: y.list || [], username: y.username });
                }
            });
            return true;
        }

        if (d.type === 'REQUEST_LOW_STOCK_REFRESH' && d.username) {
            arkaPlana({ type: 'REQUEST_LOW_STOCK_REFRESH', username: d.username, payload: d.payload || null },
                function (y) {
                    if (y && y.error) gonder({ type: 'LOW_STOCK_REFRESH_RESULT', error: y.error, username: d.username });
                    else if (y && y.ok && y.list) gonder({ type: 'LOW_STOCK_REFRESH_RESULT', list: y.list, username: d.username });
                    else gonder({ type: 'LOW_STOCK_REFRESH_RESULT', error: 'Yanıt alınamadı', username: d.username });
                });
            return true;
        }

        if (d.type === 'CLEAR_LOW_STOCK' && d.username) {
            arkaPlana({ type: 'CLEAR_LOW_STOCK', username: d.username }, function (y) {
                gonder(y && y.error
                    ? { type: 'LOW_STOCK_CLEAR_RESULT', ok: false, error: y.error, username: d.username }
                    : { type: 'LOW_STOCK_CLEAR_RESULT', ok: true, username: d.username });
            });
            return true;
        }

        if (d.type === 'SAVE_MANUAL_TOKEN' && d.username !== undefined) {
            arkaPlana({ type: 'SAVE_MANUAL_TOKEN', username: d.username, token: d.token }, function (y) {
                gonder({ type: 'MANUAL_TOKEN_SAVED', ok: !!(y && y.ok), expiry: y && y.expiry });
            });
            return true;
        }

        if (d.type === 'GET_MANUAL_TOKEN_STATUS' && d.username) {
            arkaPlana({ type: 'GET_MANUAL_TOKEN_STATUS', username: d.username }, function (y) {
                gonder({ type: 'MANUAL_TOKEN_STATUS', hasToken: !!(y && y.hasToken), expiry: y && y.expiry });
            });
            return true;
        }

        if (d.type === 'LOW_STOCK_MARK_DONE' && d.productId) {
            var kullanici = d.username || sonKullanici;
            if (kullanici) arkaPlana({ type: 'MARK_DONE', username: kullanici, productId: d.productId }, function () {});
            return true;
        }

        return false;
    }

    // ==================================================================
    // Sayım Hazırlığı aktarımı: SKT ve API bilgisi
    //
    // Sayfa dünyasındaki `site-yardimci.js` isteği buraya postMessage ile
    // yolluyor, biz arka plana iletiyoruz, cevabı geri yayınlıyoruz.
    // Mesaj adları eski eklentiden korundu; `js/counting.js` bunları biliyor.
    // ==================================================================

    try {
        chrome.runtime.onMessage.addListener(function (m) {
            if (!m || typeof m.type !== 'string') return;
            if (m.type === 'WAREHOUSE_EXPIRY_PROGRESS') {
                gonder({ type: 'WAREHOUSE_EXPIRY_PROGRESS', message: m.message || '' });
            } else if (m.type === 'WAREHOUSE_EXPIRY_RESPONSE') {
                gonder({
                    type: 'WAREHOUSE_EXPIRY_RESPONSE',
                    success: m.success,
                    byProductId: m.byProductId,
                    error: m.error,
                    total: m.total,
                    withData: m.withData
                });
            }
        });
    } catch (e) { /* sessiz */ }

    function sktAktar(d) {
        if (d.type === 'GETIR_EXTENSION_PING') {
            gonder({ type: 'GETIR_EXTENSION_PONG', extensionId: chrome.runtime.id });
            return true;
        }

        if (d.type === 'GETIR_GET_API_INFO') {
            arkaPlana({ type: 'GET_API_INFO' }, function (y) {
                gonder({
                    type: 'GETIR_API_INFO_RESULT',
                    success: !!(y && y.success),
                    apiInfo: y && y.apiInfo,
                    error: (y && y.error) || (y ? null : 'Eklenti yanıt vermedi')
                });
            });
            return true;
        }

        if (d.type === 'GETIR_FETCH_EXPIRY_REQUEST') {
            arkaPlana({
                type: 'FETCH_EXPIRY_PRODUCTS',
                productIds: d.productIds || [],
                warehouseId: d.warehouseId,   // depo kimliği çağırandan gelir, sabit yok
                endDate: d.endDate || '2030-07-31'
            }, function () {
                // Asıl sonuç arka plandan WAREHOUSE_EXPIRY_RESPONSE olarak
                // geliyor, yukarıdaki dinleyici yakalıyor. Buradaki geri
                // çağrı yalnız bağlantı koptuysa haber vermek için.
                if (chrome.runtime.lastError) {
                    gonder({
                        type: 'WAREHOUSE_EXPIRY_RESPONSE',
                        success: false,
                        byProductId: {},
                        error: chrome.runtime.lastError.message
                    });
                }
            });
            return true;
        }

        return false;
    }

    // ==================================================================
    // Yönetici paneli aktarımı: Raf Etiketi ve Ürün Çekici
    //
    // Eski eklentiler bu işi `https://*/*` izniyle yapıyordu, yani Chrome
    // kurulumda "ziyaret ettiğiniz tüm sitelerdeki verileri okuyabilir"
    // diyordu. Tek sebebi yönetici paneline eklenti kimliğini yazmaktı.
    // Burada aktarım jetbarkod.com.tr ile sınırlı, o izne hiç gerek yok.
    //
    // Panelin kullandığı mesaj adları (WAREHOUSE_EXPORT_SHELF_LABELS gibi)
    // korundu; `js/admin-product-importer.js` değişmedi. Çakışan adlar
    // yalnızca eklentinin İÇİNDE ayrıldı.
    // ==================================================================

    var YONETICI_ESLEME = {
        WAREHOUSE_EXPORT_SHELF_LABELS: 'JBA_RAF_ETIKET_DISAKTAR',
        WAREHOUSE_PARSE_MANUAL_HTML: 'JBA_RAF_HTML_AYRISTIR',
        GETIR_EXPORT_PRODUCTS: 'JBA_URUN_DISAKTAR'
    };

    // Arka plandan panele geri dönen adlar. Bunlar çakışmıyor, olduğu gibi
    // aktarılıyor; panel zaten bunları dinliyor.
    var YONETICI_CEVAPLARI = [
        'WAREHOUSE_SHELF_LABEL_PROGRESS', 'WAREHOUSE_SHELF_LABEL_RESPONSE',
        'WAREHOUSE_MANUAL_HTML_RESPONSE', 'WAREHOUSE_EXTENSION_ID_RESPONSE',
        'GETIR_EXPORT_PRODUCTS_RESPONSE', 'GETIR_PROGRESS'
    ];

    try {
        chrome.runtime.onMessage.addListener(function (m) {
            if (m && typeof m.type === 'string' && YONETICI_CEVAPLARI.indexOf(m.type) > -1) {
                gonder(m);
            }
        });
    } catch (e) { /* sessiz */ }

    function yoneticiAktar(d) {
        var yeniAd = YONETICI_ESLEME[d.type];
        if (!yeniAd) return false;
        var istek = {};
        for (var k in d) { if (Object.prototype.hasOwnProperty.call(d, k)) istek[k] = d[k]; }
        istek.type = yeniAd;
        arkaPlana(istek, function () { /* sonuç ayrı mesajla geliyor */ });
        return true;
    }

    // Sayfa dinleyicisini bizden önce kurmuş olabilir de olmayabilir de.
    // İkisini de yakalamak için hem hemen hem yükleme bitince haber ver.
    global.__jbaSiteKoprusu = merhaba;
    merhaba();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', merhaba);
    }
    global.addEventListener('load', merhaba);
})(window);
