// BinScan: scan a barcode (camera, USB/Bluetooth scanner, or typed) → name it
// once → it goes on the Todoist shopping list. Names live in the shared
// product database (data/products.json in GitHub) so every device knows them.
'use strict';

const API_PRODUCTS = '/api/products';
const API_TODOIST = '/api/todoist';
const API_INVENTORY = '/api/inventory';
// Open Food Facts first, then its sister databases for things that aren't food.
const PRODUCT_SOURCES = [
  { id: 'openfoodfacts', label: 'Open Food Facts', host: 'world.openfoodfacts.org' },
  { id: 'openproductsfacts', label: 'Open Products Facts', host: 'world.openproductsfacts.org' },
  { id: 'openbeautyfacts', label: 'Open Beauty Facts', host: 'world.openbeautyfacts.org' },
  { id: 'openpetfoodfacts', label: 'Open Pet Food Facts', host: 'world.openpetfoodfacts.org' }
];
const sourceLabel = id => (PRODUCT_SOURCES.find(s => s.id === id) || {}).label;

const LS = {
  token: 'bs_token',
  project: 'bs_project',
  projects: 'bs_projects',
  scans: 'bs_scans',
  products: 'bs_products',
  pending: 'bs_pending',
  writeKey: 'bs_write_key',
  confirmNew: 'bs_confirm_new',
  legacyCache: 'bs_barcode_cache',
  mode: 'bs_mode'
};

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
  },
  del(key) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  }
};

const S = {
  token: store.get(LS.token, null),
  projectId: store.get(LS.project, null),
  projects: store.get(LS.projects, []),
  scans: store.get(LS.scans, []),
  products: store.get(LS.products, {}),   // barcode → { barcode, name, brand, source }
  pending: store.get(LS.pending, []),     // queued database writes
  writeKey: store.get(LS.writeKey, ''),
  confirmNew: store.get(LS.confirmNew, true),
  mode: store.get(LS.mode, 'list'),        // list | in (restock) | out (used)
  dbStatus: 'loading',                    // github | file | local | offline
  list: [],
  scanning: false,
  serverStorage: null,
  lastCameraCode: null,
  lastCameraAt: 0
};

// ════════════════════════════════════════════
//  UTILS
// ════════════════════════════════════════════
const $ = id => document.getElementById(id);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const BARCODE_RE = /^[0-9]{6,14}$/;

function timeNow() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function fetchJson(url, opts = {}, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    let data = null;
    try { data = await r.json(); } catch { /* empty or non-JSON body */ }
    return { ok: r.ok, status: r.status, data };
  } finally {
    clearTimeout(timer);
  }
}

let toastTimer;
function toast(type, title, sub = '') {
  const icon = { ok: '✓', err: '!', loading: '<div class="spinner"></div>' }[type];
  $('toast-icon').className = `toast-icon ${type}`;
  $('toast-icon').innerHTML = icon;
  $('toast-title').textContent = title;
  $('toast-sub').textContent = sub;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  if (type !== 'loading') toastTimer = setTimeout(hideToast, 3200);
}
function hideToast() { $('toast').classList.remove('show'); }

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
}

// ════════════════════════════════════════════
//  PRODUCT DATABASE
// ════════════════════════════════════════════
function saveProductsLocal() {
  store.set(LS.products, S.products);
  store.set(LS.pending, S.pending);
  renderProducts();
  renderDatalist();
}

function applyPending() {
  for (const op of S.pending) {
    if (op.type === 'upsert') S.products[op.product.barcode] = op.product;
    else if (op.type === 'delete') delete S.products[op.barcode];
  }
}

// Products saved by the previous version only lived in this browser's cache;
// queue them for the shared database once.
function migrateLegacyCache() {
  const legacy = store.get(LS.legacyCache, null);
  if (!legacy) return;
  for (const [barcode, v] of Object.entries(legacy)) {
    if (BARCODE_RE.test(barcode) && v && v.name && !S.products[barcode]) {
      const product = { barcode, name: v.name, source: 'manual' };
      S.products[barcode] = product;
      S.pending.push({ type: 'upsert', product });
    }
  }
  store.del(LS.legacyCache);
  saveProductsLocal();
}

async function loadProducts() {
  try {
    const r = await fetchJson(API_PRODUCTS);
    if (r.ok && r.data && r.data.products) {
      S.products = r.data.products;
      S.dbStatus = S.serverStorage = r.data.storage;
    } else if (r.status === 503) {
      // Database not configured on the server: use the static file + this device.
      const s = await fetchJson('data/products.json');
      for (const p of (s.data && s.data.products) || []) S.products[p.barcode] ??= p;
      S.dbStatus = 'local';
    } else {
      S.dbStatus = 'offline';
    }
  } catch {
    S.dbStatus = 'offline';
  }
  applyPending();
  saveProductsLocal();
  renderDbStatus();
  flushPending();
}

let flushing = false;
async function flushPending() {
  if (flushing || !S.pending.length || S.dbStatus === 'local') return;
  flushing = true;
  try {
    while (S.pending.length) {
      const op = S.pending[0];
      const headers = { 'Content-Type': 'application/json' };
      if (S.writeKey) headers['X-Binventory-Key'] = S.writeKey;
      let r;
      try {
        r = op.type === 'upsert'
          ? await fetchJson(API_PRODUCTS, { method: 'POST', headers, body: JSON.stringify(op.product) }, 20000)
          : await fetchJson(`${API_PRODUCTS}?barcode=${encodeURIComponent(op.barcode)}`, { method: 'DELETE', headers }, 20000);
      } catch {
        S.dbStatus = 'offline';
        break;
      }
      if (r.status === 401) {
        toast('err', 'Database write key needed', 'Enter it in Settings');
        break;
      }
      if (r.status === 503) { S.dbStatus = 'local'; break; }
      if (!r.ok && r.status !== 400 && r.status !== 404) { S.dbStatus = 'offline'; break; }
      // Success, or an invalid/obsolete operation the server will never accept.
      S.pending.shift();
      store.set(LS.pending, S.pending);
      if (S.dbStatus === 'offline') S.dbStatus = S.serverStorage || 'github';
    }
  } finally {
    flushing = false;
    renderDbStatus();
  }
}

function saveProduct(product) {
  const p = { barcode: product.barcode, name: product.name.trim(), source: product.source || 'manual' };
  if (product.brand) p.brand = product.brand;
  S.products[p.barcode] = p;
  S.pending = S.pending.filter(op => (op.product ? op.product.barcode : op.barcode) !== p.barcode);
  S.pending.push({ type: 'upsert', product: p });
  saveProductsLocal();
  flushPending();
  return p;
}

function deleteProduct(barcode) {
  delete S.products[barcode];
  S.pending = S.pending.filter(op => (op.product ? op.product.barcode : op.barcode) !== barcode);
  S.pending.push({ type: 'delete', barcode });
  saveProductsLocal();
  flushPending();
}

// Products are filed under the number below the barcode. UPC-A codes may have
// been saved without their leading zero.
const findProduct = code => S.products[code] || (code[0] === '0' ? S.products[code.slice(1)] : undefined);

function findProductByName(name) {
  const n = name.trim().toLowerCase();
  return Object.values(S.products).find(p => p.name.toLowerCase() === n) || null;
}

// ════════════════════════════════════════════
//  PRODUCT LOOKUP (Open Food Facts family)
// ════════════════════════════════════════════
async function lookupIn(source, code) {
  try {
    const fields = 'product_name,product_name_en,product_name_nl,generic_name,brands';
    const r = await fetchJson(`https://${source.host}/api/v2/product/${code}?fields=${fields}`, {}, 7000);
    const p = r.data && r.data.status === 1 && r.data.product;
    if (!p) return null;
    const name = (p.product_name || p.product_name_en || p.product_name_nl || p.generic_name || '').trim();
    if (!name) return null;
    const brand = (p.brands || '').split(',')[0].trim();
    const full = brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${name} (${brand})` : name;
    return { name: full, brand: brand || undefined, source: source.id };
  } catch {
    return null;
  }
}

// Most groceries are in Open Food Facts, so ask it first; only when it has
// nothing, ask the sister databases at once and take the first in order.
async function lookupProduct(code) {
  const [first, ...rest] = PRODUCT_SOURCES;
  const hit = await lookupIn(first, code);
  if (hit) return hit;
  const others = await Promise.all(rest.map(s => lookupIn(s, code)));
  return others.find(Boolean) || null;
}

// ════════════════════════════════════════════
//  TODOIST
// ════════════════════════════════════════════
function todoistFetch(action, opts = {}, params = '') {
  return fetchJson(`${API_TODOIST}?action=${action}${params}`, {
    ...opts,
    headers: { ...(opts.headers || {}), 'Authorization': `Bearer ${S.token}`, 'Content-Type': 'application/json' }
  }, 15000);
}

async function addToList(name, code) {
  if (!S.projectId) {
    toast('err', 'No shopping list chosen', 'Pick a Todoist project in Settings');
    return false;
  }
  toast('loading', name, 'Adding to list…');
  let r;
  try {
    r = await todoistFetch('add', { method: 'POST', body: JSON.stringify({ name, projectId: S.projectId }) });
  } catch {
    r = { ok: false, status: 0 };
  }
  if (r.ok) {
    const qty = r.data.quantity;
    toast('ok', qty > 1 ? `${name} ×${qty}` : name, qty > 1 ? 'Quantity updated on your list' : 'Added to your list');
    recordScan({ name, code, ok: true, qty });
    if (document.querySelector('#panel-list.active')) loadList();
    return true;
  }
  const msg = r.status === 401 ? 'Todoist token rejected' : r.status === 0 ? 'No connection' : (r.data && r.data.error) || `Error ${r.status}`;
  toast('err', 'Could not add to list', msg);
  recordScan({ name, code, ok: false });
  return false;
}

async function loadList() {
  if (!S.projectId) return;
  $('shopping-list').innerHTML = '<div class="empty">Loading…</div>';
  try {
    const r = await todoistFetch('list', {}, `&projectId=${encodeURIComponent(S.projectId)}`);
    if (!r.ok) throw new Error();
    S.list = r.data;
  } catch {
    $('shopping-list').innerHTML = '<div class="empty">Could not load the list. Check your connection.</div>';
    return;
  }
  renderList();
}

// ════════════════════════════════════════════
//  BARCODE FLOW
// ════════════════════════════════════════════
// Scans are queued so nothing is lost when a USB scanner fires several codes
// quickly or while the name dialog is open.
const scanQueue = [];
let draining = false;

// `raw` is a barcode, or the contents of a GS1 QR code / DataMatrix.
function enqueueBarcode(raw, via) {
  const parsed = GS1.parse(raw);
  if (!parsed) {
    toast('err', 'Not a product code', raw.slice(0, 60));
    return;
  }
  if (navigator.vibrate) navigator.vibrate(80);
  // The id and mode belong to this scan, also if it is sent again later.
  scanQueue.push({ code: parsed.barcode, expiry: parsed.expiry, via, mode: S.mode, id: newId() });
  drainQueue();
}

async function drainQueue() {
  if (draining) return;
  draining = true;
  try {
    while (scanQueue.length) {
      const scan = scanQueue.shift();
      if (scan.mode === 'list') await processBarcode(scan.code, scan.via);
      else await changeStock(scan);
    }
  } finally {
    draining = false;
  }
}

async function processBarcode(code, via) {
  const known = findProduct(code);
  if (known) {
    await addToList(known.name, code);
    return;
  }

  toast('loading', 'New product', `Looking up ${code}…`);
  const off = await lookupProduct(code);
  hideToast();

  if (off && !S.confirmNew) {
    saveProduct({ barcode: code, name: off.name, brand: off.brand, source: off.source });
    await addToList(off.name, code);
    return;
  }
  const result = await openNameModal({ mode: 'new', code, suggestion: off, via });
  if (result && result.addToList) await addToList(result.name, code);
}

// ════════════════════════════════════════════
//  STOCK (same data as voorraad.html and the Raspberry Pi)
// ════════════════════════════════════════════
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const TODOIST_NOTE = { added: 'put on your list', closed: 'ticked off your list', error: 'Todoist not reachable' };

async function changeStock({ code, expiry, mode, id }) {
  const known = findProduct(code);
  toast('loading', known ? known.name : code, 'Updating stock…');
  const body = JSON.stringify({ id, code, action: mode, expiry: expiry || undefined });
  let r;
  // The server counts an id only once, so trying again is safe.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      r = await fetchJson(API_INVENTORY, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-inventory-key': localStorage.getItem('bs_inv_key') || '' },
        body
      }, 20000);
      break;
    } catch { r = { ok: false, status: 0 }; }
  }
  const sign = mode === 'in' ? '+1' : '−1';
  if (!r.ok) {
    const msg = r.status === 401 ? 'Enter the stock key on the stock page first' : r.status === 0 ? 'No connection, scan it again' : (r.data && r.data.error) || `Error ${r.status}`;
    toast('err', 'Stock not updated', msg);
    recordScan({ name: known ? known.name : code, code, ok: false, stock: sign });
    return;
  }
  const { item, todoist } = r.data;
  toast('ok', `${sign} ${item.name}`, [`${item.qty} in stock`, expiry && `use by ${expiry}`, TODOIST_NOTE[todoist]].filter(Boolean).join(' · '));
  recordScan({ name: item.name, code, ok: true, stock: `${sign}, ${item.qty} in stock` });
}

function setMode(mode) {
  if (mode !== 'list' && !localStorage.getItem('bs_inv_key')) {
    toast('err', 'Stock key needed', 'Open the stock page (📦) and enter your key once');
    mode = 'list';
  }
  S.mode = mode;
  store.set(LS.mode, mode);
  document.querySelectorAll('[data-mode]').forEach(b => {
    b.classList.toggle('active', b.dataset.mode === mode);
    b.setAttribute('aria-pressed', b.dataset.mode === mode);
  });
}

$('modes').addEventListener('click', e => {
  const b = e.target.closest('[data-mode]');
  if (b) setMode(b.dataset.mode);
});

// Text box: a barcode, a known product name, or any free-text item.
async function handleEntry(text) {
  text = text.trim();
  if (!text) return;
  if (GS1.parse(text)) return enqueueBarcode(text, 'typed');
  const known = findProductByName(text);
  await addToList(known ? known.name : text, known ? known.barcode : null);
}

// ════════════════════════════════════════════
//  NAME MODAL (new product or rename)
// ════════════════════════════════════════════
// Resolves with { name, addToList } when saved, or null when cancelled.
let modalCtx = null;

function openNameModal(ctx) {
  if (modalCtx) return Promise.resolve(null);
  const isNew = ctx.mode === 'new';
  const tag = $('name-tag');
  if (isNew && ctx.suggestion) {
    tag.className = 'tag found'; tag.textContent = `Found on ${sourceLabel(ctx.suggestion.source)}`;
    $('name-title').textContent = 'Name this product';
    $('name-desc').innerHTML = `Barcode <span class="code">${esc(ctx.code)}</span> is new. Keep the suggested name or change it. You only do this once.`;
  } else if (isNew) {
    tag.className = 'tag new'; tag.textContent = 'Unknown product';
    $('name-title').textContent = 'What is this?';
    $('name-desc').innerHTML = `Barcode <span class="code">${esc(ctx.code)}</span> isn't known yet. Give it a name and it will be remembered on all your devices.`;
  } else {
    tag.className = 'tag found'; tag.textContent = 'Rename';
    $('name-title').textContent = 'Rename product';
    $('name-desc').innerHTML = `Barcode <span class="code">${esc(ctx.code)}</span>. The new name is used from now on.`;
  }
  $('name-input').value = isNew ? (ctx.suggestion ? ctx.suggestion.name : '') : (S.products[ctx.code] || {}).name || '';
  $('name-add-row').hidden = !isNew;
  $('name-add-to-list').checked = true;
  $('name-save').textContent = isNew ? 'Save & add' : 'Save';
  $('name-modal').classList.add('open');
  setTimeout(() => { $('name-input').focus(); $('name-input').select(); }, 50);
  return new Promise(resolve => { modalCtx = { ...ctx, resolve }; });
}

function closeNameModal(result) {
  const ctx = modalCtx;
  $('name-modal').classList.remove('open');
  modalCtx = null;
  if (ctx) ctx.resolve(result);
}

$('name-add-to-list').addEventListener('change', e => {
  if (modalCtx && modalCtx.mode === 'new') $('name-save').textContent = e.target.checked ? 'Save & add' : 'Save';
});

$('name-form').addEventListener('submit', e => {
  e.preventDefault();
  const ctx = modalCtx;
  const name = $('name-input').value.replace(/\s+/g, ' ').trim();
  if (!ctx || !name) { $('name-input').focus(); return; }
  const addAlso = ctx.mode === 'new' && $('name-add-to-list').checked;
  const suggested = ctx.suggestion && ctx.suggestion.name === name;
  saveProduct({
    barcode: ctx.code,
    name,
    brand: ctx.suggestion ? ctx.suggestion.brand : (S.products[ctx.code] || {}).brand,
    source: suggested ? ctx.suggestion.source : 'manual'
  });
  if (!addAlso) toast('ok', name, ctx.mode === 'new' ? 'Saved to products' : 'Renamed');
  closeNameModal({ name, addToList: addAlso });
  renderRecents();
});

$('name-cancel').addEventListener('click', () => closeNameModal(null));
$('name-modal').addEventListener('click', e => { if (e.target.id === 'name-modal') closeNameModal(null); });
$('name-modal').addEventListener('keydown', e => { if (e.key === 'Escape') closeNameModal(null); });

// ════════════════════════════════════════════
//  HARDWARE SCANNER (keyboard wedge)
// ════════════════════════════════════════════
// USB/Bluetooth scanners "type" the code very fast and press Enter. When
// focus is in the entry box the form handles it; otherwise we catch it here.
const kb = { buf: '', last: 0, intervals: [] };

document.addEventListener('keydown', e => {
  const t = e.target;
  const inField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  // Ctrl+] is how scanners type the separator inside GS1 codes.
  const separator = e.ctrlKey && e.key === ']';
  if (inField || (e.ctrlKey && !separator) || e.metaKey || e.altKey) return;
  if (!$('screen-main').classList.contains('active') || document.querySelector('.modal-bg.open')) return;

  if (e.key === 'Shift' || e.key === 'Control') return;

  const now = performance.now();
  if (now - kb.last > 100) { kb.buf = ''; kb.intervals = []; }
  else if (kb.buf) kb.intervals.push(now - kb.last);
  kb.last = now;

  if (e.key === 'Enter') {
    const avg = kb.intervals.length ? kb.intervals.reduce((a, b) => a + b, 0) / kb.intervals.length : Infinity;
    if (GS1.parse(kb.buf) && avg < 50) {
      e.preventDefault();
      enqueueBarcode(kb.buf, 'scanner');
    }
    kb.buf = '';
    kb.intervals = [];
  } else if (separator) {
    kb.buf += '\x1d';
  } else if (e.key.length === 1) {
    kb.buf += e.key;
    // Firefox opens its quick search on "/" otherwise.
    if (e.key === '/' || e.key === "'") e.preventDefault();
  }
});

// ════════════════════════════════════════════
//  CAMERA: photo, upload and live scanning
// ════════════════════════════════════════════
// Prefers the browser's built-in BarcodeDetector (Chrome on Android, the same
// engine as Google Lens). Other browsers, such as Safari on iPhone, load the
// same thing as WebAssembly (vendor/barcode-detector.js). Quagga2 is the last
// resort; it reads barcodes but no QR codes.
const Quagga = window.Quagga && (window.Quagga.default || window.Quagga);
const CAM_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code', 'data_matrix'];
const QUAGGA_READERS = ['ean_reader', 'ean_8_reader', 'upc_reader', 'upc_e_reader'];
const live = { engine: null, stream: null, track: null, timer: null, torch: false };
const camReads = [];
let detectorPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = reject;
    document.head.append(el);
  });
}

async function makeDetector(Detector) {
  const supported = await Detector.getSupportedFormats();
  const formats = CAM_FORMATS.filter(f => supported.includes(f));
  return formats.includes('ean_13') ? { detector: new Detector({ formats }), qr: formats.includes('qr_code') } : null;
}

async function loadBundledDetector() {
  await loadScript('vendor/barcode-detector.js');
  const api = window.BarcodeDetectionAPI;
  await api.prepareZXingModule({
    overrides: { locateFile: (file, prefix) => (file.endsWith('.wasm') ? new URL('vendor/zxing_reader.wasm', document.baseURI).href : prefix + file) },
    fireImmediately: true
  });
  return makeDetector(api.BarcodeDetector);
}

function getDetector() {
  detectorPromise ||= (async () => {
    let native = null;
    if ('BarcodeDetector' in window) native = await makeDetector(window.BarcodeDetector).catch(() => null);
    if (native && native.qr) return native.detector;
    const bundled = await loadBundledDetector().catch(e => { console.warn(e); return null; });
    if (!bundled && !native) detectorPromise = null; // maybe offline: try again next time
    return (bundled || native || {}).detector || null;
  })();
  return detectorPromise;
}

function acceptableCode(code, format) {
  const parsed = GS1.parse(code);
  if (!parsed) return false;
  return !['ean_13', 'ean_8', 'upc_a'].includes(format) || GS1.validCheckDigit(code);
}

// A pack can show both a barcode and a QR code; the one with a date says more.
function bestHit(found) {
  const ok = found.filter(b => acceptableCode(b.rawValue, b.format));
  return ok.find(b => GS1.parse(b.rawValue).expiry) || ok[0];
}

// `reliable` reads (native detector) count at once; Quagga needs two identical
// reads within 1.5s to avoid misreads.
function onCameraCode(raw, reliable) {
  const now = Date.now();
  const code = GS1.parse(raw).barcode;
  if (!reliable) {
    while (camReads.length && now - camReads[0].t > 1500) camReads.shift();
    camReads.push({ code, t: now });
    if (camReads.filter(r => r.code === code).length < 2) return;
    camReads.length = 0;
  }
  // The camera keeps seeing the same product; ignore repeats for a few seconds.
  if (code === S.lastCameraCode && now - S.lastCameraAt < 3000) return;
  if (modalCtx) return;
  S.lastCameraCode = code;
  S.lastCameraAt = now;
  enqueueBarcode(raw, 'camera');
}

function onQuaggaDetected(result) {
  const cr = result && result.codeResult;
  if (cr && acceptableCode(cr.code, cr.format)) onCameraCode(cr.code, false);
}

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast('err', 'Live camera not available', 'Use "Take photo" instead');
    return;
  }
  $('btn-scan-text').textContent = 'Starting…';
  const detector = await getDetector();
  if (detector) startNativeLive(detector);
  else if (Quagga) startQuaggaLive();
  else { toast('err', 'Live scanning not supported', 'Use "Take photo" instead'); updateScanButton(); }
}

async function startNativeLive(detector) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
    });
  } catch (e) {
    cameraFailed(e);
    return;
  }
  const track = stream.getVideoTracks()[0];
  try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* not supported */ }
  const video = document.createElement('video');
  video.setAttribute('playsinline', '');
  video.muted = true;
  video.srcObject = stream;
  $('scanner-viewport').appendChild(video);
  try { await video.play(); } catch { /* autoplay quirks; frames still arrive */ }

  live.engine = 'native';
  live.stream = stream;
  cameraStarted(track);
  let detecting = false;
  live.timer = setInterval(async () => {
    if (detecting || video.readyState < 2) return;
    detecting = true;
    try {
      const found = await detector.detect(video);
      const hit = bestHit(found);
      if (hit) onCameraCode(hit.rawValue, true);
    } catch { /* frame not ready */ }
    finally { detecting = false; }
  }, 150);
}

function startQuaggaLive() {
  Quagga.init({
    inputStream: {
      type: 'LiveStream',
      target: $('scanner-viewport'),
      constraints: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }
    },
    locator: { patchSize: 'medium', halfSample: true },
    decoder: { readers: QUAGGA_READERS },
    locate: true,
    frequency: 10
  }, err => {
    if (err) { cameraFailed(err); return; }
    Quagga.onDetected(onQuaggaDetected);
    Quagga.start();
    live.engine = 'quagga';
    let track = null;
    try { track = Quagga.CameraAccess.getActiveTrack(); } catch { /* older Quagga */ }
    cameraStarted(track);
  });
}

function cameraStarted(track) {
  live.track = track;
  live.torch = false;
  S.scanning = true;
  $('scanner-wrap').hidden = false;
  let caps = {};
  try { caps = (track && track.getCapabilities && track.getCapabilities()) || {}; } catch { /* unsupported */ }
  $('btn-torch').hidden = !caps.torch;
  $('btn-torch').classList.remove('on');
  updateScanButton();
}

function cameraFailed(err) {
  console.warn(err);
  toast('err', 'Camera blocked', 'Allow camera access, or use "Take photo"');
  stopCamera();
}

function stopCamera() {
  clearInterval(live.timer);
  live.timer = null;
  if (live.engine === 'quagga' && Quagga) {
    try { Quagga.offDetected(onQuaggaDetected); Quagga.stop(); } catch { /* not started */ }
  }
  if (live.stream) live.stream.getTracks().forEach(t => t.stop());
  Object.assign(live, { engine: null, stream: null, track: null, torch: false });
  $('scanner-viewport').innerHTML = '';
  $('scanner-wrap').hidden = true;
  S.scanning = false;
  updateScanButton();
}

function updateScanButton() {
  $('btn-scan').classList.toggle('active', S.scanning);
  $('btn-scan-text').textContent = S.scanning ? 'Stop live scan' : 'Live scan';
}

$('btn-scan').addEventListener('click', () => (S.scanning ? stopCamera() : startCamera()));

$('btn-torch').addEventListener('click', async () => {
  if (!live.track) return;
  try {
    await live.track.applyConstraints({ advanced: [{ torch: !live.torch }] });
    live.torch = !live.torch;
    $('btn-torch').classList.toggle('on', live.torch);
  } catch { $('btn-torch').hidden = true; }
});

// ── Photo / upload ──────────────────────────
// "Take photo" opens the phone's own camera app (autofocus, flash, full
// resolution), which reads far better than a live browser stream.
async function loadImage(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { return createImageBitmap(file); }
}

function quaggaDecode(image, maxSize, rotate) {
  const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
  const w = Math.round(image.width * scale), h = Math.round(image.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = rotate ? h : w;
  canvas.height = rotate ? w : h;
  const ctx = canvas.getContext('2d');
  if (rotate) { ctx.translate(h, 0); ctx.rotate(Math.PI / 2); }
  ctx.drawImage(image, 0, 0, w, h);
  return new Promise(resolve => {
    try {
      Quagga.decodeSingle({
        src: canvas.toDataURL('image/jpeg', 0.92),
        numOfWorkers: 0,
        locate: true,
        inputStream: { size: Math.max(canvas.width, canvas.height) },
        decoder: { readers: QUAGGA_READERS }
      }, r => {
        const cr = r && r.codeResult;
        resolve(cr && acceptableCode(cr.code, cr.format) ? cr.code : null);
      });
    } catch {
      resolve(null);
    }
  });
}

async function decodeImageFile(file) {
  let image;
  try { image = await loadImage(file); }
  catch { return { error: 'Could not open this image' }; }

  const detector = await getDetector();
  if (detector) {
    try {
      const hit = bestHit(await detector.detect(image));
      if (hit) return { code: hit.rawValue };
    } catch { /* fall through to Quagga */ }
  }
  if (Quagga) {
    for (const size of [1600, 1000, 640]) {
      for (const rotate of [false, true]) {
        const code = await quaggaDecode(image, size, rotate);
        if (code) return { code };
      }
    }
  }
  return { code: null };
}

async function handleImageInput(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (S.scanning) stopCamera();
  toast('loading', 'Reading barcode…', 'From your photo');
  const { code, error } = await decodeImageFile(file);
  if (code) {
    hideToast();
    enqueueBarcode(code, 'photo');
  } else {
    toast('err', error || 'No barcode found', error ? '' : 'Fill the photo with the barcode, or type the number');
  }
}

$('btn-photo').addEventListener('click', () => $('photo-input').click());
$('btn-upload').addEventListener('click', () => $('upload-input').click());
$('photo-input').addEventListener('change', e => handleImageInput(e.target));
$('upload-input').addEventListener('change', e => handleImageInput(e.target));

// ════════════════════════════════════════════
//  RENDERING
// ════════════════════════════════════════════
function recordScan({ name, code, ok, qty, stock }) {
  S.scans.unshift({ name, stock, code: code || null, ok, qty: qty || 1, time: timeNow() });
  S.scans = S.scans.slice(0, 50);
  store.set(LS.scans, S.scans);
  renderRecents();
}

function renderRecents() {
  const el = $('recents');
  if (!S.scans.length) {
    el.innerHTML = '<div class="empty"><div class="big">🛒</div>Nothing scanned yet</div>';
    return;
  }
  el.innerHTML = S.scans.map((s, i) => {
    const product = s.code && findProduct(s.code);
    const current = product ? product.name : s.name;
    const meta = [s.stock ? (s.ok ? s.stock : `${s.stock} failed`) : s.ok ? (s.qty > 1 ? `on list ×${s.qty}` : 'on list') : 'failed', s.code, s.time].filter(Boolean).join(' · ');
    return `<div class="item ${s.ok ? 'ok' : 'err'}">
      <div class="item-icon">${s.ok ? '✓' : '✕'}</div>
      <div class="item-body"><div class="item-name">${esc(current)}</div><div class="item-meta">${esc(meta)}</div></div>
      <div class="item-actions">
        ${!s.ok && !s.stock ? `<button class="btn small" data-retry="${i}">Retry</button>` : ''}
        ${product ? `<button class="btn ghost small" data-rename="${esc(product.barcode)}">Rename</button>` : ''}
      </div>
    </div>`;
  }).join('');
}

$('recents').addEventListener('click', async e => {
  const retry = e.target.closest('[data-retry]');
  const rename = e.target.closest('[data-rename]');
  if (retry) {
    const s = S.scans[Number(retry.dataset.retry)];
    if (!s) return;
    S.scans.splice(Number(retry.dataset.retry), 1);
    await addToList(s.code && findProduct(s.code) ? findProduct(s.code).name : s.name, s.code);
  } else if (rename) {
    openNameModal({ mode: 'rename', code: rename.dataset.rename });
  }
});

$('btn-clear').addEventListener('click', () => {
  S.scans = [];
  store.set(LS.scans, S.scans);
  renderRecents();
});

function renderList() {
  $('list-count').textContent = S.list.length ? ` ${S.list.length}` : '';
  const el = $('shopping-list');
  if (!S.list.length) {
    el.innerHTML = '<div class="empty"><div class="big">✨</div>Your shopping list is empty</div>';
    return;
  }
  el.innerHTML = S.list.map(t => `<div class="item ok">
      <div class="item-icon">•</div>
      <div class="item-body"><div class="item-name">${esc(t.content)}</div></div>
    </div>`).join('');
}

$('btn-refresh-list').addEventListener('click', loadList);

function renderProducts() {
  const all = Object.values(S.products);
  $('products-count').textContent = all.length ? ` ${all.length}` : '';
  const q = $('product-search').value.trim().toLowerCase();
  const items = all
    .filter(p => !q || p.name.toLowerCase().includes(q) || p.barcode.includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  const el = $('products');
  if (!items.length) {
    el.innerHTML = `<div class="empty"><div class="big">📦</div>${q ? 'No matches' : 'No products yet. Scan something!'}</div>`;
    return;
  }
  el.innerHTML = items.map(p => `<div class="item ok">
      <div class="item-body">
        <div class="item-name">${esc(p.name)}</div>
        <div class="item-meta">${esc(p.barcode)}${sourceLabel(p.source) ? ` · ${esc(sourceLabel(p.source))}` : ''}</div>
      </div>
      <div class="item-actions">
        <button class="btn small" data-add="${esc(p.barcode)}" title="Add to list">+</button>
        <button class="btn ghost small" data-edit="${esc(p.barcode)}">Rename</button>
        <button class="btn ghost small" data-del="${esc(p.barcode)}" title="Delete" aria-label="Delete">✕</button>
      </div>
    </div>`).join('');
}

$('product-search').addEventListener('input', renderProducts);

$('products').addEventListener('click', e => {
  const add = e.target.closest('[data-add]');
  const edit = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-del]');
  if (add) {
    const p = S.products[add.dataset.add];
    if (p) addToList(p.name, p.barcode);
  } else if (edit) {
    openNameModal({ mode: 'rename', code: edit.dataset.edit });
  } else if (del) {
    const p = S.products[del.dataset.del];
    if (p && confirm(`Forget "${p.name}"? Scanning it again will ask for a name.`)) deleteProduct(p.barcode);
  }
});

function renderDatalist() {
  $('known-products').innerHTML = Object.values(S.products)
    .map(p => `<option value="${esc(p.name)}">`).join('');
}

function renderDbStatus() {
  const n = Object.keys(S.products).length;
  const pending = S.pending.length ? `, ${S.pending.length} waiting to sync` : '';
  const text = {
    loading: 'Loading database…',
    github: `Shared database on GitHub: ${n} products${pending}`,
    file: `Shared database (local file): ${n} products${pending}`,
    local: `Shared database not connected yet: set GITHUB_TOKEN and GITHUB_REPO in Netlify and redeploy. Until then names stay on this device (${n} products${pending}) and are uploaded automatically once it is connected.`,
    offline: `Offline: ${n} products cached${pending}`
  }[S.dbStatus];
  $('db-status').textContent = text;
  $('db-dot').className = 'dot ' + (S.dbStatus === 'github' || S.dbStatus === 'file' ? 'on' : 'warn');
}

// ════════════════════════════════════════════
//  TABS, SETTINGS, SETUP
// ════════════════════════════════════════════
document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === `panel-${tab.dataset.tab}`));
  if (tab.dataset.tab !== 'scan' && S.scanning) stopCamera();
  if (tab.dataset.tab === 'list') loadList();
  if (tab.dataset.tab === 'products') { renderProducts(); loadProducts(); }
}));

$('entry-form').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('entry-input').value;
  $('entry-input').value = '';
  handleEntry(text);
});

function renderProjects() {
  $('project-select').innerHTML = S.projects
    .map(p => `<option value="${esc(p.id)}" ${p.id === S.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const p = S.projects.find(x => x.id === S.projectId);
  $('project-label').textContent = p ? `List: ${p.name}` : 'No list selected';
  $('list-title').textContent = p ? p.name : 'Shopping list';
}

function setProjects(projects) {
  S.projects = projects;
  store.set(LS.projects, projects);
  if (!projects.some(p => p.id === S.projectId)) {
    const guess = projects.find(p => /binventory|inventory|shop|boodschap|grocer|list|lijst/i.test(p.name)) || projects[0];
    S.projectId = guess ? guess.id : null;
    store.set(LS.project, S.projectId);
  }
  renderProjects();
}

$('btn-settings').addEventListener('click', () => {
  $('opt-confirm').checked = S.confirmNew;
  $('opt-write-key').value = S.writeKey;
  $('settings-modal').classList.add('open');
});

$('btn-settings-close').addEventListener('click', () => {
  S.projectId = $('project-select').value || S.projectId;
  S.confirmNew = $('opt-confirm').checked;
  S.writeKey = $('opt-write-key').value.trim();
  store.set(LS.project, S.projectId);
  store.set(LS.confirmNew, S.confirmNew);
  store.set(LS.writeKey, S.writeKey);
  renderProjects();
  $('settings-modal').classList.remove('open');
  flushPending();
});

$('btn-logout').addEventListener('click', () => {
  stopCamera();
  [LS.token, LS.project, LS.projects].forEach(store.del);
  S.token = null; S.projectId = null; S.projects = [];
  $('settings-modal').classList.remove('open');
  showScreen('screen-setup');
});

function showSetupError(msg) {
  $('setup-error').textContent = msg;
  $('setup-error').hidden = false;
}

$('setup-form').addEventListener('submit', async e => {
  e.preventDefault();
  const token = $('input-token').value.trim();
  $('setup-error').hidden = true;
  if (token.length < 10) return showSetupError('Paste your Todoist API token above.');

  $('btn-connect').disabled = true;
  $('btn-connect').textContent = 'Connecting…';
  S.token = token;
  let r;
  try { r = await todoistFetch('projects'); }
  catch { r = { ok: false, status: 0 }; }
  $('btn-connect').disabled = false;
  $('btn-connect').textContent = 'Connect';

  if (!r.ok) {
    S.token = null;
    return showSetupError(r.status === 401 ? 'Todoist rejected this token. Copy it again from Todoist settings.'
      : r.status === 0 ? 'Could not reach the server. Check your internet connection.'
      : `Connection failed (${r.status}).`);
  }
  if (!r.data.length) {
    S.token = null;
    return showSetupError('No projects found in your Todoist account. Create one called "Shopping" first.');
  }
  store.set(LS.token, token);
  setProjects(r.data);
  enterMain();
});

function enterMain() {
  showScreen('screen-main');
  renderProjects();
  renderRecents();
  renderProducts();
  renderDatalist();
  loadProducts();
  setMode(S.mode);
}

// ════════════════════════════════════════════
//  INIT
// ════════════════════════════════════════════
(async function init() {
  migrateLegacyCache();
  if (!S.token) { showScreen('screen-setup'); return; }

  // Show the app right away from cache; refresh projects in the background.
  if (S.projects.length) enterMain();
  let r;
  try { r = await todoistFetch('projects'); }
  catch { r = { ok: false, status: 0 }; }

  if (r.ok && r.data.length) {
    setProjects(r.data);
    if (!S.projects.length || !$('screen-main').classList.contains('active')) enterMain();
  } else if (r.status === 401) {
    store.del(LS.token);
    S.token = null;
    showScreen('screen-setup');
    showSetupError('Your Todoist token is no longer valid. Please connect again.');
  } else if (!S.projects.length) {
    showScreen('screen-setup');
    showSetupError('Could not reach Todoist. Check your connection and try again.');
  }
})();

window.addEventListener('online', flushPending);
