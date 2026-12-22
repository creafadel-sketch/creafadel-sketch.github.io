// Fadel Crea · Photos — Worker Cloudflare (API + pages)
// Originaux HD : R2, clé o/<k>.jpg, jamais servis sans commande payée + lien signé qui expire.
// Aperçus filigranés : p/<k>.jpg (1600 px) et t/<k>.jpg (vignette), publics.

const J = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const err = (msg, status = 400) => J({ error: msg }, status);

const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uStr = (s) => b64u(enc.encode(s));
const unb64uStr = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

async function hmac(env, msg) {
  if (!env.SIGNING_SECRET) throw new Error('SIGNING_SECRET manquant');
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SIGNING_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
function safeEq(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function makeToken(env, payload) {
  const p = b64uStr(JSON.stringify(payload));
  return p + '.' + (await hmac(env, p));
}
async function readToken(env, tok) {
  if (!tok || !tok.includes('.')) return null;
  const [p, s] = tok.split('.');
  if (!safeEq(s, await hmac(env, p))) return null;
  try {
    const o = JSON.parse(unb64uStr(p));
    if (o.exp && o.exp < Date.now()) return null;
    return o;
  } catch { return null; }
}
const rand = (n = 12) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const digits = (s) => String(s || '').replace(/\D/g, '');
const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// ---------- tarifs ----------
export function quote(ev, count, totalPhotos) {
  const p = ev.price | 0;
  const packs = (JSON.parse(ev.packs || '[]') || []).filter((x) => x && x.n > 1 && x.price > 0);
  if (count <= 0) return { total: 0, packs: [], singles: 0, full: false };
  const best = new Array(count + 1).fill(Infinity);
  const how = new Array(count + 1).fill(null);
  best[0] = 0;
  for (let i = 1; i <= count; i++) {
    if (best[i - 1] + p < best[i]) { best[i] = best[i - 1] + p; how[i] = { n: 1, price: p }; }
    for (const pk of packs) if (pk.n <= i && best[i - pk.n] + pk.price < best[i]) { best[i] = best[i - pk.n] + pk.price; how[i] = pk; }
  }
  const used = {}; let singles = 0;
  for (let i = count; i > 0;) { const h = how[i]; if (h.n === 1) singles++; else used[h.n] = (used[h.n] || 0) + 1; i -= h.n; }
  const res = { total: best[count], packs: Object.entries(used).map(([n, c]) => ({ size: +n, count: c })), singles, full: false };
  // Si toute la galerie coûte moins cher que la sélection, on donne toute la galerie.
  if (ev.gallery_price > 0 && ev.gallery_price <= res.total) return { total: ev.gallery_price, packs: [], singles: 0, full: true };
  return res;
}

// ---------- helpers DB ----------
const pubEvent = (e) => ({
  slug: e.slug, title: e.title, kind: e.kind, date: e.date, place: e.place, price: e.price,
  packs: JSON.parse(e.packs || '[]'), gallery_price: e.gallery_price, free: !!e.free, pin: !!e.pin,
});
async function eventBySlug(env, slug) {
  return env.DB.prepare('SELECT * FROM events WHERE slug = ?').bind(slug).first();
}
async function galleryAccess(env, ev, req) {
  if (!ev.pin) return true;
  const url = new URL(req.url);
  const t = await readToken(env, req.headers.get('x-gallery-token') || url.searchParams.get('gt'));
  return !!(t && t.g === ev.slug);
}
async function orderByRef(env, ref, token) {
  const o = await env.DB.prepare('SELECT * FROM orders WHERE ref = ?').bind(String(ref).toUpperCase()).first();
  if (!o || !safeEq(o.token, String(token || ''))) return null;
  return o;
}
async function newRef(env) {
  for (let i = 0; i < 8; i++) {
    const ref = 'FC-' + (1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000)) + String.fromCharCode(65 + (crypto.getRandomValues(new Uint8Array(1))[0] % 26));
    if (!(await env.DB.prepare('SELECT 1 FROM orders WHERE ref = ?').bind(ref).first())) return ref;
  }
  return 'FC-' + rand(3).toUpperCase();
}
async function markPaid(env, ref, payRef) {
  await env.DB.prepare("UPDATE orders SET status = 'paid', paid_at = datetime('now'), pay_ref = ? WHERE ref = ? AND status != 'paid'").bind(payRef || '', ref).run();
}

// ---------- pages ----------
async function page(env, req, file) {
  const u = new URL(req.url);
  // html_handling par défaut : /galerie.html est servi sous /galerie
  return env.ASSETS.fetch(new Request(u.origin + '/' + file.replace(/\.html$/, ''), { headers: req.headers }));
}

// ---------- routeur ----------
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname;
    const m = req.method;
    try {
      // pages
      if (path.startsWith('/g/')) return page(env, req, 'galerie.html');
      if (path.startsWith('/commande/')) return page(env, req, 'commande.html');
      if (path.startsWith('/affiche/')) return page(env, req, 'affiche.html');
      if (path === '/admin' || path.startsWith('/admin/')) return page(env, req, 'admin.html');

      // médias publics (aperçus filigranés uniquement)
      let mm;
      if ((mm = path.match(/^\/media\/([pt])\/([a-f0-9]{24})\.jpg$/))) {
        const obj = await env.PHOTOS.get(`${mm[1]}/${mm[2]}.jpg`);
        if (!obj) return new Response('Introuvable', { status: 404 });
        return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=2592000, immutable' } });
      }

      if (path.startsWith('/api/admin/')) return admin(req, env, url, path, m);

      // ---- API publique ----
      if (path === '/api/config' && m === 'GET') {
        return J({ brand: env.BRAND, pay_phone: env.PAY_PHONE, wave_link: !!env.WAVE_LINK, wave_api: !!env.WAVE_API_KEY });
      }
      if (path === '/api/events' && m === 'GET') {
        const { results } = await env.DB.prepare(
          `SELECT e.*, (SELECT k FROM photos WHERE id = e.cover_id) AS cover_k,
                  (SELECT k FROM photos WHERE event_id = e.id ORDER BY pos, id LIMIT 1) AS first_k,
                  (SELECT COUNT(*) FROM photos WHERE event_id = e.id) AS n
           FROM events e WHERE published = 1 AND listed = 1 AND pin = '' ORDER BY date DESC, id DESC LIMIT 24`).all();
        return J(results.map((e) => ({ ...pubEvent(e), cover: e.cover_k || e.first_k, n: e.n })));
      }
      if ((mm = path.match(/^\/api\/g\/([a-z0-9-]+)$/)) && m === 'GET') {
        const ev = await eventBySlug(env, mm[1]);
        if (!ev || !ev.published) return err('Galerie introuvable', 404);
        if (!(await galleryAccess(env, ev, req))) return J({ locked: true, event: { title: ev.title, date: ev.date, kind: ev.kind } });
        const albums = (await env.DB.prepare('SELECT id, name FROM albums WHERE event_id = ? ORDER BY pos, id').bind(ev.id).all()).results;
        const photos = (await env.DB.prepare('SELECT id, k, w, h, album_id FROM photos WHERE event_id = ? ORDER BY pos, id').bind(ev.id).all()).results;
        const cover = photos.find((p) => p.id === ev.cover_id) || photos[0];
        return J({ event: { ...pubEvent(ev), cover: cover && cover.k }, albums, photos });
      }
      if ((mm = path.match(/^\/api\/g\/([a-z0-9-]+)\/unlock$/)) && m === 'POST') {
        const ev = await eventBySlug(env, mm[1]);
        if (!ev || !ev.published) return err('Galerie introuvable', 404);
        const { pin } = await req.json();
        if (!ev.pin || !safeEq(String(pin || '').trim(), ev.pin)) return err('Code incorrect', 403);
        return J({ gt: await makeToken(env, { g: ev.slug, exp: Date.now() + 30 * 864e5 }) });
      }
      if ((mm = path.match(/^\/api\/g\/([a-z0-9-]+)\/quote$/)) && m === 'POST') {
        const ev = await eventBySlug(env, mm[1]);
        if (!ev || !ev.published) return err('Galerie introuvable', 404);
        const { count } = await req.json();
        const tot = (await env.DB.prepare('SELECT COUNT(*) n FROM photos WHERE event_id = ?').bind(ev.id).first()).n;
        return J(quote(ev, Math.max(0, count | 0), tot));
      }
      if ((mm = path.match(/^\/api\/g\/([a-z0-9-]+)\/order$/)) && m === 'POST') {
        const ev = await eventBySlug(env, mm[1]);
        if (!ev || !ev.published) return err('Galerie introuvable', 404);
        if (!(await galleryAccess(env, ev, req))) return err('Galerie protégée', 403);
        const b = await req.json();
        const all = (await env.DB.prepare('SELECT id FROM photos WHERE event_id = ?').bind(ev.id).all()).results.map((r) => r.id);
        const set = new Set(all);
        let ids = b.full ? all : [...new Set((b.photo_ids || []).map(Number))].filter((id) => set.has(id));
        if (!ids.length) return err('Sélectionnez au moins une photo');
        let q;
        if (b.full && ev.gallery_price > 0) q = { total: ev.gallery_price, full: true };
        else q = quote(ev, ids.length, all.length);
        if (q.full) ids = all;
        const name = String(b.name || '').trim().slice(0, 80);
        const phone = digits(b.phone).slice(-12);
        if (!ev.free && (!name || phone.length < 9)) return err('Nom et numéro de téléphone obligatoires');
        const ref = await newRef(env);
        const token = rand(16);
        const method = ['wave', 'orange', 'free', 'cash'].includes(b.method) ? b.method : 'wave';
        const status = ev.free || q.total === 0 ? 'paid' : 'pending';
        await env.DB.prepare(
          `INSERT INTO orders (ref, token, event_id, name, phone, method, photo_ids, full_gallery, total, status, paid_at)
           VALUES (?,?,?,?,?,?,?,?,?,?, CASE WHEN ? = 'paid' THEN datetime('now') END)`)
          .bind(ref, token, ev.id, name, phone, method, JSON.stringify(ids), q.full ? 1 : 0, q.total, status, status).run();
        return J({ ref, token, total: q.total, status });
      }
      if ((mm = path.match(/^\/api\/order\/([A-Za-z0-9-]+)$/)) && m === 'GET') {
        const o = await orderByRef(env, mm[1], url.searchParams.get('k'));
        if (!o) return err('Commande introuvable', 404);
        const ev = await env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(o.event_id).first();
        const ids = JSON.parse(o.photo_ids);
        const ph = ids.length
          ? (await env.DB.prepare(`SELECT id, k, name, w, h FROM photos WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results
          : [];
        let downloads = null;
        if (o.status === 'paid') {
          const exp = Date.now() + (parseInt(env.DOWNLOAD_HOURS) || 72) * 3600e3;
          downloads = await Promise.all(ph.map(async (p) => ({
            id: p.id,
            url: `/api/dl/${o.ref}/${p.id}?exp=${exp}&sig=${await hmac(env, `${o.ref}:${p.id}:${exp}`)}`,
          })));
          downloads.expires = exp;
        }
        const waveLink = env.WAVE_LINK ? env.WAVE_LINK.replace('{amount}', o.total) : '';
        return J({
          order: { ref: o.ref, name: o.name, total: o.total, status: o.status, method: o.method, full: !!o.full_gallery, created_at: o.created_at, paid_at: o.paid_at },
          event: { slug: ev.slug, title: ev.title, date: ev.date },
          photos: ph.map((p) => ({ id: p.id, k: p.k, w: p.w, h: p.h })),
          downloads, expires: downloads && downloads.expires,
          pay: { phone: env.PAY_PHONE, wave_link: waveLink, wave_api: !!env.WAVE_API_KEY },
        });
      }
      if ((mm = path.match(/^\/api\/order\/([A-Za-z0-9-]+)\/wave$/)) && m === 'POST') {
        const o = await orderByRef(env, mm[1], url.searchParams.get('k'));
        if (!o) return err('Commande introuvable', 404);
        if (!env.WAVE_API_KEY) return err('Paiement Wave automatique non activé', 400);
        const back = `${url.origin}/commande/${o.ref}?k=${o.token}`;
        const r = await fetch('https://api.wave.com/v1/checkout/sessions', {
          method: 'POST',
          headers: { authorization: `Bearer ${env.WAVE_API_KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify({ amount: String(o.total), currency: 'XOF', client_reference: o.ref, success_url: back, error_url: back }),
        });
        const d = await r.json();
        if (!r.ok || !d.wave_launch_url) return err('Wave indisponible, réessayez ou payez par numéro', 502);
        return J({ url: d.wave_launch_url });
      }
      if (path === '/api/webhooks/wave' && m === 'POST') {
        const body = await req.text();
        if (!env.WAVE_WEBHOOK_SECRET) return err('non configuré', 400);
        const sigH = req.headers.get('wave-signature') || '';
        // Wave-Signature: t=<horodatage>,v1=<hmac hex>[,v1=...] ; signé = t + corps brut
        const pairs = sigH.split(',').map((x) => x.trim().split('='));
        const ts = (pairs.find(([a]) => a === 't') || [])[1] || '';
        const v1s = pairs.filter(([a]) => a === 'v1').map(([, b]) => b);
        if (!ts || Math.abs(Date.now() / 1000 - +ts) > 300) return err('horodatage', 401);
        const key = await crypto.subtle.importKey('raw', enc.encode(env.WAVE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const expected = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(ts + body)))].map((b) => b.toString(16).padStart(2, '0')).join('');
        if (!v1s.some((v) => safeEq(expected, v))) return err('signature', 401);
        const evt = JSON.parse(body);
        const d = evt.data || {};
        if (evt.type === 'checkout.session.completed' && d.payment_status === 'succeeded' && d.client_reference) {
          const o = await env.DB.prepare('SELECT total FROM orders WHERE ref = ?').bind(d.client_reference).first();
          if (o && String(o.total) === String(d.amount)) await markPaid(env, d.client_reference, 'wave:' + (d.transaction_id || d.id || ''));
        }
        return J({ ok: true });
      }
      if (path === '/api/find' && m === 'POST') {
        const { ref, phone } = await req.json();
        const o = await env.DB.prepare('SELECT ref, token, phone FROM orders WHERE ref = ?').bind(String(ref || '').trim().toUpperCase()).first();
        const p = digits(phone);
        if (!o || p.length < 9 || !o.phone.endsWith(p.slice(-9))) return err('Aucune commande ne correspond', 404);
        return J({ ref: o.ref, token: o.token });
      }
      if ((mm = path.match(/^\/api\/dl\/([A-Za-z0-9-]+)\/(\d+)$/)) && m === 'GET') {
        const exp = +url.searchParams.get('exp');
        const sig = url.searchParams.get('sig') || '';
        if (!exp || exp < Date.now()) return new Response('Lien expiré. Rouvrez la page de votre commande pour obtenir un nouveau lien.', { status: 410 });
        if (!safeEq(sig, await hmac(env, `${mm[1]}:${mm[2]}:${exp}`))) return new Response('Lien invalide', { status: 403 });
        const o = await env.DB.prepare('SELECT * FROM orders WHERE ref = ?').bind(mm[1]).first();
        if (!o || o.status !== 'paid' || !JSON.parse(o.photo_ids).includes(+mm[2])) return new Response('Non autorisé', { status: 403 });
        const ph = await env.DB.prepare('SELECT k, name FROM photos WHERE id = ?').bind(+mm[2]).first();
        const obj = ph && (await env.PHOTOS.get(`o/${ph.k}.jpg`));
        if (!obj) return new Response('Introuvable', { status: 404 });
        const fname = (ph.name || `photo-${mm[2]}.jpg`).replace(/[^\w.\-]+/g, '_');
        return new Response(obj.body, {
          headers: {
            'content-type': obj.httpMetadata?.contentType || 'image/jpeg',
            'content-disposition': `attachment; filename="FadelCrea_${fname}"`,
            'cache-control': 'private, no-store',
          },
        });
      }
      if (path.startsWith('/api/')) return err('Introuvable', 404);
      return env.ASSETS.fetch(req);
    } catch (e) {
      return err('Erreur serveur : ' + (e && e.message), 500);
    }
  },
};

// ---------- administration ----------
async function admin(req, env, url, path, m) {
  if (path === '/api/admin/login' && m === 'POST') {
    const { password } = await req.json();
    if (!env.ADMIN_PASSWORD) return err('ADMIN_PASSWORD non configuré', 500);
    const ok = safeEq(await hmac(env, 'pw:' + String(password || '')), await hmac(env, 'pw:' + env.ADMIN_PASSWORD));
    if (!ok) return err('Mot de passe incorrect', 403);
    return J({ token: await makeToken(env, { r: 'admin', exp: Date.now() + 30 * 864e5 }) });
  }
  const t = await readToken(env, (req.headers.get('authorization') || '').replace(/^Bearer /, '') || url.searchParams.get('at'));
  if (!t || t.r !== 'admin') return err('Connexion requise', 401);

  let mm;
  const DB = env.DB;
  if (path === '/api/admin/events' && m === 'GET') {
    const { results } = await DB.prepare(
      `SELECT e.*, (SELECT COUNT(*) FROM photos WHERE event_id = e.id) AS n,
        (SELECT k FROM photos WHERE id = e.cover_id) AS cover_k,
        (SELECT k FROM photos WHERE event_id = e.id ORDER BY pos, id LIMIT 1) AS first_k,
        (SELECT COALESCE(SUM(total),0) FROM orders WHERE event_id = e.id AND status = 'paid') AS sales,
        (SELECT COUNT(*) FROM orders WHERE event_id = e.id AND status = 'pending') AS pending
       FROM events e ORDER BY id DESC`).all();
    return J(results);
  }
  if (path === '/api/admin/events' && m === 'POST') {
    const b = await req.json();
    const title = String(b.title || '').trim();
    if (!title) return err('Titre obligatoire');
    let slug = slugify(b.slug || title) || 'galerie';
    if (await eventBySlug(env, slug)) slug = slug + '-' + rand(2);
    const r = await DB.prepare(
      `INSERT INTO events (slug, title, kind, date, place, pin, price, packs, gallery_price, free, published, listed)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
      slug, title, b.kind || '', b.date || '', b.place || '', String(b.pin || '').trim(), b.price | 0 || 2000,
      JSON.stringify(b.packs || []), b.gallery_price | 0, b.free ? 1 : 0, b.published ? 1 : 0, b.listed ? 1 : 0).run();
    return J({ id: r.meta.last_row_id, slug });
  }
  if ((mm = path.match(/^\/api\/admin\/events\/(\d+)$/))) {
    const id = +mm[1];
    const ev = await DB.prepare('SELECT * FROM events WHERE id = ?').bind(id).first();
    if (!ev) return err('Introuvable', 404);
    if (m === 'GET') {
      const albums = (await DB.prepare('SELECT * FROM albums WHERE event_id = ? ORDER BY pos, id').bind(id).all()).results;
      const photos = (await DB.prepare('SELECT * FROM photos WHERE event_id = ? ORDER BY pos, id').bind(id).all()).results;
      return J({ event: ev, albums, photos });
    }
    if (m === 'PUT') {
      const b = await req.json();
      const f = { ...ev, ...b };
      let slug = slugify(f.slug) || ev.slug;
      if (slug !== ev.slug && (await eventBySlug(env, slug))) return err('Ce lien est déjà utilisé');
      await DB.prepare(
        `UPDATE events SET slug=?, title=?, kind=?, date=?, place=?, pin=?, price=?, packs=?, gallery_price=?, free=?, published=?, listed=?, cover_id=? WHERE id=?`)
        .bind(slug, f.title, f.kind || '', f.date || '', f.place || '', String(f.pin || '').trim(), f.price | 0,
          typeof f.packs === 'string' ? f.packs : JSON.stringify(f.packs || []), f.gallery_price | 0, f.free ? 1 : 0, f.published ? 1 : 0, f.listed ? 1 : 0, f.cover_id || null, id).run();
      return J({ ok: true, slug });
    }
    if (m === 'DELETE') {
      const ks = (await DB.prepare('SELECT k FROM photos WHERE event_id = ?').bind(id).all()).results.map((r) => r.k);
      for (let i = 0; i < ks.length; i += 300) await env.PHOTOS.delete(ks.slice(i, i + 300).flatMap((k) => [`o/${k}.jpg`, `p/${k}.jpg`, `t/${k}.jpg`]));
      await DB.batch([
        DB.prepare('DELETE FROM photos WHERE event_id = ?').bind(id),
        DB.prepare('DELETE FROM albums WHERE event_id = ?').bind(id),
        DB.prepare('DELETE FROM events WHERE id = ?').bind(id),
      ]);
      return J({ ok: true });
    }
  }
  if ((mm = path.match(/^\/api\/admin\/events\/(\d+)\/albums$/)) && m === 'POST') {
    const { name } = await req.json();
    const r = await DB.prepare('INSERT INTO albums (event_id, name, pos) VALUES (?, ?, (SELECT COALESCE(MAX(pos),0)+1 FROM albums WHERE event_id = ?))').bind(+mm[1], String(name || 'Album').slice(0, 40), +mm[1]).run();
    return J({ id: r.meta.last_row_id });
  }
  if ((mm = path.match(/^\/api\/admin\/albums\/(\d+)$/))) {
    if (m === 'DELETE') {
      await DB.batch([DB.prepare('UPDATE photos SET album_id = NULL WHERE album_id = ?').bind(+mm[1]), DB.prepare('DELETE FROM albums WHERE id = ?').bind(+mm[1])]);
      return J({ ok: true });
    }
    if (m === 'PUT') {
      const { name } = await req.json();
      await DB.prepare('UPDATE albums SET name = ? WHERE id = ?').bind(String(name).slice(0, 40), +mm[1]).run();
      return J({ ok: true });
    }
  }
  if ((mm = path.match(/^\/api\/admin\/events\/(\d+)\/photos$/)) && m === 'POST') {
    const id = +mm[1];
    const fd = await req.formData();
    const orig = fd.get('orig'), prev = fd.get('prev'), thumb = fd.get('thumb');
    if (!orig || !prev || !thumb) return err('Fichiers manquants');
    const k = rand(12);
    await Promise.all([
      env.PHOTOS.put(`o/${k}.jpg`, orig.stream(), { httpMetadata: { contentType: orig.type || 'image/jpeg' } }),
      env.PHOTOS.put(`p/${k}.jpg`, prev.stream(), { httpMetadata: { contentType: 'image/jpeg' } }),
      env.PHOTOS.put(`t/${k}.jpg`, thumb.stream(), { httpMetadata: { contentType: 'image/jpeg' } }),
    ]);
    const album = fd.get('album_id') ? +fd.get('album_id') || null : null;
    const r = await DB.prepare(
      `INSERT INTO photos (event_id, album_id, k, name, w, h, size, pos) VALUES (?,?,?,?,?,?,?, (SELECT COALESCE(MAX(pos),0)+1 FROM photos WHERE event_id = ?))`)
      .bind(id, album, k, String(fd.get('name') || '').slice(0, 120), +fd.get('w') || null, +fd.get('h') || null, orig.size || 0, id).run();
    return J({ id: r.meta.last_row_id, k });
  }
  if ((mm = path.match(/^\/api\/admin\/photos\/(\d+)$/))) {
    const ph = await DB.prepare('SELECT * FROM photos WHERE id = ?').bind(+mm[1]).first();
    if (!ph) return err('Introuvable', 404);
    if (m === 'DELETE') {
      await env.PHOTOS.delete([`o/${ph.k}.jpg`, `p/${ph.k}.jpg`, `t/${ph.k}.jpg`]);
      await DB.prepare('DELETE FROM photos WHERE id = ?').bind(ph.id).run();
      return J({ ok: true });
    }
    if (m === 'PUT') {
      const b = await req.json();
      await DB.prepare('UPDATE photos SET album_id = ? WHERE id = ?').bind(b.album_id || null, ph.id).run();
      return J({ ok: true });
    }
  }
  if (path === '/api/admin/orders' && m === 'GET') {
    const st = url.searchParams.get('status');
    const ev = url.searchParams.get('event');
    let q = 'SELECT o.*, e.title AS event_title, e.slug FROM orders o JOIN events e ON e.id = o.event_id WHERE 1=1';
    const args = [];
    if (st) { q += ' AND o.status = ?'; args.push(st); }
    if (ev) { q += ' AND o.event_id = ?'; args.push(+ev); }
    q += ' ORDER BY o.id DESC LIMIT 300';
    const { results } = await DB.prepare(q).bind(...args).all();
    return J(results.map((o) => ({ ...o, count: JSON.parse(o.photo_ids).length, token: undefined, link: `/commande/${o.ref}?k=${o.token}` })));
  }
  if ((mm = path.match(/^\/api\/admin\/orders\/([A-Za-z0-9-]+)\/(paid|cancel|pending)$/)) && m === 'POST') {
    const ref = mm[1].toUpperCase();
    if (mm[2] === 'paid') { const b = await req.json().catch(() => ({})); await markPaid(env, ref, b.pay_ref || 'manuel'); }
    else await DB.prepare('UPDATE orders SET status = ? WHERE ref = ?').bind(mm[2] === 'cancel' ? 'cancelled' : 'pending', ref).run();
    return J({ ok: true });
  }
  if (path === '/api/admin/stats' && m === 'GET') {
    const tot = await DB.prepare("SELECT COALESCE(SUM(total),0) s, COUNT(*) n FROM orders WHERE status = 'paid'").first();
    const pend = await DB.prepare("SELECT COALESCE(SUM(total),0) s, COUNT(*) n FROM orders WHERE status = 'pending'").first();
    const months = (await DB.prepare("SELECT substr(paid_at,1,7) m, SUM(total) s, COUNT(*) n FROM orders WHERE status = 'paid' GROUP BY m ORDER BY m DESC LIMIT 12").all()).results;
    const byEvent = (await DB.prepare("SELECT e.title, e.slug, SUM(o.total) s, COUNT(*) n FROM orders o JOIN events e ON e.id = o.event_id WHERE o.status = 'paid' GROUP BY e.id ORDER BY s DESC").all()).results;
    const paid = (await DB.prepare("SELECT photo_ids FROM orders WHERE status = 'paid' AND full_gallery = 0").all()).results;
    const cnt = {};
    for (const o of paid) for (const id of JSON.parse(o.photo_ids)) cnt[id] = (cnt[id] || 0) + 1;
    const topIds = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const top = [];
    for (const [id, n] of topIds) { const p = await DB.prepare('SELECT k FROM photos WHERE id = ?').bind(+id).first(); if (p) top.push({ k: p.k, n }); }
    return J({ paid: tot, pending: pend, months, byEvent, top });
  }
  if (path === '/api/admin/export.csv' && m === 'GET') {
    const { results } = await DB.prepare("SELECT o.ref, o.created_at, o.paid_at, e.title, o.name, o.phone, o.method, o.total, o.status, o.pay_ref, o.photo_ids FROM orders o JOIN events e ON e.id = o.event_id ORDER BY o.id DESC").all();
    const esc = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const rows = [['Référence', 'Créée le', 'Payée le', 'Événement', 'Client', 'Téléphone', 'Moyen', 'Montant FCFA', 'Statut', 'Réf. paiement', 'Nb photos']]
      .concat(results.map((o) => [o.ref, o.created_at, o.paid_at, o.title, o.name, o.phone, o.method, o.total, o.status, o.pay_ref, JSON.parse(o.photo_ids).length]));
    return new Response('\ufeff' + rows.map((r) => r.map(esc).join(';')).join('\r\n'), {
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="ventes-fadelcrea-photos.csv"' },
    });
  }
  return err('Introuvable', 404);
}
