/**
 * Fırın hesabı (ortak): pişirme önerisi
 * ============================================================================
 *
 * Pişirme paneli (moduller/firin-pisirme.js) ile kontrol panelindeki
 * bildirim (moduller/firin-uyari.js) AYNI hesabı kullanıyor. Önce bildirim
 * kendi kuralıyla çalışıyordu (raf × 5 ≤ öneri); panel ise her eksiği
 * gösteriyordu. Bildirim Ispanaklı'yı gösterip panelin istediği
 * Patatesli'yi atlayabiliyordu. Kural artık tek yerde, ikisi ayrışamaz.
 *
 * Ayarlar da ortak: panelin ayar düğmesindeki tercih (ekmek dahil mi vb.)
 * warehouse.getir.com'un yerel deposunda, iki modül aynı kaydı okuyor.
 * ============================================================================
 */
(function (global) {
    'use strict';

    var JBA = global.JBA;
    if (!JBA) return;

    var AYAR_ANAHTARI = 'getirPişirmeAssistantSettings_v2';
    var AYAR_VARSAYILAN = {
        includeBread: true,
        breadAlertDeficit: true,
        breadAlertSurplus: false,
        eveningShelfExit: false
    };

    function ayarlar() {
        try {
            var ham = global.localStorage.getItem(AYAR_ANAHTARI);
            return Object.assign({}, AYAR_VARSAYILAN, ham ? JSON.parse(ham) : {});
        } catch (e) {
            return Object.assign({}, AYAR_VARSAYILAN);
        }
    }

    /* EKMEK AYARLARI YALNIZ TAZE ÜRETİM İÇİN
       "Ekmek (200 g)" ve "Ramazan Pidesi (300 g)" gibi markasız,
       gramajlı ürünler fırında hamurdan üretiliyor. Donuk stokları
       hiçbir zaman olmaz. Ayarlardaki ekmek seçenekleri bunlar için
       var.

       Önce ad içinde "ekmek" ya da "pide" geçen HER ürün ekmek
       sayılıyordu. La Lorraine Tombul Ekmek, Kare Rustik Ekmek, Ekşi
       Mayalı Tam Buğday Ekmeği de bu ağa takılıyordu. Oysa onlar
       donuk hamurdan pişen sıradan ürünler, donuk stokları var.
       Ekmek kuralları onlara uygulanınca yanlış davranıyorlardı:
       ayar kapalıyken listeden siliniyorlar, açıkken "donukta stok
       görünmüyor" uyarısı alıyorlardı.

       Ayrım artık marka adının olup olmamasında. Adı doğrudan
       "Ekmek (N g)" ya da "Ramazan Pidesi (N g)" olan ürün taze
       üretimdir. Başında marka olan her şey sıradan üründür. */
    function isBreadProduct(name) {
      return /^\s*(ekmek|ramazan\s+pidesi)\s*\(\s*\d+\s*(g|gr)\s*\)\s*$/i.test(name || '');
    }

    function tazeUretimMi(name) {
      return isBreadProduct(name);
    }

    function getCurrentTimeSlot(hours) {
      /* GECE YARISI İLE 08:00 ARASI 08:00-12:00 DİLİMİ SAYILIR.
         Fırın paneli asıl bu saatlerde, sabahki pişirmeye hazırlanmak
         için açılıyor. Eskiden 00:00-07:59 hiçbir aralığa uymayıp son
         satıra düşüyordu: dün akşamın 20:00-00:00 hedefi "şimdi"
         sanılıyor, kartta o sütun yeşil yanıyor, hesap o sayıya göre
         yapılıyordu. Üstelik ileriye bakış `currentSlotIndex !== 3`
         dediği için sabah dilimine hazırlık uyarısı hiç açılmıyordu.

         Gündüz davranışı değişmiyor. `getCurrentTimeSlot(24)` de bu
         dala girmiyor (24 < 8 değil), yani "sonraki dilim" adlandırması
         olduğu gibi kalıyor. */
      if (hours < 8) return { index: 0, name: '08:00-12:00', start: 8, end: 12 };
      if (hours >= 8 && hours < 12) return { index: 0, name: '08:00-12:00', start: 8, end: 12 };
      if (hours >= 12 && hours < 16) return { index: 1, name: '12:00-16:00', start: 12, end: 16 };
      if (hours >= 16 && hours < 20) return { index: 2, name: '16:00-20:00', start: 16, end: 20 };
      return { index: 3, name: '20:00-00:00', start: 20, end: 24 };
    }

    function generateCookingRecommendations(products, settings, simdi) {
      const now = simdi ? new Date(simdi) : new Date();
      const currentHour = now.getHours();
      const currentMinute = now.getMinutes();
      const { index: currentSlotIndex, end: currentSlotEnd } = getCurrentTimeSlot(currentHour);
      const nextSlotIndex = (currentSlotIndex + 1) % 4;
      const lookaheadMinutes = 30;
      const finalRecommendations = [];

      products.forEach((ham) => {
        /* Stok değerleri sayıya çekiliyor. Panel normalde sayı
           veriyor ama bir alan okunamazsa `null` kalabiliyor ve
           `null === 0` yanlış olduğu için ürün bütün kontrollerden
           sıyrılıp listeden düşüyordu. Eksi değer de sıfıra
           çekiliyor: eksi raf diye bir şey yok. */
        const product = Object.assign({}, ham, {
          currentStock: Math.max(0, Number(ham.currentStock) || 0),
          frozenStock: Math.max(0, Number(ham.frozenStock) || 0),
          recommendations: (ham.recommendations || []).map((r) => Math.max(0, Number(r) || 0))
        });

        const bread = isBreadProduct(product.name);
        if (!settings.includeBread && bread) return;

        /* Panel bazen dörtten az dilim kartı çiziyor; okunmayan dilim
           `undefined` kalmasın diye sıfıra düşürülüyor. */
        const currentTarget = product.recommendations[currentSlotIndex] || 0;
        const nextTarget = product.recommendations[nextSlotIndex] || 0;

        const hasTargets = product.recommendations.some((r) => r > 0);
        if (!hasTargets) return;

        /* RAF SIFIRSA VE HEDEF VARSA ÜRÜN MUTLAKA LİSTEDE.
           Eskiden donuk sıfır olan ürün burada düşüyordu. Raf da
           sıfırsa ürün hiç görünmüyordu, oysa o en kritik durum:
           müşteri isteyecek, rafta yok. Donuktan pişirilemiyorsa da
           bilinmesi gerekiyor. Donuk sıfır ve raf doluysa yapacak bir
           şey yok, o zaman düşsün. */
        const rafBosAcil = currentTarget > 0 && product.currentStock === 0;
        if (product.frozenStock === 0 && !bread && !rafBosAcil) return;
        let amountToCook = 0,
          reason = '',
          alertLevel = 'info',
          sortPriority = 99;
        let rowAdded = false;

        const tryPush = () => {
          if (amountToCook <= 0) return;
          if (bread && !settings.breadAlertDeficit) return;
          finalRecommendations.push({
            ...product,
            currentTarget,
            amountToCook,
            alertLevel,
            reason,
            sortPriority
          });
          rowAdded = true;
        };

        const minutesToNextSlot = (currentSlotEnd - currentHour - 1) * 60 + (60 - currentMinute);
        const isLookaheadActive = lookaheadMinutes > 0 && minutesToNextSlot <= lookaheadMinutes && currentSlotIndex !== 3;

        if (isLookaheadActive && product.currentStock === 0 && nextTarget > 0) {
          amountToCook = Math.min(nextTarget, product.frozenStock);
          alertLevel = 'urgent-prep';
          reason = `Stok sıfır! Sonraki dilim (${getCurrentTimeSlot(currentSlotEnd).name}) için ACİL hazırlık.`;
          sortPriority = 1;
          tryPush();
        } else if (product.currentStock === 0 && currentTarget > 0) {
          amountToCook = Math.min(currentTarget, product.frozenStock);
          alertLevel = 'danger';
          reason = `Stok sıfır! Mevcut dilim hedefi: ${currentTarget}`;
          sortPriority = 1;
          tryPush();
        } else if (isLookaheadActive) {
          const neededForNextSlot = nextTarget - product.currentStock;
          if (neededForNextSlot > 0) {
            amountToCook = Math.min(neededForNextSlot, product.frozenStock);
            alertLevel = 'info';
            reason = `Sonraki dilim (${getCurrentTimeSlot(currentSlotEnd).name}) için hazırlık. (${product.currentStock}/${nextTarget})`;
            sortPriority = 4;
            tryPush();
          }
        } else {
          const deficit = currentTarget - product.currentStock;
          if (deficit > 0) {
            amountToCook = Math.min(deficit, product.frozenStock);
            const urgencyRatio = currentTarget > 0 ? product.currentStock / currentTarget : 1;
            if (urgencyRatio < 0.25) {
              alertLevel = 'danger';
              reason = `Stok kritik! (${product.currentStock}/${currentTarget})`;
              sortPriority = 2;
            } else {
              alertLevel = 'warning';
              reason = `Stok eksik. (${product.currentStock}/${currentTarget})`;
              sortPriority = 3;
            }
            tryPush();
          }
        }

        /* Taze üretim ürünleri bu uyarının dışında: donuk stokları
           zaten olmuyor, "donukta yok" demek yanlış alarm. Eksik
           varsa aşağıdaki genel ekmek uyarısı zaten yakalıyor. */
        if (
          bread &&
          !tazeUretimMi(product.name) &&
          settings.includeBread &&
          settings.breadAlertDeficit &&
          !rowAdded &&
          product.frozenStock === 0 &&
          currentTarget > 0 &&
          product.currentStock < currentTarget
        ) {
          finalRecommendations.push({
            ...product,
            currentTarget,
            amountToCook: 0,
            alertLevel: 'warning',
            reason: `Eldeki miktar dilim hedefinin altında (${product.currentStock} / ${currentTarget}). Donuktan pişirilecek stok görünmüyor.`,
            sortPriority: 3,
            displayKind: 'bread-no-frozen'
          });
          rowAdded = true;
        }

        /* Taze üretimde eksik varsa gerekçe donuk değil, üretim. */
        if (
          bread &&
          tazeUretimMi(product.name) &&
          settings.includeBread &&
          settings.breadAlertDeficit &&
          !rowAdded &&
          currentTarget > 0 &&
          product.currentStock < currentTarget
        ) {
          finalRecommendations.push({
            ...product,
            currentTarget,
            amountToCook: currentTarget - product.currentStock,
            alertLevel: 'warning',
            reason: `Rafta ${product.currentStock}, dilim hedefi ${currentTarget}. ${currentTarget - product.currentStock} adet üretilmeli.`,
            sortPriority: 3,
            displayKind: 'bread-taze'
          });
          rowAdded = true;
        }

        if (
          !rowAdded &&
          bread &&
          settings.includeBread &&
          settings.breadAlertSurplus &&
          currentTarget > 0 &&
          product.currentStock > currentTarget
        ) {
          const surplusAmt = product.currentStock - currentTarget;
          finalRecommendations.push({
            ...product,
            currentTarget,
            amountToCook: surplusAmt,
            alertLevel: 'surplus',
            reason: `Hedef üzerinde fazla: mevcut ${product.currentStock}, hedef ${currentTarget}.`,
            sortPriority: 5,
            displayKind: 'bread-surplus'
          });
          rowAdded = true;
        }

        /* Raf sıfır, hedef var, donuk da sıfır. Pişirilecek bir şey
           yok ama satır listede kalıyor: rafın boş olduğunu bilmek
           gerekiyor. */
        if (!rowAdded && rafBosAcil && product.frozenStock === 0) {
          finalRecommendations.push({
            ...product,
            currentTarget,
            amountToCook: 0,
            alertLevel: 'danger',
            reason: `Raf sıfır, dilim hedefi ${currentTarget}. Donukta da stok görünmüyor.`,
            sortPriority: 2,
            displayKind: 'bread-no-frozen'
          });
        }
      });

      finalRecommendations.sort((a, b) => a.sortPriority - b.sortPriority);
      return finalRecommendations;
    }

    /* ------------------------------------------------------------------
       PİŞİRME YÖNTEMİ (Asistan penceresi > Fırın; arayuz/kapi.js yazar)
       Eski: panelin acil satırları (yukarıdaki hesap, hiç değişmedi).
       Yeni: ortak/firin-motor.js. Bildirim (firin-uyari.js), pişirme paneli
       (firin-pisirme.js) ve jetbarkod.com.tr/asistan/ simülatörü aynı motoru
       kullanır. Parti defteri (jbaFirinDefter) yalnız bildirim modülünde yazılır,
       burada okunur.
       ------------------------------------------------------------------ */
    var M = global.FirinMotor;
    var yontemDegeri = M ? M.temiz({}) : { ad: 'eski' };
    var defterDegeri = null;
    try {
        chrome.storage.local.get(['jbaFirinYontem', 'jbaFirinDefter'], function (r) {
            void chrome.runtime.lastError;
            if (M) yontemDegeri = M.temiz(r && r.jbaFirinYontem);
            defterDegeri = (r && r.jbaFirinDefter) || null;
        });
        chrome.storage.onChanged.addListener(function (d, alan) {
            if (alan !== 'local') return;
            if (d.jbaFirinYontem && M) yontemDegeri = M.temiz(d.jbaFirinYontem.newValue);
            if (d.jbaFirinDefter) defterDegeri = d.jbaFirinDefter.newValue || null;
        });
    } catch (e) { /* yetim bağlam */ }

    function toplam(l, son) {
        var t = 0;
        for (var i = 0; i <= son; i++) t += Number(l && l[i]) || 0;
        return t;
    }

    /* Ürüne gün boyu sayıları ekler: öneri, pişirilen, satılan (panel verisinden) */
    function gunToplamlari(p) {
        return {
            oneriGun: toplam(p.recommendations, 3),
            pisenGun: toplam(p.pisenler, 3),
            satisGun: toplam(p.satislar, 3)
        };
    }

    /* Panel ürünü (pişirme paneli biçimi) → motor girdisi. Ekmek (taze üretim) motora girmez. */
    function motorGirdisi(products) {
        return (products || []).filter(function (p) { return p && p.name && !isBreadProduct(p.name); }).map(function (p) {
            return {
                ad: p.name,
                raf: typeof p.currentStock === 'number' ? p.currentStock : (p.currentStock == null ? null : Number(p.currentStock) || 0),
                donuk: Math.max(0, Number(p.frozenStock) || 0),
                oneri: (p.recommendations || []).slice(0, 4),
                pisen: Array.isArray(p.pisenler) ? p.pisenler.slice(0, 4) : [0, 0, 0, 0],
                satis: Array.isArray(p.satislar) ? p.satislar.slice(0, 4) : [0, 0, 0, 0],
                pisenHam: typeof p.pisenHam === 'number' ? p.pisenHam : null
            };
        });
    }

    var SIRA = { danger: 1, cikis: 2, fazla: 3, ek: 3, oneri: 3, hazirlik: 4, sinir: 5 };

    /*
     * YENİ YÖNTEM: motorun satırları pişirme paneli ve bildirimin beklediği biçimde.
     * eskiCikar: süresi dolan partilerden atığa çıkılacak adet (kartta "N Çıkar · M Pişir").
     */
    function yeniOneriler(products, settings, yontem, simdi, defter) {
        if (!M) return [];
        var ayar = M.temiz(yontem || yontemDegeri);
        var zaman = simdi ? new Date(simdi).getTime() : Date.now();
        var ada = {};
        (products || []).forEach(function (p) { if (p && p.name) ada[p.name] = p; });
        return M.plan(motorGirdisi(products), defter || defterDegeri, ayar, zaman).map(function (s) {
            var p = ada[s.ad] || {};
            return Object.assign({}, p, {
                currentStock: s.raf, frozenStock: s.donuk,
                recommendations: (p.recommendations || []).map(function (r) { return Math.max(0, Number(r) || 0); }),
                currentTarget: s.oneri,
                amountToCook: s.pisir,
                eskiCikar: s.cikar,
                alertLevel: s.seviye,
                reason: s.sebep,
                sortPriority: s.acil ? 1 : (SIRA[s.seviye] || 9),
                // Kritik alarm sesi yalnız raf boşken pişirme gerekiyorsa (arka-plan/firin-ses.js)
                sadeceOneri: s.sadeceOneri,
                displayKind: s.donukYok ? 'bread-no-frozen' : undefined,
                motor: s
            });
        });
    }

    /*
     * DİLİM TABLOSU: satırlar Öneri / Pişirilen / Satılan, sütunlar dört dilim + Toplam.
     * Pişirme paneli, stok görünümü ve sağ üst bildirim aynı tabloyu kullanır; stil
     * her yerin kendi CSS'inde (.jba-dt). Satış verisi yoksa yalnız Öneri satırı.
     */
    var DILIM_KISA = ['08–12', '12–16', '16–20', '20–24'];
    function dilimTablosuHtml(p, suan) {
      var O = p.recommendations || [];
      // Pişirme önerisinde olmayan ürün: Getir'in o günkü önerisi yok, son bilinen öneri tahmin
      var satirlar = [[p.tahmini ? 'Tahmini' : 'Öneri', O]];
      if (Array.isArray(p.pisenler)) satirlar.push(['Pişirilen', p.pisenler]);
      if (Array.isArray(p.satislar)) satirlar.push(['Satılan', p.satislar]);
      var sayi = function (x) { return String(Math.max(0, Number(x) || 0)); };
      var h = '<table class="jba-dt"><thead><tr><th></th>' + DILIM_KISA.map(function (d, i) {
        return '<th' + (i === suan ? ' class="su"' : '') + '>' + d + '</th>';
      }).join('') + '<th class="top">Toplam</th></tr></thead><tbody>';
      satirlar.forEach(function (r) {
        h += '<tr><th>' + r[0] + '</th>' + [0, 1, 2, 3].map(function (i) {
          return '<td' + (i === suan ? ' class="su"' : '') + '>' + sayi(r[1][i]) + '</td>';
        }).join('') + '<td class="top">' + toplam(r[1], 3) + '</td></tr>';
      });
      return h + '</tbody></table>';
    }

    /* Panelin API yanıtından (GET /heating-estimations) ad → dilim başına öneri, pişirilen, satılan */
    function apiDilimleri(ham) {
      var sira = { 8: 0, 12: 1, 16: 2, 20: 3 };
      var ad = {};
      ((ham && ham.data) || []).forEach(function (d) {
        var i = sira[Number(String(d.startDate || '').slice(11, 13))];
        (d.products || []).forEach(function (p) {
          var n = p.fullName && typeof p.fullName === 'object' ? (p.fullName.tr || p.fullName.en) : (p.fullName || p.name);
          n = n && typeof n === 'object' ? (n.tr || n.en) : n;
          if (!n) return;
          var x = ad[n] || (ad[n] = { pisenler: [0, 0, 0, 0], satislar: [0, 0, 0, 0], pisenHam: 0, id: '', dilimVar: [false, false, false, false] });
          if (!x.id && /^[a-f0-9]{24}$/i.test(String(p.productId || ''))) x.id = String(p.productId).toLowerCase();
          // Yeni yöntem: bütün dilimlerin pişeni (04-08 dahil), parti defteri bununla açılır
          x.pisenHam += Math.max(0, Number(p.cookedQuantity) || 0);
          if (i === undefined) return;
          x.dilimVar[i] = true;
          x.pisenler[i] = Math.max(0, Number(p.cookedQuantity) || 0);
          x.satislar[i] = Math.max(0, Number(p.soldQuantity) || 0);
        });
      });
      return ad;
    }

    /* La Lorraine ürünü: donuğu bitince ertesi gün pişirme önerisinden düşüyor,
       yeniden geldiğinde listeye dönmüyor (arka-plan/firin-tedarik.js) */
    function laLorraineMi(ad) {
      return /^\s*la\s+lorraine\b/i.test(ad || '');
    }

    /* Sayfa köprüsüne tedarik listesini sor (sayfa-koprusu.js tedarikListesi) */
    var tedarikNo = 0;
    function tedarikSor(zorla) {
      return new Promise(function (coz) {
        var no = 't' + Date.now() + '-' + (++tedarikNo);
        var bitti = false;
        function dinle(e) {
          if (e.source !== global || e.origin !== global.location.origin) return;
          var d = e.data;
          if (!d || d.type !== 'JB_TEDARIK' || d.no !== no) return;
          bitir(d.sonuc || { ok: false });
        }
        function bitir(v) {
          if (bitti) return;
          bitti = true;
          global.removeEventListener('message', dinle);
          coz(v);
        }
        global.addEventListener('message', dinle);
        setTimeout(function () { bitir({ ok: false, sebep: 'zaman aşımı' }); }, 30000);
        global.postMessage({ type: 'JB_TEDARIK_SOR', no: no, zorla: zorla === true }, global.location.origin);
      });
    }

    /* Pişirme ve satış kayıtları (sayfa-koprusu.js firinSatislari): franchise
       oturumu yokken liste dışı La Lorraine ürününün rafı buradan tahmin edilir */
    var hareketNo = 0;
    function hareketSor(urunler) {
      return new Promise(function (coz) {
        var no = 'h' + Date.now() + '-' + (++hareketNo);
        var bitti = false;
        function dinle(e) {
          if (e.source !== global || e.origin !== global.location.origin) return;
          var d = e.data;
          if (!d || d.type !== 'JB_FIRIN_SATIS' || d.no !== no) return;
          bitir(d.sonuc || { ok: false });
        }
        function bitir(v) {
          if (bitti) return;
          bitti = true;
          global.removeEventListener('message', dinle);
          coz(v);
        }
        global.addEventListener('message', dinle);
        setTimeout(function () { bitir({ ok: false, sebep: 'zaman aşımı' }); }, 30000);
        global.postMessage({ type: 'JB_FIRIN_SATIS_SOR', no: no, urunler: urunler, bas: 0 }, global.location.origin);
      });
    }

    /* Arka plan (firin-tedarik.js) hangi panel sekmesi açıksa ona sorar */
    try {
      chrome.runtime.onMessage.addListener(function (m, gonderen, cevapla) {
        if (m && m.type === 'JBA_FIRIN_HAREKET_SOR') {
          hareketSor(Array.isArray(m.urunler) ? m.urunler.slice(0, 40) : []).then(cevapla);
          return true;
        }
        if (!m || m.type !== 'JBA_TEDARIK_SOR') return false;
        tedarikSor(m.zorla === true).then(cevapla);
        return true;
      });
    } catch (e) { /* yetim bağlam */ }

    /* ------------------------------------------------------------------
       KAYBOLAN ÜRÜN (ortak/firin-hafiza.js): panelin listesinden ya da bu dilimden
       düşen ürün, hesaptan önce listeye geri konur. Raf stoğu arka plandan gelir
       (arka-plan/firin-tedarik.js, JBA_FIRIN_STOK_SOR). Cevap gecikirse son görülen
       sayıyla devam edilir, bildirim beklemez.
       ------------------------------------------------------------------ */
    var H = global.FirinHafiza;
    var HAFIZA_ANAHTARI = 'jbaFirinHafiza';
    var STOK_BEKLE_MS = 5000;
    var HAFIZA_YAZ_MS = 60 * 1000;
    var hafizaYazildi = 0;

    function hafizaOku() {
      return new Promise(function (coz) {
        chrome.storage.local.get(HAFIZA_ANAHTARI, function (r) {
          void chrome.runtime.lastError;
          coz((r && r[HAFIZA_ANAHTARI]) || { u: {} });
        });
      });
    }

    function stokSor(liste) {
      return new Promise(function (coz) {
        var bitti = false;
        function bitir(v) { if (!bitti) { bitti = true; coz(v); } }
        setTimeout(function () { bitir(null); }, STOK_BEKLE_MS);
        try {
          chrome.runtime.sendMessage({
            type: 'JBA_FIRIN_STOK_SOR', acil: liste.some(function (x) { return x.acil; }),
            urunler: liste.map(function (x) { return { id: x.id, z: x.z }; })
          }, function (c) { void chrome.runtime.lastError; bitir(c || null); });
        } catch (e) { bitir(null); }
      });
    }

    /**
     * @param {Array} urunler panel listesi (ürün biçimi, dilimVar ile)
     * @param {boolean} taze liste az önce panelden geldi: hafıza tazelenir
     * @returns {Promise<{urunler: Array, eklenen: Array}>}
     */
    function tamamla(urunler, taze) {
      if (!H) return Promise.resolve({ urunler: urunler, eklenen: [] });
      var hazirla = function (h) { return taze ? H.isle(h, urunler, Date.now()) : h; };
      return hafizaOku().then(function (h) {
        var eksik = H.eksikler(hazirla(h), urunler, Date.now());
        return eksik.length ? stokSor(eksik) : null;
      }).then(function (cevap) {
        // Cevap beklenirken öbür sekme yazmış olabilir: kayıt yeniden okunur, hemen yazılır
        return hafizaOku().then(function (h) {
          var simdi = Date.now();
          var D = defterDegeri && M && defterDegeri.gun === M.gun(simdi) && yontemDegeri.ad === 'yeni' ? defterDegeri : null;
          var s = H.tamamla(hazirla(h), urunler, cevap, simdi, D ? {
            pm: D.pm, ol: function (ad) { var k = D.u && D.u[ad]; return (k && k.ol) || []; }
          } : null);
          if (H.imza(s.hafiza) !== H.imza(h) || (taze && simdi - hafizaYazildi > HAFIZA_YAZ_MS)) {
            hafizaYazildi = simdi;
            var k = {}; k[HAFIZA_ANAHTARI] = s.hafiza;
            chrome.storage.local.set(k, function () { void chrome.runtime.lastError; });
          }
          return { urunler: s.urunler, eklenen: s.eklenen };
        });
      }).catch(function () { return { urunler: urunler, eklenen: [] }; });
    }

    /** Kartın nedenine eklenecek not: ürün panelin önerisinde yok ya da sonraki dilimi tahmini */
    function kayipNotu(p) {
      if (p.onerideYok) return p.not || '';
      if (!p.tahminiDilim || !p.tahminiDilim.length) return '';
      return p.tahminiDilim.map(function (i) { return DILIM_KISA[i]; }).join(', ') + ' önerisi panelde görünmüyor, son bilinen sayı kullanıldı.';
    }

    JBA.firinHesap = {
        tamamla: tamamla,
        kayipNotu: kayipNotu,
        motorGirdisi: motorGirdisi,
        defter: function () { return defterDegeri; },
        defterKoy: function (d) { defterDegeri = d || null; },
        laLorraineMi: laLorraineMi,
        tedarikSor: tedarikSor,
        yeniOneriler: yeniOneriler,
        yontem: function () { return yontemDegeri; },
        gunToplamlari: gunToplamlari,
        dilimTablosuHtml: dilimTablosuHtml,
        apiDilimleri: apiDilimleri,
        oneriler: generateCookingRecommendations,
        dilim: getCurrentTimeSlot,
        ekmekMi: isBreadProduct,
        tazeUretimMi: tazeUretimMi,
        ayarlar: ayarlar,
        AYAR_ANAHTARI: AYAR_ANAHTARI,
        AYAR_VARSAYILAN: AYAR_VARSAYILAN
    };
})(window);
