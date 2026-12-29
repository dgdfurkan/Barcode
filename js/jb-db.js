/**
 * Jet Barkod — veritabanı istemcisi
 * ============================================================================
 *
 * PostgREST ile konuşan, bağımlılığı olmayan küçük bir istemci.
 *
 * ---------------------------------------------------------------------------
 * NEDEN YAZILDI
 * ---------------------------------------------------------------------------
 * Önceden bu işi `@supabase/supabase-js` yapıyordu ve kütüphane her sayfada
 * `https://unpkg.com` üzerinden yükleniyordu. Supabase SERVİSİ çoktan
 * terk edilmişti; kütüphane yalnızca bir PostgREST sorgu kurucusu olarak
 * duruyordu. Ama bedeli ağırdı: unpkg engellenirse (kurumsal proxy, gizlilik
 * eklentisi, CDN kesintisi) `createClient` hiç oluşmuyor, uygulama giriş
 * yapıp sonra sessizce ölüyordu — hiçbir tablo okunamıyor, ekranda da hata
 * görünmüyordu. Bir kullanıcının iş bilgisayarında tam olarak bu yaşandı.
 *
 * Artık dış bağımlılık yok. Aynı arayüz, kendi alan adımızdan.
 *
 * ---------------------------------------------------------------------------
 * KAPSAM — bilinçli olarak dar
 * ---------------------------------------------------------------------------
 * Uygulamanın gerçekten kullandığı yüzey:
 *   from().select().insert().update().upsert().delete()
 *   .eq() .neq() .in() .gt() .not() .order() .limit()
 *   .single() .maybeSingle()
 *   rpc()
 *   channel()/removeChannel()  → yoklama tabanlı (gerçek zamanlı soket yok)
 *   storage.from().upload()/getPublicUrl()
 *
 * Daha fazlası kasten yok. İhtiyaç doğarsa buraya eklenir.
 *
 * ---------------------------------------------------------------------------
 * SÖZLEŞME
 * ---------------------------------------------------------------------------
 * Her sorgu `await` edilebilir ve `{ data, error, status }` döner.
 * `error`, PostgREST'in gövdesi olduğu gibi geçer: { code, message, details,
 * hint }. Çağrı yerlerindeki `error.code === 'PGRST116'` ve '42703'
 * kontrolleri bu yüzden aynen çalışmaya devam eder.
 * ============================================================================
 */
(function () {
    'use strict';

    var TEKIL_ACCEPT = 'application/vnd.pgrst.object+json';

    /** Oturum token'ı — PostgREST bunu doğrulayıp JWT'deki role'e geçer. */
    function yetkiBasliklari(temel) {
        var h = new Headers(temel || {});
        var t = window.jetbarkodAuth && window.jetbarkodAuth.get && window.jetbarkodAuth.get();
        if (t) h.set('Authorization', 'Bearer ' + t);
        // Token yoksa istek web_anon olarak gider ve neredeyse hiçbir tabloya
        // erişemez — bu bilinçlidir.
        return h;
    }

    /**
     * Tekil süzgeç değeri.
     *
     * TIRNAK YOK — bilinçli. PostgREST işleçten sonraki İLK noktadan sonrasını
     * değer sayar, dolayısıyla nokta/boşluk/tırnak içeren değerler olduğu gibi
     * gönderilebilir; URL kodlaması zaten serileştirmede yapılıyor.
     * (İlk sürümde nokta içeren her şey tırnaklanıyordu; bu, zaman damgası ve
     * ondalık karşılaştırmalarını supabase-js'in yolladığından farklı bir
     * biçime sokuyordu. Sunucunun yıllardır aldığı biçime sadık kalınıyor.)
     */
    function deger(v) {
        if (v === null || v === undefined) return 'null';
        return String(v);
    }

    /**
     * Liste değeri: `in.(a,b,c)`.
     * Burada tırnak GEREKLİ — virgül ve parantez listeyi böler.
     * supabase-js ile birebir aynı kural.
     */
    function listeDegeri(dizi) {
        var ic = (dizi || [])
            .map(function (v) {
                if (v === null || v === undefined) return 'null';
                var s = String(v);
                return /[,()"]/.test(s) ? '"' + s.replace(/"/g, '\\"') + '"' : s;
            })
            .join(',');
        return '(' + ic + ')';
    }

    function hataYap(kod, mesaj) {
        return { code: kod, message: mesaj, details: null, hint: null };
    }

    // ==================================================================
    // Sorgu kurucusu
    // ==================================================================

    function Sorgu(kok, tablo) {
        this._kok = kok;
        this._tablo = tablo;
        this._yontem = 'GET';
        this._govde = null;
        this._parametreler = [];   // [ad, deger] çiftleri — sıra korunur
        this._prefer = [];
        this._tekil = 0;           // 0 yok · 1 single · 2 maybeSingle
        this._sozVerilen = null;
    }

    Sorgu.prototype._ekle = function (ad, ham) {
        this._parametreler.push([ad, ham]);
        return this;
    };

    // --- Eylemler ---------------------------------------------------

    Sorgu.prototype.select = function (kolonlar) {
        if (this._yontem === 'GET') {
            this._ekle('select', kolonlar || '*');
        } else {
            // insert/update/upsert/delete sonrası .select(): kaydı geri iste
            this._prefer.push('return=representation');
            if (kolonlar) this._ekle('select', kolonlar);
        }
        return this;
    };

    Sorgu.prototype.insert = function (satirlar) {
        this._yontem = 'POST';
        this._govde = satirlar;
        return this;
    };

    Sorgu.prototype.upsert = function (satirlar, secenekler) {
        this._yontem = 'POST';
        this._govde = satirlar;
        this._prefer.push('resolution=merge-duplicates');
        var oc = secenekler && secenekler.onConflict;
        if (oc) this._ekle('on_conflict', oc);
        return this;
    };

    Sorgu.prototype.update = function (nesne) {
        this._yontem = 'PATCH';
        this._govde = nesne;
        return this;
    };

    Sorgu.prototype.delete = function () {
        this._yontem = 'DELETE';
        return this;
    };

    // --- Süzgeçler --------------------------------------------------

    Sorgu.prototype.eq = function (k, v) { return this._ekle(k, 'eq.' + deger(v)); };
    Sorgu.prototype.neq = function (k, v) { return this._ekle(k, 'neq.' + deger(v)); };
    Sorgu.prototype.gt = function (k, v) { return this._ekle(k, 'gt.' + deger(v)); };
    Sorgu.prototype.gte = function (k, v) { return this._ekle(k, 'gte.' + deger(v)); };
    Sorgu.prototype.lt = function (k, v) { return this._ekle(k, 'lt.' + deger(v)); };
    Sorgu.prototype.lte = function (k, v) { return this._ekle(k, 'lte.' + deger(v)); };
    Sorgu.prototype.like = function (k, v) { return this._ekle(k, 'like.' + deger(v)); };
    Sorgu.prototype.ilike = function (k, v) { return this._ekle(k, 'ilike.' + deger(v)); };
    Sorgu.prototype.is = function (k, v) { return this._ekle(k, 'is.' + deger(v)); };
    Sorgu.prototype.in = function (k, dizi) { return this._ekle(k, 'in.' + listeDegeri(dizi)); };
    Sorgu.prototype.not = function (k, islec, v) { return this._ekle(k, 'not.' + islec + '.' + deger(v)); };

    // --- Biçimlendiriciler ------------------------------------------

    Sorgu.prototype.order = function (kolon, secenekler) {
        var artan = !secenekler || secenekler.ascending !== false;
        var ek = '';
        if (secenekler && secenekler.nullsFirst === true) ek = '.nullsfirst';
        else if (secenekler && secenekler.nullsFirst === false) ek = '.nullslast';
        return this._ekle('order', kolon + '.' + (artan ? 'asc' : 'desc') + ek);
    };

    Sorgu.prototype.limit = function (n) { return this._ekle('limit', String(n)); };

    Sorgu.prototype.range = function (bas, son) {
        this._ekle('offset', String(bas));
        return this._ekle('limit', String(son - bas + 1));
    };

    Sorgu.prototype.single = function () { this._tekil = 1; return this; };
    Sorgu.prototype.maybeSingle = function () { this._tekil = 2; return this; };

    // --- Çalıştırma -------------------------------------------------

    Sorgu.prototype._url = function () {
        var qs = this._parametreler
            .map(function (p) { return encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1]); })
            .join('&');
        return this._kok + '/rest/v1/' + encodeURIComponent(this._tablo) + (qs ? '?' + qs : '');
    };

    Sorgu.prototype._calistir = function () {
        if (this._sozVerilen) return this._sozVerilen;
        var self = this;

        this._sozVerilen = (async function () {
            var basliklar = yetkiBasliklari({ Accept: self._tekil ? TEKIL_ACCEPT : 'application/json' });
            var init = { method: self._yontem, headers: basliklar };

            if (self._govde !== null && self._govde !== undefined) {
                basliklar.set('Content-Type', 'application/json');
                init.body = JSON.stringify(self._govde);
            }
            if (self._prefer.length) basliklar.set('Prefer', self._prefer.join(','));

            var yanit;
            try {
                yanit = await fetch(self._url(), init);
            } catch (e) {
                // Ağ hatası: PostgREST'ten gövde gelmedi
                return { data: null, error: hataYap('NETWORK', e && e.message ? e.message : 'Ağ hatası'), status: 0 };
            }

            var metin = await yanit.text();
            var govde = null;
            if (metin) {
                try { govde = JSON.parse(metin); } catch (e) { govde = null; }
            }

            if (!yanit.ok) {
                var hata = govde && typeof govde === 'object' && !Array.isArray(govde)
                    ? govde
                    : hataYap(String(yanit.status), metin || yanit.statusText);

                // maybeSingle: "satır yok" bir hata değil, sonucun kendisidir.
                if (self._tekil === 2 && hata.code === 'PGRST116') {
                    return { data: null, error: null, status: yanit.status };
                }
                return { data: null, error: hata, status: yanit.status };
            }

            // 204 / boş gövde: yazma işlemi temsil istemediyse normal
            if (govde === null) return { data: null, error: null, status: yanit.status };
            return { data: govde, error: null, status: yanit.status };
        })();

        return this._sozVerilen;
    };

    // Await edilebilir yap
    Sorgu.prototype.then = function (coz, reddet) { return this._calistir().then(coz, reddet); };
    Sorgu.prototype.catch = function (f) { return this._calistir().catch(f); };
    Sorgu.prototype.finally = function (f) { return this._calistir().finally(f); };

    // ==================================================================
    // Yoklama tabanlı kanallar
    // ------------------------------------------------------------------
    // Gerçek zamanlı soket yok; VPS'te böyle bir uç bulunmuyor. Bunun yerine
    // ilgili tablo periyodik olarak okunup anlık görüntü karşılaştırılıyor.
    // (Bu davranış eski shim'den olduğu gibi taşındı.)
    // ==================================================================

    var yayinUcuVar = true;

    /** Kanal yoklamasında tablo başına çekilecek kolonlar. */
    /* counting_data (yüzlerce KB) burada YOK: yalnız isteyen kanal alır
       (`.on(..., { ekKolon: 'counting_data' })`, Sayım). Sohbet ve bildirim
       kanalları onu her sayfada, açılışta ve dakikada bir boşuna indiriyordu. */
    var YOKLAMA_KOLONLARI = {
        users: 'id,username,premium_features,chat_messages,last_chat_update,trial_end,is_active,is_admin',
    };

    function suzgecCoz(f) {
        if (!f || typeof f !== 'string') return null;
        var m = f.match(/^(\w+)=eq\.(.+)$/);
        return m ? { kolon: m[1], deger: m[2] } : null;
    }

    /*
     * Yoklamayı hafifletmek için iki yol var. Eskiden her 4 saniyede süzgeçteki
     * bütün satırlar çekiliyordu: sayım sayfasında kullanıcının tüm sayım
     * satırları (geçmişleriyle) ve tüm sayım meta verisi. Telefonda pil, veri
     * ve işlemci bunu taşımıyordu.
     *
     * ARTIMLI: yalnız damgası son görülenden yeni satırlar çekilir ve her biri
     *   ayrı olay olarak verilir. Damga istemci saatinden yazıldığı için iki
     *   dakikalık örtüşmeyle sorulur; aynı satır aynı damgayla iki kez verilmez.
     * DAMGALI: önce tek kolonluk damga sorulur, değiştiyse satırın geri kalanı
     *   çekilir. Damga tetikleyicisi bir sebeple çalışmıyorsa diye dakikada bir
     *   yine tam okuma yapılır.
     * Kolon okunamazsa (yetki, eski şema) eski tam yoklamaya dönülür.
     */
    var ARTIMLI = { counting_items: 'last_updated' };
    var DAMGALI = { users: 'updated_at' };
    var ORTUSME_MS = 120000;
    var ARTIMLI_SAYFA = 500;
    var DAMGALI_TAM_OKUMA_MS = 60000;

    function zaman(v) {
        var t = v ? new Date(v).getTime() : 0;
        return isNaN(t) ? 0 : t;
    }

    function Kanal(ad, istemci, kok) {
        this.name = ad;
        this._istemci = istemci;
        this._kok = kok;
        this._pg = [];
        this._bc = [];
        this._timer = null;
        this._sonGoruntu = null;
    }

    Kanal.prototype.on = function (tur, suzgec, geri) {
        if (tur === 'postgres_changes') this._pg.push({ suzgec: suzgec, geri: geri });
        else if (tur === 'broadcast') this._bc.push({ suzgec: suzgec, geri: geri });
        return this;
    };

    Kanal.prototype.send = async function (yuk) {
        if (yuk && yuk.event === 'refresh-page' && yuk.payload && yuk.payload.username) {
            await fetch(this._kok + '/api/broadcast/refresh', {
                method: 'POST',
                headers: yetkiBasliklari({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({ username: yuk.payload.username }),
            });
        }
        return { status: 'ok' };
    };

    Kanal.prototype.subscribe = function (durumGeri) {
        var self = this;
        setTimeout(function () { if (durumGeri) durumGeri('SUBSCRIBED'); }, 0);
        if (!this._timer) {
            // Sekme arkadayken yoklama yok; öne gelince hemen bir tur.
            // Yavaş ağda turlar üst üste binmesin diye biri bitmeden diğeri başlamaz.
            var tur = function () {
                if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
                // Tur sürerken gelen haber atılmaz: bitince bir tur daha. Atılınca
                // peş peşe girilen sayımların sonuncusu 20 saniye geç geliyordu.
                if (self._mesgul) { self._yine = true; return; }
                self._mesgul = true;
                self._yine = false;
                self._yokla().catch(function () {}).then(function () {
                    self._mesgul = false;
                    if (self._yine && self._timer) tur();
                });
            };
            this._tur = tur;
            // Canlı kanal açıksa yoklama yalnız güvenlik ağı: 20 sn'de bir.
            // Haber gelince tur hemen atılır.
            var sonTur = 0;
            var seyrek = function () {
                var canli = self._istemci.canli;
                if (canli && canli.saglikliMi() && Date.now() - sonTur < 20000) return;
                sonTur = Date.now();
                tur();
            };
            this._timer = setInterval(seyrek, 4000);
            if (this._istemci.canli) {
                var tablolar = this._pg.map(function (h) { return h.suzgec && h.suzgec.table; }).filter(Boolean);
                this._canliBirak = this._istemci.canli.dinle(function (olaylar, sifirla) {
                    if (sifirla || olaylar.some(function (o) { return o.t === '*' || tablolar.indexOf(o.t) > -1; })) {
                        sonTur = Date.now();
                        tur();
                    }
                });
            }
            if (typeof document !== 'undefined') {
                this._gorunurluk = function () { if (document.visibilityState === 'visible') tur(); };
                document.addEventListener('visibilitychange', this._gorunurluk);
            }
            tur();
        }
        return this;
    };

    Kanal.prototype._yokla = async function () {
        for (var i = 0; i < this._pg.length; i++) await this._pgYokla(this._pg[i]);
        for (var j = 0; j < this._bc.length; j++) await this._bcYokla(this._bc[j]);
    };

    Kanal.prototype._pgYokla = async function (h) {
        var tablo = h.suzgec && h.suzgec.table;
        if (!tablo) return;

        // DİKKAT: users tablosunda parola kolonlarına kimsenin SELECT yetkisi
        // yok. PostgreSQL'de kolon bazlı yetki varken `SELECT *` tamamen
        // reddedilir — bu yüzden users için kolonlar açıkça sayılıyor.
        var kolonlar = YOKLAMA_KOLONLARI[tablo] || '*';
        if (kolonlar !== '*' && h.suzgec.ekKolon) kolonlar += ',' + h.suzgec.ekKolon;
        var s = suzgecCoz(h.suzgec && h.suzgec.filter);

        if (ARTIMLI[tablo] && !h._artimliYok) {
            await this._artimliYokla(h, tablo, ARTIMLI[tablo], s);
            if (!h._artimliYok) return;
        }
        if (DAMGALI[tablo] && !h._damgaYok) {
            var degisti = await this._damgaDegistiMi(h, tablo, DAMGALI[tablo], s);
            if (!h._damgaYok && !degisti) return;
        }

        var sorgu = this._istemci.from(tablo).select(kolonlar);
        if (s) sorgu = sorgu.eq(s.kolon, s.deger);

        var sonuc = await sorgu;
        if (sonuc.error) return;

        var goruntu = JSON.stringify(sonuc.data || []);
        // Damga değiştiği için okunduysa, elde önceki görüntü olmasa da değişiklik vardır
        var kesin = h._kesinDegisti && this._sonGoruntu !== goruntu;
        h._kesinDegisti = false;
        if (kesin || (this._sonGoruntu && this._sonGoruntu !== goruntu)) {
            h.geri({
                eventType: h.suzgec && h.suzgec.event === 'INSERT' ? 'INSERT' : 'UPDATE',
                new: Array.isArray(sonuc.data) ? sonuc.data[sonuc.data.length - 1] : sonuc.data,
                old: null,
                schema: (h.suzgec && h.suzgec.schema) || 'public',
                table: tablo,
            });
        }
        this._sonGoruntu = goruntu;
    };

    /** Tek kolonluk damga değişti mi. İlk turda yalnız damgayı öğrenir. */
    Kanal.prototype._damgaDegistiMi = async function (h, tablo, kolon, s) {
        var q = this._istemci.from(tablo).select(kolon).order(kolon, { ascending: false, nullsFirst: false }).limit(1);
        if (s) q = q.eq(s.kolon, s.deger);
        var r = await q;
        if (r.error) { h._damgaYok = true; return true; }
        var damga = r.data && r.data[0] ? String(r.data[0][kolon] || '') : '';
        var simdi = Date.now();
        var ilk = h._damga === undefined;
        var degisti = !ilk && damga !== h._damga;
        var gecikti = !ilk && simdi - (h._sonTamOkuma || 0) >= DAMGALI_TAM_OKUMA_MS;
        h._damga = damga;
        /* İlk turda yalnız damga öğrenilir; karşılaştırma görüntüsü ikinci turda
           (birkaç saniye sonra) alınır, sayfa açılışının önüne geçmesin. Arada
           damga değişirse olay görüntü olmadan da verilir. */
        if (ilk) { h._goruntuBekliyor = true; return false; }
        if (degisti || gecikti || h._goruntuBekliyor) {
            h._goruntuBekliyor = false;
            h._kesinDegisti = degisti;
            h._sonTamOkuma = simdi;
            return true;
        }
        return false;
    };

    /** Damgası yeni satırları çekip her birini ayrı olay olarak verir. */
    Kanal.prototype._artimliYokla = async function (h, tablo, kolon, s) {
        var self = this;
        var sor = function (altSinir, siniriDahil, ofset) {
            var q = self._istemci.from(tablo).select('*');
            if (s) q = q.eq(s.kolon, s.deger);
            q = siniriDahil ? q.gte(kolon, altSinir) : q.gt(kolon, altSinir);
            q = q._ekle('order', kolon + '.asc,id.asc');
            return q.range(ofset || 0, (ofset || 0) + ARTIMLI_SAYFA - 1);
        };

        if (h._imlec === undefined) {
            var q = this._istemci.from(tablo).select(kolon).order(kolon, { ascending: false, nullsFirst: false }).limit(1);
            if (s) q = q.eq(s.kolon, s.deger);
            var r = await q;
            if (r.error) { h._artimliYok = true; return; }
            var son = r.data && r.data[0] ? r.data[0][kolon] : null;
            h._imlec = son || new Date(0).toISOString();
            h._gorulen = new Map();
            // Örtüşme penceresindeki satırlar sayfada zaten var; olay olarak verilmesin
            if (son) {
                var tohum = await sor(new Date(zaman(son) - ORTUSME_MS).toISOString(), true);
                (tohum.data || []).forEach(function (satir) {
                    h._gorulen.set(satir.id || (satir.table_name + '|' + satir.product_id), String(satir[kolon]));
                });
            }
            return;
        }

        // Toplu kayıtta bir tur sayfayı doldurursa aynı alt sınırla sonraki
        // sayfaya geçilir (aynı damgalı yüzlerce satır kaybolmasın).
        var sayfa = h._sayfa || {
            alt: new Date(Math.max(0, zaman(h._imlec) - ORTUSME_MS)).toISOString(),
            ofset: 0,
        };
        var sonuc = await sor(sayfa.alt, false, sayfa.ofset);
        if (sonuc.error) {
            // Şema ya da sorgu hatası kalıcıdır, eski tam yoklamaya dön. Ağ hatası geçicidir.
            if (/^(42|PGRST1)/.test(String(sonuc.error.code || ''))) h._artimliYok = true;
            return;
        }
        var satirlar = sonuc.data || [];
        h._sayfa = satirlar.length >= ARTIMLI_SAYFA
            ? { alt: sayfa.alt, ofset: sayfa.ofset + satirlar.length }
            : null;

        for (var i = 0; i < satirlar.length; i++) {
            var satir = satirlar[i];
            var anahtar = satir.id || (satir.table_name + '|' + satir.product_id);
            var damga = String(satir[kolon]);
            if (zaman(damga) > zaman(h._imlec)) h._imlec = damga;
            if (h._gorulen.get(anahtar) === damga) continue;
            h._gorulen.set(anahtar, damga);
            h.geri({
                eventType: 'UPDATE',
                new: satir,
                old: null,
                schema: (h.suzgec && h.suzgec.schema) || 'public',
                table: tablo,
            });
        }

        var esik = zaman(h._imlec) - ORTUSME_MS;
        h._gorulen.forEach(function (d, k) { if (zaman(d) < esik) h._gorulen.delete(k); });
    };

    Kanal.prototype._bcYokla = async function (h) {
        if (!yayinUcuVar) return;
        if (!h.suzgec || h.suzgec.event !== 'refresh-page') return;
        var m = this.name.match(/^user-refresh-(.+)$/);
        if (!m) return;

        var res = await fetch(this._kok + '/api/broadcast/refresh/' + encodeURIComponent(m[1]), {
            headers: yetkiBasliklari(),
        });
        if (res.status === 404 || res.status === 401 || res.status === 403) {
            // Uç yok ya da oturum yok — yoklamayı durdur, konsolu kirletme.
            yayinUcuVar = false;
            return;
        }
        if (!res.ok) return;
        var json = await res.json().catch(function () { return null; });
        if (json && json.pending) {
            h.geri({ event: 'refresh-page', payload: json.payload || { username: m[1] } });
        }
    };

    Kanal.prototype.unsubscribe = async function () {
        if (this._timer) { clearInterval(this._timer); this._timer = null; }
        if (this._canliBirak) { this._canliBirak(); this._canliBirak = null; }
        if (this._gorunurluk && typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', this._gorunurluk);
            this._gorunurluk = null;
        }
    };

    // ==================================================================
    // Dosya deposu
    // ==================================================================

    function depo(kok) {
        return {
            from: function (kova) {
                return {
                    upload: async function (yol, dosya, secenekler) {
                        var res = await fetch(
                            kok + '/storage/v1/object/' + encodeURIComponent(kova) + '/' + yol,
                            {
                                method: 'POST',
                                headers: yetkiBasliklari({
                                    'Content-Type': dosya.type || (secenekler && secenekler.contentType) || 'application/octet-stream',
                                }),
                                body: dosya,
                            }
                        );
                        var json = await res.json().catch(function () { return {}; });
                        if (!res.ok) return { data: null, error: { message: json.error || res.statusText } };
                        return { data: json, error: null };
                    },
                    getPublicUrl: function (yol) {
                        return {
                            data: { publicUrl: kok + '/storage/v1/object/public/' + encodeURIComponent(kova) + '/' + yol },
                        };
                    },
                };
            },
        };
    }

    // ==================================================================
    // İstemci
    // ==================================================================

    // ==================================================================
    // Canlı kanal (uzun yoklama): sunucu değişiklik olduğu an haber verir
    // ------------------------------------------------------------------
    // vps-api/canli.js. Cihaz `GET /api/canli?son=<sıra>` ile bekler; bir
    // sipariş ya da sayım satırı değişince cevap gelir ve dinleyiciler
    // hemen tazeler. Haberde veri yok, yalnız tablo adı. Sekme arkadayken
    // bekleme kapanır, öne gelince dinleyicilere "her şeyi tazele" denir.
    // Sunucu bu ucu henüz tanımıyorsa (404) sessizce kapanır; sayfalar
    // eski yoklamayla çalışmaya devam eder.
    // ==================================================================
    function canliYap(kok) {
        var dinleyiciler = new Set();
        var sira = -1;
        var calisiyor = false;
        var saglikli = false;
        var kesici = null;
        var hata = 0;
        var kapaliKadar = 0;

        function yay(olaylar, sifirla) {
            dinleyiciler.forEach(function (fn) {
                try { fn(olaylar || [], !!sifirla); } catch (e) { /* dinleyici hatası kanalı durdurmasın */ }
            });
        }

        function bekle(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

        function gizliMi() { return typeof document !== 'undefined' && document.visibilityState === 'hidden'; }

        async function dongu() {
            if (calisiyor) return;
            calisiyor = true;
            try {
                while (dinleyiciler.size && !gizliMi() && Date.now() >= kapaliKadar) {
                    var jeton = window.jetbarkodAuth && window.jetbarkodAuth.get && window.jetbarkodAuth.get();
                    if (!jeton) { saglikli = false; break; }
                    kesici = typeof AbortController !== 'undefined' ? new AbortController() : null;
                    var zaman = setTimeout(function () { if (kesici) kesici.abort(); }, 35000);
                    var basla = Date.now();
                    try {
                        var yanit = await fetch(kok + '/api/canli?son=' + sira, {
                            headers: yetkiBasliklari({ Accept: 'application/json' }),
                            cache: 'no-store',
                            signal: kesici ? kesici.signal : undefined,
                        });
                        if (yanit.status === 404) { saglikli = false; kapaliKadar = Date.now() + 10 * 60 * 1000; break; }
                        if (yanit.status === 401) { saglikli = false; await bekle(15000); continue; }
                        if (!yanit.ok) throw new Error('durum ' + yanit.status);
                        var j = await yanit.json();
                        hata = 0;
                        saglikli = j.bagli !== false;
                        var ilk = sira < 0;
                        sira = Number(j.seq) || 0;
                        if (ilk) continue;
                        if (j.sifirla) yay([], true);
                        else if (j.olaylar && j.olaylar.length) yay(j.olaylar, false);
                        if (j.dolu) await bekle(2000);
                        // Haber yokken hemen dönen cevap (vekil sunucu erken kapattı): döngü dönmesin
                        else if (!j.sifirla && !(j.olaylar && j.olaylar.length) && Date.now() - basla < 300) await bekle(1000);
                    } catch (e) {
                        if (gizliMi()) break;
                        saglikli = false;
                        hata++;
                        await bekle(Math.min(30000, 500 * Math.pow(2, hata)));
                    } finally {
                        clearTimeout(zaman);
                        kesici = null;
                    }
                }
            } finally {
                calisiyor = false;
            }
        }

        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', function () {
                if (document.visibilityState === 'hidden') {
                    saglikli = false;
                    if (kesici) kesici.abort();
                } else if (dinleyiciler.size) {
                    // Arkadayken kaçanlar için bir kez tam tazeleme, sonra dinlemeye dön
                    yay([], true);
                    dongu();
                }
            });
        }

        return {
            dinle: function (fn) {
                dinleyiciler.add(fn);
                dongu();
                return function () { dinleyiciler.delete(fn); };
            },
            /** Kanal şu an açık ve sunucu veritabanını dinliyor mu */
            saglikliMi: function () { return saglikli; },
        };
    }

    function istemciYap(temelUrl) {
        var kok = String(temelUrl || '').replace(/\/$/, '');

        var istemci = {
            from: function (tablo) { return new Sorgu(kok, tablo); },

            rpc: async function (ad, parametreler) {
                var basliklar = yetkiBasliklari({ 'Content-Type': 'application/json', Accept: 'application/json' });
                var res;
                try {
                    res = await fetch(kok + '/rest/v1/rpc/' + encodeURIComponent(ad), {
                        method: 'POST',
                        headers: basliklar,
                        body: JSON.stringify(parametreler || {}),
                    });
                } catch (e) {
                    return { data: null, error: hataYap('NETWORK', e && e.message ? e.message : 'Ağ hatası') };
                }
                var metin = await res.text();
                var govde = null;
                if (metin) { try { govde = JSON.parse(metin); } catch (e) { govde = null; } }
                if (!res.ok) {
                    return {
                        data: null,
                        error: govde && typeof govde === 'object' ? govde : hataYap(String(res.status), metin || res.statusText),
                    };
                }
                return { data: govde, error: null };
            },

            channel: function (ad) { return new Kanal(ad, istemci, kok); },

            removeChannel: async function (kanal) {
                if (kanal && typeof kanal.unsubscribe === 'function') await kanal.unsubscribe();
            },

            storage: depo(kok),
            baseUrl: kok,
            canli: canliYap(kok),
        };

        istemci.realtime = { channel: istemci.channel };
        return istemci;
    }

    // Node altında sınanabilsin diye dışa açılıyor
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { istemciYap: istemciYap, Sorgu: Sorgu, deger: deger, listeDegeri: listeDegeri };
    }

    if (typeof window === 'undefined') return;

    // ------------------------------------------------------------------
    // Kurulum
    // ------------------------------------------------------------------
    var cfg = window.JETBARKOD_VPS_API || {};
    var kok = String(cfg.baseUrl || '').replace(/\/$/, '');

    window.jbDb = istemciYap(kok);
    window.__jetbarkodDbMode = 'vps';

    /**
     * Geriye dönük ad. Eski kod `window.supabase` üzerinden çağırıyordu;
     * tüm çağrı yerleri `jbDb`'ye taşındı ama canlı bir sistemde gözden
     * kaçan tek bir satır her şeyi durdurabileceği için bu köprü duruyor.
     * Kullanıldığında bir kez uyarır; konsol temizse güvenle silinebilir.
     */
    var uyarildi = false;
    Object.defineProperty(window, 'supabase', {
        configurable: true,
        get: function () {
            if (!uyarildi) {
                uyarildi = true;
                console.warn('[jb-db] window.supabase artık kullanımdan kalktı; window.jbDb kullanın.');
            }
            return window.jbDb;
        },
        // Yalnızca okunur bir özellik strict mod altında ATAMA'da patlar.
        // Kalan bir atama olsa bile sayfa çökmesin diye sessiz yutucu.
        set: function () {},
    });

    /**
     * Eski kod `jetbarkodWaitForSupabase()` ile istemcinin hazır olmasını
     * beklerdi (CDN yüklemesi asenkrondu). Artık istemci bu dosya
     * çalıştığı anda hazır; bekleme anında çözülür.
     */
    window.jetbarkodWaitForDb = function () { return Promise.resolve(window.jbDb); };
    window.jetbarkodWaitForSupabase = window.jetbarkodWaitForDb;

    window.dispatchEvent(new CustomEvent('jetbarkod-db-ready', { detail: { mode: 'vps' } }));
    window.dispatchEvent(new CustomEvent('jetbarkod-supabase-ready', { detail: { mode: 'vps' } }));
    console.log('✅ DB istemcisi hazır (vps):', kok);
})();
