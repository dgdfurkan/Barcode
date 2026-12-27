/**
 * Admin > Ürün listesi kendiliğinden güncellensin
 * ============================================================================
 * Gün, saat ve çeken hesap burada seçilir; her değişiklik kendiliğinden
 * kaydedilir. Çeken hesabın Asistan'ı saati gelince raf etiketlerini okur,
 * sunucu denetler, GitHub siteye koyar (vps-api/katalog-oto/index.js).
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
        zaman = setTimeout(yukle, D && (D.is || D.istek) ? 5000 : 60000);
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
    function durumYazi() {
        if (D.is) return D.is.toplam ? 'Çekiliyor: ' + say(D.is.alinan) + ' / ' + say(D.is.toplam) + ' ürün' : 'Çekiliyor, ilk sayfalar okunuyor';
        if (D.istek) return 'Bilgisayar bekleniyor, birkaç dakika içinde başlar';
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
        const oran = D.is && D.is.toplam ? Math.min(1, D.is.alinan / D.is.toplam) : 0;
        kok.innerHTML =
            '<label class="adm-anahtar"><span class="adm-anahtar-metin"><strong>Ürün Listesi Otomatik Güncellensin</strong><span>' + kac(durumYazi()) + '</span></span>'
            + '<input type="checkbox" data-ko="acik"' + (A.acik ? ' checked' : '') + (acilir || A.acik ? '' : ' disabled') + '><i></i></label>'
            + '<div class="ko-cubuk" role="progressbar" aria-label="Çekme ilerlemesi" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(oran * 100) + '"' + (D.is ? '' : ' data-bos') + '><i style="transform:scaleX(' + oran.toFixed(3) + ')"></i></div>'
            + '<div class="ko-alanlar"><div><h5>Günler</h5><div class="ko-gunler">' + GUNLER.map(([g, kisa, uzun]) =>
                '<button type="button" class="adm-cip' + (A.gunler.includes(g) ? ' secili' : '') + '" data-ko="gun' + g + '" aria-pressed="' + A.gunler.includes(g) + '" aria-label="' + uzun + '">' + kisa + '</button>').join('') + '</div></div>'
            + '<div><h5>Saat</h5><div class="ko-saat">' + ayarCubugu('Saat', Math.floor(A.saat / 60), 's-', 's+') + '<b>:</b>' + ayarCubugu('Dakika', A.saat % 60, 'd-', 'd+') + '</div></div></div>'
            + '<div><h5>Çeken Hesap</h5><div class="ko-hesaplar">' + (D.adaylar.length ? D.adaylar.map((a, i) =>
                '<button type="button" class="adm-cip' + (a.ad === A.hesap ? ' secili' : '') + '" data-ko="hesap' + i + '" aria-pressed="' + (a.ad === A.hesap) + '"><span>' + kac(a.ad) + '</span><small>' + kac(once(a.z)) + '</small></button>').join('')
                : '<p class="ko-not">Asistan 1.0.30 yüklü bilgisayar açılınca hesap burada görünür.</p>') + '</div></div>'
            + (D.bekleyen ? '<div class="ko-bekleyen" role="alert"><strong>Yeni Liste Bekletiliyor</strong><p>' + kac(D.bekleyen.sakinca.join('. ')) + '. Site eski listeyle çalışıyor.</p><p class="ko-not">' + kac(ozet(D.bekleyen.ozet)) + '</p>'
                + '<div class="ko-dugmeler"><button type="button" class="adm-btn adm-btn-ghost" data-ko="vazgec"' + (mesgul ? ' disabled' : '') + '>Listeyi At</button><button type="button" class="adm-btn adm-btn-primary" data-ko="yayinla"' + (mesgul ? ' disabled' : '') + '>Yine de Yayınla</button></div></div>' : '')
            + '<div class="ko-dugmeler"><p class="ko-not" role="status">' + kac(hata || mesaj) + '</p><button type="button" class="adm-btn adm-btn-primary" data-ko="cek"' + (suruyor || mesgul || !A.hesap ? ' disabled' : '') + '>' + (suruyor ? 'Çekiliyor' : 'Şimdi Çek') + '</button></div>'
            + '<div><h5>Son Sonuçlar</h5>' + (D.gecmis.length ? '<ul class="ko-gecmis">' + D.gecmis.slice(0, 5).map((g) => {
                const s = SONUC[g.durum] || ['', g.durum];
                return '<li><time>' + kac(gunSaat(g.z)) + '</time><b data-t="' + s[0] + '">' + kac(s[1]) + '</b><span>' + kac([ozet(g.ozet), g.sebep].filter(Boolean).join('. ')) + '</span></li>';
            }).join('') + '</ul>' : '<p class="ko-not">Henüz çekilmedi.</p>') + '</div>';
        if (odak) { const o = kok.querySelector('[data-ko="' + odak + '"]'); if (o && !o.disabled) o.focus({ preventScroll: true }); }
    }

    kok.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-ko]');
        if (!b || b.disabled) return;
        const k = b.getAttribute('data-ko');
        if (k === 'yenile') { hata = ''; ciz(); yukle(); return; }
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
