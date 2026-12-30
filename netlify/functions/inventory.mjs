// BinScan voorraad-API
//
//   GET  /api/inventory  → { items, history, todoist, warnDays }
//   POST /api/inventory  → body { code, action, ... }
//     action: in | out        (amount?, expiry?)
//             set | update    (qty?, min?, name?)
//             addExpiry | removeExpiry (expiry)
//             undo            (undoId)
//             delete
//     code:   streepjescode, GS1 Digital Link (QR) of GS1 DataMatrix, ongewijzigd
//             zoals de scanner hem leest. De server haalt productnummer en
//             houdbaarheidsdatum eruit.
//     id:     uniek per scan; dezelfde id telt nooit dubbel.
//
// Beveiliging: header "x-inventory-key" = omgevingsvariabele INVENTORY_KEY.

import { openStore } from '../lib/state-store.mjs';
import { view } from '../lib/inventory-core.mjs';
import { processChange, todoistEnabled } from '../lib/inventory-service.mjs';
import { json, denied } from '../lib/http.mjs';

export default async (req) => {
  const no = denied(req);
  if (no) return no;
  const store = openStore();

  try {
    if (req.method === 'GET') {
      const { items, history } = await store.read();
      return json(200, {
        items: Object.values(items).map((i) => view(i)).sort((a, b) => a.name.localeCompare(b.name, 'nl')),
        history: history.slice(0, 50).map(({ before, ...h }) => h),
        todoist: todoistEnabled(),
        warnDays: Number(process.env.EXPIRY_DAYS || 3),
      });
    }
    if (req.method !== 'POST') return json(405, { error: 'Methode niet toegestaan' });

    let change;
    try { change = await req.json(); } catch { return json(400, { error: 'Ongeldige JSON' }); }
    if (!change || typeof change !== 'object') return json(400, { error: 'Ongeldige JSON' });

    const r = await processChange(store, change);
    if (r.error) return json(400, { error: r.error });
    return json(200, {
      ok: true,
      created: Boolean(r.created),
      deleted: Boolean(r.deleted),
      duplicate: Boolean(r.duplicate),
      delta: r.delta,
      item: r.item ? view(r.item) : null,
      todoist: r.todoist || null,
    });
  } catch (e) {
    console.error(e);
    return json(502, { error: e.message });
  }
};
