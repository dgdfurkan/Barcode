/**
 * Getir market ürün görsel CDN adreslerini metinden çıkarır ve katalogda ürün eşlemesi yapar.
 * arama/index.html ve js/counting.js tarafından paylaşılır.
 */
(function (global) {
    'use strict';

    /** Yeni market görselleri: …/market/product/{uuid}.jpg */
    var RE_CDN_IMAGE =
        /https?:\/\/cdn-image\.getir\.com\/market\/product\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpe?g|png|gif|webp)/gi;

    /** Eski görseller: cdn.getir.com/product/{id}_tr_{ts}.jpeg */
    var RE_CDN_LEGACY = /https?:\/\/cdn\.getir\.com\/product\/[^\s,?#"']+\.(?:jpe?g|png|gif|webp)/gi;

    /** Placeholder: cdn.getir.com/misc/product_placeholder_….jpeg */
    var RE_CDN_MISC = /https?:\/\/cdn\.getir\.com\/misc\/[^\s,?#"']+\.(?:jpe?g|png|gif|webp)/gi;

    /** Franchise ERP yüklemeleri: vsrm-cdn.erp.getirapi.com/docs/… */
    var RE_ERP_DOCS =
        /https?:\/\/vsrm-cdn\.erp\.getirapi\.com\/docs\/[^\s,?#"']+\.(?:jpe?g|png|gif|webp)/gi;

    /** BİRLEŞTİRİLMİŞ regex — metni TEK SEFERDE soldan sağa tarayıp sıra korur.
     *  Eski yaklaşımda her pattern tüm metni baştan tarıyordu → URL'ler pattern gruplarına göre sıralanıyordu (sıra bozuk). */
    var RE_GETIR_ALL = new RegExp(
        '(?:' +
            'https?:\\/\\/cdn-image\\.getir\\.com\\/market\\/product\\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(?:jpe?g|png|gif|webp)' +
            '|https?:\\/\\/cdn\\.getir\\.com\\/product\\/[^\\s,?#"\']+?\\.(?:jpe?g|png|gif|webp)' +
            '|https?:\\/\\/cdn\\.getir\\.com\\/misc\\/[^\\s,?#"\']+?\\.(?:jpe?g|png|gif|webp)' +
            '|https?:\\/\\/vsrm-cdn\\.erp\\.getirapi\\.com\\/docs\\/[^\\s,?#"\']+?\\.(?:jpe?g|png|gif|webp)' +
        ')',
        'gi'
    );

    function normalizeGetirImageFileKey(filename) {
        if (!filename) return '';
        var base = filename.split('?')[0].split('#')[0];
        base = base.replace(/\.(jpe?g|png|gif|webp)$/i, '');
        base = base.replace(/_[a-z]{2}_\d+$/i, '');
        return base.toLowerCase();
    }

    /** ERP dosya adı veya URL içindeki ürün UUID’si (market görseli ile köprü). */
    function extractEmbeddedProductUuid(s) {
        if (!s) return null;
        var m = String(s).match(
            /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
        );
        return m ? m[0].toLowerCase() : null;
    }

    /**
     * Virgül, boşluk veya satır sonlarıyla ayrılmış metinden Getir ürün görsel URL'lerini SIRAYLA döner.
     * KRİTİK: Tüm pattern'leri TEK regex ile soldan sağa tarar — yapıştırma sırası birebir korunur.
     * @param {string} text
     * @returns {string[]}
     */
    function extractGetirCdnProductImageUrlsFromText(text) {
        if (!text || typeof text !== 'string') return [];
        var seen = new Set();
        var out = [];
        RE_GETIR_ALL.lastIndex = 0;
        var m;
        while ((m = RE_GETIR_ALL.exec(text)) !== null) {
            var u = m[0];
            var key = u.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                out.push(u);
            }
        }
        return out;
    }

    /**
     * @param {Array<{ image?: string, barcodes?: Array<{ code?: string }> }>} products
     * @param {string} imageUrl
     * @returns {object|null}
     */
    /**
     * Toplu yapıştırma için O(1) görsel → ürün indeksi (tek seferlik kurulur).
     * @param {Array} products
     * @returns {{ byFullUrl: Map, byFileKey: Map, byUuid: Map }}
     */
    /*
     * Görselin sahibi. Getir eski görsellerin dosya adına ürünün kimliğini
     * yazıyor (cdn.getir.com/product/nar_<kimlik>.png). Aynı görsel başka bir
     * boyuta da verilince (Nar Paket 900 g ile Nar 750 g) yalnız görselle
     * yapılan aramada dosya adındaki kimliğin ürünü seçilir; eskiden katalogda
     * önce duran kazanıyordu ve 750 g geliyordu.
     */
    function gorselinSahibiMi(product, dosya) {
        if (!product || product.id == null || !dosya) return false;
        var ids = String(dosya).toLowerCase().match(/[a-f0-9]{24}/g);
        return !!ids && ids.indexOf(String(product.id).toLowerCase()) !== -1;
    }

    function buildGetirImageProductIndex(products) {
        var byFullUrl = new Map();
        var byFileKey = new Map();
        var byUuid = new Map();
        if (!products || !products.length) return { byFullUrl: byFullUrl, byFileKey: byFileKey, byUuid: byUuid };
        for (var i = 0; i < products.length; i++) {
            var product = products[i];
            if (!product || !product.image) continue;
            var pi = String(product.image).toLowerCase().trim();
            var pf = pi.split('/').pop().split('?')[0];
            var sahip = gorselinSahibiMi(product, pf);
            if (!byFullUrl.has(pi) || sahip) byFullUrl.set(pi, product);
            if (!pf) continue;
            var fk = normalizeGetirImageFileKey(pf);
            if (fk && (!byFileKey.has(fk) || sahip)) byFileKey.set(fk, product);
            var uuid = extractEmbeddedProductUuid(pf + ' ' + pi);
            if (uuid && !byUuid.has(uuid)) byUuid.set(uuid, product);
        }
        return { byFullUrl: byFullUrl, byFileKey: byFileKey, byUuid: byUuid };
    }

    function findProductByGetirImageUrlFromIndex(index, imageUrl) {
        if (!index || !imageUrl || typeof imageUrl !== 'string') return null;
        var searchLower = imageUrl.toLowerCase().trim();
        var direct = index.byFullUrl.get(searchLower);
        if (direct) return direct;
        var searchFile = searchLower.split('/').pop().split('?')[0];
        var searchKey = normalizeGetirImageFileKey(searchFile);
        if (searchKey) {
            var byKey = index.byFileKey.get(searchKey);
            if (byKey) return byKey;
        }
        var searchUuid = extractEmbeddedProductUuid(searchFile + ' ' + imageUrl);
        if (searchUuid) {
            var byUuidHit = index.byUuid.get(searchUuid);
            if (byUuidHit) return byUuidHit;
        }
        return null;
    }

    var _imageIndexCache = new WeakMap();
    var _nameIndexCache = new WeakMap();

    function getOrBuildGetirImageProductIndex(products) {
        if (!products || !products.length) {
            return buildGetirImageProductIndex(products);
        }
        var cached = _imageIndexCache.get(products);
        if (cached) return cached;
        cached = buildGetirImageProductIndex(products);
        _imageIndexCache.set(products, cached);
        return cached;
    }

    function buildProductNameLookupIndex(products) {
        var exact = new Map();
        var exactClean = new Map();
        if (!products || !products.length) {
            return { exact: exact, exactClean: exactClean, products: products || [] };
        }
        for (var i = 0; i < products.length; i++) {
            var p = products[i];
            if (!p || !p.name) continue;
            var n = normalizeNameForMatch(p.name);
            var nc = stripParens(n);
            if (n && !exact.has(n)) exact.set(n, p);
            if (nc && !exactClean.has(nc)) exactClean.set(nc, p);
        }
        return { exact: exact, exactClean: exactClean, products: products };
    }

    function getOrBuildProductNameLookupIndex(products) {
        if (!products || !products.length) {
            return buildProductNameLookupIndex(products);
        }
        var cached = _nameIndexCache.get(products);
        if (cached) return cached;
        cached = buildProductNameLookupIndex(products);
        _nameIndexCache.set(products, cached);
        return cached;
    }

    function findProductByNameFromLookupIndex(nameIndex, name) {
        if (!nameIndex || !name) return null;
        var normalizedName = normalizeNameForMatch(name);
        var normalizedNameClean = stripParens(normalizedName);
        if (!normalizedName) return null;

        var hit =
            nameIndex.exact.get(normalizedName) ||
            nameIndex.exactClean.get(normalizedName) ||
            nameIndex.exact.get(normalizedNameClean) ||
            nameIndex.exactClean.get(normalizedNameClean);
        if (hit) return hit;

        if (normalizedNameClean.length <= 3) return null;
        var generic = ['ekmek', 'süt', 'su', 'peynir', 'yumurta'];
        if (generic.indexOf(normalizedNameClean) !== -1) return null;

        var products = nameIndex.products || [];
        return (
            products.find(function (p) {
                if (!p || !p.name) return false;
                var pName = normalizeNameForMatch(p.name);
                var pNameClean = stripParens(pName);
                return (
                    pName.indexOf(normalizedNameClean) !== -1 ||
                    normalizedNameClean.indexOf(pNameClean) !== -1 ||
                    pNameClean.indexOf(normalizedNameClean) !== -1 ||
                    normalizedNameClean.indexOf(pName) !== -1
                );
            }) || null
        );
    }

    function findProductByGetirImageUrl(products, imageUrl) {
        if (!products || !imageUrl || typeof imageUrl !== 'string') return null;
        return findProductByGetirImageUrlFromIndex(getOrBuildGetirImageProductIndex(products), imageUrl);
    }

    function cleanUiNoiseFromProductName(text) {
        if (!text || typeof text !== 'string') return '';
        var s = text.replace(/\u200B/g, '').replace(/\s*\u{1F4CB}\s*/gu, ' ').trim();
        s = s.replace(/[\uFE0F\u200D]/g, '');
        s = s.replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, '').trim();
        return s.replace(/\s+/g, ' ').trim();
    }

    function isGetirStyleProductHtml(s) {
        if (!s || typeof s !== 'string') return false;
        var lower = s.toLowerCase();
        if (!/<tr\b/i.test(s)) return false;
        var getirRow = /ant-table-row|getir-copy-btn|getir-copy-all/i.test(s);
        var getirImg = /<img[^>]+src=["'][^"']*getir\.com/i.test(s);
        var fullTableMarkers =
            lower.indexOf('ürün adı') !== -1 &&
            lower.indexOf('adet') !== -1 &&
            (lower.indexOf('önizleme') !== -1 || getirImg);
        return getirRow || getirImg || fullTableMarkers;
    }

    /** "5", "x5", "×5", "5 adet" -> 5; ondalık ya da metinse null */
    function adetOku(metin) {
        var t = String(metin == null ? '' : metin)
            .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '')
            .replace(/\s+/g, ' ').trim();
        var m = /^(?:[x×]\s*)?(\d{1,4})(?:\s*(?:adet|ad\.?|x))?$/i.exec(t);
        if (!m) return null;
        var n = parseInt(m[1], 10);
        return n > 0 ? n : null;
    }

    function kgUrunuMu(ad) {
        return /\(\s*kg\s*\)/i.test(String(ad || ''));
    }

    /** Başlıkta "Adet" yazan sütunun sırası; yoksa -1 */
    function adetSutunu(doc) {
        var satirlar = doc.querySelectorAll('tr');
        for (var i = 0; i < satirlar.length; i++) {
            var th = satirlar[i].querySelectorAll('th');
            if (!th.length) continue;
            for (var j = 0; j < th.length; j++) {
                if (/^adet\b/i.test((th[j].textContent || '').trim())) return j;
            }
        }
        return -1;
    }

    /*
     * Kişi satırı ürün sayılmaz. Depo panelinin sipariş penceresinde toplayıcı ve
     * kurye bilgisi de bir tablo satırında duruyor (ilk hücrede fotoğraf, ikincide
     * ad). Pencere bütün kopyalanınca bu satır ürün diye okunuyor, Ürün Arama da
     * kişinin adını ve cdn.getir.com/person/... fotoğrafını ürün diye arıyordu.
     */
    var RE_KISI_GORSELI = /\/(?:person|persons|courier|couriers|picker|pickers|avatar|avatars)\//i;

    function urunGorseliMi(img) {
        if (!img) return false;
        var src = typeof img === 'string' ? img : ((img.getAttribute && img.getAttribute('src')) || img.src || '');
        if (RE_KISI_GORSELI.test(String(src))) return false;
        if (typeof img !== 'string' && img.closest && img.closest('.ant-avatar')) return false;
        return true;
    }

    function kisiSatiriMi(tr) {
        if (!tr || !tr.closest) return false;
        return !!(tr.closest('.ant-descriptions') || (tr.classList && tr.classList.contains('ant-descriptions-row')));
    }

    /**
     * Getir HTML'den satır sırasıyla { name, imageUrl, adet } listesi.
     * Adet yalnız başlığında "Adet" sütunu olan tablodan okunur. Bu başlık Asistan'ın
     * "Tümünü Kopyala" çıktısında var; tek satır kopyasında yok, orada adet gelmez. Aynı ürün (ad + görsel) birden çok satırda
     * geçiyorsa tek satırda toplanır ve adetleri toplanır (Ekmek 2 + Ekmek 1 = 3).
     * kg ürünlerinde adet okunmaz.
     * @param {string} html
     * @returns {Array<{ name: string, imageUrl: string|null, adet: number|null }>}
     */
    function extractGetirRowsFromHtml(html) {
        if (!html || typeof html !== 'string') return [];
        try {
            var doc = new DOMParser().parseFromString(html, 'text/html');
            // Asistan'ın satıra eklediği kopyala düğmesi hücre metnine karışmasın ("2📋")
            doc.querySelectorAll('button, .jba-satir-kopyala, .jba-tum-kap').forEach(function (e) { e.remove(); });
            var adetIdx = adetSutunu(doc);
            var out = [];
            var gorulen = new Map();
            Array.from(doc.querySelectorAll('tr')).forEach(function (tr) {
                if (tr.closest('thead')) return;
                if (kisiSatiriMi(tr)) return;
                var cells = tr.querySelectorAll('td');
                if (cells.length < 2) return;
                var img = cells[0].querySelector('img');
                if (!img || !urunGorseliMi(img)) return;
                var name = cleanUiNoiseFromProductName((cells[1].textContent || '').trim());
                if (!name || name.replace(/\s/g, '').length < 2) return;
                if (/^[\d\s]+$/u.test(name)) return;
                if (/^[\p{Extended_Pictographic}\s]+$/u.test(name)) return;
                var imageUrl = img.src && String(img.src).trim();
                if (imageUrl && !/^https?:\/\//i.test(imageUrl)) imageUrl = null;

                var adet = null;
                if (!kgUrunuMu(name)) {
                    if (adetIdx >= 2 && cells[adetIdx]) adet = adetOku(cells[adetIdx].textContent);
                }

                var key = (name.toLowerCase() + '|' + (imageUrl || '')).toLowerCase();
                var onceki = gorulen.get(key);
                if (onceki) {
                    if (adet !== null) onceki.adet = (onceki.adet || 0) + adet;
                    return;
                }
                var satir = { name: name, imageUrl: imageUrl || null, adet: adet };
                gorulen.set(key, satir);
                out.push(satir);
            });
            return out;
        } catch (e) {
            return [];
        }
    }

    function normalizeNameForMatch(name) {
        return cleanUiNoiseFromProductName(name).toLowerCase().trim();
    }

    function stripParens(name) {
        return String(name || '')
            .replace(/\s*\([^)]*\)\s*/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function findProductByNameForGetirPaste(products, name, nameIndex) {
        if (!products || !name) return null;
        var idx = nameIndex || getOrBuildProductNameLookupIndex(products);
        return findProductByNameFromLookupIndex(idx, name);
    }

    function resolveProductsFromGetirHtmlDetailed(html, products) {
        var rows = extractGetirRowsFromHtml(html);
        if (!rows.length || !products || !products.length) {
            return { products: [], rows: rows || [], unmatched: [], adetler: {}, satirlar: [] };
        }

        var resolved = [];
        var unmatched = [];
        var seenIds = new Set();
        // Ürün kimliği başına toplam istenen adet (farklı ad / görselle gelen aynı ürün de toplanır)
        var adetler = {};
        // Satır sırasıyla eşleşme ayrıntısı (Ürün Arama katalog dışı satırı yerinde gösteriyor)
        var satirlar = [];

        /* Görsel + ad birlikte (js/getir-urun-eslestir.js). Görsel tek başına
           karar verince aynı fotoğrafı paylaşan boyutlar karışıyordu (5 L ↔
           1,5 L). Bulanık ad araması da yok: yanlış ürün vermektense satır
           bulunamadı sayılıyor, Ürün Arama onu raf etiketinden arıyor. */
        var E = global.JBUrunEslestir;
        var eslestirDizin = E ? E.dizin(products) : null;
        var imageIndex = E ? null : getOrBuildGetirImageProductIndex(products);
        var nameIndex = E ? null : getOrBuildProductNameLookupIndex(products);

        rows.forEach(function (row) {
            var product = null;
            var kesin = true;
            if (E) {
                var r = E.eslestir({ ad: row.name, gorsel: row.imageUrl }, eslestirDizin);
                product = r.urun;
                kesin = r.kesin;
            } else {
                if (row.imageUrl) {
                    product = findProductByGetirImageUrlFromIndex(imageIndex, row.imageUrl);
                }
                if (!product && row.name) {
                    product = findProductByNameFromLookupIndex(nameIndex, row.name);
                }
            }
            satirlar.push({ row: row, product: product && product.id ? product : null, kesin: kesin });
            // Katalogda karşılığı olmayan satır: sayım sayfası bunu kullanıcıya gösteriyor
            if (!product || !product.id) {
                unmatched.push(row);
                return;
            }
            if (row.adet !== null && row.adet !== undefined && !kgUrunuMu(product.name)) {
                adetler[product.id] = (adetler[product.id] || 0) + row.adet;
            }
            if (seenIds.has(product.id)) return;
            seenIds.add(product.id);
            resolved.push(product);
        });

        return { products: resolved, rows: rows, unmatched: unmatched, adetler: adetler, satirlar: satirlar };
    }

    /**
     * Getir HTML → katalog ürünleri (satır sırası korunur, görsel + isim fallback).
     * @param {string} html
     * @param {Array} products
     * @returns {object[]}
     */
    function resolveProductsFromGetirHtml(html, products) {
        return resolveProductsFromGetirHtmlDetailed(html, products).products;
    }

    /**
     * Panodan Getir eklenti çıktısını okur (HTML öncelikli — URL'ler kaybolmaz).
     * @returns {Promise<string>}
     */
    async function readClipboardTextForImport() {
        try {
            if (navigator.clipboard && typeof navigator.clipboard.read === 'function') {
                var items = await navigator.clipboard.read();
                for (var hi = 0; hi < items.length; hi++) {
                    var item = items[hi];
                    var types = item.types || [];
                    if (types.indexOf('text/html') === -1) continue;
                    var html = await (await item.getType('text/html')).text();
                    if (html && typeof html === 'string' && html.trim()) {
                        return html.trim();
                    }
                }
                for (var pi = 0; pi < items.length; pi++) {
                    var item2 = items[pi];
                    var types2 = item2.types || [];
                    if (types2.indexOf('text/plain') === -1) continue;
                    var plain = await (await item2.getType('text/plain')).text();
                    if (plain && typeof plain === 'string' && plain.trim()) {
                        return plain.trim();
                    }
                }
            }
        } catch (e) {
            /* izin yok veya read() desteklenmiyor */
        }
        try {
            if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
                var t = await navigator.clipboard.readText();
                if (t && typeof t === 'string' && t.trim()) return t.trim();
            }
        } catch (e2) {
            /* izin reddedildi */
        }
        return '';
    }

    global.GetirCdnPaste = {
        extractGetirCdnProductImageUrlsFromText: extractGetirCdnProductImageUrlsFromText,
        buildGetirImageProductIndex: buildGetirImageProductIndex,
        getOrBuildGetirImageProductIndex: getOrBuildGetirImageProductIndex,
        getOrBuildProductNameLookupIndex: getOrBuildProductNameLookupIndex,
        findProductByGetirImageUrlFromIndex: findProductByGetirImageUrlFromIndex,
        findProductByGetirImageUrl: findProductByGetirImageUrl,
        readClipboardTextForImport: readClipboardTextForImport,
        cleanUiNoiseFromProductName: cleanUiNoiseFromProductName,
        isGetirStyleProductHtml: isGetirStyleProductHtml,
        extractGetirRowsFromHtml: extractGetirRowsFromHtml,
        urunGorseliMi: urunGorseliMi,
        kisiSatiriMi: kisiSatiriMi,
        findProductByNameForGetirPaste: findProductByNameForGetirPaste,
        resolveProductsFromGetirHtml: resolveProductsFromGetirHtml,
        resolveProductsFromGetirHtmlDetailed: resolveProductsFromGetirHtmlDetailed,
    };
})(typeof window !== 'undefined' ? window : globalThis);
