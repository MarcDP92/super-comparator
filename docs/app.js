'use strict';

/* ============================================================
   Comparador Súper — Lidl · Aldi · Esclat
   All data lives on the device (localStorage). Export/import
   from Ajustes for backups.
   ============================================================ */

const SHOPS = [
  { id: 'lidl', name: 'Lidl' },
  { id: 'aldi', name: 'Aldi' },
  { id: 'esclat', name: 'Esclat' },
];
const SHOP = Object.fromEntries(SHOPS.map(s => [s.id, s]));
// sub-unit -> [base unit, factor]
const SUB = { g: ['kg', 0.001], kg: ['kg', 1], ml: ['l', 0.001], L: ['l', 1], ud: ['ud', 1] };
const SUBS_FOR = { kg: ['g', 'kg'], l: ['ml', 'L'], ud: ['ud'] };
const STALE_DAYS = 60;
const KEY = 'comparador-super.v1';

/* ---------------- Storage ---------------- */
function emptyDb() { return { products: [], prices: [], list: [], prefs: { excluded: [] } }; }
function normalizeDb(d) {
  if (!d || !Array.isArray(d.products)) return null;
  return {
    products: d.products.map(p => ({ barcodes: [], ...p })),
    prices: Array.isArray(d.prices) ? d.prices : [],
    list: Array.isArray(d.list) ? d.list : [],
    prefs: { excluded: [], ...(d.prefs || {}) },
  };
}
function load() {
  try { return normalizeDb(JSON.parse(localStorage.getItem(KEY))) || emptyDb(); }
  catch (e) { return emptyDb(); }
}
let db = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { toast('No se pudo guardar: ' + e.message); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

/* ---------------- Utils ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.').trim()); return isFinite(n) ? n : NaN; };
const eur = n => n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const fmtN = (n, d = 3) => n.toLocaleString('es-ES', { maximumFractionDigits: d });
const fmt2 = n => n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function today() { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
function fmtDate(iso) { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y.slice(2)}`; }
function daysAgo(iso) { return Math.round((new Date(today()) - new Date(iso)) / 86400000); }
function ago(iso) {
  const d = daysAgo(iso);
  if (d <= 0) return 'hoy';
  if (d === 1) return 'ayer';
  if (d < 31) return `hace ${d} días`;
  const m = Math.round(d / 30);
  return m === 1 ? 'hace 1 mes' : `hace ${m} meses`;
}
function fmtSize(size, unit) {
  if (unit === 'kg') return size < 1 ? `${fmtN(size * 1000, 0)} g` : `${fmtN(size)} kg`;
  if (unit === 'l') return size < 1 ? `${fmtN(size * 1000, 0)} ml` : `${fmtN(size)} L`;
  return size === 1 ? '1 ud' : `${fmtN(size)} uds`;
}
const unitLabel = u => (u === 'kg' ? '€/kg' : u === 'l' ? '€/L' : '€/ud');
function splitSize(size, unit) { // base size -> [value, sub-unit] for form inputs
  if (unit === 'kg') return size < 1 ? [+(size * 1000).toFixed(1), 'g'] : [size, 'kg'];
  if (unit === 'l') return size < 1 ? [+(size * 1000).toFixed(1), 'ml'] : [size, 'L'];
  return [size, 'ud'];
}
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ---------------- Data helpers ---------------- */
const prod = id => db.products.find(p => p.id === id);
function pricesOf(pid, shop) {
  return db.prices
    .filter(p => p.productId === pid && (!shop || p.shop === shop))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || 0) - (b.createdAt || 0)));
}
function latest(pid, shop) { const l = pricesOf(pid, shop); return l[l.length - 1] || null; }
const unitPrice = e => e.price / e.size;
/** Latest price at each shop, cheapest (by unit price) first. */
function comparison(pid, allowed) {
  return SHOPS
    .filter(s => !allowed || allowed.includes(s.id))
    .map(s => { const e = latest(pid, s.id); return e ? { shop: s.id, entry: e, unit: unitPrice(e) } : null; })
    .filter(Boolean)
    .sort((a, b) => a.unit - b.unit);
}
function allowedShops() { return SHOPS.map(s => s.id).filter(id => !db.prefs.excluded.includes(id)); }

/* ---------------- Router ---------------- */
let current = { view: 'lista', arg: null };
function route() {
  const parts = (location.hash.slice(1) || '/lista').split('/').filter(Boolean);
  const view = parts[0] || 'lista';
  const arg = parts[1] ? decodeURIComponent(parts[1]) : null;
  current = { view, arg };
  $$('.tabbar [data-tab]').forEach(a => a.classList.toggle('active', a.dataset.tab === (view === 'producto' ? 'productos' : view)));
  render();
  window.scrollTo(0, 0);
}
function render() {
  const { view, arg } = current;
  const titleEl = $('#title');
  const topbar = $('.topbar');
  $('.back', topbar)?.remove();
  let html = '';
  if (view === 'productos') { titleEl.textContent = 'Productos'; html = viewProducts(); }
  else if (view === 'producto') {
    const p = prod(arg);
    if (!p) { location.hash = '#/productos'; return; }
    titleEl.textContent = p.name;
    topbar.insertAdjacentHTML('afterbegin', '<button class="back" data-act="back" aria-label="Volver">‹ Atrás</button>');
    html = viewProduct(p);
  }
  else if (view === 'ajustes') { titleEl.textContent = 'Ajustes'; html = viewSettings(); }
  else { titleEl.textContent = 'Lista de la compra'; html = viewList(); }
  $('#view').innerHTML = html;
  afterRender();
}
function afterRender() {
  if (current.view === 'producto') mountChart();
}
window.addEventListener('hashchange', route);

/* ---------------- View: shopping list ---------------- */
function planList() {
  const allowed = allowedShops();
  const rows = db.list.map(it => {
    const p = prod(it.productId);
    if (!p) return null;
    const need = it.qty * p.size;
    const opts = comparison(p.id, allowed).map(c => ({ ...c, cost: c.unit * need }));
    return { it, p, need, opts, best: opts[0] || null };
  }).filter(Boolean);
  const groups = {};
  rows.forEach(r => { const k = r.best ? r.best.shop : 'none'; (groups[k] = groups[k] || []).push(r); });
  const bestTotal = rows.reduce((s, r) => s + (r.best ? r.best.cost : 0), 0);
  const perShop = allowed.map(s => {
    let total = 0, missing = 0;
    rows.forEach(r => { const o = r.opts.find(o => o.shop === s); if (o) total += o.cost; else missing++; });
    return { shop: s, total, missing };
  });
  return { rows, groups, bestTotal, perShop, allowed };
}

function viewList() {
  const plan = planList();
  const chips = SHOPS.map(s => {
    const off = db.prefs.excluded.includes(s.id);
    return `<button class="chip ${off ? 'off' : ''}" data-act="toggle-shop" data-shop="${s.id}" aria-pressed="${!off}"><span class="dot ${s.id}"></span>${s.name}</button>`;
  }).join('');

  let out = `
    <div class="search-wrap">
      <input type="search" id="list-add" placeholder="Añadir producto a la lista…" autocomplete="off" aria-label="Añadir producto a la lista">
      <div class="suggest" id="list-suggest" hidden></div>
    </div>
    <h2>Tiendas a las que puedo ir</h2>
    <div class="chips">${chips}</div>`;

  if (!plan.rows.length) {
    out += `<div class="empty"><div class="em">🛒</div><p>Tu lista está vacía.</p>
      <p class="small">Escribe arriba para añadir productos. Primero, crea productos y apunta sus precios en <a href="#/productos">Productos</a> o con <b>Escanear</b>.</p></div>`;
    return out;
  }

  // Summary
  const priced = plan.rows.filter(r => r.best).length;
  const complete = plan.perShop.filter(s => s.missing === 0).sort((a, b) => a.total - b.total);
  let saving = '';
  if (complete.length && priced === plan.rows.length) {
    const diff = complete[0].total - plan.bestTotal;
    saving = diff > 0.005
      ? `<div class="badge best">Ahorras ${eur(diff)} frente a comprarlo todo en ${SHOP[complete[0].shop].name}</div>`
      : `<div class="badge best">Lo más barato es comprarlo todo en ${SHOP[complete[0].shop].name}</div>`;
  }
  out += `<div class="card summary" style="margin-top:16px">
      <div class="muted">Total comprando cada producto donde es más barato</div>
      <div class="big num">${eur(plan.bestTotal)}</div>
      ${priced < plan.rows.length ? `<div class="muted small">${plan.rows.length - priced} producto(s) sin precio en las tiendas elegidas</div>` : ''}
      ${saving}
      <div class="compare-rows">
        ${plan.perShop.map(s => `<div class="row"><span class="shop-tag grow"><span class="dot ${s.shop}"></span>Todo en ${SHOP[s.shop].name}</span>
          <span class="num">${s.total ? eur(s.total) : '—'}</span>
          ${s.missing ? `<span class="muted small">(faltan ${s.missing})</span>` : ''}</div>`).join('')}
      </div>
      <div class="muted small" style="margin-top:8px">Coste estimado según el precio por kg/L/ud del último precio apuntado.</div>
    </div>`;

  // Groups
  const order = [...plan.allowed, 'none'].filter(k => plan.groups[k]);
  order.forEach(k => {
    const rows = plan.groups[k];
    const sub = rows.reduce((s, r) => s + (r.best ? r.best.cost : 0), 0);
    out += `<div class="list">
      <div class="group-head">${k === 'none' ? '<span class="grow">Sin precio</span>' :
        `<span class="bar ${k}"></span><span class="grow">Comprar en ${SHOP[k].name}</span><span class="num">${eur(sub)}</span>`}</div>
      ${rows.map(r => listItem(r)).join('')}
    </div>`;
  });
  out += `<div class="btn-row">
      <button class="btn" data-act="clear-done">Quitar comprados</button>
      <button class="btn danger" data-act="clear-list">Vaciar lista</button>
    </div>`;
  return out;
}
function listItem(r) {
  const { it, p, best, opts } = r;
  const alt = opts.slice(1).map(o => `<span><span class="dot ${o.shop}"></span>${eur(o.cost)}</span>`).join('');
  const stale = best && daysAgo(best.entry.date) > STALE_DAYS ? ' <span class="badge old">precio antiguo</span>' : '';
  return `<div class="item ${it.done ? 'done' : ''}">
    <input type="checkbox" class="list-done" data-pid="${p.id}" ${it.done ? 'checked' : ''} aria-label="Comprado" style="width:22px;height:22px;accent-color:var(--primary)">
    <a class="grow" href="#/producto/${p.id}" style="color:inherit;text-decoration:none">
      <div class="name ellipsis">${esc(p.name)}</div>
      <div class="muted small">${it.qty} × ${fmtSize(p.size, p.unit)}${best ? ` · ${eur(best.cost)}` : ''}${best && best.entry.offer ? ' <span class="badge offer">oferta</span>' : ''}${stale}</div>
      ${alt ? `<div class="prices-mini">${alt}</div>` : ''}
    </a>
    <div class="qty">
      <button class="icon-btn" data-act="qty" data-pid="${p.id}" data-d="-1" aria-label="Menos">−</button>
      <b class="num">${it.qty}</b>
      <button class="icon-btn" data-act="qty" data-pid="${p.id}" data-d="1" aria-label="Más">+</button>
    </div>
  </div>`;
}
function addToList(pid) {
  const it = db.list.find(i => i.productId === pid);
  if (it) { it.qty += 1; it.done = false; } else db.list.push({ productId: pid, qty: 1, done: false });
  save();
}

/* ---------------- View: products ---------------- */
let productQuery = '';
function viewProducts() {
  return `
    <div class="row" style="margin-bottom:12px">
      <input type="search" id="prod-q" class="grow" placeholder="Buscar producto…" value="${esc(productQuery)}" autocomplete="off" aria-label="Buscar producto">
      <button class="btn primary" data-act="new-product">+ Nuevo</button>
    </div>
    <div id="prod-results">${productRows()}</div>`;
}
function productRows() {
  const q = norm(productQuery);
  const list = db.products
    .filter(p => !q || norm(p.name).includes(q) || p.barcodes.includes(productQuery.trim()))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  if (!db.products.length) {
    return `<div class="empty"><div class="em">📦</div><p>Aún no hay productos.</p>
      <p class="small">Crea un producto (p. ej. «Leche semidesnatada 1 L») y apunta su precio en cada súper. También puedes escanear el código de barras.</p>
      <button class="btn primary" data-act="new-product">Crear el primer producto</button></div>`;
  }
  if (!list.length) return `<div class="empty">No hay resultados para «${esc(productQuery)}».<br><br><button class="btn primary" data-act="new-product" data-name="${esc(productQuery)}">Crear «${esc(productQuery)}»</button></div>`;
  return `<div class="list">${list.map(p => {
    const cmp = comparison(p.id);
    const mini = SHOPS.map(s => {
      const c = cmp.find(c => c.shop === s.id);
      if (!c) return `<span><span class="dot ${s.id}"></span>—</span>`;
      const win = cmp.length > 1 && cmp[0].shop === s.id;
      return `<span class="${win ? 'win' : ''}"><span class="dot ${s.id}"></span>${fmt2(c.unit)} ${unitLabel(p.unit)}${win ? ' ✓' : ''}</span>`;
    }).join('');
    return `<a class="item" href="#/producto/${p.id}"><div class="grow">
      <div class="name ellipsis">${esc(p.name)}</div>
      <div class="prices-mini">${mini}</div></div><span class="muted">›</span></a>`;
  }).join('')}</div>`;
}

/* ---------------- View: product detail ---------------- */
function viewProduct(p) {
  const cmp = comparison(p.id);
  const cards = SHOPS.map(s => {
    const c = cmp.find(c => c.shop === s.id);
    const isBest = c && cmp.length > 1 && cmp[0].shop === s.id;
    if (!c) {
      return `<div class="card shop-card"><span class="bar ${s.id}"></span><div class="grow">
        <div class="shop-tag">${s.name}</div><div class="muted small">Sin precio todavía</div></div>
        <button class="btn sm" data-act="add-price" data-pid="${p.id}" data-shop="${s.id}">+ Precio</button></div>`;
    }
    const e = c.entry;
    const pct = isBest ? '' : (cmp.length > 1 ? `<span class="muted small">+${fmtN((c.unit / cmp[0].unit - 1) * 100, 0)} %</span>` : '');
    return `<div class="card shop-card"><span class="bar ${s.id}"></span><div class="grow">
      <div class="row"><span class="shop-tag grow">${s.name}</span>${isBest ? '<span class="badge best">Más barato</span>' : pct}</div>
      <div class="row" style="align-items:baseline;margin-top:4px"><span class="price-big num">${eur(e.price)}</span>
        <span class="muted">${fmtSize(e.size, p.unit)}</span></div>
      <div class="muted small num">${fmt2(c.unit)} ${unitLabel(p.unit)}${e.brand ? ' · ' + esc(e.brand) : ''}</div>
      <div class="muted small">${e.offer ? '<span class="badge offer">oferta</span> ' : ''}${ago(e.date)}${daysAgo(e.date) > STALE_DAYS ? ' <span class="badge old">antiguo</span>' : ''}</div>
      </div>
      <button class="btn sm" data-act="add-price" data-pid="${p.id}" data-shop="${s.id}" style="align-self:center">Actualizar</button></div>`;
  }).join('');

  const hist = pricesOf(p.id).slice().reverse();
  const histHtml = hist.length ? `<div class="card"><table class="hist">
      <thead><tr><th>Fecha</th><th>Tienda</th><th class="r">Precio</th><th class="r">${unitLabel(p.unit)}</th><th></th></tr></thead>
      <tbody>${hist.map(e => `<tr><td>${fmtDate(e.date)}</td><td><span class="shop-tag"><span class="dot ${e.shop}"></span>${SHOP[e.shop].name}</span>${e.offer ? ' <span class="badge offer">oferta</span>' : ''}</td>
        <td class="r num">${eur(e.price)}<div class="muted small">${fmtSize(e.size, p.unit)}</div></td><td class="r num">${fmt2(unitPrice(e))}</td>
        <td class="r"><button class="icon-btn" style="width:32px;height:32px;font-size:16px" data-act="del-price" data-id="${e.id}" aria-label="Borrar precio">×</button></td></tr>`).join('')}</tbody>
    </table></div>` : '';

  const inList = db.list.some(i => i.productId === p.id);
  return `
    <div class="muted" style="margin-bottom:12px">Tamaño habitual: ${fmtSize(p.size, p.unit)} · se compara en ${unitLabel(p.unit)}</div>
    ${cards}
    <div class="btn-row">
      <button class="btn primary" data-act="list-add" data-pid="${p.id}">${inList ? '+1 en la lista' : 'Añadir a la lista'}</button>
      <a class="btn" href="https://www.compraonline.bonpreuesclat.cat/search?q=${encodeURIComponent(p.name)}" target="_blank" rel="noopener">Ver en Esclat online ↗</a>
    </div>
    ${pricesOf(p.id).length >= 2 ? `<h2>Evolución del precio (${unitLabel(p.unit)})</h2><div class="card chart" id="chart"></div>` : ''}
    ${hist.length ? '<h2>Historial</h2>' + histHtml : ''}
    <h2>Producto</h2>
    <div class="card">
      <div class="muted small">Códigos de barras: ${p.barcodes.length ? p.barcodes.map(esc).join(', ') : 'ninguno'}</div>
      <div class="btn-row">
        <button class="btn" data-act="edit-product" data-pid="${p.id}">Editar</button>
        <button class="btn" data-act="scan-attach" data-pid="${p.id}">+ Código</button>
        <button class="btn danger" data-act="del-product" data-pid="${p.id}">Borrar</button>
      </div>
    </div>`;
}

/* Price-history line chart (inline SVG, one line per shop, shared y-axis) */
function mountChart() {
  const host = $('#chart');
  if (!host) return;
  const p = prod(current.arg);
  const all = pricesOf(p.id);
  const W = 340, H = 180, L = 40, R = 12, T = 10, B = 26;
  const ts = all.map(e => new Date(e.date).getTime());
  let t0 = Math.min(...ts), t1 = Math.max(...ts);
  if (t0 === t1) { t0 -= 86400000 * 3; t1 += 86400000 * 3; }
  const ups = all.map(unitPrice);
  let y0 = Math.min(...ups), y1 = Math.max(...ups);
  const pad = (y1 - y0) * 0.15 || y1 * 0.1 || 1;
  y0 = Math.max(0, y0 - pad); y1 = y1 + pad;
  const x = t => L + (t - t0) / (t1 - t0) * (W - L - R);
  const y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const ticks = [0, 1, 2, 3].map(i => y0 + (y1 - y0) * i / 3);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución del precio por ${unitLabel(p.unit)}">`;
  ticks.forEach(v => { svg += `<line class="gridline" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 3}" text-anchor="end">${fmt2(v)}</text>`; });
  svg += `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
  svg += `<text x="${L}" y="${H - 8}">${fmtDate(new Date(t0).toISOString().slice(0, 10))}</text><text x="${W - R}" y="${H - 8}" text-anchor="end">${fmtDate(new Date(t1).toISOString().slice(0, 10))}</text>`;
  const shopsWith = SHOPS.filter(s => all.some(e => e.shop === s.id));
  shopsWith.forEach(s => {
    const es = all.filter(e => e.shop === s.id);
    const pts = es.map(e => `${x(new Date(e.date).getTime()).toFixed(1)},${y(unitPrice(e)).toFixed(1)}`);
    if (es.length > 1) svg += `<polyline class="line" style="stroke:var(--${s.id})" points="${pts.join(' ')}"/>`;
    es.forEach(e => {
      const cx = x(new Date(e.date).getTime()), cy = y(unitPrice(e));
      svg += `<circle class="pt" cx="${cx}" cy="${cy}" r="4" style="fill:var(--${s.id})"/>`;
      svg += `<circle class="hit" cx="${cx}" cy="${cy}" r="14" data-tip="${esc(`${s.name} · ${fmtDate(e.date)} · ${eur(e.price)} (${fmtSize(e.size, p.unit)}) · ${fmt2(unitPrice(e))} ${unitLabel(p.unit)}${e.offer ? ' · oferta' : ''}`)}"/>`;
    });
  });
  svg += '</svg>';
  const legend = `<div class="chart-legend">${shopsWith.map(s => `<span class="shop-tag"><span class="dot ${s.id}"></span>${s.name}</span>`).join('')}</div>`;
  host.innerHTML = legend + svg + '<div class="chart-tip muted" id="chart-tip">Toca un punto para ver el detalle.</div>';
  const tip = $('#chart-tip');
  $$('.hit', host).forEach(c => {
    const show = () => { tip.textContent = c.dataset.tip; tip.classList.remove('muted'); };
    c.addEventListener('pointerenter', show);
    c.addEventListener('click', show);
  });
}

/* ---------------- View: settings ---------------- */
function viewSettings() {
  return `
    <h2>Tus datos</h2>
    <div class="card">
      <div>${db.products.length} productos · ${db.prices.length} precios apuntados</div>
      <p class="muted small">Los datos se guardan solo en este móvil. Haz una copia de seguridad de vez en cuando (o para pasarlos a otro móvil).</p>
      <div class="btn-row">
        <button class="btn" data-act="export">Exportar copia</button>
        <button class="btn" data-act="import">Importar copia</button>
      </div>
      <input type="file" id="import-file" accept="application/json,.json" hidden>
    </div>
    <h2>Cómo funciona</h2>
    <div class="card small">
      <p><b>1.</b> Crea productos genéricos (p. ej. «Leche semidesnatada», tamaño habitual 1 L).</p>
      <p><b>2.</b> Apunta el precio de cada súper con su tamaño de envase. La app calcula el precio por kg, L o unidad, así puedes comparar envases distintos.</p>
      <p><b>3.</b> En la <b>Lista</b>, la app te dice qué comprar en cada súper y cuánto ahorras.</p>
      <p><b>Escanear:</b> lee el código de barras para encontrar el producto o crearlo (nombre y tamaño desde Open Food Facts).</p>
      <p class="muted">Los precios de más de ${STALE_DAYS} días se marcan como «antiguos».</p>
    </div>
    <h2>Peligro</h2>
    <div class="card"><button class="btn danger block" data-act="wipe">Borrar todos los datos</button></div>
    <p class="muted small" style="text-align:center">Comparador Súper · v1.0</p>`;
}

/* ---------------- Sheets (bottom modals) ---------------- */
function openSheet(title, body, onMount) {
  const root = $('#sheet-root');
  root.innerHTML = `<div class="backdrop" data-act="sheet-bg"><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <h3><span class="grow">${esc(title)}</span><button class="icon-btn" data-act="close-sheet" aria-label="Cerrar">×</button></h3>${body}</div></div>`;
  onMount && onMount($('.sheet', root));
  const first = $('.sheet input:not([type=hidden]):not([type=radio])', root);
  if (first && !first.value) setTimeout(() => first.focus(), 50);
}
function closeSheet() { $('#sheet-root').innerHTML = ''; }

function sizeInputs(unit, size, lockUnit) {
  const [v, sub] = size ? splitSize(size, unit) : ['', unit === 'kg' ? 'g' : unit === 'l' ? 'L' : 'ud'];
  const options = (lockUnit ? SUBS_FOR[unit] : ['g', 'kg', 'ml', 'L', 'ud'])
    .map(u => `<option value="${u}" ${u === sub ? 'selected' : ''}>${u}</option>`).join('');
  return `<div class="combo"><input type="text" inputmode="decimal" name="size" value="${esc(v)}" required placeholder="p. ej. 500"><select name="sub" aria-label="Unidad">${options}</select></div>`;
}
function readSize(form) {
  const v = num(form.size.value);
  let sub = form.sub.value;
  // "500 kg" / "330 L" is almost certainly grams / millilitres in a supermarket.
  if (v >= 50 && (sub === 'kg' || sub === 'L')) { sub = sub === 'kg' ? 'g' : 'ml'; form.sub.value = sub; }
  const [base, f] = SUB[sub];
  return isFinite(v) && v > 0 ? { size: +(v * f).toFixed(6), unit: base } : null;
}

function productForm(p, prefill = {}, after) {
  const editing = !!p;
  const hasPrices = editing && db.prices.some(e => e.productId === p.id);
  const unit = p ? p.unit : (prefill.unit || 'l');
  const size = p ? p.size : prefill.size;
  openSheet(editing ? 'Editar producto' : 'Nuevo producto', `
    <form id="pform">
      <label class="field"><span>Nombre</span><input type="text" name="name" required value="${esc(p ? p.name : prefill.name || '')}" placeholder="p. ej. Leche semidesnatada"></label>
      <label class="field"><span>Tamaño habitual que compras</span>${sizeInputs(unit, size, hasPrices)}</label>
      ${hasPrices ? '<p class="muted small">La unidad (kg/L/ud) no se puede cambiar porque ya hay precios apuntados.</p>' : ''}
      ${editing ? '' : `<label class="field"><span>Código de barras (opcional)</span><input type="text" inputmode="numeric" name="barcode" value="${esc(prefill.barcode || '')}"></label>`}
      <button class="btn primary block" type="submit">${editing ? 'Guardar' : 'Crear producto'}</button>
    </form>`, sheet => {
    $('#pform', sheet).addEventListener('submit', ev => {
      ev.preventDefault();
      const f = ev.target;
      const name = f.name.value.trim();
      const sz = readSize(f);
      if (!name || !sz) { toast('Revisa el nombre y el tamaño'); return; }
      if (editing) {
        p.name = name; p.size = sz.size; p.unit = sz.unit;
        save(); closeSheet(); render(); toast('Producto guardado');
      } else {
        const bc = (f.barcode.value || '').trim();
        const np = { id: uid(), name, size: sz.size, unit: sz.unit, barcodes: bc ? [bc] : [], createdAt: Date.now() };
        db.products.push(np); save(); closeSheet();
        if (after) after(np); else { location.hash = '#/producto/' + np.id; toast('Producto creado'); }
      }
    });
  });
}

function priceForm(pid, shop) {
  const p = prod(pid);
  const last = latest(pid, shop) || latest(pid);
  const seg = SHOPS.map(s => `<input type="radio" name="shop" id="sh-${s.id}" value="${s.id}" ${s.id === shop ? 'checked' : ''}><label for="sh-${s.id}"><span class="dot ${s.id}"></span>${s.name}</label>`).join('');
  openSheet('Apuntar precio', `
    <form id="prform">
      <div class="muted" style="margin-bottom:10px">${esc(p.name)}</div>
      <div class="seg" role="radiogroup" aria-label="Tienda">${seg}</div>
      <label class="field"><span>Precio del envase (€)</span><input type="text" inputmode="decimal" name="price" required placeholder="0,00"></label>
      <label class="field"><span>Tamaño del envase</span>${sizeInputs(p.unit, last ? last.size : p.size, true)}</label>
      <label class="field"><span>Marca (opcional)</span><input type="text" name="brand" value="${esc(shop && latest(pid, shop) ? latest(pid, shop).brand || '' : '')}" placeholder="p. ej. Milbona, Bonpreu…"></label>
      <label class="check"><input type="checkbox" name="offer"> Es un precio de oferta</label>
      <label class="field"><span>Fecha</span><input type="date" name="date" value="${today()}" max="${today()}" required></label>
      <div class="muted small" id="pr-unit" style="margin-bottom:10px">&nbsp;</div>
      <button class="btn primary block" type="submit">Guardar precio</button>
    </form>`, sheet => {
    const f = $('#prform', sheet);
    const upd = () => {
      const pr = num(f.price.value), sz = readSize(f);
      $('#pr-unit', sheet).textContent = isFinite(pr) && pr > 0 && sz ? `= ${fmt2(pr / sz.size)} ${unitLabel(p.unit)}` : ' ';
    };
    f.addEventListener('input', upd);
    f.addEventListener('change', ev => {
      if (ev.target.name === 'shop') {
        const l = latest(pid, ev.target.value);
        f.brand.value = l ? l.brand || '' : '';
        if (l) { const [v, sub] = splitSize(l.size, p.unit); f.size.value = v; f.sub.value = sub; upd(); }
      }
    });
    f.addEventListener('submit', ev => {
      ev.preventDefault();
      const shopSel = f.shop.value;
      const pr = num(f.price.value), sz = readSize(f);
      if (!shopSel) { toast('Elige la tienda'); return; }
      if (!(pr > 0) || !sz) { toast('Revisa el precio y el tamaño'); return; }
      db.prices.push({ id: uid(), productId: pid, shop: shopSel, price: +pr.toFixed(2), size: sz.size, brand: f.brand.value.trim(), offer: f.offer.checked, date: f.date.value || today(), createdAt: Date.now() });
      save(); closeSheet(); render(); toast(`Precio de ${SHOP[shopSel].name} guardado`);
    });
  });
}

/* ---------------- Barcode scanning ---------------- */
let scanStop = null;
async function openScanner(onCode, hint) {
  const el = document.createElement('div');
  el.className = 'scanner';
  el.innerHTML = `<video playsinline muted></video><div class="frame"></div>
    <div class="bottom"><div class="msg">${esc(hint || 'Apunta al código de barras')}</div>
      <form class="row" id="manual-code"><input type="text" inputmode="numeric" placeholder="…o escribe el código" class="grow" name="code">
        <button class="btn primary" type="submit">OK</button><button class="btn" type="button" data-close>Cerrar</button></form></div>`;
  document.body.appendChild(el);
  const video = $('video', el), msg = $('.msg', el);
  let done = false, stream = null, zxing = null, timer = null;
  const stop = () => {
    done = true; clearTimeout(timer);
    if (stream) stream.getTracks().forEach(t => t.stop());
    if (zxing) try { zxing.reset(); } catch (e) {}
    el.remove(); scanStop = null;
  };
  scanStop = stop;
  const finish = code => {
    if (done) return;
    if (navigator.vibrate) navigator.vibrate(80);
    stop(); onCode(code);
  };
  $('[data-close]', el).onclick = stop;
  $('#manual-code', el).onsubmit = ev => { ev.preventDefault(); const c = ev.target.code.value.trim(); if (c) finish(c); };

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    msg.textContent = 'La cámara no está disponible aquí (se necesita HTTPS). Escribe el código.'; return;
  }
  try {
    let native = false;
    if ('BarcodeDetector' in window) {
      try { const f = await BarcodeDetector.getSupportedFormats(); native = f.includes('ean_13'); } catch (e) {}
    }
    if (native) {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (done) { stream.getTracks().forEach(t => t.stop()); return; }
      video.srcObject = stream; await video.play();
      const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
      const loop = async () => {
        if (done) return;
        try { const r = await det.detect(video); if (r.length) return finish(r[0].rawValue); } catch (e) {}
        timer = setTimeout(loop, 200);
      };
      loop();
    } else {
      msg.textContent = 'Cargando lector…';
      await loadScript('https://unpkg.com/@zxing/library@0.21.3/umd/index.min.js');
      if (done) return;
      zxing = new ZXing.BrowserMultiFormatReader();
      msg.textContent = hint || 'Apunta al código de barras';
      zxing.decodeFromConstraints({ video: { facingMode: 'environment' } }, video, res => { if (res) finish(res.getText()); });
    }
  } catch (e) {
    msg.textContent = (e && e.name === 'NotAllowedError') ? 'Permiso de cámara denegado. Escribe el código.' : 'No se pudo abrir la cámara. Escribe el código.';
  }
}
function loadScript(src) {
  return new Promise((res, rej) => {
    if ([...document.scripts].some(s => s.src === src)) return res();
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load')); document.head.appendChild(s);
  });
}

function handleScanned(code) {
  const p = db.products.find(x => x.barcodes.includes(code));
  if (p) {
    location.hash = '#/producto/' + p.id;
    setTimeout(() => priceForm(p.id, null), 120);
    return;
  }
  openSheet('Código nuevo', `
    <p>No tienes ningún producto con el código <b>${esc(code)}</b>.</p>
    <button class="btn primary block" id="sc-new">Crear producto nuevo</button>
    <h2>…o asociarlo a uno que ya tienes</h2>
    <input type="search" id="sc-q" placeholder="Buscar producto…" autocomplete="off">
    <div class="list" id="sc-list" style="margin-top:8px"></div>`, sheet => {
    const renderL = () => {
      const q = norm($('#sc-q', sheet).value);
      const l = db.products.filter(p => !q || norm(p.name).includes(q)).slice(0, 30);
      $('#sc-list', sheet).innerHTML = l.length ? l.map(p => `<button class="item" style="width:100%;background:none;border-left:0;border-right:0;border-bottom:0;font:inherit;color:inherit;text-align:left;cursor:pointer" data-attach="${p.id}">${esc(p.name)} <span class="muted small">${fmtSize(p.size, p.unit)}</span></button>`).join('') : '<div class="item muted">Sin productos</div>';
    };
    renderL();
    $('#sc-q', sheet).addEventListener('input', renderL);
    $('#sc-list', sheet).addEventListener('click', ev => {
      const b = ev.target.closest('[data-attach]'); if (!b) return;
      const p = prod(b.dataset.attach); p.barcodes.push(code); save(); closeSheet();
      location.hash = '#/producto/' + p.id; toast('Código asociado');
      setTimeout(() => priceForm(p.id, null), 120);
    });
    $('#sc-new', sheet).addEventListener('click', async ev => {
      ev.target.disabled = true; ev.target.textContent = 'Buscando en Open Food Facts…';
      const info = await lookupOFF(code);
      productForm(null, { barcode: code, ...info }, np => {
        location.hash = '#/producto/' + np.id; toast('Producto creado');
        setTimeout(() => priceForm(np.id, null), 120);
      });
    });
  });
}

/** Look up name/size by barcode in Open Food Facts (only the barcode is sent). */
async function lookupOFF(code) {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name_es,product_name,brands,quantity`, { signal: ctl.signal });
    clearTimeout(t);
    const j = await r.json();
    if (j.status !== 1 || !j.product) return {};
    const pr = j.product;
    const out = {};
    const name = (pr.product_name_es || pr.product_name || '').trim();
    if (name) out.name = name;
    Object.assign(out, parseQuantity(pr.quantity || ''));
    return out;
  } catch (e) { return {}; }
}
function parseQuantity(q) {
  const s = String(q).toLowerCase().replace(',', '.');
  const m = s.match(/(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kg|g|gr|l|cl|ml|ud|uds|u)\b/);
  if (!m) return {};
  const mult = m[1] ? +m[1] : 1, v = +m[2];
  const f = { kg: ['kg', 1], g: ['kg', .001], gr: ['kg', .001], l: ['l', 1], cl: ['l', .01], ml: ['l', .001], ud: ['ud', 1], uds: ['ud', 1], u: ['ud', 1] }[m[3]];
  return { size: +(mult * v * f[1]).toFixed(6), unit: f[0] };
}

/* ---------------- Export / import ---------------- */
function exportData() {
  const blob = new Blob([JSON.stringify({ app: 'comparador-super', version: 1, exportedAt: new Date().toISOString(), ...db }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `comparador-super-${today()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function importData(file) {
  const r = new FileReader();
  r.onload = () => {
    let d;
    try { d = normalizeDb(JSON.parse(r.result)); } catch (e) { d = null; }
    if (!d) { toast('El archivo no es una copia válida'); return; }
    if (!confirm(`¿Sustituir tus datos por la copia (${d.products.length} productos, ${d.prices.length} precios)?`)) return;
    db = d; save(); render(); toast('Copia importada');
  };
  r.readAsText(file);
}

/* ---------------- Events ---------------- */
document.addEventListener('click', ev => {
  const t = ev.target.closest('[data-act]');
  if (!t) return;
  const a = t.dataset.act;
  if (a === 'sheet-bg' && ev.target !== t) return; // clicks inside the sheet
  switch (a) {
    case 'sheet-bg': case 'close-sheet': closeSheet(); break;
    case 'back': history.length > 1 ? history.back() : (location.hash = '#/productos'); break;
    case 'scan': openScanner(handleScanned); break;
    case 'new-product': productForm(null, { name: t.dataset.name || '' }); break;
    case 'edit-product': productForm(prod(t.dataset.pid)); break;
    case 'del-product': {
      const p = prod(t.dataset.pid);
      if (!confirm(`¿Borrar «${p.name}» y todos sus precios?`)) return;
      db.products = db.products.filter(x => x.id !== p.id);
      db.prices = db.prices.filter(x => x.productId !== p.id);
      db.list = db.list.filter(x => x.productId !== p.id);
      save(); location.hash = '#/productos'; toast('Producto borrado'); break;
    }
    case 'add-price': priceForm(t.dataset.pid, t.dataset.shop); break;
    case 'del-price': {
      if (!confirm('¿Borrar este precio?')) return;
      db.prices = db.prices.filter(x => x.id !== t.dataset.id); save(); render(); break;
    }
    case 'scan-attach': {
      const p = prod(t.dataset.pid);
      openScanner(code => {
        const other = db.products.find(x => x.barcodes.includes(code));
        if (other && other.id !== p.id) { toast(`Ese código ya es de «${other.name}»`); return; }
        if (!p.barcodes.includes(code)) p.barcodes.push(code);
        save(); render(); toast('Código añadido');
      }, `Escanea el código de «${p.name}»`);
      break;
    }
    case 'list-add': addToList(t.dataset.pid); render(); toast('Añadido a la lista'); break;
    case 'toggle-shop': {
      const s = t.dataset.shop, ex = db.prefs.excluded;
      db.prefs.excluded = ex.includes(s) ? ex.filter(x => x !== s) : [...ex, s];
      if (db.prefs.excluded.length === SHOPS.length) { db.prefs.excluded = ex; toast('Deja al menos una tienda'); }
      save(); render(); break;
    }
    case 'qty': {
      const it = db.list.find(i => i.productId === t.dataset.pid);
      it.qty += +t.dataset.d;
      if (it.qty <= 0) db.list = db.list.filter(i => i !== it);
      save(); render(); break;
    }
    case 'clear-done': db.list = db.list.filter(i => !i.done); save(); render(); break;
    case 'clear-list': if (confirm('¿Vaciar la lista?')) { db.list = []; save(); render(); } break;
    case 'export': exportData(); break;
    case 'import': $('#import-file').click(); break;
    case 'wipe':
      if (confirm('¿Borrar TODOS los productos, precios y la lista? No se puede deshacer.')) { db = emptyDb(); save(); render(); toast('Datos borrados'); }
      break;
  }
});

document.addEventListener('change', ev => {
  if (ev.target.classList.contains('list-done')) {
    const it = db.list.find(i => i.productId === ev.target.dataset.pid);
    if (it) { it.done = ev.target.checked; save(); render(); }
  }
  if (ev.target.id === 'import-file' && ev.target.files[0]) { importData(ev.target.files[0]); ev.target.value = ''; }
});

document.addEventListener('input', ev => {
  if (ev.target.id === 'prod-q') {
    productQuery = ev.target.value;
    $('#prod-results').innerHTML = productRows();
  }
  if (ev.target.id === 'list-add') renderSuggest(ev.target.value);
});

function renderSuggest(v) {
  const box = $('#list-suggest');
  const q = norm(v.trim());
  if (!q) { box.hidden = true; return; }
  const matches = db.products.filter(p => norm(p.name).includes(q)).slice(0, 8);
  box.innerHTML = matches.map(p => `<button type="button" data-sug="${p.id}">${esc(p.name)} <span class="muted small">${fmtSize(p.size, p.unit)}</span></button>`).join('')
    + `<button type="button" data-sug-new="${esc(v.trim())}">+ Crear «${esc(v.trim())}»</button>`;
  box.hidden = false;
}
document.addEventListener('click', ev => {
  const s = ev.target.closest('[data-sug]');
  if (s) { addToList(s.dataset.sug); render(); toast('Añadido a la lista'); return; }
  const n = ev.target.closest('[data-sug-new]');
  if (n) {
    productForm(null, { name: n.dataset.sugNew }, np => { addToList(np.id); render(); toast('Producto creado y añadido. Apunta sus precios.'); });
    return;
  }
  const box = $('#list-suggest');
  if (box && !ev.target.closest('.search-wrap')) box.hidden = true;
});
document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape') { if (scanStop) scanStop(); else closeSheet(); }
});

/* ---------------- Start ---------------- */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
route();
