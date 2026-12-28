// BinScan voorraad-API
//
//   GET    /api/inventory              -> { items: [...], history: [...] }
//   POST   /api/inventory              -> body { barcode, action, amount?, qty?, min?, name? }
//          action: in | out | set | update | delete
//
// Beveiliging: header "x-inventory-key" moet gelijk zijn aan de Netlify
// omgevingsvariabele INVENTORY_KEY.
//
// Todoist: als TODOIST_TOKEN en TODOIST_PROJECT_ID zijn ingesteld, wordt een
// product automatisch op de lijst gezet zodra de voorraad onder het minimum
// komt, en weer afgevinkt zodra je het hebt aangevuld.

import { getStore } from '@netlify/blobs';
import { applyChange, todoistDecision, isLow } from '../lib/inventory-core.mjs';

const HISTORY_MAX = 300;
const TODOIST_API = 'https://api.todoist.com/api/v1';

const env = (k) => (globalThis.Netlify?.env?.get(k)) ?? process.env[k];

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, x-inventory-key',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    },
  });
}

function timeout(ms) {
  return AbortSignal.timeout(ms);
}

// ── Productnaam opzoeken: Open Food Facts → data/products.json ──────────
async function lookupName(barcode, origin) {
  try {
    const r = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}?fields=product_name_nl,product_name,brands,quantity`,
      { headers: { 'User-Agent': 'BinScan/1.0 (boodschappenscanner)' }, signal: timeout(4000) }
    );
    if (r.ok) {
      const d = await r.json();
      const p = d.status === 1 ? d.product : null;
      const name = (p?.product_name_nl || p?.product_name || '').trim();
      if (name) {
        const brand = (p.brands || '').split(',')[0].trim();
        const qty = (p.quantity || '').trim();
        let full = name;
        if (brand && !name.toLowerCase().includes(brand.toLowerCase())) full += ` (${brand})`;
        if (qty) full += ` ${qty}`;
        return full;
      }
    }
  } catch (e) {
    console.warn('Open Food Facts:', e.message);
  }

  try {
    const r = await fetch(`${origin}/data/products.json`, { signal: timeout(3000) });
    if (r.ok) {
      const d = await r.json();
      const p = (d.products || []).find((x) => x.barcode === barcode);
      if (p) return p.name + (p.brand ? ` (${p.brand})` : '');
    }
  } catch (e) {
    console.warn('products.json:', e.message);
  }
  return null;
}

// ── Todoist ────────────────────────────────────────────────────────────
async function todoist(path, method = 'GET', body) {
  const token = env('TODOIST_TOKEN');
  const r = await fetch(TODOIST_API + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: timeout(5000),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* leeg */ }
  return { ok: r.ok, status: r.status, data };
}

// Geeft terug wat er gebeurd is: 'added' | 'on_list' | 'closed' | 'disabled' | 'error' | null
async function syncTodoist(item) {
  const decision = todoistDecision(item);
  if (!decision) return null;
  if (!env('TODOIST_TOKEN') || !env('TODOIST_PROJECT_ID')) return 'disabled';

  try {
    if (decision === 'add') {
      if (item.taskId) {
        // Staat er al een taak? Controleer of die nog open is (niet afgevinkt/verwijderd).
        const t = await todoist(`/tasks/${item.taskId}`);
        const open = t.ok && t.data && !t.data.checked && !t.data.is_deleted && !t.data.completed_at;
        if (open) return 'on_list';
      }
      const r = await todoist('/tasks', 'POST', {
        content: item.name,
        project_id: env('TODOIST_PROJECT_ID'),
      });
      if (!r.ok) throw new Error(`Todoist ${r.status}`);
      item.taskId = r.data?.id ?? null;
      return 'added';
    }

    if (decision === 'close') {
      const r = await todoist(`/tasks/${item.taskId}/close`, 'POST');
      // 404 = taak bestaat niet meer (al afgevinkt/verwijderd): ook goed.
      if (!r.ok && r.status !== 404) throw new Error(`Todoist ${r.status}`);
      item.taskId = null;
      return 'closed';
    }
  } catch (e) {
    console.warn('Todoist sync:', e.message);
    return 'error';
  }
  return null;
}

// ── Handler ───────────────────────────────────────────────────────────
export default async (req) => {
  if (req.method === 'OPTIONS') return json(200, {});

  const expected = env('INVENTORY_KEY');
  if (!expected) return json(500, { error: 'INVENTORY_KEY is niet ingesteld in Netlify' });
  const url = new URL(req.url);
  const key = req.headers.get('x-inventory-key') || url.searchParams.get('key');
  if (key !== expected) return json(401, { error: 'Ongeldige sleutel' });

  const store = getStore({ name: 'binventory', consistency: 'strong' });

  if (req.method === 'GET') {
    const items = (await store.get('items', { type: 'json' })) || {};
    const history = (await store.get('history', { type: 'json' })) || [];
    const list = Object.values(items).sort((a, b) => a.name.localeCompare(b.name, 'nl'));
    return json(200, {
      items: list.map((i) => ({ ...i, low: isLow(i) })),
      history: history.slice(0, 100),
      todoist: Boolean(env('TODOIST_TOKEN') && env('TODOIST_PROJECT_ID')),
    });
  }

  if (req.method !== 'POST') return json(405, { error: 'Methode niet toegestaan' });

  let change;
  try {
    change = await req.json();
  } catch {
    return json(400, { error: 'Ongeldige JSON' });
  }

  const items = (await store.get('items', { type: 'json' })) || {};
  const barcode = String(change.barcode || '').trim();

  // Nieuw product en geen naam meegegeven? Dan zelf opzoeken.
  if (barcode && !items[barcode] && !change.name && change.action !== 'delete') {
    change.name = await lookupName(barcode, url.origin);
  }

  const result = applyChange(items, change);
  if (result.error) return json(400, { error: result.error });

  const { item } = result;
  let todoistResult = null;

  if (result.deleted) {
    if (item.taskId && env('TODOIST_TOKEN')) {
      await todoist(`/tasks/${item.taskId}`, 'DELETE').catch(() => {});
    }
  } else {
    todoistResult = await syncTodoist(item);
  }

  await store.setJSON('items', items);

  const history = (await store.get('history', { type: 'json' })) || [];
  history.unshift({
    ts: new Date().toISOString(),
    barcode: item.barcode,
    name: item.name,
    action: change.action,
    delta: result.delta,
    qty: result.deleted ? 0 : item.qty,
    todoist: todoistResult,
    source: change.source || null,
  });
  await store.setJSON('history', history.slice(0, HISTORY_MAX));

  return json(200, {
    ok: true,
    created: Boolean(result.created),
    deleted: Boolean(result.deleted),
    delta: result.delta,
    prevQty: result.deleted ? item.qty : item.qty - result.delta,
    item: { ...item, low: isLow(item) },
    todoist: todoistResult,
  });
};
