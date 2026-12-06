/**
 * Jet Barkod. Tarayıcıda kalıcı küçük depo (IndexedDB anahtar-değer)
 * ============================================================================
 *
 * localStorage yalnız yazı saklar ve 5 MB'ı bütün sayfalar paylaşır. Burada
 * iki şey duruyor:
 *   - Asistan klasörünün tutamağı (FileSystemDirectoryHandle): yazıya
 *     çevrilemez, yalnız IndexedDB'de saklanabilir.
 *   - Depodaki ürün listesi (Hızlı Bul etiketleri için): yüzlerce KB.
 *
 * JBKv.al(anahtar) → Promise<değer|undefined>
 * JBKv.koy(anahtar, değer) → Promise
 * JBKv.sil(anahtar) → Promise
 * ============================================================================
 */
(function (global) {
    'use strict';

    if (global.JBKv) return;

    var DB = 'jb-kv';
    var DEPO = 'kv';
    var acilis = null;

    function ac() {
        if (acilis) return acilis;
        acilis = new Promise(function (coz, red) {
            if (!global.indexedDB) { red(new Error('indexeddb-yok')); return; }
            var r = global.indexedDB.open(DB, 1);
            r.onupgradeneeded = function () {
                if (!r.result.objectStoreNames.contains(DEPO)) r.result.createObjectStore(DEPO);
            };
            r.onsuccess = function () { coz(r.result); };
            r.onerror = function () { acilis = null; red(r.error || new Error('indexeddb')); };
        });
        return acilis;
    }

    function islem(kip, fn) {
        return ac().then(function (db) {
            return new Promise(function (coz, red) {
                var t = db.transaction(DEPO, kip);
                var istek = fn(t.objectStore(DEPO));
                t.oncomplete = function () { coz(istek ? istek.result : undefined); };
                t.onerror = function () { red(t.error || new Error('indexeddb')); };
                t.onabort = function () { red(t.error || new Error('indexeddb')); };
            });
        });
    }

    global.JBKv = {
        al: function (k) { return islem('readonly', function (s) { return s.get(k); }).catch(function () { return undefined; }); },
        koy: function (k, v) { return islem('readwrite', function (s) { return s.put(v, k); }); },
        sil: function (k) { return islem('readwrite', function (s) { return s.delete(k); }).catch(function () { /* sessiz */ }); }
    };
})(window);
