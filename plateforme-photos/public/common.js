// Fadel Crea · Photos — utilitaires communs
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const F = (n) => (Math.round(n) || 0).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ') + ' F';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const thumb = (k) => `/media/t/${k}.jpg`;
const prev = (k) => `/media/p/${k}.jpg`;
async function api(path, opts = {}) {
  const o = { ...opts, headers: { ...(opts.headers || {}) } };
  if (o.body && !(o.body instanceof FormData) && typeof o.body !== 'string') { o.body = JSON.stringify(o.body); o.headers['content-type'] = 'application/json'; }
  const r = await fetch(path, o);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Erreur ' + r.status), { status: r.status });
  return d;
}
function toast(msg, ms = 2400) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
function fmtDate(d) {
  if (!d) return '';
  const x = new Date(d.length <= 10 ? d + 'T12:00:00' : d.replace(' ', 'T') + 'Z');
  return isNaN(x) ? d : x.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}
const phoneFmt = (p) => String(p || '').replace(/^221/, '').replace(/(\d{2})(\d{3})(\d{2})(\d{2})/, '$1 $2 $3 $4');
// Mes commandes, gardées sur le téléphone
const myOrders = {
  all() { try { return JSON.parse(localStorage.getItem('fc_orders') || '[]'); } catch { return []; } },
  add(o) { const a = this.all().filter((x) => x.ref !== o.ref); a.unshift(o); localStorage.setItem('fc_orders', JSON.stringify(a.slice(0, 30))); },
};
// bloque le clic droit / glisser sur les aperçus
document.addEventListener('contextmenu', (e) => { if (e.target.tagName === 'IMG') e.preventDefault(); });
