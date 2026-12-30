// Pure voorraadlogica, los van opslag en netwerk zodat het makkelijk te testen is.
//
// state = {
//   version, items: { [barcode]: item }, history: [...], seen: [scan-id, ...]
// }
// item  = { barcode, name, unknown, qty, min, taskId, updated,
//           batches: [{ expiry: 'JJJJ-MM-DD', qty, taskId }] }
//
// Niet elk stuk heeft een bekende datum: som(batches.qty) <= qty.

import gs1 from '../../gs1.js';

export const DEFAULT_MIN = 1;
const HISTORY_MAX = 300;
const SEEN_MAX = 500;
const ACTIONS = ['in', 'out', 'set', 'update', 'delete', 'undo', 'addExpiry', 'removeExpiry'];

export const emptyState = () => ({ version: 1, items: {}, history: [], seen: [] });

// min = 0 betekent: nooit automatisch op de lijst zetten.
export const isLow = (item) => item.min > 0 && item.qty < item.min;

const clone = (v) => JSON.parse(JSON.stringify(v));

function toInt(v, fallback) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 9999) : fallback;
}

const cleanName = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 120) : '');
const tracked = (item) => item.batches.reduce((n, b) => n + b.qty, 0);

function addBatch(item, expiry, qty) {
  const b = item.batches.find((x) => x.expiry === expiry);
  if (b) b.qty += qty;
  else item.batches.push({ expiry, qty, taskId: null });
  item.batches.sort((a, c) => a.expiry.localeCompare(c.expiry));
}

// Haalt stuks weg bij een bepaalde datum, of anders bij de oudste datum eerst.
function takeBatches(item, amount, expiry, closed) {
  const order = [...item.batches].sort((a, b) =>
    (b.expiry === expiry) - (a.expiry === expiry) || a.expiry.localeCompare(b.expiry));
  for (const b of order) {
    const n = Math.min(b.qty, amount);
    b.qty -= n;
    amount -= n;
  }
  dropEmpty(item, closed);
}

function dropEmpty(item, closed) {
  for (const b of item.batches) if (b.qty <= 0 && b.taskId) closed.push(b.taskId);
  item.batches = item.batches.filter((b) => b.qty > 0);
}

// Past één wijziging toe en muteert `state`.
// → { item, delta, created, deleted, duplicate, closeTasks } of { error }
// closeTasks: Todoist-taken die niet meer nodig zijn.
export function applyChange(state, change, now = new Date().toISOString()) {
  const { action, id } = change;
  if (!ACTIONS.includes(action)) return { error: `Onbekende actie: ${action}` };

  // Dezelfde scan die na een netwerkfout nog eens binnenkomt telt maar één keer.
  if (id && state.seen.includes(id)) {
    const h = state.history.find((x) => x.id === id);
    return { duplicate: true, item: (h && state.items[h.barcode]) || null, delta: h ? h.delta : 0, closeTasks: [] };
  }

  const closeTasks = [];
  let barcode, item, before, created = false, deleted = false;

  if (action === 'undo') {
    const h = state.history.find((x) => x.id === change.undoId && x.id);
    if (!h || h.undone) return { error: 'Deze scan kan niet meer ongedaan gemaakt worden' };
    barcode = h.barcode;
    if (state.history.find((x) => x.barcode === barcode) !== h) {
      return { error: 'Dit product is daarna alweer gewijzigd' };
    }
    const current = state.items[barcode];
    before = current ? clone(current) : null;
    h.undone = true;
    if (h.before) {
      // Todoist-taken kunnen intussen veranderd zijn: de huidige koppelingen gelden.
      item = state.items[barcode] = clone(h.before);
      item.taskId = current ? current.taskId : null;
      for (const b of item.batches) {
        const same = current && current.batches.find((x) => x.expiry === b.expiry);
        b.taskId = same ? same.taskId : null;
      }
      for (const b of current ? current.batches : []) {
        if (b.taskId && !item.batches.some((x) => x.expiry === b.expiry)) closeTasks.push(b.taskId);
      }
    } else {
      item = current;
      deleted = true;
    }
  } else {
    const parsed = gs1.parse(change.code || change.barcode);
    if (!parsed) return { error: 'Geen geldige productcode' };
    barcode = parsed.barcode;
    const expiry = change.expiry || parsed.expiry || null;
    if (expiry && !gs1.isIsoDate(expiry)) return { error: 'Ongeldige datum' };

    item = state.items[barcode];
    before = item ? clone(item) : null;
    if (!item && ['delete', 'addExpiry', 'removeExpiry'].includes(action)) return { error: 'Product niet gevonden' };
    if (!item) {
      created = true;
      const name = cleanName(change.name);
      item = state.items[barcode] = {
        barcode, name: name || `Onbekend product (${barcode})`, unknown: !name,
        qty: 0, min: DEFAULT_MIN, taskId: null, batches: [], updated: now,
      };
    }

    const amount = Math.max(1, toInt(change.amount, 1));
    if (action === 'in') {
      item.qty += amount;
      if (expiry) addBatch(item, expiry, amount);
    } else if (action === 'out') {
      const n = Math.min(amount, item.qty);
      item.qty -= n;
      takeBatches(item, n, expiry, closeTasks);
    } else if (action === 'delete') {
      deleted = true;
    } else if (action === 'addExpiry') {
      if (!expiry) return { error: 'Datum ontbreekt' };
      if (tracked(item) + amount > item.qty) return { error: 'Alle stuks hebben al een datum' };
      addBatch(item, expiry, amount);
    } else if (action === 'removeExpiry') {
      for (const b of item.batches) if (b.expiry === expiry) b.qty = 0;
      dropEmpty(item, closeTasks);
    }
    if (action === 'set' || action === 'update') item.qty = toInt(change.qty, item.qty);
    if (action !== 'delete') {
      const name = cleanName(change.name);
      if (name && (item.unknown || action === 'update')) { item.name = name; item.unknown = false; delete item.photo; }
      if (change.min !== undefined) item.min = toInt(change.min, item.min);
      if (tracked(item) > item.qty) takeBatches(item, tracked(item) - item.qty, null, closeTasks);
    }
  }

  if (deleted) {
    if (item) {
      if (item.taskId) closeTasks.push(item.taskId);
      for (const b of item.batches) if (b.taskId) closeTasks.push(b.taskId);
    }
    delete state.items[barcode];
  } else {
    item.updated = now;
  }

  const delta = (deleted ? 0 : item.qty) - (before ? before.qty : 0);
  state.history.unshift({
    id: id || null, ts: now, barcode, name: item.name, action, delta,
    qty: deleted ? 0 : item.qty, source: change.source === 'pi' ? 'pi' : 'web', before,
  });
  state.history.length = Math.min(state.history.length, HISTORY_MAX);
  state.history.slice(30).forEach((h) => { delete h.before; });
  if (id) state.seen = [id, ...state.seen].slice(0, SEEN_MAX);

  return { item: item && clone(item), barcode, delta, created, deleted, closeTasks,
    photoDone: Boolean(before && before.photo) && (deleted || !item.photo) };
}

// ── Houdbaarheid ─────────────────────────────────────────────────────────
export const today = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });

export const daysUntil = (expiry, from) => Math.round((Date.parse(expiry) - Date.parse(from)) / 86400000);

export function view(item, now = today()) {
  const next = item.batches[0] ? item.batches[0].expiry : null;
  return { ...item, low: isLow(item), nextExpiry: next, daysLeft: next ? daysUntil(next, now) : null };
}
