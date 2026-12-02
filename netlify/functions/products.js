// Shared barcode → product name database.
//
//   GET    /api/products                 → { storage, products: { [barcode]: product } }
//   POST   /api/products  {barcode,name,brand?,source?}  → { product }
//   DELETE /api/products?barcode=…       → { deleted: true }
//
// Writes require the `x-binventory-key` header when WRITE_KEY is set.

const { storeFromEnv, upsert, remove } = require('../lib/store');

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Binventory-Key',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store'
};

const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });

const BARCODE_RE = /^[0-9]{6,14}$/;
const SOURCES = ['manual', 'openfoodfacts', 'openproductsfacts', 'openbeautyfacts', 'openpetfoodfacts'];

function clean(value, max) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function header(event, name) {
  const h = event.headers || {};
  const key = Object.keys(h).find(k => k.toLowerCase() === name);
  return key ? h[key] : undefined;
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };

  const store = storeFromEnv();
  if (!store) {
    return reply(503, { error: 'Product database not configured (set GITHUB_TOKEN and GITHUB_REPO).' });
  }

  try {
    if (event.httpMethod === 'GET') {
      const db = await store.read();
      const products = {};
      for (const p of db.products) products[p.barcode] = p;
      return reply(200, { storage: store.kind, products });
    }

    if (event.httpMethod !== 'POST' && event.httpMethod !== 'DELETE') {
      return reply(405, { error: 'Method not allowed' });
    }

    const writeKey = process.env.WRITE_KEY;
    if (writeKey && header(event, 'x-binventory-key') !== writeKey) {
      return reply(401, { error: 'Invalid or missing write key' });
    }

    if (event.httpMethod === 'DELETE') {
      const barcode = (event.queryStringParameters || {}).barcode || '';
      if (!BARCODE_RE.test(barcode)) return reply(400, { error: 'Invalid barcode' });
      const deleted = await store.update(db => remove(db, barcode), `Remove product ${barcode}`);
      return deleted ? reply(200, { deleted: true }) : reply(404, { error: 'Not found' });
    }

    let body;
    try { body = JSON.parse(event.body || '{}'); }
    catch { return reply(400, { error: 'Invalid JSON' }); }

    const barcode = clean(body.barcode, 14);
    const name = clean(body.name, 120);
    if (!BARCODE_RE.test(barcode)) return reply(400, { error: 'Invalid barcode' });
    if (!name) return reply(400, { error: 'Name is required' });

    const product = {
      barcode,
      name,
      brand: clean(body.brand, 60) || undefined,
      source: SOURCES.includes(body.source) ? body.source : 'manual',
      updatedAt: new Date().toISOString()
    };
    await store.update(db => upsert(db, product), `Save product ${barcode}: ${name}`);
    return reply(200, { product });
  } catch (e) {
    console.error(e);
    return reply(502, { error: e.message });
  }
};
