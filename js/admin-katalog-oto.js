/**
 * Admin > Ürün listesi kendiliğinden güncellensin
 * ============================================================================
 * Gün, saat ve çeken hesap burada seçilir; her değişiklik kendiliğinden
 * kaydedilir. Çeken hesabın Asistan'ı saati gelince raf etiketlerini okur,
 * sunucu denetler, GitHub siteye koyar (vps-api/katalog-oto/index.js).
 * "Adım Adım" bölümü çekimi canlı gösterir; çekim yokken son çekimin nerede
 * bittiğini ya da nerede takıldığını yazar.
 * ============================================================================
 */
(function () {
    'use strict';

    const kok = document.getElementById('katalogOto');
    if (!kok) return;

    const GUNLER = [[1, 'Pzt', 'Pazartesi'], [2, 'Sal', 'Salı'], [3, 'Çar', 'Çarşamba'], [4, 'Per', 'Perşembe'], [5, 'Cum', 'Cuma'], [6, 'Cmt', 'Cumartesi'], [0, 'Paz', 'Pazar']];
    const YOL = '/api/katalog-oto/';
    let D = null;               // sunucudaki son hâl
    let A = null;               // ekrandaki ayar
    let gorunur = false;
    let zaman = null;
    let kayitZaman = null;
    let kayitNo = 0;
    let kayitta = false;        // istek yolda: arada gelen eski ayar ekrandakini ezmesin
    let mesaj = '';
    let hata = '';
    let mesgul = false;
    let sonAlinan = { n: -1, z: 0 };    // yeni sayfa gelmiyorsa anlaşılsın

    const kac = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const say = (n) => Number(n || 0).toLocaleString('tr-TR');
    const iki = (n) => String(n).padStart(2, '0');
    const tarih = (z, sec) => new Intl.DateTimeFormat('tr-TR', Object.assign({ timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' }, sec)).format(new Date(z));
    const gunSaat = (z) => tarih(z, { day: 'numeric', month: 'long' });

    function once(z) {
        const dk = Math.round((D.simdi - z) / 60000);
        if (dk < 5) return 'şu an açık';
        if (dk < 60) return dk + ' dakika önce açıktı';
        if (dk < 1440) return Math.round(dk / 60) + ' saat önce açıktı';
        return Math.round(dk / 1440) + ' gün önce açıktı';
    }

    async function api(yol, govde) {
        let r;
        try {
            r = await window.jetbarkodAuth.apiFetch(YOL + yol, govde ? { method: 'POST', body: JSON.stringify(govde) } : { cache: 'no-store' });
        } catch (e) { throw new Error('Sunucuya ulaşılamadı.'); }
        if (r.status === 404) throw new Error('Sunucu güncellemesi bekleniyor.');
        if (r.status === 401 || r.status === 403) throw new Error('Admin oturumu gerekiyor, yeniden giriş yap.');
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error('Sunucu isteği kabul etmedi.');
        return j;
    }

    function al(j) {
        D = j;
        hata = '';
        const n = j.is ? j.is.alinan : -1;
        if (n !== sonAlinan.n) sonAlinan = { n, z: j.simdi };
        if (!kayitZaman && !kayitta) {
            A = Object.assign({}, j.ayar);
            if (!A.hesap && j.adaylar.length === 1) A.hesap = j.adaylar[0].ad;
        }
    }

    async function yukle() {
        clearTimeout(zaman);
        try { al(await api('ayar')); } catch (e) { hata = e.message; }
        ciz();
        siradakiBak();
    }
    function siradakiBak() {
        clearTimeout(zaman);
        if (!gorunur || document.hidden) return;
        const surer = D && D.gecmis[0] && D.gecmis[0].durum === 'yukleniyor';
        zaman = setTimeout(yukle, D && D.is ? 1500 : D && D.istek ? 3000 : surer ? 20000 : 60000);
    }

    function degisti() {
        mesaj = 'Kaydediliyor…';
        ciz();
        clearTimeout(kayitZaman);
        kayitZaman = setTimeout(kaydet, 500);
    }
    async function kaydet() {
        const no = ++kayitNo;
        const gonder = { acik: A.acik, hesap: A.hesap, gunler: A.gunler, saat: A.saat };
        clearTimeout(kayitZaman);
        kayitZaman = null;
        kayitta = true;
        try {
            const j = await api('ayar', gonder);
            if (no !== kayitNo || kayitZaman) return false;
            kayitta = false;
            al(j);
            mesaj = 'Kaydedildi.';
        } catch (e) {
            if (no !== kayitNo) return false;
            kayitta = false;
            mesaj = 'Kaydedilemedi. ' + e.message;
            ciz();
            return false;
        }
        ciz();
        siradakiBak();
        return true;
    }

    async function eylem(is) {
        if (mesgul) return;
        mesgul = true;
        mesaj = '';
        ciz();
        try {
            if (is === 'cek') {
                // Hesap henüz kayıtlı değilse önce ayar yazılır
                if ((kayitZaman || D.ayar.hesap !== A.hesap) && !(await kaydet())) return;
                mesaj = '';
                al(await api('simdi', {}));
            } else {
                al(await api('bekleyen', { id: D.bekleyen.id, yayinla: is === 'yayinla' }));
            }
        } catch (e) { mesaj = e.message; } finally { mesgul = false; ciz(); siradakiBak(); }
    }

    // ------------------------------------------------------------------
    // Çizim
    // ------------------------------------------------------------------
    const SONUC = {
        yayinda: ['ok', 'Güncellendi'], yukleniyor: ['bekle', 'Siteye Yükleniyor'], ayni: ['ok', 'Değişen Yok'],
        bekletildi: ['uyari', 'Bekletildi'], vazgecildi: ['', 'Vazgeçildi'], olmadi: ['uyari', 'Çekilemedi'],
    };
    function ozet(o) {
        if (!o) return '';
        return say(o.sayi) + ' ürün' + (o.yeni || o.degisen || o.dusen ? ': ' + say(o.yeni) + ' yeni, ' + say(o.degisen) + ' değişen' + (o.dusen ? ', ' + say(o.dusen) + ' düşen' : '') : '');
    }
    /** Sayılar tıklanır: "17 yeni" o listeyi açar. Dönen metin HTML */
    function sayilar(g) {
        const o = g.ozet;
        return [['yeni', o.yeni, 'yeni'], ['degisen', o.degisen, 'değişen'], ['dusen', o.dusen, 'düşen']].filter((x) => x[1])
            .map(([tur, n, ad]) => '<button type="button" class="ko-link" data-ko="fark:' + kac(g.id) + ':' + tur + '" aria-haspopup="dialog">' + say(n) + ' ' + ad + '</button>').join(', ');
    }
    function durumYazi() {
        if (D.is) return 'Çekiliyor';
        if (D.istek) return 'Bilgisayar bekleniyor';
        if (!D.adaylar.length) return 'Asistan 1.0.30 yüklü bilgisayar bekleniyor';
        if (!A.acik) return 'Kapalı';
        if (!D.siradaki) return 'Gün seçilmedi';
        return 'Sıradaki: ' + tarih(D.siradaki, { day: 'numeric', month: 'long', weekday: 'long' });
    }
    function ayarCubugu(ad, deger, eksi, arti) {
        return '<div class="ko-sayac"><button type="button" class="adm-cip" data-ko="' + eksi + '" aria-label="' + ad + ' azalt">−</button>'
            + '<output aria-label="' + ad + '">' + iki(deger) + '</output>'
            + '<button type="button" class="adm-cip" data-ko="' + arti + '" aria-label="' + ad + ' artır">+</button></div>';
    }

    // ------------------------------------------------------------------
    // Adım adım
    // ------------------------------------------------------------------
    const SIMGE = {
        ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg>',
        hata: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 8l8 8M16 8l-8 8"/></svg>',
        uyari: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v6M12 16.5v.5"/></svg>',
    };
    const HALYAZI = { ok: 'tamam', hata: 'olmadı', uyari: 'dikkat', surer: 'sürüyor', bos: 'sırada' };
    const ADIMLAR = ['İstek Gönderildi', 'Bilgisayar Cevap Verdi', 'Sayfalar Okunuyor', 'Liste Denetleniyor', 'Siteye Yükleniyor'];
    const saatYaz = (z) => tarih(z);
    function sure(ms) {
        const sn = Math.max(0, Math.round(ms / 1000));
        return sn < 60 ? sn + ' sn' : Math.floor(sn / 60) + ' dk' + (sn % 60 ? ' ' + (sn % 60) + ' sn' : '');
    }
    /** Beş adımın hâli: [hal, açıklama]; hal: ok, surer, uyari, hata, bos */
    function adimlar() {
        const l = ADIMLAR.map(() => ['bos', '']);
        const tamam = (n) => { for (let i = 0; i < n; i++) l[i][0] = 'ok'; };
        if (D.is) {
            const { alinan, toplam, bas } = D.is;
            tamam(2);
            l[1][1] = saatYaz(bas) + ' başladı';
            if (toplam && alinan >= toplam) {
                l[2] = ['ok', say(toplam) + ' ürünün hepsi okundu'];
                l[3] = ['surer', 'Eski listeyle karşılaştırılıyor'];
                return l;
            }
            if (!toplam) { l[2] = ['surer', 'İlk sayfa bekleniyor']; return l; }
            const sessiz = D.simdi - sonAlinan.z;
            const yazi = 'Sayfa ' + say(Math.ceil(alinan / 100)) + ' / ' + say(Math.ceil(toplam / 100)) + ', ' + say(alinan) + ' ürün';
            if (sessiz > 25000) {
                l[2] = ['uyari', yazi + '. ' + (alinan > toplam * 0.98 ? 'Eksik kalan ' + say(toplam - alinan) + ' ürün aranıyor' : sure(sessiz) + ' yeni sayfa yok, yeniden deneniyor')];
            } else {
                const kalan = alinan >= 500 ? (D.simdi - bas) / alinan * (toplam - alinan) : 0;
                l[2] = ['surer', yazi + (kalan ? '. ' + (kalan < 60000 ? 'Bir dakikadan az kaldı' : 'Yaklaşık ' + Math.round(kalan / 60000) + ' dakika kaldı') : '')];
            }
            return l;
        }
        if (D.istek) {
            const a = D.adaylar.find((x) => x.ad === D.ayar.hesap);
            const gecen = D.simdi - D.istek;
            tamam(1);
            l[0][1] = saatYaz(D.istek);
            if (a && !a.panel) l[1] = ['uyari', 'Depo paneli kapalı görünüyor, iş yerinde açılmalı'];
            else if (gecen > 180000) l[1] = ['uyari', sure(gecen) + ' cevap yok. Bilgisayar, Chrome ve depo paneli açık mı?'];
            else l[1] = ['surer', 'Bekleniyor, ' + sure(gecen) + (a ? '. Son görülme ' + saatYaz(a.z) : '')];
            return l;
        }
        const g = D.gecmis[0];
        if (!g) { l[0][1] = 'Henüz çekilmedi'; return l; }
        if (g.durum === 'olmadi') {
            const n = /cevap vermedi|paneli açık değildi/.test(g.sebep) ? 1 : g.sebep === 'liste kaydedilemedi' ? 3 : 2;
            tamam(n);
            l[0][1] = gunSaat(g.z);
            l[n] = ['hata', g.sebep.charAt(0).toLocaleUpperCase('tr-TR') + g.sebep.slice(1)];
            return l;
        }
        tamam(4);
        l[0][1] = gunSaat(g.z);
        l[2][1] = g.ozet ? say(g.ozet.sayi) + ' ürün' : '';
        if (g.durum === 'bekletildi') l[3] = ['uyari', 'Bekletildi: ' + g.sebep];
        else if (g.durum === 'vazgecildi') l[3] = ['uyari', 'Listeyi attın, site eski listeyle çalışıyor'];
        else if (g.durum === 'ayni') { l[3][1] = 'Değişen ürün yok'; l[4] = ['bos', 'Yüklemeye gerek kalmadı']; }
        else {
            l[3][1] = ozet(g.ozet);
            l[3][2] = sayilar(g);
            l[4] = g.durum === 'yayinda' ? ['ok', 'Liste sitede']
                : g.sebep ? ['uyari', g.sebep.charAt(0).toLocaleUpperCase('tr-TR') + g.sebep.slice(1)] : ['surer', '15 dakikada bir yüklenir, birazdan girer'];
        }
        return l;
    }
    const ADIM_AD = ['', '', 'Sayfalar Okundu', 'Liste Denetlendi', 'Siteye Yüklendi'];
    /** Satırlar yerinde durur, yalnız yazı ve hâl değişir: çubuk akar, hiçbir şey zıplamaz */
    function adimCiz(yer) {
        if (!yer.firstChild) {
            yer.innerHTML = '<h5>Adım Adım</h5><ol class="ko-adimlar">' + ADIMLAR.map((a, i) =>
                '<li><i></i><div><strong></strong><span></span>' + (i === 2 ? '<div class="ko-cubuk" role="progressbar" aria-label="Okunan ürün" aria-valuemin="0" aria-valuemax="100"><i></i></div>' : '') + '</div></li>').join('') + '</ol>';
        }
        const oran = D.is && D.is.toplam ? Math.min(1, D.is.alinan / D.is.toplam) : 0;
        adimlar().forEach(([hal, yazi, html], i) => {
            const li = yer.querySelectorAll('li')[i];
            if (li.dataset.hal !== hal) {
                li.dataset.hal = hal;
                li.firstChild.innerHTML = SIMGE[hal] || '';
                li.querySelector('strong').textContent = (hal === 'ok' && ADIM_AD[i]) || (i === 1 && hal !== 'ok' ? 'Bilgisayar Bekleniyor' : ADIMLAR[i]);
                li.setAttribute('aria-label', li.querySelector('strong').textContent + ', ' + HALYAZI[hal]);
            }
            const s = li.querySelector('span');
            const yeni = html || kac(yazi);
            if (s._html !== yeni) { s._html = yeni; s.innerHTML = yeni; }
            if (i === 2) {
                const c = li.querySelector('.ko-cubuk');
                c.setAttribute('aria-valuenow', Math.round(oran * 100));
                c.firstChild.style.transform = 'scaleX(' + (hal === 'ok' ? 1 : oran).toFixed(4) + ')';
            }
        });
    }
    function yerCiz(ad, html) {
        const y = kok.querySelector('[data-yer="' + ad + '"]');
        if (y._html !== html) { y._html = html; y.innerHTML = html; }
        return y;
    }

    function ciz() {
        const odak = document.activeElement && kok.contains(document.activeElement) ? document.activeElement.getAttribute('data-ko') : '';
        if (!D) {
            kok.innerHTML = hata
                ? '<div class="ko-bos"><p>' + kac(hata) + '</p><button type="button" class="adm-btn adm-btn-ghost" data-ko="yenile">Yeniden Dene</button></div>'
                : '<div class="ko-iskelet" aria-label="Yükleniyor"><i></i><i></i><i></i></div>';
            return;
        }
        const acilir = A.hesap && A.gunler.length;
        const suruyor = !!(D.is || D.istek);
        if (!kok.querySelector('[data-yer]')) kok.innerHTML = ['ayar', 'adim', 'gecmis'].map((y) => '<div class="ko-yer" data-yer="' + y + '"></div>').join('');
        yerCiz('ayar',
            '<label class="adm-anahtar"><span class="adm-anahtar-metin"><strong>Ürün Listesi Otomatik Güncellensin</strong><span>' + kac(durumYazi()) + '</span></span>'
            + '<input type="checkbox" data-ko="acik"' + (A.acik ? ' checked' : '') + (acilir || A.acik ? '' : ' disabled') + '><i></i></label>'
            + '<div class="ko-alanlar"><div><h5>Günler</h5><div class="ko-gunler">' + GUNLER.map(([g, kisa, uzun]) =>
                '<button type="button" class="adm-cip' + (A.gunler.includes(g) ? ' secili' : '') + '" data-ko="gun' + g + '" aria-pressed="' + A.gunler.includes(g) + '" aria-label="' + uzun + '">' + kisa + '</button>').join('') + '</div></div>'
            + '<div><h5>Saat</h5><div class="ko-saat">' + ayarCubugu('Saat', Math.floor(A.saat / 60), 's-', 's+') + '<b>:</b>' + ayarCubugu('Dakika', A.saat % 60, 'd-', 'd+') + '</div></div></div>'
            + '<div><h5>Çeken Hesap</h5><div class="ko-hesaplar">' + (D.adaylar.length ? D.adaylar.map((a, i) =>
                '<button type="button" class="adm-cip' + (a.ad === A.hesap ? ' secili' : '') + '" data-ko="hesap' + i + '" aria-pressed="' + (a.ad === A.hesap) + '"><span>' + kac(a.ad) + '</span><small>' + kac(once(a.z)) + '</small></button>').join('')
                : '<p class="ko-not">Asistan 1.0.30 yüklü bilgisayar açılınca hesap burada görünür.</p>') + '</div></div>'
            + (D.bekleyen ? '<div class="ko-bekleyen" role="alert"><strong>Yeni Liste Bekletiliyor</strong><p>' + kac(D.bekleyen.sakinca.join('. ')) + '. Site eski listeyle çalışıyor.</p><p class="ko-not">' + kac(ozet(D.bekleyen.ozet)) + '</p>'
                + '<div class="ko-dugmeler"><button type="button" class="adm-btn adm-btn-ghost" data-ko="vazgec"' + (mesgul ? ' disabled' : '') + '>Listeyi At</button><button type="button" class="adm-btn adm-btn-primary" data-ko="yayinla"' + (mesgul ? ' disabled' : '') + '>Yine de Yayınla</button></div></div>' : '')
            + '<div class="ko-dugmeler"><p class="ko-not" role="status">' + kac(hata || mesaj) + '</p><button type="button" class="adm-btn adm-btn-primary" data-ko="cek"' + (suruyor || mesgul || !A.hesap ? ' disabled' : '') + '>' + (D.is ? 'Çekiliyor' : suruyor ? 'Bekleniyor' : 'Şimdi Çek') + '</button></div>');
        adimCiz(kok.querySelector('[data-yer="adim"]'));
        yerCiz('gecmis', '<div><h5>Son Sonuçlar</h5>' + (D.gecmis.length ? '<ul class="ko-gecmis">' + D.gecmis.slice(0, 5).map((g) => {
                const s = SONUC[g.durum] || ['', g.durum];
                return '<li><time>' + kac(gunSaat(g.z)) + '</time><b data-t="' + s[0] + '">' + kac(s[1]) + '</b><span>' + (g.ozet && sayilar(g) ? say(g.ozet.sayi) + ' ürün: ' + sayilar(g) + (g.sebep ? '. ' + kac(g.sebep) : '') : kac([ozet(g.ozet), g.sebep].filter(Boolean).join('. '))) + '</span></li>';
            }).join('') + '</ul>' : '<p class="ko-not">Henüz çekilmedi.</p>') + '</div>');
        if (odak) { const o = kok.querySelector('[data-ko="' + odak + '"]'); if (o && !o.disabled) o.focus({ preventScroll: true }); }
    }

    // ------------------------------------------------------------------
    // Yeni, değişen ve düşen ürünler penceresi
    // ------------------------------------------------------------------
    const pen = document.getElementById('katalogFark');
    const penGovde = pen.querySelector('.ko-fark-liste');
    const TUR = [['yeni', 'Yeni'], ['degisen', 'Değişen'], ['dusen', 'Düşen']];
    const EN_COK_SATIR = 100;
    const farkBellek = new Map();
    let F = { id: '', tur: 'yeni', v: null, hata: '', kadar: EN_COK_SATIR };

    async function farkAl(id) {
        if (farkBellek.has(id)) return farkBellek.get(id);
        // Siteye giren listenin farkı sitede; bekletilen ya da yüklenenin farkı sunucuda
        let r = await fetch('veri/katalog-degisim/' + id + '.json').catch(() => null);
        if (!r || !r.ok) r = await window.jetbarkodAuth.apiFetch(YOL + 'fark/' + id).catch(() => null);
        if (!r) throw new Error('Bağlantı kurulamadı.');
        if (!r.ok) throw new Error('Bu listenin ayrıntısı yok. Liste siteye girince burada görünür.');
        const v = await r.json();
        farkBellek.set(id, v);
        return v;
    }
    async function farkAc(id, tur) {
        F = { id, tur, v: null, hata: '', kadar: EN_COK_SATIR };
        farkCiz();
        pen.classList.remove('hidden');
        let v = null, h = '';
        try { v = await farkAl(id); } catch (e) { h = e.message; }
        if (F.id !== id) return;
        F.v = v;
        F.hata = h;
        farkCiz();
    }
    const adresMi = (u) => /^https:\/\//.test(u || '');
    const foto = (u, i, eski) => adresMi(u)
        ? '<button type="button" class="ko-foto' + (eski ? ' ko-foto--eski' : '') + '" data-foto="' + i + '" aria-label="' + (eski ? 'Eski fotoğrafı yenisiyle karşılaştır' : 'Fotoğrafı büyüt') + '" aria-haspopup="dialog"><img src="' + kac(u) + '" alt="" loading="lazy" decoding="async"></button>'
        : '<span class="ko-foto' + (eski ? ' ko-foto--eski' : '') + '"></span>';
    const KOPYA_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 9h10v11H9zM5 15V4h10"/></svg><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l5 5 9-11"/></svg>';
    const kodlar = (l) => '<span class="ko-kod">' + l.map((k) => '<button type="button" data-kopya="' + kac(k) + '" aria-label="' + kac(k) + ' barkodunu kopyala">' + kac(k) + KOPYA_SVG + '</button>').join('') + '</span>';

    async function kopyala(b) {
        const kod = b.getAttribute('data-kopya');
        let oldu = false;
        try { await navigator.clipboard.writeText(kod); oldu = true; } catch (e) {
            // Pano izni yoksa eski yol; alan pencerenin içinde olmalı, odak dışarı çıkamıyor
            const t = document.createElement('textarea');
            t.value = kod;
            t.setAttribute('readonly', '');
            t.style.cssText = 'position:absolute;width:1px;height:1px;min-height:0;padding:0;opacity:0';
            b.after(t);
            t.select();
            try { oldu = document.execCommand('copy'); } catch (x) { /* desteklenmiyor */ }
            t.remove();
            b.focus({ preventScroll: true });
        }
        window.admBildir(oldu ? kod + ' kopyalandı.' : 'Kopyalanamadı.', oldu ? 'ok' : 'hata');
        if (!oldu) return;
        b.classList.add('kopyalandi');
        clearTimeout(b._zaman);
        b._zaman = setTimeout(() => b.classList.remove('kopyalandi'), 1500);
    }

    // Fotoğraf penceresi: eskisi varsa solda yeni, sağda eski
    const fotoPen = document.getElementById('katalogFoto');
    let fotoDugme = null;
    function fotoAc(b) {
        const u = F.v[F.tur][Number(b.getAttribute('data-foto'))];
        const kutu = (ad, g) => '<figure><figcaption>' + ad + '</figcaption><div>' + (adresMi(g) ? '<img src="' + kac(g) + '" alt="' + kac(u.ad) + ', ' + ad.toLocaleLowerCase('tr-TR') + '">' : 'Fotoğraf yok') + '</div></figure>';
        const ikili = u.eskiGorsel !== undefined;
        document.getElementById('katalogFotoBaslik').textContent = u.ad;
        const y = fotoPen.querySelector('.ko-kiyas');
        y.classList.toggle('ko-kiyas--tek', !ikili);
        y.innerHTML = ikili ? kutu('Yeni Fotoğraf', u.gorsel) + kutu('Eski Fotoğraf', u.eskiGorsel) : kutu('Fotoğraf', u.gorsel);
        fotoDugme = b;
        fotoPen.classList.remove('hidden');
    }
    fotoPen.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.parentNode.textContent = 'Fotoğraf açılmadı'; }, true);
    // Kapanınca odak basılan fotoğrafa döner (altta liste penceresi açık kalıyor)
    new MutationObserver(() => {
        if (!fotoPen.classList.contains('hidden') || !fotoDugme) return;
        if (document.contains(fotoDugme)) fotoDugme.focus({ preventScroll: true });
        fotoDugme = null;
    }).observe(fotoPen, { attributes: true, attributeFilter: ['class'] });

    function farkSatir(u, i) {
        const s = [];
        if (u.eskiAd !== undefined) s.push('<p><b>Eski Ad</b> ' + kac(u.eskiAd || 'yok') + '</p>');
        if (u.eklenen && u.eklenen.length) s.push('<div class="ko-kod-satir"><b>Eklenen Barkod</b>' + kodlar(u.eklenen) + '</div>');
        if (u.silinen && u.silinen.length) s.push('<div class="ko-kod-satir"><b>Silinen Barkod</b>' + kodlar(u.silinen) + '</div>');
        if (u.eskiGorsel !== undefined) s.push('<p class="ko-foto-satir"><b>Eski Fotoğraf</b> ' + (u.eskiGorsel ? foto(u.eskiGorsel, i, true) : 'yok') + '</p>');
        return '<li>' + foto(u.gorsel, i) + '<div><strong>' + kac(u.ad) + '</strong>' + (u.kod.length ? kodlar(u.kod) : '<span class="ko-kod">Barkod yok</span>') + s.join('') + '</div></li>';
    }
    function farkCiz() {
        pen.querySelectorAll('[data-fark]').forEach((b) => {
            const t = b.getAttribute('data-fark');
            b.classList.toggle('secili', t === F.tur);
            b.setAttribute('aria-pressed', t === F.tur);
            b.querySelector('b').textContent = F.v ? say(F.v[t].length) : '';
        });
        if (F.hata) { penGovde.innerHTML = '<p class="ko-fark-bos">' + kac(F.hata) + '</p>'; return; }
        if (!F.v) { penGovde.innerHTML = '<ul class="ko-fark-iskelet" aria-label="Yükleniyor">' + '<li></li>'.repeat(6) + '</ul>'; return; }
        const l = F.v[F.tur];
        penGovde.innerHTML = l.length
            ? '<ul>' + l.slice(0, F.kadar).map(farkSatir).join('') + '</ul>' + (l.length > F.kadar ? '<button type="button" class="adm-btn adm-btn-ghost" data-fark-devam>Devamını Göster (' + say(l.length - F.kadar) + ')</button>' : '')
            : '<p class="ko-fark-bos">' + { yeni: 'Yeni ürün yok.', degisen: 'Değişen ürün yok.', dusen: 'Listeden düşen ürün yok.' }[F.tur] + '</p>';
    }
    pen.querySelector('.ko-fark-sekme').innerHTML = TUR.map(([t, ad]) => '<button type="button" class="adm-cip" data-fark="' + t + '">' + ad + ' <b></b></button>').join('');
    pen.addEventListener('click', (e) => {
        const b = e.target.closest('[data-fark]');
        if (b) { F.tur = b.getAttribute('data-fark'); F.kadar = EN_COK_SATIR; farkCiz(); penGovde.parentNode.scrollTop = 0; return; }
        const kopya = e.target.closest('[data-kopya]');
        if (kopya) { kopyala(kopya); return; }
        const fotograf = e.target.closest('[data-foto]');
        if (fotograf) { fotoAc(fotograf); return; }
        if (e.target.closest('[data-fark-devam]')) { F.kadar += EN_COK_SATIR; farkCiz(); }
    });
    // Açılmayan fotoğraf kırık simge göstermesin
    pen.addEventListener('error', (e) => {
        if (e.target.tagName !== 'IMG') return;
        const b = e.target.closest('button');
        if (b && !b.classList.contains('ko-foto--eski')) b.disabled = true;
        e.target.remove();
    }, true);

    kok.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-ko]');
        if (!b || b.disabled) return;
        const k = b.getAttribute('data-ko');
        if (k === 'yenile') { hata = ''; ciz(); yukle(); return; }
        if (k.startsWith('fark:')) { farkAc(k.split(':')[1], k.split(':')[2]); return; }
        if (k === 'cek' || k === 'yayinla' || k === 'vazgec') { eylem(k); return; }
        if (k.startsWith('gun')) {
            const g = Number(k.slice(3));
            A.gunler = A.gunler.includes(g) ? A.gunler.filter((x) => x !== g) : A.gunler.concat(g);
            if (!A.gunler.length) A.acik = false;
        } else if (k.startsWith('hesap')) {
            A.hesap = D.adaylar[Number(k.slice(5))].ad;
        } else {
            const s = Math.floor(A.saat / 60), d = A.saat % 60;
            const y = k === 's-' ? [s + 23, d] : k === 's+' ? [s + 1, d] : k === 'd-' ? [s, d + 45] : [s, d + 15];
            A.saat = (y[0] % 24) * 60 + (y[1] % 60);
        }
        degisti();
    });
    kok.addEventListener('change', (e) => {
        if (e.target.getAttribute('data-ko') !== 'acik') return;
        A.acik = e.target.checked;
        degisti();
    });

    ciz();
    new IntersectionObserver((l) => {
        const g = l[l.length - 1].isIntersecting;
        if (g === gorunur) return;
        gorunur = g;
        if (g) yukle(); else clearTimeout(zaman);
    }).observe(kok);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && gorunur) yukle(); });
})();
