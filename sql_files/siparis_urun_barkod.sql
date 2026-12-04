-- =============================================================
-- Siparişler: katalog dışı ürünün barkodu sipariş satırında
-- =============================================================
-- Çalıştırma (VPS):  sudo -u postgres psql -d jetbarkod < siparis_urun_barkod.sql
--
-- NEDEN
-- Siparişe Jet Barkod kataloğunda olmayan yeni bir ürün düşünce Asistan'lı
-- bilgisayar ürünü depo panelinin raf etiketi aramasından bulur: Getir
-- kimliği order_items.urun_id'ye, barkodlar bu yeni sütuna yazılır.
-- Telefon Getir'e soramadığı için barkodu buradan okur.
--
-- Sütun yokken site çalışmaya devam eder: yalnız urun_id yazılır, telefon
-- o satırı "Katalogda yok" olarak gösterir.
--
-- Biçim: virgülle ayrılmış barkodlar, EAN-13 önce, en çok 8 tane.
--
-- GÜVENLİ: Yalnız sütun ekler. Birden çok kez çalıştırılabilir.
-- =============================================================

BEGIN;

ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS barkodlar TEXT;

COMMENT ON COLUMN public.order_items.barkodlar IS
    'Katalog dışı ürünün raf etiketinden bulunan barkodları (virgülle, EAN-13 önce)';

COMMIT;

NOTIFY pgrst, 'reload schema';
