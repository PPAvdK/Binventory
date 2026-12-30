// Kleine foto's van onbekende producten.
//   GET  /api/photo?barcode=…   → JPEG
//   POST /api/photo?barcode=…   → body = JPEG (max 300 KB)
// Zodra het product een naam krijgt, wordt de foto verwijderd.

import gs1 from '../../gs1.js';
import { openStore } from '../lib/state-store.mjs';
import { json, denied } from '../lib/http.mjs';

const MAX_BYTES = 300 * 1024;

export default async (req) => {
  const no = denied(req);
  if (no) return no;
  const parsed = gs1.parse(new URL(req.url).searchParams.get('barcode'));
  if (!parsed) return json(400, { error: 'Geen geldige productcode' });
  const store = openStore();

  try {
    if (req.method === 'GET') {
      const data = await store.getPhoto(parsed.barcode);
      if (!data) return json(404, { error: 'Geen foto' });
      return new Response(data, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' } });
    }
    if (req.method !== 'POST') return json(405, { error: 'Methode niet toegestaan' });

    const data = Buffer.from(await req.arrayBuffer());
    if (data.length > MAX_BYTES) return json(413, { error: 'Foto is te groot' });
    if (data[0] !== 0xff || data[1] !== 0xd8) return json(400, { error: 'Alleen JPEG' });
    const item = (await store.read()).items[parsed.barcode];
    if (!item) return json(404, { error: 'Product niet gevonden' });
    if (!item.unknown) return json(200, { ok: true, skipped: true });
    await store.setPhoto(parsed.barcode, data);
    await store.update((s) => { if (s.items[parsed.barcode]) s.items[parsed.barcode].photo = Date.now(); });
    return json(200, { ok: true });
  } catch (e) {
    console.error(e);
    return json(502, { error: e.message });
  }
};
