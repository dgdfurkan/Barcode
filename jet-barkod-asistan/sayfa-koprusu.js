/**
 * Jet Barkod Asistan. Sayfa bağlamı köprüsü.
 * ============================================================================
 *
 * Bu dosya sayfanın KENDİ bağlamında çalışıyor (manifest'te `world: MAIN`),
 * içerik betiklerinin yalıtılmış dünyasında değil. Sebebi tek: sayfanın
 * kendi oturumunu ve istek başlıklarını kullanabilmek.
 *
 * Sipariş listesi Getir'in kendi API'sinden geliyor ve kimlik doğrulaması
 * istiyor. İçerik betiğinden atılan istekte sayfanın çerezi ve yetki
 * başlığı bulunmaz. Eski eklenti bu yüzden iki yol tutmuştu: ya buradan,
 * ya da `chrome.cookies` iznini alıp arka plandan. İkinci yol hiç
 * kullanılmıyordu, izinle birlikte atıldı.
 *
 * NASIL ÇALIŞIYOR
 * Sayfanın kendi `fetch` ve `XMLHttpRequest` çağrıları sarmalanıyor.
 * Sipariş listesi isteği geçtiğinde başlıkları bir kenara not ediliyor;
 * sonra kendi isteklerimizi aynı başlıklarla atıyoruz. Sarmalayıcı
 * yanıtı olduğu gibi geri veriyor, sayfanın davranışına dokunmuyor.
 *
 * GÜVENLİK
 * Sayfa bağlamında olduğumuz için buradaki kod eklentinin ayrıcalıklarına
 * sahip değil, sayfadaki herhangi bir betikle aynı yetkide. Mesajlar
 * `JB_` önekli, gelen mesajda kaynak denetleniyor, giden mesajda hedef
 * kaynak `'*'` değil sayfanın kendi kaynağı.
 * ============================================================================
 */
(function (global) {
    'use strict';

    if (global.__jbSayfaKoprusu) return;
    global.__jbSayfaKoprusu = true;

    var TEMEL = 'https://warehouse-panel-api-gateway.getirapi.com';
    var ARA_MS = 350;
    var KAYNAK = location.origin;

    var yakalanan = null;
    var asilFetch = global.fetch;

    function gonder(v) {
        try { global.postMessage(v, KAYNAK); } catch (e) { /* sessiz */ }
    }

    // ==================================================================
    // İstek şablonu yakalama
    // ==================================================================

    function listeAdresiMi(url) {
        if (!url || typeof url !== 'string') return false;
        if (url.indexOf('getirapi.com') === -1) return false;
        if (url.indexOf('/orders') === -1) return false;
        // Tek siparişin detayı değil, listenin kendisi.
        return !url.match(/\/orders\/[a-f0-9]+(\?|$)/);
    }

    function sablonKopyala(init) {
        if (!init) return { credentials: 'include', method: 'GET' };
        var o = {};
        if (init.method) o.method = init.method;
        if (init.mode !== undefined) o.mode = init.mode;
        if (init.credentials !== undefined) o.credentials = init.credentials;
        if (init.cache !== undefined) o.cache = init.cache;
        if (init.headers) {
            o.headers = {};
            if (typeof Headers !== 'undefined' && init.headers instanceof Headers) {
                init.headers.forEach(function (v, k) { o.headers[k] = v; });
            } else if (typeof init.headers === 'object') {
                for (var k in init.headers) {
                    if (Object.prototype.hasOwnProperty.call(init.headers, k)) o.headers[k] = init.headers[k];
                }
            }
        }
        return o;
    }

    function sablonYakala(url, init) {
        if (!listeAdresiMi(url)) return;
        try {
            yakalanan = sablonKopyala(init);
            if (!yakalanan.headers) yakalanan.headers = {};
            if (!yakalanan.method) yakalanan.method = 'GET';
            if (yakalanan.credentials === undefined) yakalanan.credentials = 'include';
        } catch (e) { /* sessiz */ }
    }

    function sablon() {
        return yakalanan ? sablonKopyala(yakalanan) : { credentials: 'include', method: 'GET' };
    }

    if (asilFetch) {
        global.fetch = function (girdi, init) {
            var url = typeof girdi === 'string' ? girdi : (girdi && girdi.url) || '';
            sablonYakala(url, init);
            jetonYakala(url, init && init.headers);
            // Request nesnesiyle çağrıldıysa başlıklar orada.
            if (typeof girdi === 'object' && girdi && girdi.headers) {
                jetonYakala(url, girdi.headers);
            }
            hareketGovdesiYakala(url, init);
            panelBasliklariYakala(url, init && init.headers);
            if (typeof girdi === 'object' && girdi && girdi.headers) panelBasliklariYakala(url, girdi.headers);
            // Yanıt olduğu gibi geri gidiyor; sayfanın akışına karışmıyoruz.
            return asilFetch.apply(this, arguments).then(function (yanit) {
                return yanitiDuyur(url, yanit);
            });
        };
    }

    var AsilXHR = global.XMLHttpRequest;
    if (AsilXHR) {
        global.XMLHttpRequest = function () {
            var xhr = new AsilXHR();
            var sonUrl = '';
            var sonYontem = 'GET';
            var asilAc = xhr.open;
            xhr.open = function (yontem, url) {
                if (url && listeAdresiMi(url)) {
                    try {
                        yakalanan = yakalanan || { method: yontem, headers: {} };
                        yakalanan.method = yontem;
                        if (!yakalanan.headers) yakalanan.headers = {};
                        var asilBaslik = xhr.setRequestHeader;
                        xhr.setRequestHeader = function (k, v) {
                            yakalanan.headers[k] = v;
                            return asilBaslik.apply(this, arguments);
                        };
                    } catch (e) { /* sessiz */ }
                }

                // Jeton her getirapi isteğinde geçebiliyor, listeye özel değil.
                sonUrl = typeof url === 'string' ? url : '';
                sonYontem = (yontem || 'GET').toString().toUpperCase();
                var asilBaslik2 = xhr.setRequestHeader;
                xhr.setRequestHeader = function (k, v) {
                    if (sonUrl.indexOf('getirapi.com') !== -1 &&
                        (k === 'Authorization' || k === 'authorization') && v) {
                        jetonGonder(v);
                    }
                    if (sonUrl.indexOf(TEMEL) === 0) { var o = {}; o[k] = v; panelBasliklariYakala(sonUrl, o); }
                    return asilBaslik2.apply(this, arguments);
                };

                return asilAc.apply(this, arguments);
            };

            var asilGonder = xhr.send;
            xhr.send = function (govde) {
                hareketGovdesiYakalaXHR(sonUrl, sonYontem, govde);
                return asilGonder.apply(this, arguments);
            };

            return xhr;
        };
        global.XMLHttpRequest.prototype = AsilXHR.prototype;
    }

    // ==================================================================
    // Yetki jetonu ve stok hareketi gövdesi (Düşük Stok Uyarısı için)
    //
    // Bu iş neden burada: içerik betikleri yalıtılmış dünyada çalışıyor,
    // oradaki `window.fetch` sayfanın kullandığı fetch değil. Eski eklenti
    // sarmalamayı orada yapıyordu ve sayfanın isteklerini hiç göremiyordu.
    // Burada sayfanın kendi dünyasındayız, gerçekten görüyoruz.
    // ==================================================================

    var sonJeton = null;

    function jetonGonder(deger) {
        if (!deger || String(deger).indexOf('Bearer ') !== 0) return;
        if (deger === sonJeton) return;
        sonJeton = deger;
        gonder({ type: 'JB_JETON', jeton: deger });
        // Hızlı Bul modülü bu adı bekliyor (kaynağındaki inject.js'ten).
        gonder({ type: 'GETIR_TOKEN_CAPTURED', token: deger });
    }

    /**
     * Getir API yanıtlarını sayfaya duyurur. Hızlı Bul sipariş kimliklerini
     * buradan topluyor; kendi isteğini atmıyor, sayfanın zaten aldığı
     * yanıtı okuyor. Getir tarafında ek yük yok.
     *
     * Yanıt klonlanıp okunuyor, aslına dokunulmuyor.
     */
    function yanitiDuyur(url, yanit) {
        if (!url || url.indexOf('getirapi.com') === -1) return yanit;
        try {
            yanit.clone().json().then(function (veri) {
                gonder({ type: 'GETIR_DATA_RECEIVED', payload: veri, url: url });
            }).catch(function () { /* JSON değilse boş ver */ });
        } catch (e) { /* sessiz */ }
        return yanit;
    }

    function jetonYakala(url, basliklar) {
        if (!url || url.indexOf('getirapi.com') === -1 || !basliklar) return;
        try {
            if (typeof basliklar.get === 'function') {
                jetonGonder(basliklar.get('Authorization') || basliklar.get('authorization'));
            } else {
                jetonGonder(basliklar.Authorization || basliklar.authorization);
            }
        } catch (e) { /* sessiz */ }
    }

    function govdeyeCevir(g) {
        if (typeof g === 'string') return g;
        if (g && typeof g === 'object') {
            try { return JSON.stringify(g); } catch (e) { return null; }
        }
        return null;
    }

    function hareketGovdesiYakala(url, init) {
        if (!url || url.indexOf('/stocks/stock-movements') === -1) return;
        var yontem = (init && init.method ? String(init.method) : 'GET').toUpperCase();
        if (yontem !== 'POST' || !init) return;
        var g = govdeyeCevir(init.body);
        if (g) gonder({ type: 'JB_HAREKET_GOVDESI', govde: g });
    }

    function hareketGovdesiYakalaXHR(url, yontem, govde) {
        if (!url || url.indexOf('/stocks/stock-movements') === -1) return;
        if (yontem !== 'POST') return;
        var g = govdeyeCevir(govde);
        if (g) gonder({ type: 'JB_HAREKET_GOVDESI', govde: g });
    }

    // Modül bizden sonra uyanırsa yakaladığımızı tekrar isteyebilir.
    global.addEventListener('message', function (e) {
        if (e.source !== global || e.origin !== KAYNAK) return;
        if (!e.data || e.data.type !== 'JB_JETON_SOR') return;
        if (sonJeton) gonder({ type: 'JB_JETON', jeton: sonJeton });
    });

    // ==================================================================
    // Sipariş çekme
    // ==================================================================

    /**
     * Detay yanıtının ALAN ADLARINI bir kez yerel depoya yazar. Değer değil,
     * yalnız ad. Ürün kimliği ve görsel alanının adı belgelenmiş değil;
     * tahmin edip yanlış alan okumaktansa gerçek yanıttan öğreniyoruz.
     * Kayıt bir kez yazılıyor, sonraki çekimlerde dokunulmuyor.
     */
    /* Panel `basketProductCount` alanını bazı siparişlerde nesne olarak
       veriyor. `siparis-kopru.js` yalnız `typeof === 'number'` olduğunda
       yazdığı için adet sessizce boş kalıyordu. Sayı çıkaramazsak ürün
       listesindeki `orderCount` toplamına düşüyoruz; parça dediğimiz zaten o.
       Aynı çözüm `moduller/hizli-bul.js` içinde de var (ayrı dünya, ortak
       dosya paylaşamıyorlar). */
    var ADET_ADLARI = ['count', 'total', 'value', 'amount', 'quantity',
                       'totalCount', 'productCount', 'basketProductCount'];

    function sayiyaCevir(d) {
        if (typeof d === 'number') return isFinite(d) ? Math.round(d) : null;
        if (typeof d === 'string' && d.trim() !== '') {
            var n = Number(d);
            return isFinite(n) ? Math.round(n) : null;
        }
        return null;
    }

    function parcaSayisiCoz(deger, urunler) {
        var dogrudan = sayiyaCevir(deger);
        if (dogrudan !== null) return dogrudan;

        if (deger && typeof deger === 'object') {
            for (var i = 0; i < ADET_ADLARI.length; i++) {
                var a = sayiyaCevir(deger[ADET_ADLARI[i]]);
                if (a !== null) return a;
            }
            var sayisallar = Object.keys(deger).filter(function (k) {
                return sayiyaCevir(deger[k]) !== null;
            });
            if (sayisallar.length === 1) return sayiyaCevir(deger[sayisallar[0]]);
        }

        if (!Array.isArray(urunler) || !urunler.length) return null;
        var toplam = 0, bulundu = false;
        for (var j = 0; j < urunler.length; j++) {
            var p = urunler[j] || {};
            var b = sayiyaCevir(p.orderCount);
            if (b === null) b = sayiyaCevir(p.count);
            if (b === null) continue;
            toplam += b;
            bulundu = true;
        }
        return bulundu ? toplam : null;
    }

    function semayiKaydet(siparis) {
        try {
            if (!siparis || localStorage.getItem('jba_detay_sema')) return;
            var p0 = (Array.isArray(siparis.products) && siparis.products[0]) || null;
            var altlar = {};
            if (p0) {
                Object.keys(p0).forEach(function (k) {
                    var v = p0[k];
                    if (v && typeof v === 'object' && !Array.isArray(v)) altlar[k] = Object.keys(v);
                });
            }
            localStorage.setItem('jba_detay_sema', JSON.stringify({
                siparisAlanlari: Object.keys(siparis),
                urunAlanlari: p0 ? Object.keys(p0) : null,
                urunAltNesneler: altlar,
                urunSatiri: Array.isArray(siparis.products) ? siparis.products.length : 0,
                zaman: new Date().toISOString()
            }));
        } catch (e) { /* sessiz */ }
    }

    function urunler(siparis) {
        var liste = siparis && siparis.products;
        if (!Array.isArray(liste)) return [];
        return liste.map(function (p) {
            var ad = (p.name && (p.name.tr || p.name.en || '')) || '';
            return { name: String(ad).trim() || '-', barcode: '' };
        }).filter(function (p) { return p.name !== '-'; });
    }

    function getir(depo) {
        var listeAdresi = TEMEL + '/warehouse/' + depo + '/orders';

        asilFetch(listeAdresi, sablon())
            .then(function (r) { return r.json(); })
            .then(function (yanit) {
                var siparisler = yanit.data && yanit.data.orders;
                if (!Array.isArray(siparisler) || !siparisler.length) {
                    return gonder({ type: 'JB_SIPARIS_SONUC', data: [] });
                }

                var sonuc = [];
                var biten = 0;
                var toplam = siparisler.length;

                function sira(i) {
                    if (i >= toplam) return gonder({ type: 'JB_SIPARIS_SONUC', data: sonuc });

                    var detayAdresi = TEMEL + '/warehouse/' + depo + '/orders/' +
                                      siparisler[i].id + '?domainType=1';

                    function devam() {
                        biten++;
                        gonder({ type: 'JB_SIPARIS_ILERLEME', current: biten, total: toplam });
                        // Getir'in API'sini boğmamak için araya nefes payı.
                        setTimeout(function () { sira(i + 1); }, ARA_MS);
                    }

                    asilFetch(detayAdresi, sablon())
                        .then(function (r) { return r.json(); })
                        .then(function (detay) {
                            var o = detay.data && detay.data.order;
                            semayiKaydet(o);
                            if (o) {
                                sonuc.push({
                                    orderId: o.id,
                                    orderLabel: (o.clientName || '') + ' - ' + (o.id ? o.id.slice(-4) : ''),
                                    products: urunler(o)
                                });
                            }
                            devam();
                        })
                        .catch(devam);
                }

                sira(0);
            })
            .catch(function (e) {
                gonder({ type: 'JB_SIPARIS_SONUC', data: [], error: (e && e.message) || 'İstek başarısız' });
            });
    }

    // ==================================================================
    // Sipariş listesi toplayıcı
    //
    // Panel siparişleri soket üzerinden alıyor ve React durumunda tutuyor;
    // HTTP trafiğinde görünmüyorlar. İçerik betiği yalıtılmış dünyada olduğu
    // için React'in DOM üzerine koyduğu alanları göremiyor, o yüzden okuma
    // burada, sayfanın kendi dünyasında yapılıyor. Getir'e tek bir ek istek
    // gitmiyor; veri zaten ekranda.
    // ==================================================================

    function fiberBul(el) {
        for (var k in el) {
            if (k.indexOf('__reactFiber$') === 0 || k.indexOf('__reactInternalInstance$') === 0) return el[k];
        }
        return null;
    }

    var _fotoHaritasi = {};

    function fotoHaritasiniGuncelle() {
        _fotoHaritasi = {};
        var avatarlar = document.querySelectorAll('[class*="avatar"] img, .ant-avatar img');
        for (var i = 0; i < avatarlar.length; i++) {
            var src = avatarlar[i].src || avatarlar[i].getAttribute('src') || '';
            if (src.indexOf('cdn.getir.com/person/') < 0) continue;
            var eslesme = src.match(/person\/([a-f0-9]{24})\./);
            if (eslesme) _fotoHaritasi[eslesme[1]] = src;
        }
        var kaplamalar = document.querySelectorAll('[class*="avatar"]');
        for (var j = 0; j < kaplamalar.length; j++) {
            var fiber = fiberBul(kaplamalar[j]);
            var adim = 0;
            while (fiber && adim < 8) {
                var p = fiber.memoizedProps;
                if (p && typeof p.src === 'string' && p.src.indexOf('cdn.getir.com/person/') >= 0) {
                    var m = p.src.match(/person\/([a-f0-9]{24})\./);
                    if (m && !_fotoHaritasi[m[1]]) _fotoHaritasi[m[1]] = p.src;
                    break;
                }
                fiber = fiber.return; adim++;
            }
        }
    }

    function metin(v) {
        if (v == null) return '';
        if (typeof v === 'string') return v;
        if (typeof v === 'object') return v.tr || v.en || '';
        return String(v);
    }

    /**
     * Kişi nesnesindeki fotoğraf adresi. Panelin alan adı sürümden sürüme
     * değişebiliyor (imageURL, photoUrl, avatar...); tahmin etmek yerine
     * bilinen adları sırayla deniyoruz, ilk geçerli adres alınıyor. Hiçbiri
     * yoksa boş dönüyor ve ekranda baş harfler kalıyor.
     */
    /* Getir'in gerçek alan adı `picURL`. Kişi nesnesinde başka form da
       çıkabilir diye alternatifleri sırayla deniyoruz. */
    var FOTO_ALANLARI = ['picURL', 'picUrl', 'imageURL', 'imageUrl',
                         'photoURL', 'photoUrl', 'avatarURL', 'avatarUrl',
                         'avatar', 'picture', 'photo', 'image',
                         'profileImageUrl', 'profileImageURL', 'profilePhoto'];

    function fotoBul(kisi) {
        if (!kisi || typeof kisi !== 'object') return '';
        for (var i = 0; i < FOTO_ALANLARI.length; i++) {
            var v = kisi[FOTO_ALANLARI[i]];
            if (typeof v === 'string' && /^https?:\/\//.test(v)) return v;
        }
        return '';
    }

    function kisiFoto(kisi) {
        /* Yalnız gerçek URL. `picker.id` medya hash'inden farklı olduğu
           için ID'den URL üretmek 404 veriyordu; kaldırıldı. Panel
           React state'inde picURL yoksa DOM avatar haritasına bakıyoruz. */
        var url = fotoBul(kisi);
        if (url) return url;
        var id = (kisi && (kisi._id || kisi.id)) || '';
        if (id && _fotoHaritasi[id]) return _fotoHaritasi[id];
        return '';
    }

    function sadeSiparis(o, kolon) {
        try {
            if (!localStorage.getItem('jba_kisi_sema')) {
                var kisi = o.picker || o.courier;
                if (kisi && typeof kisi === 'object') {
                    localStorage.setItem('jba_kisi_sema', JSON.stringify({
                        alanlar: Object.keys(kisi),
                        idVar: !!(kisi._id || kisi.id),
                        fotoHaritaSayac: Object.keys(_fotoHaritasi).length,
                        zaman: new Date().toISOString()
                    }));
                }
            }
        } catch (e) { /* sessiz */ }
        var kon = Array.isArray(o.productLocations) ? o.productLocations : [];
        return {
            siparisId: o.id,
            banko: (kon[0] && kon[0].locationBarcode) || '',
            kolon: metin(kolon),
            durum: o.status,
            toplamAdet: parcaSayisiCoz(o.basketProductCount, o.products),
            posetSayisi: parcaSayisiCoz(o.totalBagUsageCount, null),
            eksikUrunVar: !!o.hasMissingProduct,
            toplayici: (o.picker && o.picker.name) || '',
            kurye: (o.courier && o.courier.name) || '',
            toplayiciFoto: kisiFoto(o.picker),
            kuryeFoto: kisiFoto(o.courier),
            sepetZamani: o.checkoutDate || null,
            urunler: (Array.isArray(o.products) ? o.products : []).map(function (p) {
                var k = p.masterCategory || {};
                return {
                    sira: p.index,
                    adet: p.count,
                    siparisAdedi: p.orderCount,
                    tur: p.type,
                    altTur: p.subType,
                    anaKategori: metin(k.masterMainCategory),
                    sinif: metin(k.masterClass),
                    altSinif: metin(k.masterSubClass)
                };
            })
        };
    }

    function siparisleriTopla() {
        var cikti = [];
        var gorulen = {};
        var kartlar = document.querySelectorAll('[class*="orderCard--"]');
        for (var i = 0; i < kartlar.length; i++) {
            var n = fiberBul(kartlar[i]);
            var adim = 0;
            while (n && adim < 25) {
                var p = n.memoizedProps;
                if (p && Array.isArray(p.orders)) {
                    for (var j = 0; j < p.orders.length; j++) {
                        var o = p.orders[j];
                        if (!o || !o.id || gorulen[o.id]) continue;
                        gorulen[o.id] = 1;
                        if (!global.__jbaHamOrnek) global.__jbaHamOrnek = o;
                        cikti.push(sadeSiparis(o, p.title));
                    }
                    break;
                }
                n = n.return; adim++;
            }
        }
        if (cikti.length) global.__jbaSadeOrnek = cikti[0];
        /* Otomatik döküm KAPALI: Getir konsolunu kirletmesin. İhtiyaç
           olursa kullanıcı `jba()` yazıp elle görebilir. */
        return cikti;
    }

    function jbaHamDok(ham, sade) {
        var stil = 'background:#131720;color:#fff;padding:3px 10px;border-radius:6px;font-weight:700';
        var b1 = 'color:#3b82f6;font-weight:700';
        var b2 = 'color:#10b981;font-weight:700';
        var b3 = 'color:#f59e0b;font-weight:700';
        var b4 = 'color:#ef4444;font-weight:700';
        console.group('%c[JBA] Panel siparişinin HAM verisi (React fiber)', stil);
        console.log('%cSipariş nesnesinin alan adları:', b1, Object.keys(ham || {}));
        console.log('%cTam ham nesne:', b1, ham);
        console.log('%cpicker (toplayıcı) alanları:', b2, ham && ham.picker ? Object.keys(ham.picker) : null);
        console.log('%cpicker nesnesi:', b2, ham && ham.picker);
        console.log('%ccourier (kurye) alanları:', b2, ham && ham.courier ? Object.keys(ham.courier) : null);
        console.log('%ccourier nesnesi:', b2, ham && ham.courier);
        console.log('%cproductLocations (banko):', b3, ham && ham.productLocations);
        var u0 = ham && Array.isArray(ham.products) ? ham.products[0] : null;
        console.log('%cilk ürün alan adları:', b3, u0 ? Object.keys(u0) : null);
        console.log('%cilk ürün:', b3, u0);
        console.log('%cBIZIM sadeleştirdiğimiz (DB\'ye giden):', b4, sade);
        console.log('%cKomutlar: jba() | jbaHam() | jbaSade() | jbaKopya() | jbaLog() | jbaTazele() | jbaSifirla(true)', 'color:#94a3b8');
        console.groupEnd();
    }

    global.jba = function () { jbaHamDok(global.__jbaHamOrnek, global.__jbaSadeOrnek); };
    global.jbaHam = function () { return global.__jbaHamOrnek; };
    global.jbaSade = function () { return global.__jbaSadeOrnek; };
    global.jbaKopya = function () {
        var v = { ham: global.__jbaHamOrnek, sade: global.__jbaSadeOrnek };
        var m = JSON.stringify(v, function (k, x) {
            if (x && typeof x === 'object' && x.stateNode) return '[React node]';
            return x;
        }, 2);
        (navigator.clipboard && navigator.clipboard.writeText)
            ? navigator.clipboard.writeText(m).then(function () { console.log('[JBA] panoya kopyalandı, ' + m.length + ' karakter'); })
            : console.log(m);
    };

    /* Log/cache helper'ları MAIN world'de: `hizli-bul.js` içerik betiği
       isolated world'de olduğu için window.jbaLog konsoldan görünmüyordu.
       Buradaki tanımlar sayfa contextinde çalışıyor. localStorage aynı
       origin'de paylaşılıyor, yani `jba_yazma_log` her iki tarafça görülür. */
    global.jbaLog = function () {
        var l = [];
        try { l = JSON.parse(localStorage.getItem('jba_yazma_log') || '[]'); } catch (e) {}
        console.table(l);
        return l;
    };
    global.jbaCacheOku = function () {
        try { return JSON.parse(localStorage.getItem('getir_order_cache') || '{}'); } catch (e) { return {}; }
    };
    global.jbaCache = global.jbaCacheOku;
    global.jbaHataLog = function () {
        var l = [];
        try { l = JSON.parse(localStorage.getItem('jba_hata_log') || '[]'); } catch (e) {}
        console.table(l);
        return l;
    };
    global.jbaTemizle = function () {
        try { localStorage.removeItem('jba_yazma_log'); } catch (e) {}
        try { localStorage.removeItem('getir_order_cache'); } catch (e) {}
        console.log('[JBA] log ve cache silindi, sayfayı yenile.');
    };

    /* SIFIRLAMA KOMUTLARI
       Panelle veritabanı birbirine girdiğinde kullanılır.

       jbaTazele()      Defterleri siler, panelden her şeyi baştan çeker.
                        Veritabanındaki kayıtlara ve depocunun topladığı
                        ürün işaretlerine dokunmaz. Önce bu denenir.

       jbaSifirla(true) Yukarıdakine ek olarak veritabanındaki bütün
                        siparişleri siler ve panelden sıfırdan kurar.
                        TOPLAMA İŞARETLERİ GİDER, o yüzden onay istiyor.

       Asıl iş isolated world'de yapılıyor; `chrome.runtime` yalnız orada
       var. Buradan yalnız sinyal gidiyor. */
    /* Bu betik franchise.getir.com'da da çalışıyor ama sipariş modülü
       orada yok: sinyali dinleyen kimse olmaz. Sessiz beklemek yerine
       süre dolunca söylüyoruz. */
    var _sifirlamaBekleyen = 0;

    function sifirlamaSinyali(dbdeSil) {
        _sifirlamaBekleyen = Date.now();
        gonder({ type: 'JB_JBA_SIFIRLA', dbdeSil: !!dbdeSil });
        setTimeout(function () {
            if (!_sifirlamaBekleyen) return;
            _sifirlamaBekleyen = 0;
            console.warn('[JBA] Yanıt gelmedi. Bu komut yalnız depo paneli sekmesinde ' +
                'çalışıyor: warehouse.getir.com siparişler ekranı. Eklenti güncellendiyse ' +
                'sayfayı bir kez yenile.');
        }, 5000);
    }

    global.jbaTazele = function () {
        sifirlamaSinyali(false);
        console.log('%c[JBA] Tazeleniyor: defterler silindi, panel baştan okunuyor…', 'color:#0ea5e9');
        return 'bekleniyor';
    };

    global.jbaSifirla = function (onay) {
        if (onay !== true) {
            console.warn('[JBA] Bu komut veritabanındaki BÜTÜN siparişleri siler.\n' +
                'Toplanmış ürün işaretleri de gider ve panelden sıfırdan kurulur.\n' +
                'Önce jbaTazele() dene; yine düzelmezse jbaSifirla(true) yaz.');
            return 'onay gerekli: jbaSifirla(true)';
        }
        sifirlamaSinyali(true);
        console.log('%c[JBA] Sıfırlanıyor: kayıtlar siliniyor, panel baştan yazılıyor…', 'color:#ef4444');
        return 'bekleniyor';
    };

    /* Aynı listeyi tekrar tekrar yollamamak için imza karşılaştırılıyor.
       Sipariş kimliği, durumu ve adedi değişmediyse mesaj gitmiyor.
       null: hiç göndermedik. '' : boş liste gönderdik (panel boş). */
    var sonImza = null;
    var _panelBirGorunmus = false;
    var _sayfaGirisi = 0;
    var _sonZorunluDuyuru = 0;
    /* 20 saniyede bir zorunlu heartbeat: liste değişmese de yollarız.
       Sebep: sipariş panelden düştüğünde imza aynı kalırsa mesaj gitmez,
       DB'de eski kayıt "5 dk kala kalır". Zorunlu duyuru ile background
       her 20 sn'de bir güncel tumIdler'i alır, panelde olmayan silinir. */
    var ZORUNLU_DUYURU_MS = 20000;
    /* Sayfa açıldıktan/sekmeye dönüldükten sonraki İLK duyuruda `ilk: true`
       gider. Arka plan bunu görünce temizlik kilidini atlayıp panelle tam
       senkron olur. Kullanıcı saatler sonra döndüğünde eski kayıtlar bir
       tur beklemeden gitsin. */
    var _ilkDuyuruYapildi = false;

    function siparisleriDuyur() {
        try {
            if (!/^\/r\/[a-f0-9]{24}\/dashboard\/orders\/?$/.test(location.pathname)) {
                _sayfaGirisi = 0; _panelBirGorunmus = false; sonImza = null;
                _sonZorunluDuyuru = 0; _ilkDuyuruYapildi = false;
                return;
            }
            if (!_sayfaGirisi) _sayfaGirisi = Date.now();
            fotoHaritasiniGuncelle();
            var liste = siparisleriTopla();
            if (liste.length) _panelBirGorunmus = true;
            var boslukGercek = !liste.length && (_panelBirGorunmus || Date.now() - _sayfaGirisi > 6000);
            if (!liste.length && !boslukGercek) return;

            var imza = liste.map(function (o) {
                return o.siparisId + ':' + o.durum + ':' + o.kolon + ':' + o.toplamAdet + ':' + o.banko + ':' + o.toplayici + ':' + o.kurye;
            }).join('|');
            var zorunlu = Date.now() - _sonZorunluDuyuru > ZORUNLU_DUYURU_MS;
            if (imza === sonImza && !zorunlu) return;
            var ilk = !_ilkDuyuruYapildi;
            _ilkDuyuruYapildi = true;
            sonImza = imza;
            _sonZorunluDuyuru = Date.now();
            gonder({ type: 'JB_SIPARISLER', liste: liste, ilk: ilk });
            try { localStorage.setItem('jba_son_siparisler', JSON.stringify({ adet: liste.length, ornek: liste[0] || null })); } catch (e) {}
        } catch (e) { /* sessiz */ }
    }

    /* Sekmeye geri dönüldüğünde tam senkron: kullanıcı saatlerce başka
       yerdeyken panel değişmiş olabilir, DB'yi hemen panele eşitleyelim. */
    global.document.addEventListener('visibilitychange', function () {
        if (global.document.visibilityState !== 'visible') return;
        _ilkDuyuruYapildi = false;
        sonImza = null;
        siparisleriDuyur();
    });

    // ==================================================================
    // Fırın tahmini (arka-plan/firin-nobet.js, moduller/firin-uyari.js)
    //
    // Fırın sayfası açılınca panel `GET /heating-estimations` atıyor;
    // dilim dilim pişirme önerisi, o anki dilimde de raf ve donuk stok
    // geliyor. Kontrol panelinde aynı isteği, panelin kendi sipariş
    // isteğinden kopyalanan başlıklarla atıyoruz: jeton sayfada kalıyor,
    // dışarı çıkmıyor. Yeni sekme açılmıyor, sayfa çizilmiyor.
    // Sıklık sınırı burada da var: 4 sn içinde ikinci istek atılmaz,
    // son cevap döner (kritik alarmda nöbetçi 5 sn'de bir soruyor).
    // ==================================================================

    var FIRIN_ARA_MS = 4 * 1000;
    var firinSon = null;
    var firinZaman = 0;
    var firinSuruyor = null;

    /* Panel isteklerini `new Request(url, { headers })` ile atıyor, ikinci
       parametre boş geliyor. Başlıklar o yüzden hem init'ten hem Request
       nesnesinden, panelin kendi API'sine giden her istekten toplanıyor.
       Sayaçlar dakikada birkaç kez yenilendiği için jeton hep taze kalıyor.
       Gövde türü (content-type) alınmıyor; fırın isteği GET. */
    var panelBasliklari = {};

    function panelBasliklariYakala(url, basliklar) {
        if (!url || typeof url !== 'string' || url.indexOf(TEMEL) !== 0 || !basliklar) return;
        try {
            var ekle = function (v, k) {
                var a = String(k).toLowerCase();
                if (a === 'content-type' || a === 'content-length') return;
                if (v) panelBasliklari[a] = String(v);
            };
            if (typeof basliklar.forEach === 'function') basliklar.forEach(ekle);
            else Object.keys(basliklar).forEach(function (k) { ekle(basliklar[k], k); });
        } catch (e) { /* sessiz */ }
    }

    function jetonVarMi() {
        return String(panelBasliklari.authorization || '').indexOf('Bearer ') === 0;
    }

    function firinSade(yanit) {
        var dilimler = (yanit && Array.isArray(yanit.data)) ? yanit.data : [];
        return dilimler.slice(0, 6).map(function (d) {
            return {
                bas: String(d.startDate || ''),
                son: String(d.endDate || ''),
                urunler: (Array.isArray(d.products) ? d.products : []).slice(0, 60).map(function (p) {
                    return {
                        id: /^[a-f0-9]{24}$/i.test(String(p.productId || '')) ? String(p.productId).toLowerCase() : '',
                        ad: String(p.fullName || p.name || '').slice(0, 120),
                        gorsel: String(p.picURL || ''),
                        oneri: Number(p.prediction) || 0,
                        raf: typeof p.available === 'number' ? p.available : null,
                        donuk: typeof p.frozen === 'number' ? p.frozen : null,
                        rezerv: typeof p.reserve === 'number' ? p.reserve : null,
                        pisen: Number(p.cookedQuantity) || 0,
                        satis: Number(p.soldQuantity) || 0
                    };
                })
            };
        });
    }

    function firinTahmini() {
        if (firinSuruyor) return firinSuruyor;
        if (firinSon && Date.now() - firinZaman < FIRIN_ARA_MS) return Promise.resolve(firinSon);
        if (!jetonVarMi() || !asilFetch) return Promise.resolve({ ok: false, sebep: 'oturum' });
        var basliklar = {};
        Object.keys(panelBasliklari).forEach(function (k) { basliklar[k] = panelBasliklari[k]; });
        firinSuruyor = asilFetch(TEMEL + '/heating-estimations', { method: 'GET', headers: basliklar, credentials: 'include' })
            .then(function (r) {
                if (!r.ok) return { ok: false, sebep: 'http ' + r.status };
                return r.json().then(function (j) { return { ok: true, dilimler: firinSade(j) }; });
            })
            .catch(function () { return { ok: false, sebep: 'ağ' }; })
            .then(function (sonuc) {
                firinSuruyor = null;
                firinZaman = Date.now();
                firinSon = sonuc;
                return sonuc;
            });
        return firinSuruyor;
    }

    // ==================================================================
    // La Lorraine tedariki (arka-plan/firin-tedarik.js, 15 dk'da bir)
    //
    // Depo panelinin "Tedarik Teslimat Listesi" sayfası
    // POST /supply/filter?offset&limit { warehouses, createdAt } ve detayda
    // GET /supply/<id>?warehouseType= atıyor. Aynı istekler panelin kendi
    // başlıklarıyla; yalnız La Lorraine teslimatları, en çok 12 detay.
    // Tamamlanmış teslimatın detayı değişmediği için bir kez sorulur.
    // ==================================================================

    // ==================================================================
    // Mal Kabul Talepleri: Jet Barkod kataloğunda olmayan ürünün adı, barkodu
    // ve görseli. Transfer Teslimat detayında "Ürünler" açılınca panel aynı
    // isteği aynı gövdeyle atıyor: POST /products/filter-by-id.
    // ==================================================================

    function urunBilgisi(idler) {
        var l = (Array.isArray(idler) ? idler : []).map(function (i) { return String(i).toLowerCase(); })
            .filter(function (i, n, a) { return /^[a-f0-9]{24}$/.test(i) && a.indexOf(i) === n; }).slice(0, 100);
        if (!l.length) return Promise.resolve({ ok: true, urunler: [] });
        if (!jetonVarMi() || !asilFetch) return Promise.resolve({ ok: false, sebep: 'oturum' });
        var b2 = { 'content-type': 'application/json' };
        Object.keys(panelBasliklari).forEach(function (k) { b2[k] = panelBasliklari[k]; });
        var govde = { fields: '_id barcodes picURL fullName', includeDefaultFields: false, productIds: l };
        return asilFetch(TEMEL + '/products/filter-by-id', { method: 'POST', headers: b2, body: JSON.stringify(govde), credentials: 'include' })
            .then(function (r) {
                if (!r.ok) return { ok: false, sebep: 'http ' + r.status };
                return r.json().then(function (j) {
                    var hepsi = (j && j.data && Array.isArray(j.data.products)) ? j.data.products : [];
                    return {
                        ok: true,
                        urunler: hepsi.map(function (u) {
                            var b = (Array.isArray(u && u.barcodes) ? u.barcodes : []).map(String);
                            // Önce 13 haneli (EAN-13) barkod; iç kodlar (8 hane) sonra
                            var ean = b.filter(function (x) { return /^\d{13}$/.test(x); })[0];
                            var ad = u && u.fullName ? (u.fullName.tr || u.fullName.en || '') : '';
                            var gorsel = u && u.picURL ? (u.picURL.tr || u.picURL.en || '') : '';
                            return {
                                id: String((u && (u.id || u._id)) || '').toLowerCase(),
                                ad: String(ad).slice(0, 200),
                                barkod: String(ean || b[0] || '').slice(0, 40),
                                gorsel: /^https:\/\//.test(gorsel) ? String(gorsel).slice(0, 400) : ''
                            };
                        }).filter(function (u) { return /^[a-f0-9]{24}$/.test(u.id); })
                    };
                });
            })
            .catch(function () { return { ok: false, sebep: 'ağ' }; });
    }

    // ==================================================================
    // Mal Kabul Talepleri: hasar talebindeki araç plakası. Transferi getiren
    // araç merkez depoya iadeyi de alıyor; plaka "Merkez Depoya İade Teslimat"
    // detayında. Panelin kendi iki isteği:
    //   liste POST /outbound/return/deliveries/filter/warehouse?offset=0&limit=20
    //         { startDate, endDate }  (İstanbul günü, 21:00Z → 20:59:59.999Z)
    //   detay GET /outbound/return/deliveries/<id>?populate=...
    // Yalnız plaka ve saat döner. Sürücünün adı ve kimlik numarası okunmaz,
    // sayfadan çıkmaz. Aynı gün 1 dk içinde yeniden sorulmaz, en çok 3 detay.
    // ==================================================================

    var IADE_POPULATE = 'populate=fromWarehouse+toWarehouse+picker+eWaybill+deliveryReport';
    var iadeOnbellek = {};

    function iadeAraligi(gun) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(gun || ''))) return null;
        var bas = Date.parse(gun + 'T00:00:00+03:00');
        if (!isFinite(bas) || bas > Date.now() || Date.now() - bas > 9 * 86400000) return null;
        return { startDate: new Date(bas).toISOString(), endDate: new Date(bas + 86400000 - 1).toISOString() };
    }

    function iadePlakasiAl(d) {
        var p = (d && d.driverInfo && d.driverInfo.licencePlate) || (d && d.eWaybill && d.eWaybill.plate) || '';
        p = String(p).toLocaleUpperCase('tr').replace(/[^0-9A-ZÇĞİÖŞÜ]/g, '');
        return /^\d{2}[A-ZÇĞİÖŞÜ]{1,3}\d{2,5}$/.test(p) ? p : '';
    }

    function iadePlakasi(gun) {
        var aralik = iadeAraligi(gun);
        if (!aralik) return Promise.resolve({ ok: false, sebep: 'gün' });
        var o = iadeOnbellek[gun];
        if (o && Date.now() - o.zaman < 60000) return Promise.resolve(o.sonuc);
        if (!jetonVarMi() || !asilFetch) return Promise.resolve({ ok: false, sebep: 'oturum' });
        var b2 = {};
        Object.keys(panelBasliklari).forEach(function (k) { b2[k] = panelBasliklari[k]; });
        var b1 = { 'content-type': 'application/json' };
        Object.keys(b2).forEach(function (k) { b1[k] = b2[k]; });
        return asilFetch(TEMEL + '/outbound/return/deliveries/filter/warehouse?offset=0&limit=20', {
            method: 'POST', headers: b1, body: JSON.stringify(aralik), credentials: 'include'
        }).then(function (r) {
            if (r.status === 401 || r.status === 403) return { ok: false, sebep: 'oturum' };
            if (!r.ok) return { ok: false, sebep: 'http ' + r.status };
            return r.json().then(function (j) {
                var l = (j && j.data && Array.isArray(j.data.returnDeliveries)) ? j.data.returnDeliveries : [];
                l = l.filter(function (x) { return x && /^[a-f0-9]{24}$/.test(String(x.id || '')); })
                    .sort(function (a, b) { return String(a.createdAt || '').localeCompare(String(b.createdAt || '')); })
                    .slice(0, 3);
                var plakalar = [];
                var zincir = Promise.resolve();
                l.forEach(function (x, i) {
                    zincir = zincir.then(function () {
                        return new Promise(function (c) { setTimeout(c, i ? 400 : 0); });
                    }).then(function () {
                        return asilFetch(TEMEL + '/outbound/return/deliveries/' + x.id + '?' + IADE_POPULATE, { method: 'GET', headers: b2, credentials: 'include' });
                    }).then(function (r) {
                        return r.ok ? r.json() : null;
                    }).then(function (dj) {
                        var dd = dj && dj.data;
                        var p = iadePlakasiAl(dd);
                        if (p && !plakalar.some(function (y) { return y.plaka === p; })) {
                            plakalar.push({ plaka: p, saat: String((dd && dd.createdAt) || x.createdAt || '').slice(0, 30) });
                        }
                    }).catch(function () { /* bu kayıt okunamadı */ });
                });
                return zincir.then(function () {
                    var sonuc = { ok: true, plakalar: plakalar, kayit: l.length };
                    iadeOnbellek[gun] = { zaman: Date.now(), sonuc: sonuc };
                    return sonuc;
                });
            });
        }).catch(function () { return { ok: false, sebep: 'ağ' }; });
    }

    // ==================================================================
    // Siparişte katalog dışı ürün: raf etiketinin ürün araması
    //
    // Depo panelinin Raf Etiketi sayfasındaki "Ürünler" kutusu yazdıkça
    // POST /v3/products/filter?offset=0&limit=10 atıyor; gövde aşağıdakinin
    // aynısı, `keyword` kutuya yazılan. Sipariş satırında kimlik gelmediği
    // için Jet Barkod satırın adıyla burada arıyor; görseli ve adı tutan
    // kaydın kimliği ve barkodları dönüyor. Arama 1,1 sn arayla, tek tek.
    // ==================================================================

    var URUN_ARA_ARA_MS = 1100;
    var urunAraSon = 0;
    var urunAraKuyruk = Promise.resolve();
    var HARF_TR = { 'ı': 'i', 'ğ': 'g', 'ü': 'u', 'ş': 's', 'ö': 'o', 'ç': 'c' };

    // js/getir-urun-eslestir.js ile aynı kurallar (sade, gorselAnahtari)
    function sadeAd(m) {
        return String(m == null ? '' : m).toLocaleLowerCase('tr').normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .replace(/[ığüşöçâîû]/g, function (x) { return HARF_TR[x] || x; })
            .replace(/(\d)[.,](\d)/g, '$1$2').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function gorselAnahtari(adres) {
        if (!adres) return '';
        var s = String(adres).trim().toLowerCase().split('#')[0].split('?')[0];
        return (s.split('/').pop() || '').replace(/\.(jpe?g|png|gif|webp|avif)$/i, '').replace(/_[a-z]{2}_\d+$/i, '');
    }

    function picAnahtarlari(pic) {
        var l = [];
        if (pic && typeof pic === 'object') Object.keys(pic).forEach(function (k) { if (typeof pic[k] === 'string') l.push(gorselAnahtari(pic[k])); });
        else if (typeof pic === 'string') l.push(gorselAnahtari(pic));
        return l.filter(Boolean);
    }

    function urunAdi(u) {
        var f = u && u.fullName;
        return String((f && typeof f === 'object' ? (f.tr || f.en) : f) || '');
    }

    /** Panel kaydının barkodları: 13 haneli (EAN-13) önce, iç kodlar sonra. */
    function urunBarkodlari(u) {
        var b = (Array.isArray(u && u.barcodes) ? u.barcodes : []).map(function (x) {
            return String(typeof x === 'string' ? x : (x && (x.barcode || x.code)) || '').trim();
        }).filter(function (x) { return /^[0-9A-Za-z,.\-]{3,40}$/.test(x); });
        b.sort(function (x, y) { return (/^\d{13}$/.test(y) ? 1 : 0) - (/^\d{13}$/.test(x) ? 1 : 0); });
        return b;
    }

    /**
     * Adaylar tek ürünü mü gösteriyor: hepsinin adı aynıysa evet (aynı ürün
     * panelde iki kayıtla). En çok barkodlu kayıt seçilir, barkodlar birleşir.
     */
    function tekUrun(l) {
        if (!l.length) return null;
        var ilk = sadeAd(urunAdi(l[0]));
        if (!l.every(function (u) { return sadeAd(urunAdi(u)) === ilk; })) return null;
        var sirali = l.slice().sort(function (x, y) { return urunBarkodlari(y).length - urunBarkodlari(x).length; });
        var hepsi = [];
        sirali.forEach(function (u) { urunBarkodlari(u).forEach(function (x) { if (hepsi.indexOf(x) === -1) hepsi.push(x); }); });
        return { urun: sirali[0], barkodlar: hepsi };
    }

    /** Panel listesinden satırın ürünü. `tam`: listenin tamamı elde mi. */
    function urunSec(l, ad, gorsel, tam) {
        var gk = gorselAnahtari(gorsel);
        var sa = sadeAd(ad);
        // Sipariş adı kısa gelebilir ("Kivi Paket", panelde "Kivi Paket (500 g)")
        var kisa = /\(/.test(String(ad)) ? '' : sa;
        var ikisi = [], gorselle = [], adla = [], kisayla = [];
        l.forEach(function (u) {
            if (!u) return;
            var g = gk && picAnahtarlari(u.picURL).indexOf(gk) !== -1;
            var n = sa && sadeAd(urunAdi(u)) === sa;
            if (g && n) ikisi.push(u); else if (g) gorselle.push(u); else if (n) adla.push(u);
            else if (kisa && sadeAd(urunAdi(u).replace(/\([^()]*\)/g, ' ')) === kisa) kisayla.push(u);
        });
        // Görsel ve ad birlikte; yoksa yalnız görsel (panel adı kısa
        // yazabiliyor); o da yoksa yalnız ad; o da yoksa parantezsiz ad.
        // Aynı görsel ve aynı adla iki kayıt (biri pasif) tek ürün sayılır,
        // barkodları birleşir. Farklı adlı iki aday kararsız: bulunamadı.
        // Parantezsiz ad yalnız liste sonuna kadar okunduysa güvenilir.
        return tekUrun(ikisi) || tekUrun(gorselle) || (adla.length === 1 ? tekUrun(adla) : null) ||
            (kisayla.length === 1 && tam ? tekUrun(kisayla) : null);
    }

    /* İlk 10 sonuçta yoksa liste kaydırılmış gibi sonraki sayfalar da okunur
       (en çok 3): "Coca-Cola" gibi kısa adda doğru boy ilk sayfada olmayabiliyor. */
    function urunAraTek(ad, gorsel) {
        return urunAraSayfa(ad, gorsel, 0, []);
    }

    function urunAraSayfa(ad, gorsel, ofset, onceki) {
        var kelime = String(ad || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        if (kelime.length < 2) return Promise.resolve({ ok: true, urun: null });
        var bekle = Math.max(0, urunAraSon + URUN_ARA_ARA_MS - Date.now());
        return new Promise(function (r) { setTimeout(r, bekle); }).then(function () {
            if (!jetonVarMi() || !asilFetch) return { ok: false, sebep: 'oturum' };
            urunAraSon = Date.now();
            var b2 = { 'content-type': 'application/json' };
            Object.keys(panelBasliklari).forEach(function (k) { b2[k] = panelBasliklari[k]; });
            var govde = {
                fields: '_id barcodes picURL fullName',
                includeDefaultFields: false,
                status: [0, 1, 2, 3, 4],
                searchFilterOptions: { fullName: true, barcodes: true, id: true },
                keyword: kelime,
                language: 'tr'
            };
            return asilFetch(TEMEL + '/v3/products/filter?offset=' + ofset + '&limit=10', {
                method: 'POST', headers: b2, body: JSON.stringify(govde), credentials: 'include'
            }).then(function (r) {
                if (r.status === 401 || r.status === 403) return { ok: false, sebep: 'oturum' };
                if (!r.ok) return { ok: false, sebep: 'http ' + r.status };
                return r.json().then(function (j) {
                    var l = (j && j.data && Array.isArray(j.data.products)) ? j.data.products : [];
                    var hepsi = onceki.concat(l);
                    var tam = l.length < 10;
                    var sec = urunSec(hepsi, ad, gorsel, tam);
                    if (!sec && !tam && ofset < 20) return urunAraSayfa(ad, gorsel, ofset + 10, hepsi);
                    if (!sec) return { ok: true, urun: null };
                    var b = sec.barkodlar;
                    sec = sec.urun;
                    var fn = urunAdi(sec);
                    var pic = sec.picURL && typeof sec.picURL === 'object' ? (sec.picURL.tr || sec.picURL.en || '') : (sec.picURL || '');
                    var id = String(sec.id || sec._id || '').toLowerCase();
                    if (!/^[a-f0-9]{24}$/.test(id)) return { ok: true, urun: null };
                    return {
                        ok: true,
                        urun: {
                            id: id,
                            ad: String(fn).slice(0, 200),
                            gorsel: /^https:\/\//.test(pic) ? String(pic).slice(0, 400) : '',
                            barkodlar: b.slice(0, 16)
                        }
                    };
                });
            }).catch(function () { return { ok: false, sebep: 'ağ' }; });
        });
    }

    /** Satırları sırayla arar; oturum düşerse kalanları sormadan döner. */
    function getirUrunAra(satirlar) {
        var l = (Array.isArray(satirlar) ? satirlar : []).slice(0, 12);
        var is = urunAraKuyruk.then(function () {
            var sonuclar = [];
            var i = 0;
            function sonraki() {
                if (i >= l.length) return Promise.resolve({ ok: true, sonuclar: sonuclar });
                var s = l[i++] || {};
                return urunAraTek(s.ad, s.gorsel).then(function (r) {
                    if (!r.ok && r.sebep === 'oturum') return { ok: false, sebep: 'oturum', sonuclar: sonuclar };
                    sonuclar.push({ anahtar: String(s.anahtar || '').slice(0, 200), urun: r.ok ? r.urun : undefined, hata: r.ok ? '' : r.sebep });
                    return sonraki();
                });
            }
            return sonraki();
        });
        urunAraKuyruk = is.then(function () {}, function () {});
        return is;
    }

    var TEDARIK_ARA_MS = 10 * 60 * 1000;
    var tedarikSon = null;
    var tedarikZaman = 0;
    var tedarikSuruyor = null;
    var tedarikDetay = {};

    function tedarikSade(id, d) {
        var log = Array.isArray(d.statusChangeLog) ? d.statusChangeLog : [];
        var kabul = log.filter(function (x) { return x && /^COMPLETED/.test(String(x.status || '')); })
            .map(function (x) { return Date.parse(x.occurredAt || '') || 0; }).sort()[0] || null;
        return {
            id: id,
            durum: String(d.status || ''),
            beklenen: Date.parse(d.expectedDeliveryDate || '') || null,
            kabul: kabul,
            urunler: (Array.isArray(d.goods) ? d.goods : []).slice(0, 40).map(function (g) {
                var ad = g.fullName && typeof g.fullName === 'object' ? (g.fullName.tr || g.fullName.en) : (g.fullName || (g.name && g.name.tr) || '');
                var gorsel = g.picURL && typeof g.picURL === 'object' ? (g.picURL.tr || g.picURL.en) : g.picURL;
                var barkodlar = (Array.isArray(g.barcodes) ? g.barcodes : []).map(function (b) {
                    return typeof b === 'string' ? b : (b && (b.barcode || b.code || b.value)) || '';
                }).filter(function (b) { return /^[0-9A-Za-z]{4,20}$/.test(String(b)); }).slice(0, 3);
                return {
                    id: String(g.id || ''),
                    ad: String(ad || '').slice(0, 120),
                    gorsel: /^https:\/\//.test(gorsel || '') ? gorsel : '',
                    barkodlar: barkodlar,
                    siparis: Number(g.orderedCount) || 0,
                    alinan: Number(g.acceptedCount) || 0
                };
            })
        };
    }

    function tedarikListesi(zorla) {
        if (tedarikSuruyor) return tedarikSuruyor;
        if (!zorla && tedarikSon && tedarikSon.ok && Date.now() - tedarikZaman < TEDARIK_ARA_MS) return Promise.resolve(tedarikSon);
        var depo = depoKimligi();
        if (!depo) return Promise.resolve({ ok: false, sebep: 'depo' });
        if (!jetonVarMi() || !asilFetch) return Promise.resolve({ ok: false, sebep: 'oturum' });
        var basliklar = {};
        Object.keys(panelBasliklari).forEach(function (k) { basliklar[k] = panelBasliklari[k]; });
        var simdi = Date.now();
        var govde = { warehouses: [depo], createdAt: {
            startDate: new Date(simdi - 14 * 864e5).toISOString(),
            endDate: new Date(simdi + 2 * 864e5).toISOString()
        } };
        var b2 = {};
        Object.keys(basliklar).forEach(function (k) { b2[k] = basliklar[k]; });
        b2['content-type'] = 'application/json';
        tedarikSuruyor = asilFetch(TEMEL + '/supply/filter?offset=0&limit=100', { method: 'POST', headers: b2, body: JSON.stringify(govde), credentials: 'include' })
            .then(function (r) {
                if (!r.ok) throw new Error('http ' + r.status);
                return r.json();
            })
            .then(function (j) {
                var hepsi = (j && j.data && Array.isArray(j.data.supplyInboundDeliveries)) ? j.data.supplyInboundDeliveries : [];
                var ll = hepsi.filter(function (x) { return x && x.supplier && /lorra/i.test(String(x.supplier.name || '')) && x.id; }).slice(0, 12);
                var sira = Promise.resolve();
                var sonuc = [];
                ll.forEach(function (x) {
                    sira = sira.then(function () {
                        var c = tedarikDetay[x.id];
                        if (c && /^(COMPLETED|CLOSED)$/.test(c.durum)) { sonuc.push(c); return; }
                        return asilFetch(TEMEL + '/supply/' + x.id + '?warehouseType=', { method: 'GET', headers: basliklar, credentials: 'include' })
                            .then(function (r) { return r.ok ? r.json() : null; })
                            .then(function (dj) {
                                var d = dj && (dj.data || dj);
                                if (!d || !Array.isArray(d.goods)) return;
                                var s = tedarikSade(x.id, d);
                                tedarikDetay[x.id] = s;
                                sonuc.push(s);
                            })
                            .catch(function () { /* tek teslimat okunamadı */ })
                            .then(function () { return new Promise(function (c2) { setTimeout(c2, 300); }); });
                    });
                });
                return sira.then(function () { return { ok: true, teslimatlar: sonuc }; });
            })
            .catch(function (e) { return { ok: false, sebep: String(e && e.message || 'ağ').slice(0, 40) }; })
            .then(function (s) {
                tedarikSuruyor = null;
                tedarikZaman = Date.now();
                tedarikSon = s;
                return s;
            });
        return tedarikSuruyor;
    }

    // ==================================================================
    // Satıştan Kaldırma Listesi (arka-plan/kaldirma-nobet.js, saatte bir)
    //
    // Depo panelinin "Satıştan Kaldırma Listesi" sayfası
    // POST /blocked-stocks/filter?offset&limit atıyor; gövde
    // { createdAt: { startDate, endDate }, warehouses: [depo] }. Aynı istek
    // panelin kendi başlıklarıyla, son N gün için sayfa sayfa atılıyor.
    // Depo kimliği adres çubuğundan; koda gömülü kimlik yok. Fırın
    // çıkışları (sebep "Fırın Ürünleri ...") hiç alınmıyor. Hasar fotoğrafı
    // adresi süreli imzalı olduğu için taşınmıyor.
    // ==================================================================

    var KALDIRMA_ARA_MS = 30 * 1000;
    var kaldirmaSon = null;
    var kaldirmaZaman = 0;
    var kaldirmaSuruyor = null;

    function depoKimligi() {
        var m = /^\/r\/([a-f0-9]{24})\//.exec(location.pathname);
        return m ? m[1] : null;
    }

    function kisiAdi(p) {
        if (!p || typeof p !== 'object') return '';
        return String(p.name || p.fullName || p.username || '').slice(0, 80);
    }

    function firinCikisiMi(k) {
        var r = k && k.reason;
        if (!r) return false;
        if (r.type === 199 || r.type === 403) return true;
        return /f[ıi]r[ıi]n/i.test(String(r.values || ''));
    }

    function kaldirmaSade(k) {
        var p = k.product || {};
        var pic = p.picURL && typeof p.picURL === 'object' ? (p.picURL.tr || p.picURL.en || '') : (p.picURL || '');
        var gecmis = Array.isArray(k.statusChangeLog) ? k.statusChangeLog : [];
        return {
            id: String(k.id || ''),
            olusturma: k.createdAt || null,
            guncelleme: k.updatedAt || null,
            durum: typeof k.status === 'number' ? k.status : null,
            sonucTipi: typeof k.conclusionType === 'number' ? k.conclusionType : null,
            sebep: String((k.reason && k.reason.values) || '').slice(0, 200),
            adet: Number(k.count) || 0,
            birim: typeof p.stockUnitOfMeasurement === 'number' ? p.stockUnitOfMeasurement : null,
            urun: {
                id: String(p.id || ''),
                ad: String(p.fullName || p.name || '').slice(0, 200),
                gorsel: String(pic || ''),
                barkod: Array.isArray(p.barcodes) && p.barcodes.length ? String(p.barcodes[0]) : ''
            },
            skt: k.expiryDate || null,
            altNeden: String((k.subReason && k.subReason.values) || '').slice(0, 160),
            nereden: String(k.fromLocationBarcode || '').slice(0, 60),
            nereye: String(k.toLocationBarcode || '').slice(0, 60),
            // Hasar fotoğrafı: süreli imzalı adres; sunucu bir kez indirip saklar
            fotoKaynak: (Array.isArray(k.damagedPicUrls) ? k.damagedPicUrls : []).filter(function (u) {
                return typeof u === 'string' && /^https:\/\//.test(u);
            }).slice(0, 3),
            olusturan: gecmis.length ? kisiAdi(gecmis[0].picker) : '',
            gecmis: gecmis.slice(0, 20).map(function (g) {
                return { durum: g.status, zaman: g.occurredAt, kisi: kisiAdi(g.picker), sonucTipi: typeof g.conclusionType === 'number' ? g.conclusionType : null };
            })
        };
    }

    // Detay (GET /blocked-stocks/<id>): listede olmayan red sebebi ve ürünün
    // "satıştan kaldırılabileceği" gün sayısı (dead) yalnız burada. Panelin
    // kendi detay isteği; kayıt başına bir kez (durum değişince yeniden),
    // ürün başına bir kez. Tur başına en fazla 60 istek, 400 ms arayla
    // (ilk turlar dolunca saatte birkaç istek kalır).
    var DETAY_ANAHTAR = 'jbKaldirmaDetay';
    var DETAY_TUR = 60;

    function detayDepoOku() {
        try {
            var d = JSON.parse(localStorage.getItem(DETAY_ANAHTAR) || 'null');
            if (d && d.k && d.o) return d;
        } catch (e) { /* bozuk */ }
        return { k: {}, o: {} };
    }

    function detayDepoYaz(d) {
        var sinir = Date.now() - 45 * 864e5;
        Object.keys(d.k).forEach(function (id) { if ((d.k[id].t || 0) < sinir) delete d.k[id]; });
        Object.keys(d.o).forEach(function (id) { if ((d.o[id].t || 0) < sinir) delete d.o[id]; });
        try { localStorage.setItem(DETAY_ANAHTAR, JSON.stringify(d)); } catch (e) { /* dolu */ }
    }

    function detayIste(id, basliklar) {
        return asilFetch(TEMEL + '/blocked-stocks/' + id, { method: 'GET', headers: basliklar, credentials: 'include' })
            .then(function (r) {
                if (r.status === 401 || r.status === 403) throw new Error('oturum');
                return r.ok ? r.json() : null;
            })
            .then(function (j) { return j && j.data ? j.data : null; });
    }

    function kaldirmaZenginlestir(kayitlar, basliklar) {
        var depo = detayDepoOku();
        var redli = { 160: true, 700: true };
        var is = [];
        var urunIstenen = {};
        kayitlar.forEach(function (k) {
            var c = depo.k[k.id];
            if (redli[k.durum] && (!c || c.s !== k.durum)) is.push({ id: k.id, oncelik: 0 });
        });
        kayitlar.forEach(function (k) {
            var pid = k.urun && k.urun.id;
            if (!pid || !k.skt || depo.o[pid] || urunIstenen[pid]) return;
            urunIstenen[pid] = true;
            is.push({ id: k.id, oncelik: 1 });
        });
        is.sort(function (a, b) { return a.oncelik - b.oncelik; });
        is = is.slice(0, DETAY_TUR);
        var temiz = {};
        Object.keys(basliklar).forEach(function (h) { if (h.toLowerCase() !== 'content-type') temiz[h] = basliklar[h]; });

        function sira(i) {
            if (i >= is.length) return Promise.resolve();
            return detayIste(is[i].id, temiz).then(function (v) {
                if (v) {
                    var rr = v.rejectReason || null;
                    var baslik = rr && rr.value && (rr.value.tr || rr.value.en) || v.rejectDescription || '';
                    var aciklama = rr && rr.description && (rr.description.tr || rr.description.en) || '';
                    depo.k[v.id || is[i].id] = {
                        s: v.status, t: Date.now(),
                        red: baslik || aciklama ? { baslik: String(baslik).slice(0, 160), aciklama: String(aciklama).slice(0, 400) } : null
                    };
                    var pid = v.product && v.product.id;
                    if (pid && typeof v.dead === 'number') depo.o[pid] = { g: v.dead, t: Date.now() };
                }
                return new Promise(function (coz) { setTimeout(coz, 400); }).then(function () { return sira(i + 1); });
            });
        }

        return sira(0).catch(function () { /* oturum ya da ağ: elimizdekiyle devam */ }).then(function () {
            detayDepoYaz(depo);
            kayitlar.forEach(function (k) {
                var c = depo.k[k.id];
                if (c && c.red) k.red = c.red;
                var pid = k.urun && k.urun.id;
                if (pid && depo.o[pid]) k.oluGun = depo.o[pid].g;
            });
            return kayitlar;
        });
    }

    /* Fırın çıkışları (yeni pişirme yöntemi, moduller/firin-uyari.js): bugünün
       Satıştan Kaldırma kayıtlarından yalnız fırın sebepli olanlar. Panelin kendi
       liste isteği; 3 dakika önbellek (bildirim 5 dakikada bir soruyor). */
    var FIRIN_CIKIS_ARA_MS = 3 * 60 * 1000;
    var firinCikisSon = null;
    var firinCikisZaman = 0;
    var firinCikisSuruyor = null;

    function firinCikislari() {
        if (firinCikisSuruyor) return firinCikisSuruyor;
        if (firinCikisSon && Date.now() - firinCikisZaman < FIRIN_CIKIS_ARA_MS) return Promise.resolve(firinCikisSon);
        var depo = depoKimligi();
        if (!depo) return Promise.resolve({ ok: false, sebep: 'depo' });
        if (!jetonVarMi() || !asilFetch) return Promise.resolve({ ok: false, sebep: 'oturum' });
        var simdi = new Date();
        var bas = new Date(simdi.getFullYear(), simdi.getMonth(), simdi.getDate(), 0, 0, 0, 0);
        var son = new Date(simdi.getFullYear(), simdi.getMonth(), simdi.getDate(), 23, 59, 59, 999);
        var govde = JSON.stringify({ createdAt: { startDate: bas.toISOString(), endDate: son.toISOString() }, warehouses: [depo] });
        var basliklar = {};
        Object.keys(panelBasliklari).forEach(function (k) { basliklar[k] = panelBasliklari[k]; });
        basliklar['content-type'] = 'application/json';
        var LIMIT = 100;
        var cikislar = [];
        var gorulen = {};
        function devam(offset) {
            return asilFetch(TEMEL + '/blocked-stocks/filter?offset=' + offset + '&limit=' + LIMIT, {
                method: 'POST', headers: basliklar, body: govde, credentials: 'include'
            }).then(function (r) {
                if (r.status === 401 || r.status === 403) throw new Error('oturum');
                if (!r.ok) throw new Error('http ' + r.status);
                return r.json();
            }).then(function (j) {
                var d = j && j.data;
                var liste = d && Array.isArray(d.blockedStocks) ? d.blockedStocks : [];
                var toplam = d && typeof d.total === 'number' ? d.total : liste.length;
                liste.forEach(function (k) {
                    if (!k || !k.id || gorulen[k.id] || !firinCikisiMi(k)) return;
                    gorulen[k.id] = true;
                    // İptal edilen çıkış atık sayılmaz
                    if (k.status === 700) return;
                    var p = k.product || {};
                    cikislar.push({
                        id: String(k.id), urunId: String(p.id || ''), ad: String(p.fullName || p.name || '').slice(0, 120),
                        adet: Number(k.count) || 0, zaman: k.createdAt || null
                    });
                });
                var sonraki = offset + LIMIT;
                if (liste.length === LIMIT && sonraki < toplam && sonraki < 1000) {
                    return new Promise(function (coz) { setTimeout(coz, ARA_MS); }).then(function () { return devam(sonraki); });
                }
                return { ok: true, cikislar: cikislar };
            });
        }
        firinCikisSuruyor = devam(0)
            .catch(function (e) {
                var m = String(e && e.message || e);
                return { ok: false, sebep: m === 'oturum' ? 'oturum' : (/^http/.test(m) ? m : 'ağ') };
            })
            .then(function (sonuc) {
                firinCikisSuruyor = null;
                firinCikisZaman = Date.now();
                firinCikisSon = sonuc;
                return sonuc;
            });
        return firinCikisSuruyor;
    }

    /* Fırın satış ve pişirme saatleri (moduller/firin-uyari.js, Pişirme ve Satış Saatleri penceresi):
       depo panelinin Ürün Hareketleri isteği (POST /stock-movement-logs/filter), yalnız fırın ürünleri ve
       üç açıklama: "FromFrozenToPicking" (Donuk > Toplama, Ürün Isıtma: pişirme anı), "StockReservation"
       (Rezervasyon: satış anı, panelde raf o an düşer) ve "FromPickingToPickingBasket" (Toplama Siparişi:
       raftan sepete, satışı doğrular). Teslim (PickingBasketDeliver) dakikalar sonra olup pişirmeden sonra
       göründüğü için kullanılmaz. Panel, Açıklama süzgecinde bunlar seçilince aynı gövdeyi gönderir.
       Kullanıcı açıkça istedi (8 ve 9 Ara 2026). Bildirim 5 dakikada bir (saati bekleyen pişirme varsa
       dakikada bir), yalnız son okunan andan bu yana olanı sorar. Sayfalar arası 2 sn, en çok 20 sayfa
       (gün başından okuma için). Kişi adı okunmaz; ürün, saat, adet ve hareket kimliği döner. */
    var FIRIN_SATIS_SAYFA_MS = 2000;
    var firinSatisSuruyor = null;
    var firinSatisAnahtar = '';

    function firinSatislari(idler, basMs) {
        var urunler = (Array.isArray(idler) ? idler : []).map(function (i) { return String(i).toLowerCase(); })
            .filter(function (i, n, a) { return /^[a-f0-9]{24}$/.test(i) && a.indexOf(i) === n; }).slice(0, 100);
        // Süren sorgu başka ürünler içinse onun cevabı verilmez, bitince sıradaki sorulur
        var anahtar = urunler.join(',') + '|' + (Number(basMs) || 0);
        if (firinSatisSuruyor) {
            if (firinSatisAnahtar === anahtar) return firinSatisSuruyor;
            return firinSatisSuruyor.then(function () { return firinSatislari(idler, basMs); });
        }
        var depo = depoKimligi();
        if (!depo) return Promise.resolve({ ok: false, sebep: 'depo' });
        if (!jetonVarMi() || !asilFetch) return Promise.resolve({ ok: false, sebep: 'oturum' });
        if (!urunler.length) return Promise.resolve({ ok: true, pisirmeler: [], rezervler: [], toplamalar: [], son: 0 });
        var simdi = new Date();
        var gunBas = new Date(simdi.getFullYear(), simdi.getMonth(), simdi.getDate()).getTime();
        var bas = Math.min(simdi.getTime(), Math.max(gunBas, Number(basMs) || gunBas));
        var govde = JSON.stringify({ startDate: new Date(bas).toISOString(), endDate: simdi.toISOString(), warehouses: [depo],
            descriptions: ['FromFrozenToPicking', 'StockReservation', 'FromPickingToPickingBasket'], products: urunler });
        var basliklar = {};
        Object.keys(panelBasliklari).forEach(function (k) { basliklar[k] = panelBasliklari[k]; });
        basliklar['content-type'] = 'application/json';
        var LIMIT = 100;
        var pisirmeler = [];
        var rezervler = [];
        var toplamalar = [];
        function devam(offset) {
            return asilFetch(TEMEL + '/stock-movement-logs/filter?offset=' + offset + '&limit=' + LIMIT, {
                method: 'POST', headers: basliklar, body: govde, credentials: 'include'
            }).then(function (r) {
                if (r.status === 401 || r.status === 403) throw new Error('oturum');
                if (!r.ok) throw new Error('http ' + r.status);
                return r.json();
            }).then(function (j) {
                var k = j && j.data && j.data.stockMovementLogs;
                var liste = k && Array.isArray(k.data) ? k.data : [];
                liste.forEach(function (x) {
                    var p = (x && x.product) || {};
                    var id = String(p.id || p._id || '').toLowerCase();
                    var z = Date.parse(x && x.createdAt);
                    var q = Math.abs(Number(x && x.quantity) || 0);
                    if (!/^[a-f0-9]{24}$/.test(id) || !isFinite(z) || q <= 0) return;
                    var tur = String(x && x.description || '');
                    var h = String(x && (x.id || x._id) || '').toLowerCase();
                    var kayit = { id: id, z: z, q: q, h: /^[a-f0-9]{24}$/.test(h) ? h : '' };
                    if (tur === 'FromFrozenToPicking') pisirmeler.push(kayit);
                    else if (tur === 'StockReservation') rezervler.push(kayit);
                    else if (tur === 'FromPickingToPickingBasket') toplamalar.push(kayit);
                });
                if (k && k.hasNext && liste.length && offset + LIMIT < 2000) {
                    return new Promise(function (coz) { setTimeout(coz, FIRIN_SATIS_SAYFA_MS); }).then(function () { return devam(offset + LIMIT); });
                }
                return { ok: true, pisirmeler: pisirmeler, rezervler: rezervler, toplamalar: toplamalar, son: simdi.getTime() };
            });
        }
        firinSatisAnahtar = anahtar;
        firinSatisSuruyor = devam(0)
            .catch(function (e) {
                var m = String(e && e.message || e);
                return { ok: false, sebep: m === 'oturum' ? 'oturum' : (/^http/.test(m) ? m : 'ağ') };
            })
            .then(function (sonuc) { firinSatisSuruyor = null; return sonuc; });
        return firinSatisSuruyor;
    }

    function kaldirmaListesi(gun) {
        if (kaldirmaSuruyor) return kaldirmaSuruyor;
        if (kaldirmaSon && kaldirmaSon.gun === Math.max(1, Math.min(31, Number(gun) || 14)) && Date.now() - kaldirmaZaman < KALDIRMA_ARA_MS) return Promise.resolve(kaldirmaSon);
        var depo = depoKimligi();
        if (!depo) return Promise.resolve({ ok: false, sebep: 'depo' });
        if (!jetonVarMi() || !asilFetch) return Promise.resolve({ ok: false, sebep: 'oturum' });
        var n = Math.max(1, Math.min(31, Number(gun) || 14));
        var simdi = new Date();
        var bas = new Date(simdi.getFullYear(), simdi.getMonth(), simdi.getDate() - (n - 1), 0, 0, 0, 0);
        var son = new Date(simdi.getFullYear(), simdi.getMonth(), simdi.getDate(), 23, 59, 59, 999);
        var govde = JSON.stringify({ createdAt: { startDate: bas.toISOString(), endDate: son.toISOString() }, warehouses: [depo] });
        var basliklar = {};
        Object.keys(panelBasliklari).forEach(function (k) { basliklar[k] = panelBasliklari[k]; });
        basliklar['content-type'] = 'application/json';
        var LIMIT = 100;
        var gorulen = {};
        var kayitlar = [];
        var atlanan = 0;

        function sayfa(offset, deneme) {
            return asilFetch(TEMEL + '/blocked-stocks/filter?offset=' + offset + '&limit=' + LIMIT, {
                method: 'POST', headers: basliklar, body: govde, credentials: 'include'
            }).then(function (r) {
                if (r.status === 401 || r.status === 403) throw new Error('oturum');
                if (!r.ok) throw new Error('http ' + r.status);
                return r.json();
            }).catch(function (e) {
                if (String(e && e.message) === 'oturum' || deneme >= 2) throw e;
                return new Promise(function (coz) { setTimeout(coz, 800 * (deneme + 1)); })
                    .then(function () { return sayfa(offset, deneme + 1); });
            });
        }

        function devam(offset) {
            return sayfa(offset, 0).then(function (j) {
                var d = j && j.data;
                var liste = d && Array.isArray(d.blockedStocks) ? d.blockedStocks : [];
                var toplam = d && typeof d.total === 'number' ? d.total : liste.length;
                liste.forEach(function (k) {
                    if (!k || !k.id || gorulen[k.id]) return;
                    gorulen[k.id] = true;
                    if (firinCikisiMi(k)) { atlanan++; return; }
                    kayitlar.push(kaldirmaSade(k));
                });
                var sonraki = offset + LIMIT;
                // Sayfa dolu geldiyse ve toplam bitmediyse devam (azami 30 sayfa)
                if (liste.length === LIMIT && sonraki < toplam && sonraki < 3000) {
                    return new Promise(function (coz) { setTimeout(coz, ARA_MS); }).then(function () { return devam(sonraki); });
                }
                return kaldirmaZenginlestir(kayitlar, basliklar).then(function () {
                    return { ok: true, kayitlar: kayitlar, toplam: toplam, firin: atlanan, gun: n };
                });
            });
        }

        kaldirmaSuruyor = devam(0)
            .catch(function (e) {
                var m = String(e && e.message || e);
                return { ok: false, sebep: m === 'oturum' ? 'oturum' : (/^http/.test(m) ? m : 'ağ') };
            })
            .then(function (sonuc) {
                kaldirmaSuruyor = null;
                kaldirmaZaman = Date.now();
                kaldirmaSon = sonuc;
                return sonuc;
            });
        return kaldirmaSuruyor;
    }

    // ==================================================================
    // Günlük sayım (arka-plan/gunluk-sayim.js, sabah)
    //
    // Depo panelinin sayım listesi isteği (POST /gstore-inventory-checks/filter,
    // yalnız o gün) ve günün otomatik sayımının detayı (GET
    // /gstore-inventory-checks/<id>) panelin kendi başlıklarıyla atılır. Yeni
    // sekme açılmaz. Detayda ürün yoksa görev listesi (tasks/filter) sayfa
    // sayfa okunur. Günde bir kez çalışır; 60 sn içinde ikinci istek atılmaz.
    // Kişi adı (oluşturan) alınmaz; yalnız ürün kimliği ve adı döner.
    // ==================================================================

    var GUNLUK_ARA_MS = 60 * 1000;
    var GUNLUK_KIMLIK = /^[a-f0-9]{24}$/;
    var gunlukSon = null;
    var gunlukZaman = 0;
    var gunlukSuruyor = null;

    function gunlukAd(o) {
        if (!o || typeof o !== 'object') return '';
        var a = o.productFullName || o.fullName || o.productName || o.name;
        if (a && typeof a === 'object') a = a.tr || a.en;
        return typeof a === 'string' ? a.slice(0, 200) : '';
    }

    /* Yanıtın biçimine bağlı kalmamak için ürün kimliği `productId` ya da
       `product` alanlarından toplanır. Depo nesneleri gezilmez. */
    function gunlukUrunleri(kok, liste, gorulen) {
        function ekle(id, ad) {
            id = String(id || '');
            if (!GUNLUK_KIMLIK.test(id)) return;
            if (!gorulen[id]) { gorulen[id] = { id: id, ad: ad || '' }; liste.push(gorulen[id]); }
            else if (!gorulen[id].ad && ad) gorulen[id].ad = ad;
        }
        function gez(o, derin) {
            if (!o || typeof o !== 'object' || derin > 7) return;
            if (Array.isArray(o)) { for (var i = 0; i < o.length && i < 3000; i++) gez(o[i], derin + 1); return; }
            if (typeof o.productId === 'string') ekle(o.productId, gunlukAd(o));
            var p = o.product;
            if (typeof p === 'string') ekle(p, gunlukAd(o));
            else if (p && typeof p === 'object') ekle(p.id || p._id, gunlukAd(p) || gunlukAd(o));
            Object.keys(o).forEach(function (k) {
                if (k === 'warehouse' || k === 'warehouses' || k === 'createdBy') return;
                gez(o[k], derin + 1);
            });
        }
        gez(kok, 0);
        return liste;
    }

    function gunlukSayimOku(gun) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(gun || ''))) return Promise.resolve({ ok: false, sebep: 'gün' });
        if (gunlukSuruyor) return gunlukSuruyor;
        if (gunlukSon && gunlukSon.gun === gun && Date.now() - gunlukZaman < GUNLUK_ARA_MS) return Promise.resolve(gunlukSon);
        var depo = depoKimligi();
        if (!depo) return Promise.resolve({ ok: false, sebep: 'depo' });
        if (!jetonVarMi() || !asilFetch) return Promise.resolve({ ok: false, sebep: 'oturum' });
        var basliklar = {};
        Object.keys(panelBasliklari).forEach(function (k) { basliklar[k] = panelBasliklari[k]; });
        var getBasliklar = {};
        Object.keys(basliklar).forEach(function (k) { getBasliklar[k] = basliklar[k]; });
        basliklar['content-type'] = 'application/json';

        function iste(yol, govde) {
            var secenek = govde === undefined
                ? { method: 'GET', headers: getBasliklar, credentials: 'include' }
                : { method: 'POST', headers: basliklar, body: JSON.stringify(govde), credentials: 'include' };
            return asilFetch(TEMEL + yol, secenek).then(function (r) {
                if (r.status === 401 || r.status === 403) throw new Error('oturum');
                if (!r.ok) throw new Error('http ' + r.status);
                return r.json();
            });
        }
        function bekleMs(ms) { return new Promise(function (coz) { setTimeout(coz, ms); }); }

        // Türkiye saati sabit +03:00; panelin gönderdiği aralığın aynısı
        var aralik = {
            startDate: new Date(gun + 'T00:00:00.000+03:00').toISOString(),
            endDate: new Date(gun + 'T23:59:59.999+03:00').toISOString()
        };
        var sayim = null;

        function gorevlerden(toplam) {
            var liste = [];
            var gorulen = {};
            var LIMIT = 50;
            function sayfa(offset) {
                return iste('/gstore-inventory-checks/' + sayim.id + '/tasks/filter?offset=' + offset + '&limit=' + LIMIT, {})
                    .then(function (j) {
                        var d = j && j.data;
                        var parca = d && Array.isArray(d.tasks) ? d.tasks : [];
                        gunlukUrunleri(parca, liste, gorulen);
                        var hepsi = Number(d && d.total) || toplam || 0;
                        var sonraki = offset + LIMIT;
                        if (parca.length === LIMIT && sonraki < hepsi && sonraki < 500) {
                            return bekleMs(ARA_MS).then(function () { return sayfa(sonraki); });
                        }
                        return liste;
                    });
            }
            return sayfa(0);
        }

        gunlukSuruyor = iste('/gstore-inventory-checks/filter?offset=0&limit=20', {
            warehouseIds: [depo], populate: ['warehouses'], createdAt: aralik
        }).then(function (j) {
            var d = j && j.data;
            var liste = d && Array.isArray(d.data) ? d.data : [];
            var bas = Date.parse(aralik.startDate);
            var son = Date.parse(aralik.endDate);
            sayim = liste.filter(function (s) {
                var t = Date.parse(s && s.createdAt);
                return s && s.isAutoInventoryCheck === true && GUNLUK_KIMLIK.test(String(s.id || '')) && t >= bas && t <= son;
            }).sort(function (a, b) { return Date.parse(b.createdAt) - Date.parse(a.createdAt); })[0] || null;
            if (!sayim) return { ok: true, yok: true, gun: gun };
            var toplam = Number(sayim.totalTaskCount) || 0;
            return bekleMs(ARA_MS).then(function () {
                return iste('/gstore-inventory-checks/' + sayim.id);
            }).then(function (detay) {
                var urunler = gunlukUrunleri(detay && detay.data, [], {});
                if (urunler.length && (!toplam || urunler.length >= toplam)) return urunler;
                return bekleMs(ARA_MS).then(function () { return gorevlerden(toplam); });
            }).then(function (urunler) {
                if (!urunler.length) return { ok: false, sebep: 'ürün yok', gun: gun };
                if (toplam && urunler.length < toplam) return { ok: false, sebep: 'eksik ' + urunler.length + '/' + toplam, gun: gun };
                return { ok: true, gun: gun, sayimId: String(sayim.id), toplam: toplam, urunler: urunler.slice(0, 500) };
            });
        }).catch(function (e) {
            var m = String(e && e.message || e);
            return { ok: false, sebep: m === 'oturum' ? 'oturum' : (/^http/.test(m) ? m : 'ağ'), gun: gun };
        }).then(function (sonuc) {
            gunlukSuruyor = null;
            gunlukZaman = Date.now();
            gunlukSon = sonuc;
            return sonuc;
        });
        return gunlukSuruyor;
    }

    // ==================================================================
    // Jet Barkod sayfasından istenen panel işleri (arka-plan/panel-is.js)
    //
    //   var        bu sekme iş görür mü: depo, oturumun kalan ömrü
    //   sayim-ac   Finans > Sayım Oluştur. Panelin Sayım Oluştur formunun attığı
    //              istek (POST /gstore-inventory-checks, kapsam Kısmi, sebep Stok
    //              Kontrolü). Yalnız kullanıcı düğmeye basınca, bir kez; cevap
    //              gelmezse kendiliğinden yeniden denenmez (iki sayım açılmasın).
    //   sayim-oku  Açılan sayımın ürünleri, sayımın kendi sırasıyla, sayfa sayfa
    //   hareket    Satış Kontrolü: rezervasyon, raftan toplama ve mal girişi saatleri
    //   raf-sayfa  Ürün listesi (arka-plan/katalog-oto.js): Raf Etiketi sayfasının
    //              attığı istek, 100 ürünlük tek sayfa. Raf bilgisi alınmaz.
    // ==================================================================

    var PANEL_KIMLIK = /^[a-f0-9]{24}$/;

    function panelJetonOmru() {
        try {
            var p = String(panelBasliklari.authorization || '').split('.')[1];
            return JSON.parse(atob(p.replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000 - Date.now();
        } catch (e) { return 0; }
    }
    function panelKimlikler(l, enCok) {
        return (Array.isArray(l) ? l : []).map(function (i) { return String(i).toLowerCase(); })
            .filter(function (i, n, a) { return PANEL_KIMLIK.test(i) && a.indexOf(i) === n; }).slice(0, enCok);
    }
    function panelBekle(ms) { return new Promise(function (coz) { setTimeout(coz, ms); }); }
    function panelHata(kod, mesaj) { var e = new Error(kod); e.mesaj = mesaj || ''; return e; }

    function panelIste(yol, govde) {
        var basliklar = {};
        Object.keys(panelBasliklari).forEach(function (k) { basliklar[k] = panelBasliklari[k]; });
        var secenek = { method: 'GET', headers: basliklar, credentials: 'include' };
        if (govde !== undefined) {
            basliklar['content-type'] = 'application/json';
            secenek.method = 'POST';
            secenek.body = JSON.stringify(govde);
        }
        return asilFetch(TEMEL + yol, secenek).then(function (r) {
            if (r.status === 401 || r.status === 403) throw panelHata('oturum');
            return r.json().catch(function () { return null; }).then(function (j) {
                if (r.ok) return j;
                var m = j && (j.message || (j.error && j.error.message) || j.error);
                throw panelHata('http ' + r.status, typeof m === 'string' ? m.slice(0, 160) : '');
            });
        }, function () { throw panelHata('ağ'); });
    }

    function panelSayimAc(v) {
        var depo = depoKimligi();
        var idler = panelKimlikler(v.urunler, 500);
        if (!idler.length) return Promise.resolve({ ok: false, sebep: 'ürün yok' });
        // Panel formu bu ürünleri seçtirmiyor; liste okunamazsa kararı sunucu verir
        return panelIste('/configs-by-key?key=' + encodeURIComponent('co:stock:INVENTORY_CHECK_RESTRICTED_PRODUCT_IDS'))
            .then(function (j) { return j && j.data && Array.isArray(j.data.value) ? j.data.value.map(String) : []; }, function (e) {
                if (e.message === 'oturum') throw e;
                return [];
            })
            .then(function (yasak) {
                var kisitli = idler.filter(function (i) { return yasak.indexOf(i) >= 0; });
                var secilen = idler.filter(function (i) { return yasak.indexOf(i) < 0; });
                if (!secilen.length) return { ok: false, sebep: 'kısıtlı' };
                var govde = { scope: '200', productIds: secilen, reason: { type: 10 }, warehouseId: depo };
                return panelIste('/gstore-inventory-checks', govde).then(function (j) {
                    var d = (j && j.data) || {};
                    var id = String(d.inventoryCheckId || '');
                    return {
                        ok: true, kisitli: kisitli, istenen: secilen,
                        sayimId: PANEL_KIMLIK.test(id) ? id : '',
                        cakisan: panelKimlikler(d.duplicateProductIds, 500)
                    };
                }, function (e) {
                    // 401 ve 4xx: sayım açılmadı. Ağ ve 5xx: açılmış olabilir, yeniden denenmez.
                    if (e.message === 'ağ' || /^http 5/.test(e.message)) e.belirsiz = true;
                    throw e;
                });
            });
    }

    /* Sayım panelde birkaç saniyede hazırlanıyor: ürün sayısı tamamlanana ya da
       iki okumada değişmeyene kadar beklenir, sonra bütün sayfalar okunur. */
    function panelSayimOku(v) {
        var id = String(v.sayimId || '');
        if (!PANEL_KIMLIK.test(id)) return Promise.resolve({ ok: false, sebep: 'sayım yok' });
        var beklenen = Math.max(0, Number(v.beklenen) || 0);
        var LIMIT = 50;
        function sayfa(offset) {
            return panelIste('/gstore-inventory-checks/' + id + '/tasks/filter?offset=' + offset + '&limit=' + LIMIT, {}).then(function (j) {
                var d = (j && j.data) || {};
                return { gorevler: Array.isArray(d.tasks) ? d.tasks : [], toplam: Number(d.total) || 0 };
            });
        }
        function hazirla(deneme, onceki) {
            return sayfa(0).then(function (s) {
                var n = s.toplam || s.gorevler.length;
                if (n && (n >= beklenen || (n === onceki && deneme >= 4))) return s;
                if (deneme >= 14) return s;
                return panelBekle(1500).then(function () { return hazirla(deneme + 1, n); });
            });
        }
        return hazirla(0, -1).then(function (ilk) {
            var liste = [];
            var gorulen = {};
            gunlukUrunleri(ilk.gorevler, liste, gorulen);
            function devam(offset, son) {
                if (son < LIMIT || offset >= ilk.toplam || offset >= 1000) return liste;
                return panelBekle(ARA_MS).then(function () { return sayfa(offset); }).then(function (s) {
                    gunlukUrunleri(s.gorevler, liste, gorulen);
                    return devam(offset + LIMIT, s.gorevler.length);
                });
            }
            return devam(LIMIT, ilk.gorevler.length);
        }).then(function (liste) {
            if (!liste.length) return { ok: false, sebep: 'hazırlanıyor' };
            return { ok: true, urunler: liste.map(function (u) { return u.id; }) };
        });
    }

    function panelHareket(v) {
        var idler = panelKimlikler(v.urunler, 100);
        var bas = Number(v.bas);
        var bit = Math.min(Date.now(), Number(v.bit) || 0);
        if (!idler.length || !isFinite(bas) || bit <= bas || bit - bas > 31 * 864e5) return Promise.resolve({ ok: false, sebep: 'aralık' });
        var govde = {
            startDate: new Date(bas).toISOString(), endDate: new Date(bit).toISOString(), warehouses: [depoKimligi()],
            descriptions: ['StockReservation', 'FromPickingToPickingBasket', 'IncomingTransferAcceptance-IncreaseStock',
                'FromPickingToInventoryCounting', 'FromInventoryCountingToPicking'], products: idler
        };
        var LIMIT = 100;
        // sayim: panelde sayılan üründe sistemin çekildiği fark (eksik çıkan eksi)
        var o = { ok: true, rezerv: [], toplama: [], giris: [], sayim: [] };
        function sayfa(offset) {
            return panelIste('/stock-movement-logs/filter?offset=' + offset + '&limit=' + LIMIT, govde).then(function (j) {
                var k = j && j.data && j.data.stockMovementLogs;
                var l = k && Array.isArray(k.data) ? k.data : [];
                l.forEach(function (x) {
                    var p = (x && x.product) || {};
                    var id = String(p.id || p._id || '').toLowerCase();
                    var z = Date.parse(x && x.createdAt);
                    var q = Math.abs(Number(x && x.quantity) || 0);
                    if (!PANEL_KIMLIK.test(id) || !isFinite(z) || !q) return;
                    var t = String(x.description || '');
                    if (t === 'FromPickingToInventoryCounting') { o.sayim.push([id, z, -q]); return; }
                    if (t === 'FromInventoryCountingToPicking') { o.sayim.push([id, z, q]); return; }
                    var hedef = t === 'StockReservation' ? o.rezerv : t === 'FromPickingToPickingBasket' ? o.toplama
                        : t === 'IncomingTransferAcceptance-IncreaseStock' ? o.giris : null;
                    if (hedef) hedef.push([id, z, q]);
                });
                if (!(k && k.hasNext) || !l.length) return o;
                // Yarım listeyle karar verilmez
                if (offset + LIMIT >= 1500) return { ok: false, sebep: 'çok kayıt' };
                return panelBekle(700).then(function () { return sayfa(offset + LIMIT); });
            });
        }
        return sayfa(0);
    }

    function panelRafSayfa(v) {
        var offset = Number(v.offset);
        if (!(offset >= 0 && offset < 40000 && offset % 100 === 0)) return Promise.resolve({ ok: false, sebep: 'sayfa' });
        return panelIste('/warehouse-product-shelves/filter?offset=' + offset + '&limit=100', { warehouseId: depoKimligi() }).then(function (j) {
            var ps = j && j.data && j.data.productShelves;
            if (!ps || !Array.isArray(ps.data) || typeof ps.total !== 'number') return { ok: false, sebep: 'biçim' };
            return {
                ok: true, toplam: ps.total,
                urunler: ps.data.map(function (k) {
                    var p = (k && k.product) || {};
                    var pic = p.picURL && typeof p.picURL === 'object' ? (p.picURL.tr || p.picURL.en || '') : (p.picURL || '');
                    return [String(p.id || p._id || ''), urunAdi(p), String(pic), (Array.isArray(p.barcodes) ? p.barcodes : []).map(function (b) {
                        return String(b && typeof b === 'object' ? (b.barcode || b.code || '') : b);
                    })];
                }).filter(function (x) { return x[0]; })
            };
        });
    }

    function panelIsi(is, v) {
        if (is === 'var') return Promise.resolve({ ok: jetonVarMi() && !!asilFetch, depo: depoKimligi(), omur: panelJetonOmru() });
        if (!depoKimligi()) return Promise.resolve({ ok: false, sebep: 'depo' });
        if (!jetonVarMi() || !asilFetch) return Promise.resolve({ ok: false, sebep: 'oturum' });
        var f = is === 'sayim-ac' ? panelSayimAc : is === 'sayim-oku' ? panelSayimOku : is === 'hareket' ? panelHareket : is === 'raf-sayfa' ? panelRafSayfa : null;
        if (!f) return Promise.resolve({ ok: false, sebep: 'iş' });
        return Promise.resolve().then(function () { return f(v || {}); }).catch(function (e) {
            return { ok: false, sebep: String(e && e.message || 'hata').slice(0, 40), mesaj: String(e && e.mesaj || ''), belirsiz: !!(e && e.belirsiz) };
        });
    }

    /* Gece uyarısı: günün otomatik sayımı panelde ne durumda. Yalnız sayım
       listesi isteği (detay yok); kalan = toplam görev − tamamlanan.
       5 dk içinde ikinci istek atılmaz. */
    var GUNLUK_OZET_ARA_MS = 5 * 60 * 1000;
    var gunlukOzetSon = {};
    var gunlukOzetSuruyor = {};

    function gunlukOzetOku(gun, zorla) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(gun || ''))) return Promise.resolve({ ok: false, sebep: 'gün' });
        if (gunlukOzetSuruyor[gun]) return gunlukOzetSuruyor[gun];
        var son = gunlukOzetSon[gun];
        if (son && Date.now() - son.zaman < (zorla ? 30 * 1000 : GUNLUK_OZET_ARA_MS)) return Promise.resolve(son.sonuc);
        var depo = depoKimligi();
        if (!depo) return Promise.resolve({ ok: false, sebep: 'depo' });
        if (!jetonVarMi() || !asilFetch) return Promise.resolve({ ok: false, sebep: 'oturum' });
        var basliklar = {};
        Object.keys(panelBasliklari).forEach(function (k) { basliklar[k] = panelBasliklari[k]; });
        basliklar['content-type'] = 'application/json';
        var aralik = {
            startDate: new Date(gun + 'T00:00:00.000+03:00').toISOString(),
            endDate: new Date(gun + 'T23:59:59.999+03:00').toISOString()
        };
        gunlukOzetSuruyor[gun] = asilFetch(TEMEL + '/gstore-inventory-checks/filter?offset=0&limit=20', {
            method: 'POST', headers: basliklar, credentials: 'include',
            body: JSON.stringify({ warehouseIds: [depo], populate: ['warehouses'], createdAt: aralik })
        }).then(function (r) {
            if (r.status === 401 || r.status === 403) throw new Error('oturum');
            if (!r.ok) throw new Error('http ' + r.status);
            return r.json();
        }).then(function (j) {
            var d = j && j.data;
            var liste = d && Array.isArray(d.data) ? d.data : [];
            var bas = Date.parse(aralik.startDate);
            var bit = Date.parse(aralik.endDate);
            var s = liste.filter(function (x) {
                var t = Date.parse(x && x.createdAt);
                return x && x.isAutoInventoryCheck === true && t >= bas && t <= bit;
            }).sort(function (a, b) { return Date.parse(b.createdAt) - Date.parse(a.createdAt); })[0];
            if (!s) return { ok: true, yok: true, gun: gun };
            var toplam = Math.max(0, Number(s.totalTaskCount) || 0);
            var tamam = Math.max(0, Math.min(toplam, Number(s.completedTaskCount) || 0));
            var bitti = Number(s.status) === 600 || (toplam > 0 && tamam >= toplam);
            return { ok: true, gun: gun, toplam: toplam, tamam: tamam, kalan: bitti ? 0 : toplam - tamam, bitti: bitti };
        }).catch(function (e) {
            var m = String(e && e.message || e);
            return { ok: false, sebep: m === 'oturum' ? 'oturum' : (/^http/.test(m) ? m : 'ağ'), gun: gun };
        }).then(function (sonuc) {
            delete gunlukOzetSuruyor[gun];
            gunlukOzetSon[gun] = { zaman: Date.now(), sonuc: sonuc };
            return sonuc;
        });
        return gunlukOzetSuruyor[gun];
    }

    setInterval(siparisleriDuyur, 2000);
    setTimeout(siparisleriDuyur, 3000);

    global.addEventListener('message', function (e) {
        if (e.source !== global) return;
        if (e.origin !== KAYNAK) return;
        var d = e.data;
        /* İçerik betiği yeniden yayın istiyor (sayfa açılışı, sekmeye
           dönüş, gezinme). Tam senkron sayılıyor: `ilk` bayrağıyla gidip
           arka planın temizlik kilidini atlatıyor. */
        if (d && d.type === 'JB_SIPARIS_SOR') {
            sonImza = null; _ilkDuyuruYapildi = false; siparisleriDuyur(); return;
        }
        /* Arka plan nabzı (arka-plan/pano-nobet.js): sekme arkadayken Chrome
           yukarıdaki 2 sn'lik zamanlayıcıyı dakikada bire düşürüyor ve
           durum değişikliği Jet Barkod'a geç gidiyordu. Nabız bir mesaj
           olduğu için kısılmıyor; duyuru her nabızda imzayla denetleniyor,
           değişiklik yoksa hiçbir şey gönderilmiyor. */
        if (d && d.type === 'JB_SIPARIS_TIK') { siparisleriDuyur(); return; }
        /* Jet Barkod'da detay açıldı, fotoğraf linkinin süresi geçmiş (panel
           linkleri ~15 dk): tek kaydın detayı panelin kendi isteğiyle okunur. */
        if (d && d.type === 'JB_KALDIRMA_FOTO_SOR' && /^[a-f0-9]{24}$/.test(String(d.id || ''))) {
            var fno = d.no;
            var fb = {};
            Object.keys(panelBasliklari).forEach(function (h) { if (h.toLowerCase() !== 'content-type') fb[h] = panelBasliklari[h]; });
            (jetonVarMi() && asilFetch ? detayIste(String(d.id), fb) : Promise.resolve(null))
                .then(function (v) {
                    var l = v && Array.isArray(v.damagedPicUrls) ? v.damagedPicUrls.filter(function (u) { return typeof u === 'string' && /^https:\/\//.test(u); }).slice(0, 4) : null;
                    gonder({ type: 'JB_KALDIRMA_FOTO', no: fno, adresler: l });
                }, function () { gonder({ type: 'JB_KALDIRMA_FOTO', no: fno, adresler: null }); });
            return;
        }
        if (d && d.type === 'JB_GUNLUK_OZET_SOR') {
            var ono = d.no;
            gunlukOzetOku(String(d.gun || ''), d.zorla === true).then(function (sonuc) {
                gonder({ type: 'JB_GUNLUK_OZET', no: ono, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_PANEL_ISI_SOR') {
            var pno = d.no;
            panelIsi(String(d.is || ''), d.veri).then(function (sonuc) {
                gonder({ type: 'JB_PANEL_ISI_SONUC', no: pno, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_GUNLUK_SOR') {
            var gno = d.no;
            gunlukSayimOku(String(d.gun || '')).then(function (sonuc) {
                gonder({ type: 'JB_GUNLUK_SONUC', no: gno, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_KALDIRMA_SOR') {
            var kno = d.no;
            kaldirmaListesi(d.gun).then(function (sonuc) {
                gonder({ type: 'JB_KALDIRMA_LISTE', no: kno, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_GETIR_URUN_SOR') {
            var aramaNo = d.no;
            getirUrunAra(d.satirlar).then(function (sonuc) {
                gonder({ type: 'JB_GETIR_URUN', no: aramaNo, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_IADE_PLAKA_SOR') {
            var ino = d.no;
            iadePlakasi(String(d.gun || '')).then(function (sonuc) {
                gonder({ type: 'JB_IADE_PLAKA', no: ino, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_URUN_BILGI_SOR') {
            var uno = d.no;
            urunBilgisi(d.idler).then(function (sonuc) {
                gonder({ type: 'JB_URUN_BILGI', no: uno, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_TEDARIK_SOR') {
            var tno = d.no;
            tedarikListesi(d.zorla === true).then(function (sonuc) {
                gonder({ type: 'JB_TEDARIK', no: tno, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_FIRIN_SATIS_SOR') {
            var sno = d.no;
            firinSatislari(d.urunler, d.bas).then(function (sonuc) {
                gonder({ type: 'JB_FIRIN_SATIS', no: sno, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_FIRIN_CIKIS_SOR') {
            var cno = d.no;
            firinCikislari().then(function (sonuc) {
                gonder({ type: 'JB_FIRIN_CIKIS', no: cno, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_FIRIN_TAHMIN_SOR') {
            var no = d.no;
            firinTahmini().then(function (sonuc) {
                gonder({ type: 'JB_FIRIN_TAHMIN', no: no, sonuc: sonuc });
            });
            return;
        }
        if (d && d.type === 'JB_JBA_SIFIRLA_SONUC') {
            _sifirlamaBekleyen = 0;
            if (d.ok) {
                console.log('%c[JBA] Bitti. ' + (d.db ? 'Kayıtlar silindi, ' : '') +
                    'panel baştan okunuyor; birkaç saniyede yerine oturur.', 'color:#16a34a');
            } else {
                console.warn('[JBA] Sıfırlama tamamlanamadı: ' + (d.sebep || 'bilinmiyor') +
                    '\nJet Barkod sitesine bir kez girip geri dön, sonra tekrar dene.');
            }
            return;
        }
        if (!d || d.type !== 'JB_SIPARIS_GETIR') return;
        if (!d.warehouseId) {
            return gonder({ type: 'JB_SIPARIS_SONUC', data: [], error: 'Depo bilgisi yok' });
        }
        getir(d.warehouseId);
    });
})(window);
