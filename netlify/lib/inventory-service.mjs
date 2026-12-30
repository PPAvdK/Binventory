// Verbindt de voorraadlogica met opslag, productnamen en Todoist.

import todoistLib from './todoist.js';
import productStore from './store.js';
import gs1 from '../../gs1.js';
import { applyChange, isLow, today, daysUntil } from './inventory-core.mjs';

const { todoist, getAll, parseQuantity } = todoistLib;
const FACTS_HOSTS = ['world.openfoodfacts.org', 'world.openproductsfacts.org', 'world.openbeautyfacts.org', 'world.openpetfoodfacts.org'];

const within = (promise, ms) => Promise.race([promise, new Promise((_, no) => { setTimeout(() => no(new Error('duurt te lang')), ms).unref?.(); })]);

// ── Productnaam: eigen database → Open Food Facts en zusterdatabases ─────
async function factsName(host, barcode) {
  try {
    const base = process.env.FACTS_API_URL || `https://${host}`;
    const r = await fetch(`${base}/api/v2/product/${barcode}?fields=product_name_nl,product_name,brands`, {
      headers: { 'User-Agent': 'BinScan/2.0 (boodschappenscanner)' }, signal: AbortSignal.timeout(2500),
    });
    const d = await r.json();
    const p = d.status === 1 && d.product;
    const name = ((p && (p.product_name_nl || p.product_name)) || '').trim();
    if (!name) return null;
    const brand = (p.brands || '').split(',')[0].trim();
    return brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${name} (${brand})` : name;
  } catch { return null; }
}

async function lookupName(barcode) {
  try {
    const db = productStore.storeFromEnv();
    if (db) {
      const { products } = await within(db.read(), 2500);
      const hit = products.find((p) => gs1.normalize(p.barcode) === barcode);
      if (hit) return hit.name;
    }
  } catch (e) { console.warn('Productdatabase:', e.message); }
  const [first, ...rest] = FACTS_HOSTS;
  const name = await factsName(first, barcode);
  if (name) return name;
  return (await Promise.all(rest.map((h) => factsName(h, barcode)))).find(Boolean) || null;
}

// Een zelf ingevulde naam ook in de gedeelde productdatabase zetten.
async function shareName(barcode, name) {
  try {
    const db = productStore.storeFromEnv();
    if (!db) return;
    const product = { barcode, name, source: 'manual', updatedAt: new Date().toISOString() };
    await within(db.update((d) => productStore.upsert(d, product), `Save product ${barcode}: ${name}`), 5000);
  } catch (e) { console.warn('Naam delen mislukt:', e.message); }
}

// ── Todoist ──────────────────────────────────────────────────────────────
const token = () => process.env.TODOIST_TOKEN;
export const todoistEnabled = () => Boolean(token());

let projectCache;
async function projectId() {
  if (process.env.TODOIST_PROJECT_ID) return process.env.TODOIST_PROJECT_ID;
  if (projectCache) return projectCache;
  const projects = await getAll(token(), '/projects');
  const p = projects.find((x) => /binventory/i.test(x.name)) || projects.find((x) => /inventory|shop|boodschap|grocer/i.test(x.name));
  if (!p) throw new Error('Geen boodschappenproject gevonden, stel TODOIST_PROJECT_ID in');
  return (projectCache = String(p.id));
}

async function closeTask(id) {
  try { await todoist(token(), 'POST', `/tasks/${id}/close`); }
  catch (e) { if (e.status !== 404) throw e; } // al weg: ook goed
}

// Brengt de boodschappenlijst in lijn met de voorraad van één product.
async function syncItem(store, barcode) {
  const item = (await store.read()).items[barcode];
  if (!item) return null;
  if (!todoistEnabled()) return isLow(item) ? 'disabled' : null;
  try {
    let taskId = item.taskId, outcome = null;
    if (isLow(item)) {
      const project = await projectId();
      const open = await getAll(token(), `/tasks?project_id=${encodeURIComponent(project)}`);
      const base = parseQuantity(item.name).base;
      const existing = open.find((t) => String(t.id) === taskId)
        || open.find((t) => parseQuantity(t.content).base.toLowerCase() === base.toLowerCase());
      if (existing) {
        taskId = String(existing.id);
        outcome = 'on_list';
        if (item.taskId === taskId && parseQuantity(existing.content).base !== base) {
          await todoist(token(), 'POST', `/tasks/${taskId}`, { content: item.name }); // naam is gewijzigd
        }
      } else {
        taskId = String((await todoist(token(), 'POST', '/tasks', { content: item.name, project_id: project })).id);
        outcome = 'added';
      }
    } else if (taskId) {
      await closeTask(taskId);
      taskId = null;
      outcome = 'closed';
    }
    if (taskId !== item.taskId) {
      await store.update((s) => { if (s.items[barcode]) s.items[barcode].taskId = taskId; });
    }
    return outcome;
  } catch (e) {
    console.warn('Todoist:', e.message);
    return 'error';
  }
}

// ── Eén wijziging verwerken ──────────────────────────────────────────────
export async function processChange(store, change) {
  const parsed = change.action === 'undo' ? null : gs1.parse(change.code || change.barcode);
  const ownName = typeof change.name === 'string' && change.name.trim() !== '';
  if (parsed && !ownName && ['in', 'out', 'set', 'update'].includes(change.action)) {
    const known = (await store.read()).items[parsed.barcode];
    if (!known || known.unknown) change = { ...change, name: (await lookupName(parsed.barcode)) || undefined };
  }

  const result = await store.update((s) => applyChange(s, change));
  if (result.error || result.duplicate) return result;

  const { barcode, item, deleted } = result;
  if (todoistEnabled()) {
    await Promise.all(result.closeTasks.map((id) => closeTask(id).catch((e) => console.warn('Todoist:', e.message))));
  }
  if (result.photoDone) await store.deletePhoto(barcode).catch(() => {});
  if (ownName && !deleted) await shareName(barcode, item.name);
  result.todoist = deleted ? null : await syncItem(store, barcode);
  if (!deleted) result.item = (await store.read()).items[barcode] || item;
  return result;
}

// ── Dagelijkse controle ──────────────────────────────────────────────────
// Zet producten die bijna over de datum zijn één keer als taak in Todoist, en
// probeert lijst-acties die eerder mislukten opnieuw.
export async function dailyCheck(store, now = today()) {
  const { items } = await store.read();
  if (!todoistEnabled()) return { warned: 0 };
  const warnDays = Number(process.env.EXPIRY_DAYS || 3);
  let warned = 0;
  for (const item of Object.values(items)) {
    if (isLow(item) !== Boolean(item.taskId)) await syncItem(store, item.barcode);
    for (const b of item.batches) {
      if (b.taskId || daysUntil(b.expiry, now) > warnDays) continue;
      const [y, m, d] = b.expiry.split('-');
      const project = process.env.TODOIST_EXPIRY_PROJECT_ID || await projectId();
      const task = await todoist(token(), 'POST', '/tasks', {
        content: `⏰ Opmaken: ${item.name} (t/m ${d}-${m}-${y})`, project_id: project,
      });
      warned++;
      await store.update((s) => {
        const batch = s.items[item.barcode]?.batches.find((x) => x.expiry === b.expiry);
        if (batch) batch.taskId = String(task.id);
      });
    }
  }
  return { warned };
}
