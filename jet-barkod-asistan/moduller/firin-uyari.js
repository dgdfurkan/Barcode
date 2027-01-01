/**
 * Modül: Fırın Bildirimi (kontrol panelinde)
 * ============================================================================
 *
 * Arka plandaki fırın nöbetçisi (arka-plan/firin-nobet.js) belli aralıklarla
 * buraya `JBA_FIRIN_SOR` der. Burası sayfa köprüsünden (sayfa-koprusu.js)
 * panelin fırın tahminini ister, pişirme panelinin KENDİ hesabıyla
 * (moduller/firin-hesap.js, aynı ayarlar) neyin pişeceğini bulur ve listeyi
 * geri verir. Yeni sekme açılmaz.
 *
 * NE GÖSTERİLİYOR
 *   - Donuktan pişen ürün: pişirme panelinin ACİL / KRİTİK dediği satırlar.
 *     "Stok eksik (5/6)" (PİŞİRME GEREKLİ) yalnız Asistan > Fırın'daki tik
 *     açıksa (jbaFirinGerekli, varsayılan kapalı); alarm sesi onda çalmaz.
 *     Donukta stok yoksa gösterilmiyor (pişirilemez).
 *   - Taze üretim ekmek: rafta 10 ve altı kaldıysa.
 *
 * Kart bildirim gibi daralmış gelir: yalnız başlık ve tek satır özet ("08-12 ·
 * 10 adet pişir"). Başlığa ya da çarpının yanındaki oka basınca liste açılır,
 * tekrar basınca kapanır. Sayfa yenilenince yine daralmış başlar.
 * Yeni uyarı gelince (listede olmayan ürün ya da ürünün uyarısı değişti) kart
 * kendiliğinden açılır, ayardaki süre (10 sn - 5 dk) dolunca tek satıra iner.
 * Fare kartın üstündeyken inmez. Ayar Asistan > Fırın > Fırın Bildirimi
 * (jbaFirinPano: { ac, kucul sn, acil sn }; 0 = inmez).
 * ACİL PİŞİR varken kart hep açık gelir (sayfa yenilense, "Kapalı Kalsın"
 * seçili olsa bile) ve `acil` süresi kadar açık durur (5, 10, 20 dk ya da hiç
 * kapanmaz). Elle kapatılırsa yeni bir acil gelene kadar kapalı kalır.
 * Sağ üstteki çarpı kartı yalnız bir tur gizler: seçilen kontrol sıklığı
 * (15 sn, 30 sn, 1 dk...) dolunca, pişirme hâlâ gerekiyorsa kart geri gelir.
 * Kalıcı susturma yok; o ürün başına erteleme. Bilinen durum için ürün başına 1-4 saat ertelenebiliyor
 * (bu tarayıcıda, chrome.storage). Fırın sayfası yalnız düğmeyle açılıyor.
 * Simülasyon gerçek kartın aynısı (erteleme dahil, ama yalnız o gösterim için);
 * 20 sn sürüyor, sağ üstteki çarpıyla erken kapanıyor. Bu sırada gelen gerçek
 * veri bekletiliyor, simülasyon bitince çiziliyor.
 * Panelin stilleriyle karışmasın diye gölge DOM içinde.
 * ============================================================================
 */
(function (global) {
    'use strict';

    var JBA = global.JBA;
    if (!JBA) return;

    var PANO_YOLU = /^\/r\/[a-f0-9]{24}\/dashboard\/orders\/?$/;
    var DILIM_SIRA = { 8: 0, 12: 1, 16: 2, 20: 3 };
    var DILIM_AD = ['08:00-12:00', '12:00-16:00', '16:00-20:00', '20:00-24:00'];
    var EKMEK_SINIRI = 10;
    var ERTELE_ANAHTARI = 'jbaFirinErtele';
    var ERTELE_SAATLER = [1, 2, 3, 4];

    var etkin = false;
    var panoAcik = false;   // daralmış başlar; başlık ya da okla açılır (sayfa yenilenince yine kapalı)
    /* Asistan ayarı (jbaFirinPano): yeni uyarı gelince aç, açık kart kaç saniye sonra insin (0: inmez);
       acil: kartta ACİL PİŞİR varken geçerli süre */
    var panoAyar = { ac: true, kucul: 300, acil: 300 };
    var acilVar = false;
    var kuculZamanlayici = null;
    /* Son çizimdeki uyarılar (ad|eylem|tür); null: sayfa açıldı, henüz veri gelmedi (ilk liste yeni sayılmaz) */
    var gorulen = null;
    var kap = null;
    var kok = null;
    var son = { liste: [] };
    var simZamanlayici = null;
    /* Çarpıyla gizleme: bitişe kadar kart çizilmez, gelen veri saklanır */
    var gizliBitis = 0;
    var gizliZamanlayici = null;
    var aralikMs = 15000;
    /* Pişirme panelinin "Raf" sayısı API'de hangi alan: fırın sayfasında
       panel her açıldığında ölçülüp kaydediliyor (firin-pisirme.js). */
    var rafAlani = 'available';
    /* Ürün adı → erteleme bitişi (ms) */
    var ertele = {};
    /* PİŞİRME GEREKLİ satırları da bildirilsin mi (Asistan > Fırın, varsayılan kapalı) */
    var gerekliGoster = false;
    var gizliTurler = {};   // Asistan ayarı: bildirimde kapatılan uyarı türleri (jbaFirinGizli)

    var IKON_SAAT = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 6.5V10l2.5 1.5"/></svg>';
    var IKON_X = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 6 8 8M14 6l-8 8"/></svg>';
    var IKON_GECMIS = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.8 10a6.2 6.2 0 1 0 1.8-4.4"/><path d="M3.6 3.8v3.4H7"/><path d="M10 6.8V10l2.2 1.4"/></svg>';
    var IKON_DUR = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m5.1 5.1 9.8 9.8"/></svg>';

    var STIL = [
        ':host { all: initial; }',
        '.pano, .gecmis { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 13px; line-height: 18px; color: #111827;',
        '  box-sizing: border-box; background: #fff; border-radius: 16px; }',
        '.pano { position: fixed; top: 80px; right: 24px; z-index: 2147483000; width: 340px; max-width: calc(100vw - 32px);',
        '  padding: 12px; overflow: hidden; box-shadow: 0 24px 60px rgba(16,24,40,.18), 0 0 0 1px rgba(217,119,6,.28);',
        '  animation: gir 220ms cubic-bezier(.22,1,.36,1); display: flex; flex-direction: column; max-height: calc(100vh - 104px); }',
        '.pano *, .pano *::before, .gecmis *, .gecmis *::before { box-sizing: border-box; }',
        '.pano::before { content: ""; position: absolute; inset: 0; border-radius: 16px; pointer-events: none;',
        '  box-shadow: inset 0 0 0 2px rgba(217,119,6,.55); animation: nabiz 1.8s ease-out infinite; }',
        '@keyframes gir { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }',
        '@keyframes nabiz { 0% { opacity: 1; } 70% { opacity: 0; } 100% { opacity: 0; } }',
        'button { font-family: inherit; }',
        'button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }',

        /* Başlık */
        '.ust { flex: none; display: flex; align-items: center; gap: 4px; }',
        /* Başlık düğmesi: ikon + başlık + özet; basınca liste açılır/kapanır */
        '.bas { flex: 1; min-width: 0; margin: -4px 0 -4px -4px; padding: 4px; border: 0; border-radius: 12px; background: transparent; color: inherit; text-align: left;',
        '  cursor: pointer; display: flex; align-items: center; gap: 12px; transition: background 100ms; }',
        '.bas:hover { background: rgba(17,24,39,.04); }',
        '.ikon { position: relative; flex: none; width: 28px; height: 28px; border-radius: 9px; background: #fff6e8; color: #d97706; display: grid; place-items: center; }',
        '.ikon svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }',
        '.ikon i { position: absolute; top: -2px; right: -2px; width: 10px; height: 10px; border-radius: 999px; background: #d92d20; box-shadow: 0 0 0 2px #fff; animation: nokta 1.2s ease-in-out infinite; }',
        '@keyframes nokta { 50% { transform: scale(.7); opacity: .6; } }',
        '.metin { flex: 1; min-width: 0; display: block; }',
        '.baslik { margin: 0; display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; line-height: 18px; white-space: nowrap; }',
        '.sim { padding: 2px 8px; border-radius: 999px; background: #eef2ff; color: #4338ca; font-size: 10px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; line-height: 14px; }',
        '.alt { display: block; margin: 0; font-size: 12px; line-height: 16px; color: #667085; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
        '.alt b { color: #b45309; font-weight: 700; }',
        '.kapat, .gecmis__kapat { flex: none; width: 32px; height: 32px; border: 0; border-radius: 999px; background: transparent; color: #667085; cursor: pointer;',
        '  display: grid; place-items: center; transition: background 100ms, color 100ms; }',
        '.kapat { margin: -4px -4px -4px 0; }',
        '.daralt { flex: none; width: 32px; height: 32px; margin: -4px 0; border: 0; border-radius: 999px; background: transparent; color: #667085; cursor: pointer;',
        '  display: grid; place-items: center; transition: background 100ms, color 100ms; }',
        '.daralt:hover { background: rgba(17,24,39,.06); color: #111827; }',
        '.daralt svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;',
        '  transition: transform 180ms cubic-bezier(.4,0,.2,1); }',
        '.pano.is-acik .daralt svg { transform: rotate(180deg); }',
        /* Gövde (liste, ertelenen, fırın sayfası düğmesi): daralmışken satır 0, açılınca içerik boyu */
        '.govde { flex: 0 1 auto; min-height: 0; display: grid; grid-template-rows: 0fr; transition: grid-template-rows 180ms cubic-bezier(.4,0,.2,1); }',
        '.pano.is-acik .govde { grid-template-rows: 1fr; }',
        '.govde__ic { min-height: 0; overflow: hidden; display: flex; flex-direction: column; visibility: hidden; transition: visibility 0s linear 180ms; }',
        '.pano.is-acik .govde__ic { visibility: visible; transition-delay: 0s; }',
        '.kapat:hover, .gecmis__kapat:hover { background: rgba(17,24,39,.06); color: #111827; }',
        '.kapat svg, .gecmis__kapat svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }',

        /* Liste: bütün ürünler, kaydırılır */
        '.liste { list-style: none; margin: 8px -4px 0; padding: 0 4px 2px; display: flex; flex-direction: column; gap: 8px; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }',

        /* Kart: pişirme önerileri sayfasının tonları (yumuşak zemin, solda kalın şerit).
           Çıkar + pişir kartında şeridin üstü mor (çıkış), altı pişirmenin rengi. */
        '.kart { --kenar: #f59e0b; --zemin: #fffbeb; --hap: #fef3c7; --hap-yazi: #b45309; --pis: #b45309; --pis-kenar: #f59e0b;',
        '  position: relative; flex: none; border-radius: 12px; background: var(--zemin); overflow: hidden; }',
        '.kart::before { content: ""; position: absolute; z-index: 1; left: 0; top: 0; bottom: 0; width: 6px; background: var(--kenar); pointer-events: none; }',
        '.kart.cift::before { background: linear-gradient(#7c3aed 50%, var(--pis-kenar) 50%); }',
        '.kart.k-kirmizi { --kenar: #ef4444; --zemin: #fef2f2; --hap: #fee2e2; --hap-yazi: #b42318; }',
        /* Atığa çık: mor. Pişirme kırmızı kalır, ikisi karışmasın */
        '.kart.k-mor { --kenar: #7c3aed; --zemin: #f5f3ff; --hap: #ede9fe; --hap-yazi: #6d28d9; }',
        '.kart.k-mavi { --kenar: #3b82f6; --zemin: #eff6ff; --hap: #dbeafe; --hap-yazi: #1d4ed8; }',
        '.kart.k-gri { --kenar: #94a3b8; --zemin: #f8fafc; --hap: #e2e8f0; --hap-yazi: #475467; }',
        '.kart.p-kirmizi { --pis: #b42318; --pis-kenar: #ef4444; }',
        '.kart.p-sari { --pis: #b45309; --pis-kenar: #f59e0b; }',
        '.kart.p-mavi { --pis: #1d4ed8; --pis-kenar: #3b82f6; }',
        '.kart.p-gri { --pis: #475467; --pis-kenar: #94a3b8; }',

        /* Kapalı kart: görsel, ad ve tek eylem. Tıklayınca ayrıntı aşağı açılır, tekrar tıklayınca kapanır */
        '.ozet { width: 100%; margin: 0; padding: 8px 12px 8px 16px; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer;',
        '  display: grid; grid-template-columns: 36px minmax(0, 1fr) 20px; column-gap: 12px; align-items: center; transition: background 100ms; }',
        '.ozet:hover { background: rgba(17,24,39,.03); }',
        '.ozet:focus-visible { outline-offset: -2px; border-radius: 12px; }',
        '.gorsel { display: block; width: 36px; height: 36px; border-radius: 9px; background: #fff; object-fit: cover; }',
        '.ozet__metin { min-width: 0; display: block; }',
        '.ad { display: -webkit-box; margin: 0; font-size: 13px; font-weight: 600; line-height: 18px; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }',
        '.eylem { margin-top: 2px; display: flex; align-items: center; flex-wrap: wrap; gap: 0 8px; font-size: 15px; font-weight: 700; line-height: 20px; color: #111827; font-variant-numeric: tabular-nums; }',
        '.eylem b { font-weight: 700; }',
        '.e-cik { color: #7c3aed; }',
        '.e-pis { color: var(--pis); }',
        '.e-ayrac { color: #98a2b3; font-weight: 400; }',
        '.e-dur { color: var(--hap-yazi); display: inline-flex; align-items: center; gap: 4px; }',
        '.e-dur svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; }',
        '.yon { width: 20px; height: 20px; color: #667085; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;',
        '  transition: transform 180ms cubic-bezier(.4,0,.2,1); }',
        '.kart.is-acik .yon { transform: rotate(180deg); }',
        '.detay { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 180ms cubic-bezier(.4,0,.2,1); }',
        '.kart.is-acik .detay { grid-template-rows: 1fr; }',
        '.detay__ic { min-height: 0; overflow: hidden; padding: 0 12px 0 16px; visibility: hidden; transition: visibility 0s linear 180ms; }',
        '.kart.is-acik .detay__ic { visibility: visible; transition-delay: 0s; }',
        '.kart__bas { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 8px; padding-top: 4px; }',
        '.saatler { position: relative; overflow: hidden; flex: none; height: 28px; padding: 0 12px 0 8px; border: 0; border-radius: 999px; background: #fff; color: #344054;',
        '  box-shadow: inset 0 0 0 1px rgba(17,24,39,.12); font-size: 12px; font-weight: 600; line-height: 16px; display: inline-flex; align-items: center; gap: 4px;',
        '  cursor: pointer; transition: background 100ms, color 100ms; }',
        '.saatler:hover { background: #f4f6f9; color: #111827; }',
        '.saatler[aria-expanded="true"] { background: #111827; color: #fff; box-shadow: none; }',
        '.saatler svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }',
        '.etiket { flex: none; display: inline-flex; height: 20px; border-radius: 6px; overflow: hidden; font-size: 10px; font-weight: 700; letter-spacing: .04em; line-height: 20px; white-space: nowrap; }',
        '.etiket i { font-style: normal; padding: 0 8px; background: var(--hap); color: var(--hap-yazi); }',
        '.etiket i.m { background: #ede9fe; color: #6d28d9; }',
        '.etiket i.p { background: #fff; color: var(--pis); }',
        '.neden { margin: 8px 0 0; font-size: 12px; line-height: 16px; color: #344054; }',
        '.kayip { margin-top: 4px; color: #667085; }',
        '.kayip b { display: inline-block; margin-right: 4px; padding: 0 8px; border-radius: 999px; background: #eef2ff; color: #4338ca; font-size: 10px; font-weight: 700; line-height: 16px; }',
        '.uyari { margin-top: 8px; padding: 8px 12px; border-radius: 9px; background: var(--hap); color: var(--hap-yazi); font-size: 12px; line-height: 16px; display: flex; flex-direction: column; gap: 4px; }',
        '.uyari b { font-weight: 700; }',

        /* Atık tablosu: hangi saatte kaç pişti, kaçı satıldı, kaçı atık */
        '.atik { margin-top: 8px; padding: 4px 12px; border-radius: 9px; background: rgba(255,255,255,.75); }',
        '.atik table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }',
        '.atik col.c1 { width: 40%; }',
        '.atik th, .atik td { padding: 4px 0; text-align: center; font-size: 12px; line-height: 16px; }',
        '.atik th:first-child { text-align: left; white-space: nowrap; }',
        '.atik thead th { font-size: 10px; font-weight: 600; line-height: 14px; color: #667085; letter-spacing: .04em; }',
        '.atik tbody th { font-weight: 700; color: #111827; }',
        '.atik td { font-weight: 600; color: #344054; }',
        '.atik td.n { font-weight: 700; color: #7c3aed; }',
        '.atik .fz { margin-left: 4px; padding: 0 4px; border-radius: 6px; background: #fdecec; color: #d92d20; font-size: 10px; font-weight: 700; letter-spacing: .04em; vertical-align: 1px; }',

        /* Kartın altı: solda raf ve donuk, sağda erteleme. Açılınca süre seçenekleri aynı satırda */
        '.ertele { margin: 8px -12px 0 -16px; padding: 0 8px 0 16px; border-top: 1px solid rgba(17,24,39,.08); display: grid; grid-template-columns: minmax(0, 1fr); height: 40px; align-items: center; }',
        '.ertele > * { grid-area: 1 / 1; }',
        '.olcu { justify-self: start; display: flex; gap: 12px; font-size: 12px; line-height: 16px; color: #667085; font-variant-numeric: tabular-nums; transition: opacity 100ms, visibility 0s; }',
        '.olcu b { color: #111827; font-weight: 700; }',
        '.ertele__ac { justify-self: end; height: 32px; padding: 0 12px; border: 0; border-radius: 999px; background: transparent; color: #667085;',
        '  font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 4px; cursor: pointer; transition: background 100ms, color 100ms; }',
        '.ertele__ac:hover { background: rgba(17,24,39,.06); color: #111827; }',
        '.ertele svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }',
        '.ertele__secim { display: flex; align-items: center; gap: 4px; visibility: hidden; opacity: 0; transform: translateY(4px);',
        '  transition: opacity 140ms cubic-bezier(.22,1,.36,1), transform 140ms cubic-bezier(.22,1,.36,1), visibility 0s linear 140ms; }',
        '.ertele__etiket { flex: 1; min-width: 0; font-size: 12px; color: #667085; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
        '.ertele__sure { flex: none; min-width: 44px; height: 32px; padding: 0 8px; border: 1px solid rgba(17,24,39,.12); border-radius: 999px; background: #fff;',
        '  color: #111827; font-size: 12px; font-weight: 600; cursor: pointer; font-variant-numeric: tabular-nums; transition: border-color 100ms, background 100ms, color 100ms; }',
        '.ertele__sure:hover { border-color: #d97706; background: #fff6e8; color: #b45309; }',
        '.ertele__vazgec { flex: none; width: 32px; height: 32px; border: 0; border-radius: 999px; background: transparent; color: #667085; display: grid; place-items: center; cursor: pointer; }',
        '.ertele__vazgec:hover { background: rgba(17,24,39,.06); color: #111827; }',
        '.ertele[data-acik="1"] .ertele__ac, .ertele[data-acik="1"] .olcu { visibility: hidden; opacity: 0; }',
        '.ertele[data-acik="1"] .ertele__secim { visibility: visible; opacity: 1; transform: none; transition-delay: 0s; }',

        '.ertelenen { flex: none; margin: 8px 0 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: #667085; }',
        '.ertelenen button { height: 32px; padding: 0 12px; border: 0; border-radius: 999px; background: transparent; color: #b45309; font-size: 12px; font-weight: 600; cursor: pointer; }',
        '.ertelenen button:hover { background: #fff6e8; }',
        '.git { flex: none; width: 100%; height: 40px; margin-top: 8px; border: 0; border-radius: 9px; background: #d97706; color: #fff; font-size: 13px; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; transition: background 100ms; }',
        '.git:hover { background: #b45309; }',
        '.git svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }',
        '.sure { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: #6366f1; transform-origin: left; animation: sure linear forwards; }',
        '@keyframes sure { from { transform: scaleX(1); } to { transform: scaleX(0); } }',

        /* Dilim tablosu (firin-hesap.js dilimTablosuHtml): Pişirme ve Satış Saatleri penceresinde */
        '.jba-dt { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }',
        '.jba-dt th, .jba-dt td { padding: 2px; text-align: center; font-size: 11px; line-height: 16px; border-bottom: 1px solid rgba(17,24,39,.06); }',
        '.jba-dt thead th { font-size: 10px; font-weight: 600; color: #667085; }',
        '.jba-dt tbody th { text-align: left; font-weight: 600; color: #344054; width: 64px; }',
        '.jba-dt td { font-weight: 700; color: #111827; }',
        '.jba-dt .su { background: rgba(14,159,110,.1); color: #047857; }',
        '.jba-dt .top { border-left: 2px solid rgba(17,24,39,.1); font-weight: 800; width: 48px; }',
        '.jba-dt tbody tr:last-child th, .jba-dt tbody tr:last-child td { border-bottom: 0; }',

        /* Pişirme ve Satış Saatleri: panelin solunda küçük pencere, dar ekranda panelin üstünde */
        '.gecmis { position: fixed; z-index: 2147483001; top: 80px; right: 376px; width: 344px; max-height: calc(100vh - 104px); padding: 16px;',
        '  display: flex; flex-direction: column; box-shadow: 0 24px 60px rgba(16,24,40,.18), 0 0 0 1px rgba(16,24,40,.08);',
        '  animation: gecmisGir 140ms cubic-bezier(.22,1,.36,1); }',
        '@keyframes gecmisGir { from { opacity: 0; transform: translateX(8px); } to { opacity: 1; transform: none; } }',
        '@media (max-width: 799px) { .gecmis { right: 24px; width: 340px; max-width: calc(100vw - 32px); } }',
        '.gecmis__ust { flex: none; display: flex; align-items: center; gap: 12px; }',
        '.gecmis__gorsel { flex: none; display: block; width: 40px; height: 40px; border-radius: 9px; background: #f4f6f9; object-fit: cover; }',
        '.gecmis__baslik { flex: 1; min-width: 0; }',
        '.gecmis__baslik p { margin: 0; }',
        '.gecmis__ad { font-size: 13px; font-weight: 600; line-height: 18px; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }',
        '.gecmis__alt { font-size: 12px; line-height: 16px; color: #667085; }',
        '.gecmis__dt { flex: none; margin-top: 12px; padding: 4px 8px; border-radius: 9px; background: #f4f6f9; }',
        '.gecmis__fazla { flex: none; margin: 8px 0 0; padding: 8px 12px; border-radius: 9px; background: #fdecec; color: #d92d20; font-size: 12px; line-height: 16px; font-weight: 600; }',
        '.akis { list-style: none; margin: 8px -4px 0; padding: 0 4px; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }',
        '.ak-grup { position: sticky; top: 0; z-index: 1; padding: 8px 8px 4px; background: #fff; font-size: 10px; font-weight: 700; line-height: 14px; letter-spacing: .04em; color: #667085; }',
        '.ak { display: grid; grid-template-columns: 84px 8px minmax(0, 1fr) auto; align-items: center; column-gap: 8px; min-height: 32px; padding: 4px 8px;',
        '  border-radius: 9px; font-size: 12px; line-height: 16px; }',
        '.ak time { font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; white-space: nowrap; }',
        '.ak__nokta { width: 8px; height: 8px; border-radius: 999px; background: #98a2b3; }',
        '.ak--pisir .ak__nokta { background: #d97706; }',
        '.ak--satis .ak__nokta { background: #0e9f6e; }',
        '.ak--atik .ak__nokta { background: #7c3aed; }',
        '.ak__ad { min-width: 0; color: #344054; display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }',
        '.ak__etk { padding: 0 4px; border-radius: 6px; font-style: normal; font-size: 10px; font-weight: 700; line-height: 16px; letter-spacing: .02em; white-space: nowrap; }',
        '.ak__etk.ek { background: #fff6e8; color: #b45309; }',
        '.ak__etk.dl { background: #eff6ff; color: #1d4ed8; }',
        '.ak__etk.fz { background: #d92d20; color: #fff; }',
        '.ak__etk.sb { background: #e2e8f0; color: #475467; }',
        '.ak__n { font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; white-space: nowrap; }',
        '.ak__n span { font-weight: 400; color: #667085; }',
        '.ak.is-fazla { background: #fdecec; }',
        '.ak.is-fazla time, .ak.is-fazla .ak__n { color: #d92d20; }',
        '.ak.is-tahmini time { color: #667085; }',
        '.gecmis__bos { margin: 16px 0 4px; font-size: 12px; line-height: 16px; color: #667085; text-align: center; }',
        '.gecmis__not { flex: none; margin: 8px 0 0; font-size: 12px; line-height: 16px; color: #667085; }',

        '@media (prefers-reduced-motion: reduce) { .pano, .pano::before, .ikon i, .gecmis { animation: none; } .pano::before { opacity: .6; }',
        '  .ertele__secim, .ertele__ac, .ertele__sure, .olcu, .git, .saatler, .ozet, .yon, .detay, .detay__ic, .bas, .daralt, .daralt svg, .govde, .govde__ic { transition: none; } }'
    ].join('\n');

    var ETIKET = {
        'urgent-prep': 'ACİL PİŞİR', danger: 'ACİL PİŞİR', warning: 'PİŞİRME GEREKLİ', info: 'HAZIRLIK YAP',
        'ekmek-az': 'STOK AZ',
        cikar: 'RAFTAN ÇIKAR',
        oneri: 'ÖNERİ EKSİK',
        // Yeni yöntem (ortak/firin-motor.js)
        cikis: 'ATIĞA ÇIK',
        hazirlik: 'DİLİM HAZIRLIĞI',
        ek: 'EK PİŞİR',
        sinir: 'SINIR DOLDU',
        fazla: 'FAZLA PİŞİRİLDİ'
    };

    function kacir(t) {
        return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function sayi(v) {
        var n = Number(v);
        return Number.isFinite(n) ? Math.round(n) : 0;
    }

    // ==================================================================
    // Hesap: panel verisi → bildirim listesi
    // ==================================================================

    function dilimSirasi(bas) {
        var saat = Number(String(bas || '').slice(11, 13));
        return Object.prototype.hasOwnProperty.call(DILIM_SIRA, saat) ? DILIM_SIRA[saat] : -1;
    }

    function rafDegeri(u) {
        if (typeof u.raf !== 'number') return null;
        return rafAlani === 'available+reserve' ? u.raf + (Number(u.rezerv) || 0) : u.raf;
    }

    /* API cevabını pişirme panelinin ürün biçimine çevirir: dört dilimin
       önerisi (Pişir N) ve şu anki dilimin raf/donuk sayısı. */
    function urunlereCevir(dilimler, simdi) {
        var suan = JBA.firinHesap.dilim(new Date(simdi).getHours()).index;
        var ada = {};
        var sira = [];
        // Yeni yöntem: bütün dilimlerin pişeni (04-08 dahil); parti defteri bu toplamın artışıyla açılır
        var ham = {};
        (dilimler || []).forEach(function (d) {
            (d.urunler || []).forEach(function (u) {
                if (u && typeof u.ad === 'string' && u.ad) ham[u.ad] = (ham[u.ad] || 0) + Math.max(0, Number(u.pisen) || 0);
            });
        });
        (dilimler || []).forEach(function (d) {
            var i = dilimSirasi(d.bas);
            if (i < 0) return;
            (d.urunler || []).forEach(function (u) {
                if (!u || typeof u.ad !== 'string' || !u.ad) return;
                var p = ada[u.ad];
                if (!p) {
                    p = ada[u.ad] = { name: u.ad, imgSrc: u.gorsel || '', currentStock: 0, frozenStock: 0,
                        recommendations: [0, 0, 0, 0], pisenler: [0, 0, 0, 0], satislar: [0, 0, 0, 0], stokOkundu: false, _stokDilim: -1,
                        pisenHam: ham[u.ad] || 0, id: '', dilimVar: [false, false, false, false] };
                    sira.push(u.ad);
                }
                if (!p.id && u.id) p.id = u.id;
                p.dilimVar[i] = true;
                p.recommendations[i] = Number(u.oneri) || 0;
                // Panelin o dilimde pişirildi saydığı adet (yeni yöntem öneriye uyumu buradan izler)
                p.pisenler[i] = Math.max(0, Number(u.pisen) || 0);
                p.satislar[i] = Math.max(0, Number(u.satis) || 0);
                var raf = rafDegeri(u);
                // Stok önce şu anki dilimden; yoksa ilk bulunan dilimden
                if (raf !== null && typeof u.donuk === 'number' && p._stokDilim !== suan && (!p.stokOkundu || i === suan)) {
                    p.currentStock = raf;
                    p.frozenStock = u.donuk;
                    p.stokOkundu = true;
                    p._stokDilim = i;
                }
            });
        });
        return sira.map(function (ad) { return ada[ad]; });
    }

    function ekmekSatirlari(stoklu, suan) {
        var liste = [];
        stoklu.forEach(function (p) {
            if (!JBA.firinHesap.ekmekMi(p.name)) return;
            var raf = Math.max(0, Number(p.currentStock) || 0);
            if (raf > EKMEK_SINIRI) return;
            var hedef = Number(p.recommendations[suan]) || 0;
            var eksik = Math.max(0, hedef - raf);
            // Yazı pişirme panelindeki ekmek satırının aynısı (firin-hesap.js, bread-taze)
            liste.push({
                ad: p.name, gorsel: p.imgSrc, raf: raf, donuk: null, oneri: hedef,
                pisir: eksik, ekmek: true,
                seviye: eksik ? 'warning' : 'ekmek-az',
                sebep: eksik
                    ? 'Rafta ' + raf + ', dilim hedefi ' + hedef + '. ' + eksik + ' adet üretilmeli.'
                    : 'Rafta ' + raf + ', dilim hedefi ' + hedef + '.',
                oneriler: p.recommendations.slice(0, 4)
            });
        });
        return liste;
    }

    /* Panelin önerisinden kaybolan ürün (ortak/firin-hafiza.js): kartta "Öneride Yok" ve kaynağı */
    function kayipAlanlari(p) {
        var not = JBA.firinHesap.kayipNotu(p);
        return { onerideYok: !!p.onerideYok, tahmini: !!p.tahmini, kayipNot: not };
    }

    /* YENİ YÖNTEM: hesap moduller/firin-hesap.js yeniOneriler (pişirme paneliyle ortak) */
    function yeniYontemListesi(stoklu, simdi, suan) {
        var liste = JBA.firinHesap.yeniOneriler(stoklu, JBA.firinHesap.ayarlar(), null, simdi).map(function (r) {
            return Object.assign({
                ad: r.name, gorsel: r.imgSrc, raf: r.currentStock, donuk: r.frozenStock, oneri: r.currentTarget,
                pisir: r.amountToCook, eskiCikar: r.eskiCikar, seviye: r.alertLevel, sebep: r.reason,
                donukYok: r.displayKind === 'bread-no-frozen',
                oneriler: r.recommendations.slice(0, 4), satislar: (r.satislar || []).slice(0, 4),
                pisenler: (r.pisenler || []).slice(0, 4),
                // Alarm sesi (arka-plan/firin-ses.js) yeni yöntemde yalnız raf 0 ve acil pişirmede
                sadeceOneri: r.sadeceOneri, yeni: true,
                // Atık tablosu: hangi saatte kaç pişti, kaçı satıldı, kaçı atık; altta yeni dilimin pişirmesi
                cikisPartileri: r.motor && r.motor.cikisPartileri, yeniDilim: r.motor && r.motor.yeniDilim,
                sebepKisa: r.motor && r.motor.sebepKisa, tur: r.motor && r.motor.tur,
                // Fazla pişirme: öneri ve ek sınırının üstünde pişen adet rafta ("Ekleme Yapma")
                fazla: r.motor && r.motor.fazla, fazlaCumle: r.motor && r.motor.fazlaCumle, fazlaSonuc: r.motor && r.motor.fazlaSonuc,
                acil: !!(r.motor && r.motor.acil)
            }, kayipAlanlari(r), JBA.firinHesap.gunToplamlari(r));
        });
        var SIRA = { danger: 0, 'urgent-prep': 0, cikis: 1, warning: 1, fazla: 2, ek: 2, oneri: 2, hazirlik: 3, 'ekmek-az': 3, sinir: 4 };
        return liste.concat(ekmekSatirlari(stoklu, suan)).sort(function (a, b) {
            return ((SIRA[a.seviye] || 1) - (SIRA[b.seviye] || 1)) || (a.raf - b.raf) || (b.oneri - a.oneri);
        });
    }

    /* Bildirime girenler:
         - Donuktan pişen: pişirme panelinin ACİL (raf 0, sonraki dilime acil
           hazırlık) ve KRİTİK (raf < hedefin dörtte biri) satırları.
           Panel ikisini de kırmızı `danger` / `urgent-prep` olarak işaretliyor.
         - Taze üretim ekmek: rafta EKMEK_SINIRI ve altı. */
    function bildirimListesi(urunler, simdi) {
        // `bos`: listeden düşmüş, rafı da donuğu da bitmiş ürün; yapılacak iş yok
        var stoklu = urunler.filter(function (p) { return p.stokOkundu && !p.bos; });
        var suan = JBA.firinHesap.dilim(new Date(simdi).getHours()).index;
        if (JBA.firinHesap.yontem().ad === 'yeni') return yeniYontemListesi(stoklu, simdi, suan);
        var liste = JBA.firinHesap.oneriler(stoklu, JBA.firinHesap.ayarlar(), simdi)
            .filter(function (r) {
                return !r.displayKind && r.amountToCook > 0 && r.frozenStock > 0 &&
                    (r.alertLevel === 'danger' || r.alertLevel === 'urgent-prep' || (gerekliGoster && r.alertLevel === 'warning'));
            })
            .map(function (r) {
                return Object.assign({
                    ad: r.name, gorsel: r.imgSrc, raf: r.currentStock, donuk: r.frozenStock,
                    oneri: r.currentTarget, pisir: r.amountToCook, seviye: r.alertLevel,
                    // Hafif eksik: kartta görünür, kritik alarm sesi çalmaz (arka-plan/firin-ses.js)
                    hafif: r.alertLevel === 'warning',
                    sebep: r.reason, oneriler: r.recommendations.slice(0, 4), satislar: (r.satislar || []).slice(0, 4),
                    pisenler: (r.pisenler || []).slice(0, 4)
                }, kayipAlanlari(r), JBA.firinHesap.gunToplamlari(r));
            });
        liste = liste.concat(ekmekSatirlari(stoklu, suan));
        var SIRA = { danger: 0, 'urgent-prep': 0, warning: 1, 'ekmek-az': 3 };
        return liste.sort(function (a, b) {
            return ((SIRA[a.seviye] || 1) - (SIRA[b.seviye] || 1)) || (a.raf - b.raf) || (b.oneri - a.oneri);
        });
    }

    /* Simülasyon: gerçek ürünlerden rastgele 1-4 tanesinin rafı boşaltılıyor,
       hesap yine gerçek hesap. */
    function simUrunleri(urunler, simdi) {
        var suan = JBA.firinHesap.dilim(new Date(simdi).getHours()).index;
        var adaylar = urunler.slice();
        for (var i = adaylar.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var t = adaylar[i]; adaylar[i] = adaylar[j]; adaylar[j] = t;
        }
        var adet = 1 + Math.floor(Math.random() * Math.min(4, adaylar.length));
        var secilen = {};
        adaylar.slice(0, adet).forEach(function (p) { secilen[p.name] = true; });
        return urunler.map(function (p) {
            var k = JSON.parse(JSON.stringify(p));
            if (!secilen[k.name]) { k.stokOkundu = false; return k; }
            k.stokOkundu = true;
            if (JBA.firinHesap.ekmekMi(k.name)) { k.currentStock = Math.floor(Math.random() * (EKMEK_SINIRI + 1)); return k; }
            if (!k.recommendations[suan]) k.recommendations[suan] = 4 + Math.floor(Math.random() * 9);
            // Raf 0 ya da hedefin beşte birinin altı: panelin kritik saydığı aralık
            k.currentStock = Math.random() < 0.5 ? 0 : Math.floor((k.recommendations[suan] - 1) / 5);
            if (!(k.frozenStock > 0)) k.frozenStock = 6 + Math.floor(Math.random() * 35);
            return k;
        });
    }

    function ertelenmisMi(ad, simdi) {
        return (ertele[ad] || 0) > (simdi || Date.now());
    }

    /* Gün sonu (23:30-23:59): rafta stoğu olan fırın ürünleri, ekmek hariç.
       Satılmayacakları için raftan çıkarılmaları gerekiyor. */
    function cikarilacaklar(urunler, simdi) {
        var suan = JBA.firinHesap.dilim(new Date(simdi).getHours()).index;
        return urunler
            .filter(function (p) { return p.stokOkundu && !JBA.firinHesap.ekmekMi(p.name) && (Number(p.currentStock) || 0) > 0; })
            .map(function (p) {
                var raf = Math.round(Number(p.currentStock) || 0);
                return {
                    ad: p.name, gorsel: p.imgSrc, raf: raf, donuk: p.frozenStock, oneri: Number(p.recommendations[suan]) || 0,
                    pisir: raf, seviye: 'cikar', cikar: true,
                    sebep: 'Gün sonu: rafta ' + raf + ' adet var.', oneriler: p.recommendations.slice(0, 4),
                    onerideYok: !!p.onerideYok, tahmini: !!p.tahmini, kayipNot: JBA.firinHesap.kayipNotu(p)
                };
            })
            .sort(function (a, b) { return b.raf - a.raf; });
    }

    function hesapla(sonuc, sim, mod) {
        var simdi = Date.now();
        var panelde = urunlereCevir(sonuc.dilimler, simdi);
        var urunler = sonuc.urunler || panelde;
        var cikar = mod === 'cikar' && !sim;
        var liste = cikar ? cikarilacaklar(urunler, simdi)
            : bildirimListesi(sim ? simUrunleri(urunler, simdi) : urunler, simdi);
        var ertelenen = 0;
        // Pişirme ve Satış Saatleri penceresi: ürünün bugünkü olay kaydı (defter, ortak/firin-motor.js)
        var M = global.FirinMotor;
        var D = !sim && M && M.olaylar && JBA.firinHesap.defter ? JBA.firinHesap.defter() : null;
        if (D) liste.forEach(function (u) { u.olaylar = M.olaylar(D, u.ad); });
        var gizlenen = 0;
        if (!sim) liste.forEach(function (u) {
            // Fırın sesi (arka-plan/firin-ses.js) ertelenen ürün için kritik alarm çalmaz
            if (ertelenmisMi(u.ad, simdi)) { u.ertelendi = true; ertelenen++; }
            else if (!cikar && turGizliMi(u)) gizlenen++;
        });
        return {
            ok: true,
            liste: liste,
            gorunenSayisi: liste.length - ertelenen - gizlenen,
            ertelenenSayisi: ertelenen,
            urunSayisi: urunler.length,
            // Fırın sesi (arka-plan/firin-ses.js) satılan ürünü bu adlarla tanır
            adlar: sim ? undefined : urunler.map(function (p) { return p.name; }),
            // Taze üretim (donuk stoku olmayan Ekmek (N g) gibi): satış sesi ve alarm çalmaz.
            // Donuğu o an 0 olan sıradan ürün sayılmaz; kritik olan tam da o.
            tazeAdlar: sim ? undefined : urunler.filter(function (p) {
                return JBA.firinHesap.ekmekMi(p.name);
            }).map(function (p) { return p.name; }),
            stokluSayisi: urunler.filter(function (p) { return p.stokOkundu; }).length,
            // La Lorraine ürünleri: listeden düşünce tanınsın diye arka plan saklar (firin-tedarik.js).
            // Yalnız panelin kendi listesi: geri konan ürün "listede görüldü" sayılmaz
            laLorraine: sim ? undefined : panelde.filter(function (p) { return JBA.firinHesap.laLorraineMi(p.name); })
                .map(function (p) { return { ad: p.name, gorsel: p.imgSrc || '', oneriler: p.recommendations.slice(0, 4) }; }),
            dilimler: DILIM_AD,
            simdiki: JBA.firinHesap.dilim(new Date(simdi).getHours()).index,
            mod: cikar ? 'cikar' : 'pisir',
            // Panelin önerisinden kaybolup geri konanlar ve panelin dilimleri (durum satırı, tanı)
            eklenen: sim ? undefined : (sonuc.eklenen || []),
            panelDilim: (sonuc.dilimler || []).map(function (d) { return String(d.bas || '').slice(0, 16) + ' ' + (d.urunler || []).length; })
        };
    }

    /**
     * Satırın uyarı türleri (Asistan > Fırın Bildirimi tikleri). Acil pişirme ve
     * türü bilinmeyen satır her zaman gelir; birden çok türü olan satır biri açıksa gelir.
     */
    function uyariTurleri(u) {
        if (u.acil || u.seviye === 'danger' || u.seviye === 'urgent-prep' || u.cikar) return [];
        var t = [];
        if (u.ekmek) return ['ekmek'];
        if (sayi(u.eskiCikar) > 0) t.push('cikis');
        if (u.seviye === 'fazla') t.push('fazla');
        if (u.tur === 'sinir') t.push('sinir');
        if (sayi(u.pisir) > 0) {
            if (u.tur === 'ek') t.push('ek');
            else if (u.tur === 'hazirlik') t.push('hazirlik');
            else if (u.tur === 'dilim') t.push('oneri');
            else return [];
        }
        return t;
    }

    function turGizliMi(u) {
        var t = uyariTurleri(u);
        return t.length > 0 && t.every(function (x) { return gizliTurler[x]; });
    }

    function gizliOku(sonra) {
        try {
            chrome.storage.local.get('jbaFirinGizli', function (r) {
                void chrome.runtime.lastError;
                var l = r && r.jbaFirinGizli && Array.isArray(r.jbaFirinGizli.turler) ? r.jbaFirinGizli.turler : [];
                gizliTurler = {};
                l.forEach(function (x) { gizliTurler[x] = true; });
                if (sonra) sonra();
            });
        } catch (e) { /* yetim bağlam */ }
    }

    // ==================================================================
    // Erteleme
    // ==================================================================

    function erteleOku(sonra) {
        try {
            chrome.storage.local.get(ERTELE_ANAHTARI, function (r) {
                void chrome.runtime.lastError;
                var k = (r && r[ERTELE_ANAHTARI]) || {};
                var simdi = Date.now();
                ertele = {};
                Object.keys(k).forEach(function (ad) { if (Number(k[ad]) > simdi) ertele[ad] = Number(k[ad]); });
                if (sonra) sonra();
            });
        } catch (e) { if (sonra) sonra(); }
    }

    function erteleYaz() {
        var k = {};
        var simdi = Date.now();
        Object.keys(ertele).forEach(function (ad) { if (ertele[ad] > simdi) k[ad] = ertele[ad]; });
        try { chrome.storage.local.set({ [ERTELE_ANAHTARI]: k }); } catch (e) { /* yetim bağlam */ }
    }

    // ==================================================================
    // Çizim
    // ==================================================================

    /* Aynı köşedeki diğer kartlar (günlük sayım) fırın kartının altına dizilsin
       diye kartın alt kenarı sayfaya yazılır: <html data-jba-firin-alt="px"> */
    var boyGozcu = null;
    function altKenariYaz() {
        var p = kok && kok.querySelector('.pano');
        if (p) document.documentElement.setAttribute('data-jba-firin-alt', String(Math.round(p.getBoundingClientRect().bottom)));
        else document.documentElement.removeAttribute('data-jba-firin-alt');
    }

    function kaldir() {
        clearTimeout(simZamanlayici);
        simZamanlayici = null;
        clearTimeout(kuculZamanlayici);
        kuculZamanlayici = null;
        if (boyGozcu) { boyGozcu.disconnect(); boyGozcu = null; }
        document.documentElement.removeAttribute('data-jba-firin-alt');
        if (kap) kap.remove();
        kap = null;
        kok = null;
        kartImza = '';
        gecmisImza = '';
    }

    /** Süresi dolan partiler: hangi saatte pişti, kaç adet, kaçı satıldı, kaçı atık (fazla pişirme işaretli) */
    function atikHtml(u) {
        var P = Array.isArray(u.cikisPartileri) ? u.cikisPartileri : [];
        var M = global.FirinMotor;
        if (!P.length || !M) return '';
        return '<div class="atik"><table><colgroup><col class="c1"><col><col><col></colgroup>' +
            '<thead><tr><th>PİŞTİ</th><th>ADET</th><th>SATILDI</th><th>ATIK</th></tr></thead><tbody>' +
            P.map(function (g) {
                return '<tr><th>' + (g.tahmini ? '--:--' : kacir(M.saatYazi(g.z))) + (g.fazla ? '<span class="fz">FAZLA</span>' : '') + '</th>' +
                    '<td>' + sayi(g.pisen) + '</td><td>' + sayi(g.satilan) + '</td><td class="n">' + sayi(g.kalan) + '</td></tr>';
            }).join('') + '</tbody></table></div>';
    }

    /* Kartın zemini aciliyeti söyler (pişirme önerileri sayfasının renkleri): atığa çık mor,
       acil pişirme kırmızı; ek ve fazla sarı; öneri ve hazırlık mavi. Çıkış kartında Pişir kırmızı. */
    function kartRengi(u) {
        var s = u.seviye;
        if (s === 'cikis' || s === 'cikar') return 'mor';
        if (s === 'danger' || s === 'urgent-prep') return 'kirmizi';
        if (s === 'warning' || s === 'ek' || s === 'ekmek-az' || s === 'fazla') return 'sari';
        if (s === 'sinir') return 'gri';
        return 'mavi';
    }
    function pisirmeRengi(u) {
        // Çıkış kartında pişirme payı (şerit yarısı, "Pişir" yazısı) kırmızı
        if (u.seviye === 'cikis') return 'kirmizi';
        return kartRengi(u);
    }

    /* Açık (genişletilmiş) kartlar: yeniden çizimde açık kalır */
    var acikKartlar = {};

    function erteleHtml(olcu) {
        return '<div class="ertele" data-acik="0">' +
            '<span class="olcu">' + olcu + '</span>' +
            '<button type="button" class="ertele__ac" aria-expanded="false">' + IKON_SAAT + '<span>Ertele</span></button>' +
            '<div class="ertele__secim" role="group" aria-label="Bu ürünün bildirimini ertele">' +
                '<span class="ertele__etiket">Şu süre gösterme</span>' +
                ERTELE_SAATLER.map(function (s) {
                    return '<button type="button" class="ertele__sure" data-sa="' + s + '" tabindex="-1">' + s + ' sa</button>';
                }).join('') +
                '<button type="button" class="ertele__vazgec" aria-label="Vazgeç" tabindex="-1">' + IKON_X + '</button>' +
            '</div>' +
        '</div>';
    }

    var IKON_ASAGI = '<svg class="yon" viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 8 4.5 4.5L14.5 8"/></svg>';

    /** Kart: kapalıyken görsel, ad ve tek eylem. Açılınca Pişirme ve Satış Saatleri, neden, atık tablosu, raf ve erteleme */
    function kartHtml(u, n) {
        var cik = u.cikar ? sayi(u.raf) : sayi(u.eskiCikar);
        var pis = u.cikar ? 0 : sayi(u.pisir);
        var cift = cik > 0 && pis > 0;
        var acik = !!acikKartlar[u.ad];
        var id = 'jba-fd-' + n;
        var gorsel = /^https:\/\//.test(u.gorsel || '')
            ? '<img class="gorsel" src="' + kacir(u.gorsel) + '" alt="">'
            : '<span class="gorsel"></span>';
        var eylem = u.seviye === 'fazla' ? '<b class="e-dur">' + IKON_DUR + 'Ekleme Yapma</b>'
            : cift ? '<b class="e-cik">' + cik + ' Çıkar</b><span class="e-ayrac">·</span><b class="e-pis">' + pis + ' Pişir</b>'
            : cik ? '<b class="e-cik">' + cik + (u.cikar ? ' Adet Çıkar' : ' Adet Atığa Çık') + '</b>'
            : u.seviye === 'sinir' ? 'Raf Boş'
            : u.donukYok ? 'Donukta Stok Yok'
            : u.ekmek && !pis ? sayi(u.raf) + ' Adet Kaldı'
            : '<b class="e-pis">' + pis + ' Adet Pişir</b>';
        var etiket = cift ? '<span class="etiket"><i class="m">ÇIKAR</i><i class="p">PİŞİR</i></span>'
            : '<span class="etiket"><i>' + kacir(ETIKET[u.seviye] || 'PİŞİRME GEREKLİ') + '</i></span>';
        var fazla = u.seviye === 'fazla';
        var neden = fazla ? (u.fazlaCumle || 'Öneriden fazla pişirildi.') + ' Rafta ' + sayi(u.raf) + ' var.' : (u.sebepKisa || u.sebep || '');
        var uyari = fazla ? '<div class="uyari"><span>' + kacir(u.fazlaSonuc || 'Satılmayan her adet atık olur, parası bize yansır.') + '</span>' +
            '<b>Raf biterse tane tane pişir, toplu pişirme yapma.</b></div>' : '';
        var olcu = '<span>Raf <b>' + sayi(u.raf) + '</b></span>' +
            (u.ekmek ? '<span>Hedef <b>' + sayi(u.oneri) + '</b></span>' : '<span>' + (u.listeDisi ? 'Gelen' : 'Donuk') + ' <b>' + sayi(u.donuk) + '</b></span>');
        return '<li class="kart k-' + kartRengi(u) + ' p-' + pisirmeRengi(u) + (cift ? ' cift' : '') + (acik ? ' is-acik' : '') + '" data-ad="' + kacir(u.ad) + '">' +
            '<button type="button" class="ozet" aria-expanded="' + acik + '" aria-controls="' + id + '">' + gorsel +
                '<span class="ozet__metin"><span class="ad" title="' + kacir(u.ad) + '">' + kacir(u.ad) + '</span><span class="eylem">' + eylem + '</span></span>' +
                IKON_ASAGI +
            '</button>' +
            '<div class="detay" id="' + id + '"><div class="detay__ic">' +
                '<div class="kart__bas">' +
                    '<button type="button" class="saatler" aria-haspopup="dialog" aria-expanded="' + (gecmisAd === u.ad) + '">' + IKON_GECMIS + '<span>Pişirme ve Satış Saatleri</span></button>' +
                    etiket +
                '</div>' +
                (neden ? '<p class="neden">' + kacir(neden) + '</p>' : '') +
                (u.kayipNot ? '<p class="neden kayip">' + (u.onerideYok ? '<b>Öneride Yok</b>' : '') + kacir(u.kayipNot) + '</p>' : '') +
                atikHtml(u) + uyari + erteleHtml(olcu) +
            '</div></div>' +
        '</li>';
    }

    // ==================================================================
    // Pişirme ve Satış Saatleri penceresi
    // ==================================================================

    var gecmisAd = null;
    var gecmisImza = '';

    function kartBul(ad) {
        if (!kok || ad == null) return null;
        var l = kok.querySelectorAll('.kart');
        for (var i = 0; i < l.length; i++) if (l[i].getAttribute('data-ad') === ad) return l[i];
        return null;
    }

    /** Ürünün bugünkü pişirme, satış ve atık olayları saat sırasıyla; öneri üstü pişirme kırmızı */
    function gecmisHtml(u) {
        var M = global.FirinMotor;
        var O = u.olaylar && Array.isArray(u.olaylar.liste) ? u.olaylar : { bas: 0, liste: [] };
        var gorsel = /^https:\/\//.test(u.gorsel || '')
            ? '<img class="gecmis__gorsel" src="' + kacir(u.gorsel) + '" alt="">' : '<span class="gecmis__gorsel"></span>';
        var dt = JBA.firinHesap.dilimTablosuHtml({ recommendations: u.oneriler || [], pisenler: u.pisenler, satislar: u.satislar, tahmini: !!(u.listeDisi || u.tahmini) },
            typeof son.simdiki === 'number' ? son.simdiki : -1);
        var satir = [];
        var grup = null;
        var ustu = 0;
        var bilinmezVar = false;
        if (M) O.liste.forEach(function (o) {
            var g = M.dilimNo(M.dakika(o.z));
            if (g !== grup) {
                grup = g;
                satir.push('<li class="ak-grup">' + (g < 0 ? '08:00 ÖNCESİ' : (DILIM_AD[g] || '')) + '</li>');
            }
            // Saat yalnız kesinse: pişirme Ürün Hareketleri'nden (okunuyorsa), satış hareketten ya da canlı gözlemden
            var bilinmez = o.tur === 'pisir' ? (O.pm ? !o.kesin : o.tahmini) : (o.tur === 'satis' && o.tahmini);
            if (bilinmez) bilinmezVar = true;
            var saat = bilinmez ? '--:--' : M.saatYazi(o.z) + (o.zSon && o.zSon - o.z >= 60000 ? '-' + M.saatYazi(o.zSon) : '');
            var ad;
            var etk = '';
            var fz = false;
            if (o.tur === 'pisir') {
                ad = 'Pişirildi';
                // Ek: hak içinde (tolerans ya da raf boşken tek adet). Fazla: gereksiz pişen kısım.
                if (o.ek > 0) etk = '<em class="ak__etk ek">Ek +' + o.ek + '</em>';
                if (o.fazla > 0) { fz = true; ustu += o.fazla; etk += '<em class="ak__etk fz">Fazla +' + o.fazla + '</em>'; }
                if (bilinmez) etk += '<em class="ak__etk sb">Saat okunuyor</em>';
                else if (o.dilim >= 0 && o.dilim <= 3 && o.dilim !== g) etk += '<em class="ak__etk dl">' + kacir(M.dilimKisa(o.dilim)) + ' için</em>';
            } else if (o.tur === 'satis') ad = o.tahmini ? 'Önceden satıldı' : 'Satıldı';
            else if (o.tur === 'atik') ad = 'Atığa çıkıldı';
            else ad = 'Rafa eklendi';
            satir.push('<li class="ak ak--' + o.tur + (fz ? ' is-fazla' : '') + (bilinmez ? ' is-tahmini' : '') + '">' +
                '<time>' + saat + '</time><span class="ak__nokta"></span><span class="ak__ad">' + ad + etk + '</span>' +
                '<b class="ak__n">' + sayi(o.adet) + ' <span>adet</span></b></li>');
        });
        var bos = u.ekmek ? 'Ekmek taze üretim, saat kaydı tutulmuyor.'
            : 'Bugün için saat kaydı yok. Kayıt, sipariş sayfası açıkken tutulur.';
        return '<div class="gecmis__ust">' + gorsel +
                '<div class="gecmis__baslik"><p class="gecmis__ad">' + kacir(u.ad) + '</p><p class="gecmis__alt">Pişirme ve Satış Saatleri · Bugün</p></div>' +
                '<button type="button" class="gecmis__kapat" aria-label="Pencereyi kapat">' + IKON_X + '</button>' +
            '</div>' +
            '<div class="gecmis__dt">' + dt + '</div>' +
            (ustu ? '<p class="gecmis__fazla">Bugün ' + ustu + ' adet gereksiz pişti. Kırmızı satır fazla pişirme.</p>' : '') +
            (satir.length ? '<ol class="akis">' + satir.join('') + '</ol>' : '<p class="gecmis__bos">' + bos + '</p>') +
            (bilinmezVar && M ? '<p class="gecmis__not">Saati görünmeyen satır, depo panelinin Ürün Hareketleri okununca kesin saatine yerleşir.</p>' : '');
    }

    /** Geniş ekranda pencere tıklanan kartın hizasında, ekran içinde kalır */
    function gecmisKonum() {
        var el = kok && kok.querySelector('.gecmis');
        var kart = el && kartBul(gecmisAd);
        if (!el || !kart) return;
        if (window.innerWidth < 800) { el.style.top = ''; return; }
        var r = kart.getBoundingClientRect();
        el.style.top = Math.round(Math.max(16, Math.min(r.top, window.innerHeight - el.offsetHeight - 24))) + 'px';
    }

    function gecmisDugmeleri() {
        if (!kok) return;
        kok.querySelectorAll('.saatler').forEach(function (b) {
            var k = b.closest('.kart');
            b.setAttribute('aria-expanded', String(!!gecmisAd && !!k && k.getAttribute('data-ad') === gecmisAd));
        });
    }

    function gecmisKapat(odakla) {
        var ad = gecmisAd;
        gecmisAd = null;
        gecmisImza = '';
        sabit = false;
        kapatIptal();
        var el = kok && kok.querySelector('.gecmis');
        if (el) el.remove();
        gecmisDugmeleri();
        var k = odakla && kartBul(ad);
        var b = k && k.querySelector('.saatler');
        if (b) b.focus({ preventScroll: true });
    }

    /** Açık pencereyi son veriyle çiz; ürün listeden düştüyse kapat. Değişmediyse dokunma. */
    function gecmisCiz() {
        if (!kok) return;
        var el = kok.querySelector('.gecmis');
        var u = gecmisAd == null ? null : (son.liste || []).filter(function (x) { return x.ad === gecmisAd; })[0];
        if (!u || !kartBul(gecmisAd)) {
            if (gecmisAd != null || el) gecmisKapat(false);
            return;
        }
        if (!el) {
            el = document.createElement('section');
            el.className = 'gecmis';
            el.setAttribute('role', 'dialog');
            el.addEventListener('click', function (e) {
                var h = e.target && e.target.closest ? e.target.closest('.gecmis__kapat') : null;
                if (h) gecmisKapat(true);
            });
            el.addEventListener('keydown', function (e) { if (e.key === 'Escape') gecmisKapat(true); });
            kok.appendChild(el);
            gecmisImza = '';
        }
        el.setAttribute('aria-label', 'Pişirme ve Satış Saatleri: ' + u.ad);
        var html = gecmisHtml(u);
        if (html !== gecmisImza) {
            var ak = el.querySelector('.akis');
            var st = ak ? ak.scrollTop : 0;
            el.innerHTML = html;
            gecmisImza = html;
            ak = el.querySelector('.akis');
            if (ak) ak.scrollTop = st;
        }
        gecmisKonum();
    }

    // ------------------------------------------------------------------
    // Fareyle: düğmenin üstüne gelince pencere hemen açılır, fare düğmeden ve
    // pencereden çıkınca hemen kapanır. Düğmeden pencereye doğru (solda) giden
    // fare için geçiş üçgeni: tepe düğmeden çıkılan nokta, taban pencerenin yakın
    // kenarı. Fare bu üçgende kaldıkça pencere bekler, içine girince açık kalır.
    // Düğmeye tıklanırsa pencere sabitlenir; o zaman yalnız boş yere tıklayınca,
    // X ya da Esc ile kapanır. Dokunmatikte yalnız tıklama.
    // ------------------------------------------------------------------
    var AC_BEKLE_MS = 120;      // üstünden geçerken titremesin
    var KAPAT_BEKLE_MS = 150;   // düğmeden çıkınca
    var GECIS_MS = 700;         // pencereye giderken fare bu kadar durursa kapanır
    var uzerindeAd = null;
    var uzerindeZaman = null;
    var sabit = false;
    var kapatZaman = null;
    var kapatSure = 0;
    var fare = { x: 0, y: 0 };
    var cikis = null;

    function kartAdi(el) {
        var k = el && el.closest ? el.closest('.kart') : null;
        return k ? k.getAttribute('data-ad') : null;
    }

    function uzerindeBitir() {
        clearTimeout(uzerindeZaman);
        uzerindeZaman = null;
        uzerindeAd = null;
    }

    function kapatIptal() {
        clearTimeout(kapatZaman);
        kapatZaman = null;
        kapatSure = 0;
    }

    /** Kapanışı kur; aynı süreli sayaç zaten işliyorsa uzatma. */
    function kapatKur(ms) {
        if (kapatZaman && kapatSure === ms) return;
        clearTimeout(kapatZaman);
        kapatSure = ms;
        kapatZaman = setTimeout(function () {
            kapatZaman = null;
            kapatSure = 0;
            if (gecmisAd != null && !sabit) gecmisKapat(false);
        }, ms);
    }

    function uzerindeBasla(btn) {
        var ad = kartAdi(btn);
        if (ad == null || ad === uzerindeAd) return;
        uzerindeBitir();
        uzerindeAd = ad;
        if (gecmisAd === ad || sabit) return;
        uzerindeZaman = setTimeout(function () {
            uzerindeZaman = null;
            if (uzerindeAd !== ad || gecmisAd === ad || sabit) return;
            kapatIptal();
            cikis = { x: fare.x, y: fare.y };
            gecmisAd = ad;
            gecmisDugmeleri();
            gecmisCiz();
        }, AC_BEKLE_MS);
    }

    function bolgedeMi(t) {
        if (!t || !t.closest || gecmisAd == null) return false;
        if (t.closest('.gecmis')) return true;
        var b = t.closest('.saatler');
        return !!b && kartAdi(b) === gecmisAd;
    }

    function yon(ax, ay, bx, by, px, py) { return (bx - ax) * (py - ay) - (by - ay) * (px - ax); }

    function uzaklik(r, x, y) {
        return Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    }

    /**
     * Fare düğmeden pencereye mi gidiyor: tepe düğmeden çıkılan nokta, taban
     * pencerenin yakın kenarı olan üçgende ve çıkıştan beri pencereye yaklaşmış.
     * Düz aşağı ya da sağa giden fare yaklaşmaz, pencere hemen kapanır.
     */
    function pencereyeGidiyor(x, y) {
        var el = kok && kok.querySelector('.gecmis');
        if (!el || !cikis) return false;
        var r = el.getBoundingClientRect();
        var ax = cikis.x, ay = cikis.y, b1, b2;
        // Tepe 8 px geriye çekilir, titreyen el kaçmasın
        if (r.right <= ax) { ax += 8; b1 = [r.right, r.top]; b2 = [r.right, r.bottom]; }
        else if (r.left >= ax) { ax -= 8; b1 = [r.left, r.top]; b2 = [r.left, r.bottom]; }
        else if (r.bottom <= ay) { ay += 8; b1 = [r.left, r.bottom]; b2 = [r.right, r.bottom]; }
        else if (r.top >= ay) { ay -= 8; b1 = [r.left, r.top]; b2 = [r.right, r.top]; }
        else return false;
        var d1 = yon(ax, ay, b1[0], b1[1], x, y);
        var d2 = yon(b1[0], b1[1], b2[0], b2[1], x, y);
        var d3 = yon(b2[0], b2[1], ax, ay, x, y);
        if ((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)) return false;
        var yol = Math.hypot(x - cikis.x, y - cikis.y);
        if (yol < 6) return true;
        return uzaklik(r, cikis.x, cikis.y) - uzaklik(r, x, y) >= yol * 0.3;
    }

    function fareMi(e) { return !e.pointerType || e.pointerType === 'mouse'; }

    /** Fare hareketi: t olayın gerçek hedefi (shadow içinde iç öğe) */
    function fareHareket(e, t) {
        if (gecmisAd == null || sabit) return;
        if (bolgedeMi(t)) {
            kapatIptal();
            cikis = t.closest('.saatler') ? { x: e.clientX, y: e.clientY } : null;
            return;
        }
        // Pencereye yaklaştıkça sayaç tazelenir; durursa ya da yön değişirse kapanır
        if (pencereyeGidiyor(e.clientX, e.clientY)) { kapatIptal(); kapatKur(GECIS_MS); }
        else kapatKur(KAPAT_BEKLE_MS);
    }

    /* Kök (shadow) içindeki olaylar: pencere, kartlar, düğmeler */
    function kokDinle(k) {
        k.addEventListener('pointerover', function (e) {
            if (!fareMi(e)) return;
            var b = e.target && e.target.closest ? e.target.closest('.saatler') : null;
            if (b) uzerindeBasla(b); else if (uzerindeAd != null) uzerindeBitir();
        });
        k.addEventListener('pointermove', function (e) {
            if (fareMi(e)) fareHareket(e, e.target);
        });
        k.addEventListener('pointerdown', function (e) {
            if (gecmisAd == null) return;
            var t = e.target;
            if (bolgedeMi(t) || (t && t.closest && t.closest('.saatler'))) return;
            gecmisKapat(false);
        });
    }

    /* Sayfanın geri kalanı: Asistan kartının dışı (olay hedefi kabın kendisi değilse) */
    try {
        document.addEventListener('pointermove', function (e) {
            if (!fareMi(e)) return;
            fare.x = e.clientX;
            fare.y = e.clientY;
            if (e.target === kap) return;
            if (uzerindeAd != null) uzerindeBitir();
            fareHareket(e, e.target);
        }, true);
        document.addEventListener('pointerout', function (e) {
            if (fareMi(e) && !e.relatedTarget) {
                if (uzerindeAd != null) uzerindeBitir();
                if (gecmisAd != null && !sabit) kapatKur(KAPAT_BEKLE_MS);
            }
        }, true);
        document.addEventListener('pointerdown', function (e) {
            if (gecmisAd != null && e.target !== kap) gecmisKapat(false);
        }, true);
    } catch (e) { /* belge yok (deneme) */ }

    function erteleAcKapa(satir, ac) {
        if (!satir) return;
        satir.setAttribute('data-acik', ac ? '1' : '0');
        var acDugme = satir.querySelector('.ertele__ac');
        if (acDugme) {
            acDugme.setAttribute('aria-expanded', ac ? 'true' : 'false');
            acDugme.tabIndex = ac ? -1 : 0;
        }
        satir.querySelectorAll('.ertele__secim button').forEach(function (b) { b.tabIndex = ac ? 0 : -1; });
        if (ac) { var ilk = satir.querySelector('.ertele__sure'); if (ilk) ilk.focus({ preventScroll: true }); }
        else if (acDugme) acDugme.focus({ preventScroll: true });
    }

    /* Kartın açık/kapalı hâli: sınıf ve düğmelerin aria durumu (içerik yeniden çizilse de korunur) */
    function panoDurumYaz() {
        var p = kok && kok.querySelector('.pano');
        if (!p) return;
        p.classList.toggle('is-acik', panoAcik);
        p.querySelectorAll('.bas, .daralt').forEach(function (b) { b.setAttribute('aria-expanded', String(panoAcik)); });
        var d = p.querySelector('.daralt');
        if (d) d.setAttribute('aria-label', panoAcik ? 'Ayrıntıları kapat' : 'Ayrıntıları aç');
    }

    /* Kartı aç ya da tek satıra indir; kapanırken açık pencere ve erteleme seçenekleri de kapanır */
    function panoAyarla(ac) {
        panoAcik = ac;
        if (!ac && kok) {
            if (gecmisAd != null) gecmisKapat(false);
            var acikErtele = kok.querySelector('.ertele[data-acik="1"]');
            if (acikErtele) erteleAcKapa(acikErtele, false);
        }
        panoDurumYaz();
        kuculKur();
    }

    /* Açık kart ayardaki süre dolunca iner; fare kartın ya da saatler penceresinin üstündeyse süre baştan başlar */
    function kuculKur() {
        clearTimeout(kuculZamanlayici);
        kuculZamanlayici = null;
        var sure = kuculSuresi();
        if (!panoAcik || !kok || !(sure > 0)) return;
        kuculZamanlayici = setTimeout(function () {
            kuculZamanlayici = null;
            if (!panoAcik || !kok) return;
            if (kok.querySelector('.pano:hover, .gecmis:hover')) { kuculKur(); return; }
            panoAyarla(false);
        }, sure * 1000);
    }

    /* Saniye; 0 inmez. "Küçülmesin" seçiliyse acil kart da inmez */
    function kuculSuresi() {
        return acilVar && panoAyar.kucul > 0 ? panoAyar.acil : panoAyar.kucul;
    }

    /* Kartta "ACİL PİŞİR" yazan satır */
    function acilMi(u) {
        return !u.cikar && (u.seviye === 'danger' || u.seviye === 'urgent-prep');
    }

    /* Yeni uyarı: önceki çizimde olmayan ürün ya da ürünün eylemi/türü değişti (adet değişimi yeni sayılmaz).
       acil: yeni gelenlerin içinde acil pişirme var; sayfa açılışındaki ilk listede acil de yeni sayılır */
    function yeniUyariVar(liste) {
        var imz = liste.map(function (u) {
            var c = u.cikar ? sayi(u.raf) : sayi(u.eskiCikar);
            return u.ad + '|' + (c > 0 ? 'c' : '') + (!u.cikar && sayi(u.pisir) > 0 ? 'p' : '') + '|' + (u.acil ? 'acil' : u.seviye);
        });
        var ilk = gorulen === null;
        var yeniler = liste.filter(function (u, i) { return ilk || gorulen.indexOf(imz[i]) < 0; });
        gorulen = imz;
        return { yeni: !ilk && yeniler.length > 0, acil: yeniler.some(acilMi) };
    }

    function panoAyarOku(sonra) {
        try {
            chrome.storage.local.get('jbaFirinPano', function (r) {
                void chrome.runtime.lastError;
                var a = r && r.jbaFirinPano;
                panoAyar = {
                    ac: !(a && a.ac === false),
                    kucul: a && [0, 10, 15, 60, 300].indexOf(Number(a.kucul)) > -1 ? Number(a.kucul) : 300,
                    acil: a && a.acil != null && [0, 300, 600, 1200].indexOf(Number(a.acil)) > -1 ? Number(a.acil) : 300
                };
                if (sonra) sonra();
            });
        } catch (e) { /* yetim bağlam */ }
    }

    function tiklama(e) {
        var hedef = e.target && e.target.closest ? e.target.closest('button') : null;
        if (!hedef) return;
        if (hedef.classList.contains('bas') || hedef.classList.contains('daralt')) {
            panoAyarla(!panoAcik);
            return;
        }
        if (hedef.classList.contains('git')) {
            try { chrome.runtime.sendMessage({ type: 'JBA_FIRIN_AC' }, function () { void chrome.runtime.lastError; }); }
            catch (x) { /* yetim bağlam */ }
            return;
        }
        if (hedef.classList.contains('ozet')) {
            var kartO = hedef.closest('.kart');
            var adO = kartO && kartO.getAttribute('data-ad');
            if (adO == null) return;
            var ac = !kartO.classList.contains('is-acik');
            kartO.classList.toggle('is-acik', ac);
            hedef.setAttribute('aria-expanded', String(ac));
            if (ac) acikKartlar[adO] = true; else delete acikKartlar[adO];
            if (!ac && gecmisAd === adO) gecmisKapat(false);
            return;
        }
        if (hedef.classList.contains('saatler')) {
            var kartS = hedef.closest('.kart');
            var adS = kartS && kartS.getAttribute('data-ad');
            if (adS == null) return;
            // Üstüne gelince açılan pencereye tık: sabitle. Sabitken tık: kapat.
            if (gecmisAd === adS) {
                if (sabit) { gecmisKapat(false); return; }
                sabit = true;
                kapatIptal();
                return;
            }
            gecmisAd = adS;
            sabit = true;
            kapatIptal();
            gecmisDugmeleri();
            gecmisCiz();
            return;
        }
        if (hedef.classList.contains('kapat')) {
            gecmisAd = null;
            if (son.sim) { simBitir(); return; }
            // Bir tur gizle; seçilen sıklık dolunca son veriyle yeniden çiz
            gizliBitis = Date.now() + aralikMs;
            kaldir();
            clearTimeout(gizliZamanlayici);
            gizliZamanlayici = setTimeout(function () {
                gizliZamanlayici = null;
                gizliBitis = 0;
                ciz(son);
            }, aralikMs);
            return;
        }
        if (hedef.classList.contains('geri-al')) {
            if (son.sim) { son.simErtele = {}; ciz(son); return; }
            (son.liste || []).forEach(function (u) { delete ertele[u.ad]; });
            erteleYaz();
            ciz(son);
            return;
        }
        var satir = hedef.closest('.ertele');
        if (!satir) return;
        if (hedef.classList.contains('ertele__ac')) { erteleAcKapa(satir, true); return; }
        if (hedef.classList.contains('ertele__vazgec')) { erteleAcKapa(satir, false); return; }
        var saat = Number(hedef.getAttribute('data-sa'));
        var kart = hedef.closest('.kart');
        var ad = kart && kart.getAttribute('data-ad');
        if (!saat || !ad) return;
        // data-ad kaçırılmış metin; listedeki asıl adı bul
        var u = (son.liste || []).filter(function (x) { return kacir(x.ad) === ad || x.ad === ad; })[0];
        if (!u) return;
        // Simülasyonda erteleme yalnız o gösterim için; gerçek ürün gizlenmez
        if (son.sim) { son.simErtele = son.simErtele || {}; son.simErtele[u.ad] = true; ciz(son); return; }
        ertele[u.ad] = Date.now() + saat * 3600 * 1000;
        erteleYaz();
        ciz(son);
    }

    /* Çizili kartın içeriği: aynı veri gelince (kritikte 5 sn'de bir) kart hiç
       yeniden çizilmez; değiştiyse silinmeden yerinde güncellenir, giriş
       hareketi yalnız ilk açılışta oynar. */
    var kartImza = '';

    function ciz(m) {
        son = m || { liste: [] };
        var tum = son.liste || [];
        var simdi = Date.now();
        var liste = son.sim
            ? tum.filter(function (u) { return !(son.simErtele && son.simErtele[u.ad]); })
            : tum.filter(function (u) { return !ertelenmisMi(u.ad, simdi); });
        var ertelenen = tum.length - liste.length;
        // Asistan ayarında kapatılan uyarı türleri kartta çıkmaz (gün sonu çıkışı hariç)
        if (!son.sim && son.mod !== 'cikar') liste = liste.filter(function (u) { return !turGizliMi(u); });
        // Çarpıyla gizliyken çizilmez; veri `son`da bekler, süre dolunca çizilir
        if (!son.sim && simdi < gizliBitis) { kaldir(); return; }
        // Simülasyonda her şey ertelendiyse simülasyon biter, bekleyen gerçek veri gelir
        if (son.sim && !liste.length) { kaldir(); simBitir(); return; }
        if (!etkin || !PANO_YOLU.test(location.pathname)) { kaldir(); return; }
        // Yeni uyarı gelince kart kendiliğinden açılır (ayar); liste boşalınca bir sonraki uyarı yeni sayılır
        var kendiAc = false;
        // (kart zaten açıksa inme süresi baştan başlar: yeni uyarı tam süre görünsün)
        // Acil pişirme ayardan bağımsız açar
        var oncekiAcil = acilVar;
        acilVar = liste.some(acilMi);
        if (!son.sim && (son.veri || gorulen !== null)) {
            var gelen = yeniUyariVar(liste);
            kendiAc = gelen.acil || (gelen.yeni && panoAyar.ac);
        }
        if (!liste.length) { panoAcik = false; kaldir(); return; }
        if (kendiAc) panoAcik = true;

        var dilimler = Array.isArray(son.dilimler) ? son.dilimler : DILIM_AD;
        var simdiki = typeof son.simdiki === 'number' ? son.simdiki : -1;
        var cikarKipi = son.mod === 'cikar';
        // Başlıkta ne yapılacağının özeti: kaç ürün pişecek, kaçı atığa çıkacak, kaçında fazla var
        // Daralmışken tek satır yeter: "08-12 · 10 adet pişir · 2 atığa çık"
        var nP = 0, nC = 0, nF = 0, aP = 0, aC = 0;
        liste.forEach(function (u) {
            if (u.seviye === 'fazla') nF++;
            var c = u.cikar ? sayi(u.raf) : sayi(u.eskiCikar);
            if (c > 0) { nC++; aC += c; }
            if (!u.cikar && sayi(u.pisir) > 0 && u.seviye !== 'fazla') { nP++; aP += sayi(u.pisir); }
        });
        var ozet = [aP ? '<b>' + aP + ' adet pişir</b>' : '', aC ? aC + ' atığa çık' : '', nF ? nF + ' fazla' : ''].filter(Boolean).join(' · ') || liste.length + ' ürün';
        var dilimKisa = simdiki > -1 && dilimler[simdiki] ? String(dilimler[simdiki]).replace(/:00/g, '') : '';
        var alt = cikarKipi ? 'Gün sonu · ' + liste.length + ' fırın ürünü rafta'
            : (dilimKisa ? dilimKisa + ' · ' : '') + ozet;
        var baslik = cikarKipi ? 'Fırın Ürünlerini Çıkar' : nP ? 'Pişirme Zamanı' : nC ? 'Atığa Çıkma Zamanı' : nF ? 'Fazla Pişirme Var' : 'Pişirme Zamanı';
        var sure = son.sim ? Math.max(1000, Math.min(60000, sayi(son.sure) || 20000)) : 0;
        // Yeniden çizimde (erteleme) süre baştan başlamasın, kaldığı yerden aksın
        if (sure && !son.simBitis) son.simBitis = simdi + sure;
        var kalan = sure ? Math.max(0, son.simBitis - simdi) : 0;

        var icerik =
                '<div class="ust">' +
                    '<button type="button" class="bas" aria-expanded="false" aria-controls="jba-fd-govde">' +
                        '<span class="ikon"><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 0 1 16 0v6H4z"/><path d="M8 18v-3M12 18v-4M16 18v-3"/></svg><i></i></span>' +
                        '<span class="metin"><span class="baslik">' + baslik + (son.sim ? '<span class="sim">Simülasyon</span>' : '') + '</span>' +
                        '<span class="alt">' + (cikarKipi ? kacir(alt) : alt) + '</span></span>' +
                    '</button>' +
                    '<button type="button" class="daralt" aria-expanded="false" aria-controls="jba-fd-govde" aria-label="Ayrıntıları aç">' +
                        '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 8 4.5 4.5L14.5 8"/></svg></button>' +
                    '<button type="button" class="kapat" aria-label="' + (son.sim ? 'Simülasyonu kapat' : 'Bildirimi şimdilik kapat') + '">' + IKON_X + '</button>' +
                '</div>' +
                '<div class="govde" id="jba-fd-govde"><div class="govde__ic">' +
                    '<ul class="liste">' + liste.map(kartHtml).join('') + '</ul>' +
                    (ertelenen ? '<p class="ertelenen"><span>' + ertelenen + ' ürün ertelendi</span><button type="button" class="geri-al">Geri Al</button></p>' : '') +
                    '<button type="button" class="git"><span>Fırın Sayfasını Aç</span><svg viewBox="0 0 20 20"><path d="M8 5h7v7M15 5l-9 9"/></svg></button>' +
                '</div></div>' +
                (sure ? '<span class="sure" style="animation-duration:' + sure + 'ms;animation-delay:-' + (sure - kalan) + 'ms"></span>' : '');

        var imza = (son.sim ? 's|' : 'g|') + icerik;
        var cizili = kap && kok && kap.isConnected && kok.querySelector('.pano');
        if (cizili && !son.sim && kartImza.charAt(0) === 'g') {
            if (kartImza === imza) { gecmisCiz(); return; }
            // Yerinde güncelle: liste kaydırması ve odaktaki düğme korunur
            var eski = cizili.querySelector('.liste');
            var st = eski ? eski.scrollTop : 0;
            var odak = kok.activeElement;
            var odakKart = odak && odak.closest && odak.closest('.kart');
            var odakAd = odakKart ? odakKart.getAttribute('data-ad') : null;
            var odakSinif = odak && odak.classList ? ['saatler', 'ertele__ac'].filter(function (s) { return odak.classList.contains(s); })[0] : null;
            cizili.innerHTML = icerik;
            panoDurumYaz();
            // Acil geldi ya da bitti: geçerli süre değişti
            if (kendiAc || oncekiAcil !== acilVar) kuculKur();
            var yeni = cizili.querySelector('.liste');
            if (yeni) yeni.scrollTop = st;
            if (odakAd != null && odakSinif) {
                var k = kartBul(odakAd);
                var b = k && k.querySelector('.' + odakSinif);
                if (b) b.focus({ preventScroll: true });
            }
            kartImza = imza;
            altKenariYaz();
            gecmisCiz();
            return;
        }
        kaldir();
        kap = document.createElement('div');
        kap.id = 'jba-firin-uyari';
        kok = kap.attachShadow({ mode: 'closed' });
        document.documentElement.appendChild(kap);
        kok.innerHTML = '<style>' + STIL + '</style><div class="pano" role="alert" aria-live="polite">' + icerik + '</div>';
        kartImza = imza;
        panoDurumYaz();
        kuculKur();

        var pano = kok.querySelector('.pano');
        pano.addEventListener('click', tiklama);
        // Fare karttan ayrılınca inme süresi baştan başlar
        pano.addEventListener('mouseleave', function () { if (panoAcik) kuculKur(); });
        pano.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape') return;
            var acik = kok.querySelector('.ertele[data-acik="1"]');
            if (acik) erteleAcKapa(acik, false);
            else if (gecmisAd != null) gecmisKapat(true);
        });
        // Liste kayınca pencere kartın hizasını izler (scroll kabarmaz, yakalamada dinlenir)
        pano.addEventListener('scroll', gecmisKonum, true);
        kokDinle(kok);
        if (sure) simZamanlayici = setTimeout(simBitir, kalan);
        altKenariYaz();
        gecmisCiz();
        if (window.ResizeObserver) {
            boyGozcu = new ResizeObserver(altKenariYaz);
            boyGozcu.observe(pano);
        }
    }

    /* Simülasyon bitti (süre doldu ya da çarpıya basıldı): bu sırada gelen
       gerçek veri bekletiliyordu, şimdi o çiziliyor; akış normal sürüyor. */
    function simBitir() {
        var gercek = son && son.sim ? son.gercek : null;
        kaldir();
        son = gercek || { liste: [] };
        if (gercek) ciz(gercek);
    }

    // ==================================================================
    // Sayfa köprüsü
    // ==================================================================

    /* Sayfa köprüsüne sor, cevabı bekle (en fazla 20 sn) */
    var soruNo = 0;
    function tahminSor() {
        return new Promise(function (coz) {
            var no = 'f' + Date.now() + '-' + (++soruNo);
            var bitti = false;
            function dinle(e) {
                if (e.source !== window || e.origin !== location.origin) return;
                var d = e.data;
                if (!d || d.type !== 'JB_FIRIN_TAHMIN' || d.no !== no) return;
                bitir(d.sonuc || { ok: false });
            }
            function bitir(v) {
                if (bitti) return;
                bitti = true;
                window.removeEventListener('message', dinle);
                coz(v);
            }
            window.addEventListener('message', dinle);
            setTimeout(function () { bitir({ ok: false, sebep: 'zaman aşımı' }); }, 20000);
            window.postMessage({ type: 'JB_FIRIN_TAHMIN_SOR', no: no }, location.origin);
        });
    }

    /* YENİ YÖNTEM: parti defteri (ortak/firin-motor.js). Her kontrolde panelin
       pişen toplamı ve rafı okunur, defter güncellenir. Fırın çıkışları (Satıştan
       Kaldırma listesi, panelin kendi isteği) en çok 5 dakikada bir sorulur.
       Defter chrome.storage'da, gün başına; fırın sayfası ve bildirim okur. */
    var CIKIS_ARA_MS = 5 * 60 * 1000;
    var cikisSon = 0;
    var cikisListe = [];
    var cikisNo = 0;
    function cikisSor() {
        return new Promise(function (coz) {
            var no = 'c' + Date.now() + '-' + (++cikisNo);
            var bitti = false;
            function dinle(e) {
                if (e.source !== window || e.origin !== location.origin) return;
                var d = e.data;
                if (!d || d.type !== 'JB_FIRIN_CIKIS' || d.no !== no) return;
                bitir(d.sonuc || { ok: false });
            }
            function bitir(v) {
                if (bitti) return;
                bitti = true;
                window.removeEventListener('message', dinle);
                coz(v);
            }
            window.addEventListener('message', dinle);
            setTimeout(function () { bitir({ ok: false, sebep: 'zaman aşımı' }); }, 20000);
            window.postMessage({ type: 'JB_FIRIN_CIKIS_SOR', no: no }, location.origin);
        });
    }

    /* Satış ve pişirme saatleri: depo panelinin Ürün Hareketleri'nden rezervasyon, raftan toplama ve
       "Donuk > Toplama" (pişirme) kayıtları (sayfa köprüsü, JB_FIRIN_SATIS_SOR). 5 dakikada bir, saati
       okunmayı bekleyen pişirme varsa dakikada bir; yalnız son okunan andan bu yana olan, 2 dk örtüşme
       geç düşen kaydı kaçırmasın diye, aynı kayıt motor tarafında ayıklanır. */
    var SATIS_ARA_MS = 5 * 60 * 1000;
    var SAAT_BEKLE_MS = 60 * 1000;
    var satisSon = 0;
    var satisNo = 0;
    var satisSuruyor = false;
    var satisBekleyen = null;   // gelen hareketler bir sonraki defter turunda işlenir (hesap beklemez)
    function satisSor(idler, bas) {
        return new Promise(function (coz) {
            var no = 's' + Date.now() + '-' + (++satisNo);
            var bitti = false;
            function dinle(e) {
                if (e.source !== window || e.origin !== location.origin) return;
                var d = e.data;
                if (!d || d.type !== 'JB_FIRIN_SATIS' || d.no !== no) return;
                bitir(d.sonuc || { ok: false });
            }
            function bitir(v) {
                if (bitti) return;
                bitti = true;
                window.removeEventListener('message', dinle);
                coz(v);
            }
            window.addEventListener('message', dinle);
            setTimeout(function () { bitir({ ok: false, sebep: 'zaman aşımı' }); }, 90000);
            window.postMessage({ type: 'JB_FIRIN_SATIS_SOR', no: no, urunler: idler, bas: bas }, location.origin);
        });
    }

    function defterGuncelle(sonuc) {
        var M = global.FirinMotor;
        if (!M || JBA.firinHesap.yontem().ad !== 'yeni') return Promise.resolve();
        var simdi = Date.now();
        var hepsi = sonuc.urunler || urunlereCevir(sonuc.dilimler, simdi);
        // Rafı okunmayan ürün defteri bozmasın (raf 0 sanılıp bütün partiler satıldı sayılırdı)
        var urunler = JBA.firinHesap.motorGirdisi(hepsi.filter(function (p) { return p.stokOkundu; }));
        var cikisIs = simdi - cikisSon >= CIKIS_ARA_MS
            ? cikisSor().then(function (c) { cikisSon = Date.now(); if (c && c.ok) cikisListe = c.cikislar || []; })
            : Promise.resolve();
        var idAd = {};
        hepsi.forEach(function (p) { if (p.id && !JBA.firinHesap.ekmekMi(p.name)) idAd[p.id] = p.name; });
        var satisYeni = satisBekleyen;
        satisBekleyen = null;
        var eskiD = JBA.firinHesap.defter ? JBA.firinHesap.defter() : null;
        // Hareket kaydı eski sürümdeyse (satış teslim saatiyle) gün başından sorulur
        var okunan = eskiD && eskiD.gun === M.gun(simdi) && eskiD.hv === M.HAREKET_SURUM ? Number(eskiD.pmSon) || 0 : 0;
        var acil = !!(M.saatBekliyor && M.saatBekliyor(eskiD, simdi));
        if (Object.keys(idAd).length && !satisSuruyor && simdi - satisSon >= (acil ? SAAT_BEKLE_MS : SATIS_ARA_MS)) {
            satisSuruyor = true;
            satisSon = simdi;
            satisSor(Object.keys(idAd), okunan ? okunan - 2 * 60 * 1000 : 0).then(function (c) {
                satisSuruyor = false;
                var cevir = function (l) {
                    return (l || []).filter(function (x) { return idAd[x.id]; }).map(function (x) { return { ad: idAd[x.id], z: x.z, n: x.q, h: x.h }; });
                };
                if (c && c.ok) satisBekleyen = { son: c.son, pisirme: cevir(c.pisirmeler), rezerv: cevir(c.rezervler), toplama: cevir(c.toplamalar) };
                // Okunamadıysa (oturum, ağ) bir dakika sonra yeniden denenir
                else satisSon = Date.now() - SATIS_ARA_MS + 60 * 1000;
            });
        }
        return cikisIs.then(function () {
            return new Promise(function (coz) {
                chrome.storage.local.get('jbaFirinDefter', function (r) {
                    void chrome.runtime.lastError;
                    var D0 = r && r.jbaFirinDefter;
                    // Pişirme saatleri gözlemden önce: partileri gözlem bu saatlerle kurar
                    if (satisYeni && M.hareketler) D0 = M.hareketler(D0, satisYeni, satisYeni.son, simdi);
                    var D = M.gozlem(D0, urunler, simdi, JBA.firinHesap.yontem());
                    D = M.cikislar(D, cikisListe, simdi);
                    JBA.firinHesap.defterKoy(D);
                    chrome.storage.local.set({ jbaFirinDefter: D }, function () { void chrome.runtime.lastError; coz(); });
                });
            });
        }).catch(function () { /* defter bir tur geride kalır, hesap yine çalışır */ });
    }

    /* Olay kaydı her satışta değişir; kart içeriği değişmediyse erteleme seçenekleri kapanmasın */
    function listeImza(l) {
        return JSON.stringify(l || [], function (k, v) { return k === 'olaylar' ? undefined : v; });
    }

    function gerekliOku() {
        try {
            chrome.storage.local.get('jbaFirinGerekli', function (r) {
                void chrome.runtime.lastError;
                gerekliGoster = !!(r && r.jbaFirinGerekli && r.jbaFirinGerekli.acik === true);
            });
        } catch (e) { /* yetim bağlam */ }
    }

    function rafAlaniOku() {
        try {
            chrome.storage.local.get('jbaFirinRafAlani', function (r) {
                void chrome.runtime.lastError;
                var a = r && r.jbaFirinRafAlani && r.jbaFirinRafAlani.alan;
                if (a === 'available' || a === 'available+reserve') rafAlani = a;
            });
        } catch (e) { /* yetim bağlam */ }
    }

    try {
        chrome.runtime.onMessage.addListener(function (m, gonderen, cevapla) {
            if (m && m.type === 'JBA_FIRIN_SOR') {
                if (!etkin || !JBA.firinHesap) { cevapla({ ok: false, sebep: 'kapalı' }); return false; }
                tahminSor().then(function (sonuc) {
                    if (!sonuc || !sonuc.ok) { cevapla(sonuc || { ok: false }); return; }
                    // Panelin listesinden kaybolan ürünler önce geri konur; defter, hesap, çıkış listesi ve
                    // ses onları sıradan ürün gibi görür. Aynı cevap başka turda da gelebilir: kopyayla çalışılır
                    sonuc = { ok: true, dilimler: sonuc.dilimler };
                    var once = m.sim ? Promise.resolve() : JBA.firinHesap.tamamla(urunlereCevir(sonuc.dilimler, Date.now()), true)
                        .then(function (t) { sonuc.urunler = t.urunler; sonuc.eklenen = t.eklenen; });
                    once.then(function () {
                        return !m.sim && m.mod !== 'cikar' ? defterGuncelle(sonuc) : null;
                    }).then(function () {
                        try { cevapla(hesapla(sonuc, !!m.sim, m.mod)); }
                        catch (e) { cevapla({ ok: false, sebep: 'hesap: ' + String(e && e.message || e).slice(0, 80) }); }
                    });
                });
                return true;
            }
            if (!m || m.type !== 'JBA_FIRIN_UYARI') return false;
            var liste = Array.isArray(m.liste) ? m.liste.filter(function (u) { return u && typeof u.ad === 'string'; }) : [];
            var yeni = { liste: liste, dilimler: m.dilimler, simdiki: m.simdiki, sim: !!m.sim, sure: m.sure, mod: m.mod, veri: !m.sim };
            if (Number(m.aralikMs) >= 5000) aralikMs = Math.min(10 * 60 * 1000, Number(m.aralikMs));
            if (m.sim) {
                // Gerçek uyarı varken simülasyon gösterilirse süre bitince gerçek geri gelir
                yeni.gercek = son && !son.sim ? son : (son && son.gercek) || null;
                // Simülasyon gerçek kartın davranışını gösterir: ayar açıksa açılır, süresi dolunca iner
                if ((panoAyar.ac && liste.length) || liste.some(acilMi)) panoAcik = true;
                ciz(yeni);
                return false;
            }
            // Simülasyon ekrandayken gelen gerçek sonuç simülasyonu bölmez, sonrası için saklanır
            if (son && son.sim && kap) { son.gercek = yeni; return false; }
            // Erteleme seçenekleri açıkken aynı liste yeniden çizilip kapanmasın
            if (kap && kok && kok.querySelector('.ertele[data-acik="1"]') && listeImza(son.liste) === listeImza(liste)) return false;
            ciz(yeni);
            return false;
        });
        chrome.storage.onChanged.addListener(function (d, alan) {
            if (alan !== 'local') return;
            if (d.jbaFirinRafAlani) rafAlaniOku();
            if (d.jbaFirinGerekli) gerekliOku();
            if (d.jbaFirinGizli) gizliOku(function () { if (son && !son.sim) ciz(son); });
            if (d.jbaFirinPano) panoAyarOku(kuculKur);
            // Başka sekmede ertelendi ya da geri alındı
            if (d[ERTELE_ANAHTARI] && !son.sim) erteleOku(function () { ciz(son); });
        });
    } catch (e) { /* yetim bağlam */ }

    rafAlaniOku();
    gerekliOku();
    gizliOku();
    erteleOku();
    panoAyarOku();
    window.addEventListener('resize', function () { if (gecmisAd != null) gecmisKonum(); });

    // Deneme ve hata ayıklama için: (sonuc, sim, mod) → bildirim cevabı
    JBA._firinHesapla = hesapla;

    JBA.kayit({
        kimlik: 'firinUyari',
        ad: 'Fırın Bildirimi',
        ozet: 'Kontrol panelinde pişirilmesi gereken ürün varsa sağ üstte bildirim gösterir.',
        hostlar: ['warehouse.getir.com'],
        yol: function (yol) { return PANO_YOLU.test(yol); },

        baslat: function () {
            etkin = true;
            try { chrome.runtime.sendMessage({ type: 'JBA_FIRIN_PANO_HAZIR' }, function () { void chrome.runtime.lastError; }); }
            catch (e) { /* yetim bağlam */ }
            if (!son.sim) ciz(son);
        },

        durdur: function () {
            etkin = false;
            kaldir();
        }
    });
})(window);
