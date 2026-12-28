// Pure voorraadlogica, los van opslag en netwerk zodat het makkelijk te testen is.

export const DEFAULT_MIN = 1;

// Een product staat "laag" als de voorraad onder het minimum zakt.
// min = 0 betekent: nooit automatisch op de lijst zetten.
export function isLow(item) {
  return item.min > 0 && item.qty < item.min;
}

function toInt(v, fallback) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function newItem(barcode, name, now) {
  return {
    barcode,
    name: name || `Onbekend product (${barcode})`,
    unknown: !name,
    qty: 0,
    min: DEFAULT_MIN,
    taskId: null,
    updated: now,
  };
}

// Past één wijziging toe op de items-map (barcode -> item).
// Geeft { item, delta, error } terug; muteert `items`.
export function applyChange(items, change, now = new Date().toISOString()) {
  const barcode = String(change.barcode || '').trim();
  const action = change.action;
  if (!barcode) return { error: 'barcode ontbreekt' };
  if (!['in', 'out', 'set', 'update', 'delete'].includes(action)) {
    return { error: `onbekende actie: ${action}` };
  }

  let item = items[barcode];

  if (action === 'delete') {
    if (!item) return { error: 'product niet gevonden' };
    delete items[barcode];
    return { item, delta: 0, deleted: true };
  }

  const created = !item;
  if (!item) item = items[barcode] = newItem(barcode, change.name, now);

  const before = item.qty;
  const amount = Math.max(1, toInt(change.amount, 1));

  if (action === 'in') item.qty += amount;
  if (action === 'out') item.qty = Math.max(0, item.qty - amount);
  if (action === 'set') item.qty = Math.max(0, toInt(change.qty, item.qty));

  if (action === 'update' || action === 'set') {
    if (typeof change.name === 'string' && change.name.trim()) {
      item.name = change.name.trim();
      item.unknown = false;
    }
    if (change.min !== undefined) item.min = Math.max(0, toInt(change.min, item.min));
    if (change.qty !== undefined && action === 'update') {
      item.qty = Math.max(0, toInt(change.qty, item.qty));
    }
  }

  item.updated = now;
  return { item, delta: item.qty - before, created };
}

// Wat moet er in Todoist gebeuren na een wijziging?
//  'add'   -> taak aanmaken (of controleren of de bestaande taak nog open is)
//  'close' -> voorraad is weer op peil: taak afvinken
//  null    -> niets
export function todoistDecision(item) {
  if (isLow(item)) return 'add';
  if (item.taskId) return 'close';
  return null;
}
