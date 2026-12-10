/**
 * Kalan itiraz hakkı (panelin "Kalan İtiraz Hakkı", POST /dds100/objection-right)
 * ============================================================================
 *
 * Asistan ve İtiraz Yazıcı sayfası listeyi okurken hakkı da okur, kayıtlarla
 * birlikte /api/itiraz/kayitlar'a bırakır. Saklandığı yer
 * public.asistan_ayar (anahtar itirazHak); tablo yoksa sunucu belleği.
 *
 * { hak, z: okuma zamanı (ISO), artis: [{ z, once, sonra }] }
 * artis: hakkın arttığı anlar, en yeni başta, en çok 30. Panel hakkın ne
 * zaman yenilendiğini yazmıyor; kural zamanla buradan okunur.
 * ============================================================================
 */
'use strict';

const ANAHTAR = 'itirazHak';
const EN_COK_ARTIS = 30;
const bellek = new Map();

function temiz(v) {
    if (!v || typeof v !== 'object' || !Number.isInteger(v.hak)) return null;
    return { hak: v.hak, z: typeof v.z === 'string' ? v.z : null, artis: Array.isArray(v.artis) ? v.artis.slice(0, EN_COK_ARTIS) : [] };
}

async function hakOku(pool, u) {
    try {
        const r = await pool.query('SELECT veri FROM public.asistan_ayar WHERE username = $1 AND anahtar = $2', [u, ANAHTAR]);
        return temiz(r.rows[0] && r.rows[0].veri) || bellek.get(u) || null;
    } catch (e) {
        return bellek.get(u) || null;
    }
}

/** hak: 0 ve üstü tam sayı. Önceki okumadan büyükse artış kaydedilir. */
async function hakYaz(pool, u, hak) {
    if (!Number.isInteger(hak) || hak < 0 || hak > 9999) return;
    const once = await hakOku(pool, u);
    const z = new Date().toISOString();
    const artis = once ? once.artis.slice() : [];
    if (once && hak > once.hak) artis.unshift({ z, once: once.hak, sonra: hak, onceki: once.z });
    const v = { hak, z, artis: artis.slice(0, EN_COK_ARTIS) };
    bellek.set(u, v);
    if (bellek.size > 5000) bellek.clear();
    try {
        await pool.query(
            `INSERT INTO public.asistan_ayar (username, anahtar, veri) VALUES ($1, $2, $3::jsonb)
             ON CONFLICT (username, anahtar) DO UPDATE SET veri = EXCLUDED.veri, guncellendi_at = now()`,
            [u, ANAHTAR, JSON.stringify(v)]
        );
    } catch (e) { /* tablo yoksa bellek yeter */ }
}

module.exports = { hakOku, hakYaz };
