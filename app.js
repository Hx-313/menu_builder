/* ============================================================
   Menu Builder — application logic
   Vanilla ES2019+, no build step.
   ============================================================ */

'use strict';

/* ---------- constants ---------- */

const API_BASE   = 'https://onlineorder.pk/order_apis';
const IMAGE_BASE = 'https://onlineorder.pk';

const DAYS = ['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY','SUNDAY'];

/* ---------- state ---------- */

const state = {
  screen: 'pick',
  partners: [],
  outlets: [],
  currentPartner: null,
  currentOutlet: null,

  brand: {
    logoUrl: null,       // data URL or absolute image URL
    logoNatural: null,   // <img> once loaded (for Color Thief)
    logoOriginal: null,  // outlet's saved logo URL (for restore)
    headline: '',
    tagline: '',
    palette: {
      accent:  '#a45a35',
      heading: '#221e1a',
      text:    '#3a332d',
      paper:   '#f5efe4',
    },
    paletteAuto: null,   // last auto palette (for restore)
    paletteSource: 'default',
    currency: 'Rs.',
  },

  menu: {
    raw: null,
    categories: [],      // processed, ordered
    modifiersById: {},
    optionsByModifier: {},
  },

  options: {
    priceType: 'dinein',
    template: 'template-1',
    showDescriptions: true,
    showImages: false,
    showMods: true,
  },

  zoom: 62,              // sensible default so A4 (~794px wide) fits typical panes
  sortables: [],
};

/* ---------- DOM helpers ---------- */

const $  = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));

function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.setAttribute('style', v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  const kids = Array.isArray(children) ? children : [children];
  for (const c of kids) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

function icon(id, size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'i' + (size === 14 ? ' i-14' : size === 20 ? ' i-20' : ''));
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#' + id);
  svg.appendChild(use);
  return svg;
}

/* ---------- utils ---------- */

function showError(container, headline, err) {
  container.textContent = '';
  container.appendChild(h('div', { class: 'empty' }, [
    headline,
    h('br'),
    h('span', { class: 'small' }, err?.message || String(err || ''))
  ]));
}

function resolveImg(path) {
  if (!path) return null;
  if (/^https?:\/\//i.test(path) || path.startsWith('data:')) return path;
  return IMAGE_BASE + '/' + path.replace(/^\/+/, '');
}

function initials(str) {
  if (!str) return '?';
  return str.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
}

function fmtPrice(n) {
  if (n == null || isNaN(+n)) return '';
  const v = +n;
  return Number.isInteger(v) ? v.toString() : v.toFixed(2);
}

async function fetchJson(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status} on ${url}`);
  return r.json();
}

/* ---------- color helpers ---------- */

function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map(v => {
    const s = Math.max(0, Math.min(255, Math.round(v))).toString(16);
    return s.length === 1 ? '0' + s : s;
  }).join('');
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [0, 0, 0];
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h, s;
  if (max === min) { h = 0; s = 0; }
  else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4;
    }
    h /= 6;
  }
  return [h * 360, s, l];
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const t = (n) => {
    if (n < 0) n += 1;
    if (n > 1) n -= 1;
    if (n < 1/6) return p + (q - p) * 6 * n;
    if (n < 1/2) return q;
    if (n < 2/3) return p + (q - p) * (2/3 - n) * 6;
    return p;
  };
  return [t(h + 1/3) * 255, t(h) * 255, t(h - 1/3) * 255];
}

function relLum([r, g, b]) {
  const f = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a, b) {
  const l1 = relLum(hexToRgb(a));
  const l2 = relLum(hexToRgb(b));
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/** Compose a menu palette from a logo's dominant colors. */
function palettizeFromLogo(colors) {
  // colors: array of [r,g,b]. Rank by (saturation * min(l, 1-l) * 2) → mid-tone saturation.
  const ranked = colors.map(c => {
    const [h, s, l] = rgbToHsl(c);
    return { hex: rgbToHex(c), h, s, l, score: s * Math.min(l, 1 - l) * 2 };
  }).sort((a, b) => b.score - a.score);

  const accent = ranked.find(c => c.s > 0.15) || ranked[0] || { hex: '#a45a35', h: 22, s: 0.5, l: 0.42 };

  // Heading: darker chromatic tone in accent's family.
  const [ar, ag, ab] = hslToRgb(accent.h, Math.min(0.35, accent.s), 0.15);
  const heading = rgbToHex([ar, ag, ab]);

  // Text: near-black with faint accent hue tint.
  const [tr, tg, tb] = hslToRgb(accent.h, 0.06, 0.16);
  const text = rgbToHex([tr, tg, tb]);

  // Paper: warm-tinted very light neutral (biased toward accent hue), ensure high contrast with text.
  const [pr, pg, pb] = hslToRgb(accent.h, 0.10, 0.95);
  const paper = rgbToHex([pr, pg, pb]);

  return { accent: accent.hex, heading, text, paper };
}

function applyPaletteVars(target, p) {
  target.style.setProperty('--brand-accent',  p.accent);
  target.style.setProperty('--brand-heading', p.heading);
  target.style.setProperty('--brand-text',    p.text);
  target.style.setProperty('--brand-paper',   p.paper);
}

/* ============================================================
   Screen navigation
   ============================================================ */

function goto(screen) {
  state.screen = screen;
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + screen));
  $$('#steps li').forEach(li => {
    li.classList.toggle('active', li.dataset.step === screen);
    // Mark previous steps as done for progress cue
    const order = ['pick', 'brand', 'editor'];
    const cur = order.indexOf(screen);
    const mine = order.indexOf(li.dataset.step);
    li.classList.toggle('done', mine < cur);
  });
  $('#btn-restart').hidden = screen === 'pick';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.addEventListener('click', (e) => {
  const back = e.target.closest('[data-goto]');
  if (back) { goto(back.dataset.goto); return; }
});

$('#btn-restart').addEventListener('click', () => {
  if (!confirm('Discard all edits and start over?')) return;
  state.currentPartner = null;
  state.currentOutlet = null;
  state.brand = { ...state.brand, headline: '', tagline: '', logoUrl: null, logoOriginal: null, paletteSource: 'default' };
  goto('pick');
});

/* ============================================================
   SCREEN 1 — partners + outlets
   ============================================================ */

async function loadPartners() {
  const list = $('#partners-list');
  list.innerHTML = '<div class="loader">Loading partners</div>';
  try {
    const data = await fetchJson(`${API_BASE}/partners/admin/get_all_partners.php`);
    state.partners = Array.isArray(data) ? data : (data.data || []);
    renderPartners();
  } catch (err) {
    showError(list, "Couldn't load partners.", err);
  }
}

function renderPartners() {
  const list = $('#partners-list');
  const q = $('#partner-search').value.trim().toLowerCase();
  const rows = state.partners.filter(p => !q || (p.name || '').toLowerCase().includes(q));
  list.innerHTML = '';
  if (!rows.length) { list.appendChild(h('div', { class: 'empty' }, 'No partners match.')); return; }

  for (const p of rows) {
    const logo = resolveImg(p.partner_logo);
    const avatar = h('div', {
      class: 'avatar',
      style: logo ? `background-image: url('${logo}');` : ''
    }, logo ? '' : initials(p.name));

    const outletCount = +p.outlets || 0;
    const card = h('div', {
      class: 'card' + (state.currentPartner?.partner_id === p.partner_id ? ' selected' : ''),
      role: 'button',
      tabindex: '0',
      onclick: () => selectPartner(p),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectPartner(p); } }
    }, [
      avatar,
      h('div', {}, [
        h('div', { class: 'name' }, p.name || '(unnamed)'),
        h('div', { class: 'sub' }, [
          p.city || p.country || '—',
          ' · ',
          outletCount + (outletCount === 1 ? ' outlet' : ' outlets')
        ].join(''))
      ]),
      h('div', { class: 'count-chip' }, String(outletCount))
    ]);
    list.appendChild(card);
  }
}

async function selectPartner(p) {
  state.currentPartner = p;
  state.currentOutlet = null;
  renderPartners();

  $('#outlet-search').disabled = false;
  $('#outlet-search').value = '';

  const list = $('#outlets-list');
  list.innerHTML = '<div class="loader">Loading outlets</div>';
  try {
    const data = await fetchJson(`${API_BASE}/outlets/admin/partner_outlets.php?partnerId=${encodeURIComponent(p.partner_id)}`);
    state.outlets = data?.data || [];
    renderOutlets();
  } catch (err) {
    showError(list, "Couldn't load outlets.", err);
  }
}

function renderOutlets() {
  const list = $('#outlets-list');
  if (!state.outlets.length) { list.innerHTML = '<div class="empty">This partner has no outlets.</div>'; return; }
  const q = $('#outlet-search').value.trim().toLowerCase();
  const rows = state.outlets.filter(o => !q || (o.name || '').toLowerCase().includes(q));
  list.innerHTML = '';
  if (!rows.length) { list.appendChild(h('div', { class: 'empty' }, 'No outlets match.')); return; }

  // Outlets have no logo of their own — reuse the partner logo for the avatar.
  const partnerLogo = resolveImg(state.currentPartner?.partner_logo);

  for (const o of rows) {
    const avatar = h('div', {
      class: 'avatar',
      style: partnerLogo ? `background-image: url('${partnerLogo}');` : ''
    }, partnerLogo ? '' : initials(o.name));

    const card = h('div', {
      class: 'card',
      role: 'button',
      tabindex: '0',
      onclick: () => chooseOutlet(o),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chooseOutlet(o); } }
    }, [
      avatar,
      h('div', {}, [
        h('div', { class: 'name' }, o.name || '(unnamed outlet)'),
        h('div', { class: 'sub' }, [o.city, o.address].filter(Boolean).join(' · '))
      ]),
      icon('i-arrow-right', 14)
    ]);
    list.appendChild(card);
  }
}

$('#partner-search').addEventListener('input', renderPartners);
$('#outlet-search').addEventListener('input', renderOutlets);

function chooseOutlet(o) {
  state.currentOutlet = o;
  const p = state.currentPartner;

  // Prefill branding form. Outlets carry no logo/tagline of their own,
  // so fall back to the partner's fields.
  state.brand.headline     = o.name || p?.name || '';
  state.brand.tagline      = '';   // no source field — user fills it in
  state.brand.logoOriginal = resolveImg(p?.partner_logo);
  state.brand.logoUrl      = state.brand.logoOriginal;

  // Seed the palette from the partner's stored brand colors (if any)
  // BEFORE Color Thief runs — this respects the merchant's committed identity.
  if (isHex(p?.primary_color)) {
    state.brand.palette = palettizeFromBrandColors(p.primary_color, p.secondary_color);
    state.brand.paletteAuto = { ...state.brand.palette };
    state.brand.paletteSource = 'brand';
  }

  // Currency from partner region if present.
  const sym = p?.partnerRegion?.currencySymbol;
  if (sym) state.brand.currency = sym;

  hydrateBrandForm();
  goto('brand');
}

function isHex(s) { return typeof s === 'string' && /^#?[0-9a-f]{6}$/i.test(s.trim()); }

function palettizeFromBrandColors(primaryHex, secondaryHex) {
  const primary = primaryHex.startsWith('#') ? primaryHex : '#' + primaryHex;
  const [h, s] = rgbToHsl(hexToRgb(primary));

  // Heading: same hue as accent but much darker and lower saturation.
  const heading = rgbToHex(hslToRgb(h, Math.min(0.30, s), 0.14));
  // Text: near-black with the faintest brand-hue tint.
  const text    = rgbToHex(hslToRgb(h, 0.06, 0.16));
  // Paper: very light, subtly tinted toward brand hue for warmth.
  const paper   = rgbToHex(hslToRgb(h, 0.09, 0.95));

  const p = { accent: primary, heading, text, paper };
  // Contrast guard — never ship unreadable body against paper.
  if (contrast(p.text,    p.paper) < 4.5) p.text    = '#221e1a';
  if (contrast(p.heading, p.paper) < 4.5) p.heading = '#1a1512';
  return p;
}

/* ============================================================
   SCREEN 2 — branding
   ============================================================ */

function hydrateBrandForm() {
  const o = state.currentOutlet;
  const p = state.currentPartner;
  $('#brand-outlet-label').textContent = [
    p?.name, o?.name, o?.city
  ].filter(Boolean).join(' · ');

  $('#input-headline').value = state.brand.headline;
  $('#input-tagline').value  = state.brand.tagline;
  $('#input-currency').value = state.brand.currency;
  $('#palette-source').textContent = state.brand.paletteSource || 'auto';

  updateLogoUI();
  syncPaletteInputs();
  renderPaletteSwatches();
  renderCoverPreview();

  // If the partner didn't ship brand colors, try Color Thief on the logo as a fallback.
  if (state.brand.paletteSource !== 'brand') {
    extractPaletteFromLogo(true);
  }
}

function updateLogoUI() {
  const pv = $('#logo-preview');
  pv.innerHTML = '';
  if (state.brand.logoUrl) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = state.brand.logoUrl;
    pv.appendChild(img);
  } else {
    pv.appendChild(h('span', {}, 'No logo'));
  }
}

function extractPaletteFromLogo(setAuto = false) {
  const src = state.brand.logoUrl;
  if (!src) {
    if (setAuto) {
      state.brand.paletteAuto = { ...state.brand.palette };
    }
    renderPaletteSwatches();
    return;
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const ct = new ColorThief();
      const colors = ct.getPalette(img, 6) || [];
      const p = palettizeFromLogo(colors.length ? colors : [[164, 90, 53]]);

      // Ensure text↔paper contrast passes 4.5:1.
      if (contrast(p.text, p.paper) < 4.5) {
        p.text = '#221e1a';
      }
      if (contrast(p.heading, p.paper) < 4.5) {
        p.heading = '#1a1512';
      }

      state.brand.palette = p;
      state.brand.paletteSource = 'auto';
      if (setAuto) state.brand.paletteAuto = { ...p };

      $('#palette-source').textContent = 'auto';
      syncPaletteInputs();
      renderPaletteSwatches();
      renderCoverPreview();
    } catch (err) {
      console.warn('Color Thief failed:', err);
      state.brand.paletteSource = 'default';
      renderPaletteSwatches();
      renderCoverPreview();
    }
  };
  img.onerror = () => {
    // CORS-blocked image (typical for onlineorder.pk unless server sets ACAO on /uploads/).
    // Falls back to default palette silently.
    state.brand.paletteSource = 'default';
    $('#palette-source').textContent = 'default';
    renderPaletteSwatches();
    renderCoverPreview();
  };
  img.src = src;
}

function renderPaletteSwatches() {
  const wrap = $('#palette-swatches');
  wrap.innerHTML = '';
  const p = state.brand.palette;
  const entries = [
    ['accent',  p.accent,  'Accent'],
    ['heading', p.heading, 'Heading'],
    ['text',    p.text,    'Text'],
    ['paper',   p.paper,   'Paper'],
  ];
  // 5th slot: paper-on-accent preview to show contrast
  entries.push(['sample', p.paper, 'Sample']);

  for (const [role, hex, label] of entries) {
    const style = role === 'sample'
      ? `background:${p.paper};border:1px solid ${p.accent};`
      : `background:${hex};`;
    const s = h('div', {
      class: 'swatch',
      style,
      title: `${label} ${hex}`,
      onclick: () => openPickerFor(role)
    }, [h('span', { class: 'lbl' }, label)]);
    wrap.appendChild(s);
  }
}

function openPickerFor(role) {
  const map = { accent: '#color-primary', heading: '#color-heading', text: '#color-text', paper: '#color-paper' };
  const el = map[role];
  if (!el) return;
  $(el).click();
}

function syncPaletteInputs() {
  const p = state.brand.palette;
  $('#color-primary').value = p.accent;
  $('#color-heading').value = p.heading;
  $('#color-text').value    = p.text;
  $('#color-paper').value   = p.paper;
}

function onCustomColorChange() {
  state.brand.palette = {
    accent:  $('#color-primary').value,
    heading: $('#color-heading').value,
    text:    $('#color-text').value,
    paper:   $('#color-paper').value,
  };
  state.brand.paletteSource = 'custom';
  $('#palette-source').textContent = 'custom';
  renderPaletteSwatches();
  renderCoverPreview();
}
['color-primary', 'color-heading', 'color-text', 'color-paper'].forEach(id => {
  $('#' + id).addEventListener('input', onCustomColorChange);
});

$('#input-headline').addEventListener('input', (e) => {
  state.brand.headline = e.target.value;
  renderCoverPreview();
});
$('#input-tagline').addEventListener('input', (e) => {
  state.brand.tagline = e.target.value;
  renderCoverPreview();
});
$('#input-currency').addEventListener('input', (e) => {
  state.brand.currency = e.target.value;
});

$('#logo-input').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    state.brand.logoUrl = reader.result;
    updateLogoUI();
    extractPaletteFromLogo(true);
    renderCoverPreview();
  };
  reader.readAsDataURL(file);
});

$('#logo-use-existing').addEventListener('click', () => {
  state.brand.logoUrl = state.brand.logoOriginal;
  updateLogoUI();
  extractPaletteFromLogo(true);
  renderCoverPreview();
});

$('#btn-continue-brand').addEventListener('click', async () => {
  goto('editor');
  await ensureMenuLoaded();
});

/* ---------- cover preview render ---------- */

function coverMarkup() {
  const b = state.brand;
  const o = state.currentOutlet || {};
  const p = state.currentPartner || {};
  return h('div', { class: 'cover-frame' }, [
    h('div', { class: 'cover-top' }, [
      b.logoUrl ? h('img', { class: 'cover-logo', src: b.logoUrl, alt: '' })
                : h('div', { class: 'cover-eyebrow' }, 'Menu'),
      h('div', { class: 'cover-eyebrow' }, (p.partner_name || '').toUpperCase() || 'FINE FOOD')
    ]),
    h('div', { class: 'cover-middle' }, [
      h('h1', { class: 'cover-headline' }, b.headline || o.outlet_name || 'Your Restaurant'),
      h('div', { class: 'cover-rule' }),
      h('p',  { class: 'cover-tagline' }, b.tagline || 'A tagline that captures the mood of your place.')
    ]),
    h('div', { class: 'cover-bottom' }, [
      h('div', { class: 'cover-ornament' }),
      h('div', {}, [o.city || 'City', ' · ', o.area || 'Area'].filter(Boolean).join(''))
    ])
  ]);
}

function renderCoverPreview() {
  const el = $('#cover-preview');
  applyPaletteVars(el, state.brand.palette);
  el.innerHTML = '';
  el.appendChild(coverMarkup());
}

/* ============================================================
   SCREEN 3 — menu editor + preview
   ============================================================ */

async function ensureMenuLoaded() {
  if (state.menu.raw && state.menu.raw._outletId === state.currentOutlet?.outlet_id) {
    renderEditList();
    renderPreview();
    return;
  }
  $('#edit-list').innerHTML = '<div class="loader">Loading menu</div>';
  $('#preview').innerHTML = '';

  const outletId = state.currentOutlet.outlet_id;
  const p = state.currentPartner || {};
  $('#edit-outlet-name').textContent = state.currentOutlet.outlet_name || 'Menu';
  $('#edit-outlet-sub').textContent  = [p.partner_name, state.currentOutlet.city].filter(Boolean).join(' · ');

  try {
    const res = await fetchJson(`${API_BASE}/menu/get_pos_menu.php?outletId=${encodeURIComponent(outletId)}`);
    if (!res.success || !res.data) throw new Error(res.message || 'Menu not found.');
    processMenu(res.data, outletId);
    renderEditList();
    renderPreview();
  } catch (err) {
    showError($('#edit-list'), "Couldn't load menu.", err);
  }
}

function processMenu(raw, outletId) {
  raw._outletId = outletId;
  state.menu.raw = raw;

  const modsById = {};
  for (const m of raw.modifiers || []) modsById[m.modifier_id] = { ...m, options: [] };
  for (const o of raw.modifier_options || []) {
    if (modsById[o.modifier_id]) {
      modsById[o.modifier_id].options.push({
        ...o,
        hidden: false,
        nameOverride: null,
        priceOverride: null,
      });
    }
  }
  for (const id in modsById) modsById[id].options.sort((a, b) => (a.position || 0) - (b.position || 0));
  state.menu.modifiersById = modsById;

  // Group product_modifiers by product
  const pmByProduct = {};
  for (const pm of raw.product_modifiers || []) {
    (pmByProduct[pm.product_id] ||= []).push(pm);
  }
  for (const pid in pmByProduct) pmByProduct[pid].sort((a, b) => (a.position || 0) - (b.position || 0));

  // Build products by category
  const productsByCat = {};
  for (const p of raw.products || []) {
    const pm = (pmByProduct[p.product_id] || []).map(pm => {
      const src = modsById[pm.modifier_id] || { name: pm.display_name, options: [] };
      return {
        ...pm,
        name: pm.display_name || src.name,
        options: src.options.map(o => ({ ...o })), // clone so overrides are per-product
        hidden: false,
        expanded: false,
      };
    });
    (productsByCat[p.category_id] ||= []).push({
      ...p,
      hidden: false,
      nameOverride: null,
      priceOverride: null,
      modifiers: pm,
    });
  }
  for (const cid in productsByCat) productsByCat[cid].sort((a, b) => (a.position || 0) - (b.position || 0));

  // Categories in order
  const cats = (raw.categories || [])
    .slice()
    .sort((a, b) => (a.position || 0) - (b.position || 0))
    .map(c => ({
      ...c,
      hidden: false,
      nameOverride: null,
      products: productsByCat[c.category_id] || [],
    }));

  state.menu.categories = cats;
}

/* ---------- edit list (left panel) ---------- */

function catNameOf(c)  { return c.nameOverride ?? c.name ?? ''; }
function prodNameOf(p) { return p.nameOverride ?? p.name ?? ''; }
function prodPriceOf(p) {
  if (p.priceOverride != null && p.priceOverride !== '') return p.priceOverride;
  return p[`price_${state.options.priceType}`] ?? 0;
}
function optNameOf(o)  { return o.nameOverride ?? o.name ?? ''; }
function optPriceOf(o) { return o.priceOverride ?? o.price ?? 0; }

function renderEditList() {
  const list = $('#edit-list');
  list.innerHTML = '';

  if (!state.menu.categories.length) {
    list.appendChild(h('div', { class: 'empty' }, 'This outlet has no menu yet.'));
    return;
  }

  for (const cat of state.menu.categories) {
    list.appendChild(catBlock(cat));
  }

  // (Re)init Sortables
  state.sortables.forEach(s => s.destroy());
  state.sortables = [];

  state.sortables.push(new Sortable(list, {
    handle: '.cat-grip',
    animation: 160,
    ghostClass: 'sortable-ghost',
    chosenClass: 'sortable-chosen',
    dragClass: 'sortable-drag',
    onEnd: () => {
      const order = $$('.cat-block', list).map(el => el.dataset.id);
      state.menu.categories.sort((a, b) => order.indexOf(a.category_id) - order.indexOf(b.category_id));
      renderPreview();
    }
  }));

  for (const prodList of $$('.prod-list', list)) {
    state.sortables.push(new Sortable(prodList, {
      handle: '.prod-grip',
      animation: 160,
      ghostClass: 'sortable-ghost',
      onEnd: () => {
        const catId = prodList.dataset.catId;
        const cat = state.menu.categories.find(c => c.category_id === catId);
        const order = $$('.prod-item', prodList).map(el => el.dataset.id);
        cat.products.sort((a, b) => order.indexOf(a.product_id) - order.indexOf(b.product_id));
        renderPreview();
      }
    }));
  }
}

function catBlock(cat) {
  const nameInput = h('input', {
    class: 'cat-name-input' + (cat.nameOverride != null ? ' overridden' : ''),
    type: 'text',
    value: catNameOf(cat),
    'aria-label': 'Category name',
    oninput: (e) => {
      cat.nameOverride = e.target.value === cat.name ? null : e.target.value;
      e.target.classList.toggle('overridden', cat.nameOverride != null);
      renderPreview();
    }
  });

  const head = h('div', { class: 'cat-head' }, [
    h('span', { class: 'grip cat-grip', title: 'Drag to reorder' }, [icon('i-grip', 14)]),
    nameInput,
    h('span', { class: 'cat-count' }, `${cat.products.filter(p => !p.hidden).length}/${cat.products.length}`),
    iconButton(cat.hidden ? 'i-eye-off' : 'i-eye', cat.hidden ? 'Show category' : 'Hide category',
      () => { cat.hidden = !cat.hidden; renderEditList(); renderPreview(); },
      cat.hidden ? '' : 'on'),
    iconButton('i-trash', 'Delete category',
      () => {
        if (!confirm(`Delete category "${catNameOf(cat)}" from this menu?`)) return;
        state.menu.categories = state.menu.categories.filter(c => c !== cat);
        renderEditList(); renderPreview();
      }, 'danger'),
  ]);

  const prods = h('div', { class: 'prod-list', dataset: { catId: cat.category_id } },
    cat.products.map(p => prodRow(p)));

  return h('div', {
    class: 'cat-block' + (cat.hidden ? ' hidden' : ''),
    dataset: { id: cat.category_id }
  }, [head, prods]);
}

function iconButton(iconId, label, onclick, cls = '') {
  return h('button', {
    class: 'icon-btn ' + cls,
    type: 'button',
    title: label,
    'aria-label': label,
    onclick
  }, [icon(iconId, 14)]);
}

function prodRow(p) {
  const nameEl = h('input', {
    class: 'prod-name-input' + (p.nameOverride != null ? ' overridden' : ''),
    type: 'text',
    value: prodNameOf(p),
    'aria-label': 'Product name',
    oninput: (e) => {
      p.nameOverride = e.target.value === p.name ? null : e.target.value;
      e.target.classList.toggle('overridden', p.nameOverride != null);
      renderPreview();
    }
  });

  const priceEl = h('input', {
    class: 'prod-price-input' + (p.priceOverride != null ? ' overridden' : ''),
    type: 'text',
    inputmode: 'decimal',
    value: fmtPrice(prodPriceOf(p)),
    'aria-label': 'Product price',
    oninput: (e) => {
      const raw = e.target.value.trim();
      if (raw === '') { p.priceOverride = null; }
      else if (!isNaN(+raw)) { p.priceOverride = +raw; }
      e.target.classList.toggle('overridden', p.priceOverride != null);
      renderPreview();
    }
  });

  const modBtn = p.modifiers.length
    ? h('button', {
        class: 'reveal-mods' + (p.expanded ? ' open' : ''),
        type: 'button',
        onclick: (e) => {
          p.expanded = !p.expanded;
          e.currentTarget.classList.toggle('open', p.expanded);
          const nextBlock = row.parentElement.querySelector(`[data-mod-of="${p.product_id}"]`);
          if (nextBlock) nextBlock.remove();
          if (p.expanded) row.after(modBlock(p));
        }
      }, [h('span', { class: 'caret' }), `${p.modifiers.length} mod${p.modifiers.length === 1 ? '' : 's'}`])
    : h('span', { class: 'small muted' }, '—');

  const row = h('div', {
    class: 'prod-item' + (p.hidden ? ' hidden' : ''),
    dataset: { id: p.product_id }
  }, [
    h('span', { class: 'grip prod-grip', title: 'Drag to reorder' }, [icon('i-grip', 14)]),
    nameEl,
    modBtn,
    priceEl,
    iconButton(p.hidden ? 'i-eye-off' : 'i-eye', p.hidden ? 'Show product' : 'Hide product',
      () => { p.hidden = !p.hidden; row.classList.toggle('hidden', p.hidden); renderPreview(); },
      p.hidden ? '' : 'on'),
    iconButton('i-trash', 'Delete product',
      () => {
        if (!confirm(`Delete "${prodNameOf(p)}" from this menu?`)) return;
        const cat = state.menu.categories.find(c => c.products.includes(p));
        cat.products = cat.products.filter(x => x !== p);
        renderEditList(); renderPreview();
      }, 'danger'),
  ]);
  return row;
}

function modBlock(p) {
  const wrap = h('div', { class: 'mod-block', dataset: { modOf: p.product_id } });
  for (const m of p.modifiers) {
    wrap.appendChild(h('div', { class: 'mod-block-head' }, m.name));
    if (!m.options.length) {
      wrap.appendChild(h('div', { class: 'mod-empty' }, 'No options — attach options to this modifier in the menu admin.'));
      continue;
    }
    for (const o of m.options) {
      const optName = h('input', {
        class: 'prod-name-input' + (o.nameOverride != null ? ' overridden' : ''),
        type: 'text',
        value: optNameOf(o),
        oninput: (e) => {
          o.nameOverride = e.target.value === o.name ? null : e.target.value;
          e.target.classList.toggle('overridden', o.nameOverride != null);
          renderPreview();
        }
      });
      const optPrice = h('input', {
        class: 'prod-price-input' + (o.priceOverride != null ? ' overridden' : ''),
        type: 'text',
        inputmode: 'decimal',
        value: fmtPrice(optPriceOf(o)),
        oninput: (e) => {
          const raw = e.target.value.trim();
          if (raw === '') o.priceOverride = null;
          else if (!isNaN(+raw)) o.priceOverride = +raw;
          e.target.classList.toggle('overridden', o.priceOverride != null);
          renderPreview();
        }
      });
      const row = h('div', { class: 'mod-row' + (o.hidden ? ' hidden' : '') }, [
        optName,
        optPrice,
        iconButton(o.hidden ? 'i-eye-off' : 'i-eye', o.hidden ? 'Show option' : 'Hide option',
          () => { o.hidden = !o.hidden; row.classList.toggle('hidden', o.hidden); renderPreview(); },
          o.hidden ? '' : 'on'),
      ]);
      wrap.appendChild(row);
    }
  }
  return wrap;
}

/* ---------- editor controls ---------- */

$('#price-type').addEventListener('change', (e) => {
  state.options.priceType = e.target.value;
  // Refresh price inputs that aren't overridden
  $$('.prod-item', $('#edit-list')).forEach(row => {
    const pid = row.dataset.id;
    const p = findProductById(pid);
    if (!p || p.priceOverride != null) return;
    row.querySelector('.prod-price-input').value = fmtPrice(prodPriceOf(p));
  });
  renderPreview();
});
$('#template-picker').addEventListener('change', (e) => {
  state.options.template = e.target.value;
  renderPreview();
});
$('#opt-show-descriptions').addEventListener('change', (e) => { state.options.showDescriptions = e.target.checked; renderPreview(); });
$('#opt-show-images').addEventListener('change',       (e) => { state.options.showImages       = e.target.checked; renderPreview(); });
$('#opt-show-mods').addEventListener('change',         (e) => { state.options.showMods         = e.target.checked; renderPreview(); });

$('#btn-reset').addEventListener('click', () => {
  if (!confirm('Discard menu edits and reload from the server?')) return;
  state.menu.raw = null;
  ensureMenuLoaded();
});

$('#btn-print').addEventListener('click', () => {
  // Reset zoom to 100% temporarily is unnecessary — the print stylesheet
  // strips the transform anyway. Just call print.
  window.print();
});

/* ---------- zoom ---------- */

function applyZoom() {
  const pv = $('#preview');
  pv.style.transform = `scale(${state.zoom / 100})`;
  $('#zoom-label').textContent = state.zoom + '%';
}
$('#zoom-in').addEventListener('click',  () => { state.zoom = Math.min(150, state.zoom + 8); applyZoom(); });
$('#zoom-out').addEventListener('click', () => { state.zoom = Math.max(35,  state.zoom - 8); applyZoom(); });

function findProductById(pid) {
  for (const c of state.menu.categories)
    for (const p of c.products) if (p.product_id === pid) return p;
  return null;
}

/* ============================================================
   Preview rendering (template-1)
   ============================================================ */

function renderPreview() {
  const pv = $('#preview');
  pv.innerHTML = '';
  applyPaletteVars(pv, state.brand.palette);

  const cover = h('div', { class: 'paper paper-cover' }, [coverMarkup()]);
  pv.appendChild(cover);

  const visibleCats = state.menu.categories
    .filter(c => !c.hidden)
    .map(c => ({ ...c, products: c.products.filter(p => !p.hidden) }))
    .filter(c => c.products.length);

  if (!visibleCats.length) {
    const empty = h('div', { class: 'paper empty-state' }, 'Nothing to print — every category is hidden.');
    pv.appendChild(empty);
    applyZoom();
    return;
  }

  const menuPage = h('div', { class: 'paper paper-menu' }, [
    h('div', { class: 'menu-head' }, [
      h('div', { class: 'menu-head-left' },  state.currentPartner?.partner_name || ''),
      h('div', { class: 'menu-head-center' }, 'Menu'),
      h('div', { class: 'menu-head-right' }, state.currentOutlet?.city || ''),
    ]),
    h('div', { class: 'menu-body' }, visibleCats.map(catNode)),
    h('div', { class: 'menu-foot' }, [
      h('div', {}, state.brand.headline || state.currentOutlet?.outlet_name || ''),
      h('div', { class: 'menu-foot-center' }, '·'),
      h('div', { class: 'menu-foot-right' }, state.currentOutlet?.phone_number || state.currentOutlet?.area || ''),
    ])
  ]);
  pv.appendChild(menuPage);

  applyZoom();
}

function catNode(c) {
  return h('div', { class: 'cat' }, [
    h('h3', { class: 'cat-title' }, catNameOf(c)),
    ...c.products.map(itemNode)
  ]);
}

function itemNode(p) {
  const kids = [
    h('div', { class: 'item-name' }, prodNameOf(p)),
    h('div', { class: 'item-price' }, state.brand.currency + ' ' + fmtPrice(prodPriceOf(p))),
  ];
  if (state.options.showDescriptions && p.description) {
    kids.push(h('div', { class: 'item-desc' }, p.description));
  }
  if (state.options.showImages && p.image) {
    kids.push(h('img', { class: 'item-thumb', src: resolveImg(p.image), alt: '' }));
  }
  if (state.options.showMods && p.modifiers.length) {
    const modsWrap = h('div', { class: 'item-mods' });
    for (const m of p.modifiers) {
      if (m.hidden) continue;
      const opts = m.options.filter(o => !o.hidden);
      if (!opts.length) continue;
      const grp = h('div', { class: 'item-mod-group' }, [
        h('div', { class: 'item-mod-title' }, m.name),
        h('div', { class: 'item-mod-list' }, opts.map(o => h('span', { class: 'item-mod-opt' }, [
          optNameOf(o),
          (+optPriceOf(o) > 0) ? h('span', { class: 'item-mod-price' }, fmtPrice(optPriceOf(o))) : ''
        ])))
      ]);
      modsWrap.appendChild(grp);
    }
    if (modsWrap.childElementCount) kids.push(modsWrap);
  }
  return h('div', { class: 'item' }, kids);
}

/* ============================================================
   Init
   ============================================================ */

loadPartners();
