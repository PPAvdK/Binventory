const test = require('node:test');
const assert = require('node:assert');
const { handler } = require('../../netlify/functions/products');
const { fakeGitHub } = require('../fakes');

const ENV_KEYS = ['GITHUB_TOKEN', 'GITHUB_REPO', 'GITHUB_API_URL', 'GITHUB_BRANCH', 'PRODUCTS_FILE', 'WRITE_KEY'];

async function withEnv(env, fn) {
  const saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
  ENV_KEYS.forEach(k => delete process.env[k]);
  Object.assign(process.env, env);
  try { return await fn(); }
  finally {
    ENV_KEYS.forEach(k => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])));
  }
}

const call = (httpMethod, { body, query, headers } = {}) =>
  handler({ httpMethod, headers: headers || {}, queryStringParameters: query || {}, body: body ? JSON.stringify(body) : null })
    .then(r => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }));

async function withGitHub(initial, extraEnv, fn) {
  const gh = await fakeGitHub({ initial });
  try {
    await withEnv({ GITHUB_TOKEN: 'gh-token', GITHUB_REPO: 'me/binventory', GITHUB_API_URL: gh.url, ...extraEnv }, () => fn(gh));
  } finally { await gh.close(); }
}

test('returns 503 when no database is configured', async () => {
  await withEnv({}, async () => {
    const r = await call('GET');
    assert.strictEqual(r.status, 503);
  });
});

test('GET returns products keyed by barcode', async () => {
  await withGitHub({ products: [{ barcode: '8718265100306', name: 'Halfvolle melk' }] }, {}, async () => {
    const r = await call('GET');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.storage, 'github');
    assert.strictEqual(r.body.products['8718265100306'].name, 'Halfvolle melk');
  });
});

test('POST validates input', async () => {
  await withGitHub({ products: [] }, {}, async () => {
    assert.strictEqual((await call('POST', { body: { barcode: 'abc', name: 'x' } })).status, 400);
    assert.strictEqual((await call('POST', { body: { barcode: '12345678', name: '   ' } })).status, 400);
    assert.strictEqual((await handler({ httpMethod: 'POST', headers: {}, body: '{nope' })).statusCode, 400);
  });
});

test('POST saves, normalizes and updates products', async () => {
  await withGitHub({ products: [] }, {}, async gh => {
    let r = await call('POST', { body: { barcode: '8076809513753', name: '  Tomato   tins ', source: 'evil' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.product.name, 'Tomato tins');
    assert.strictEqual(r.body.product.source, 'manual');
    r = await call('POST', { body: { barcode: '8076809513753', name: 'Peeled tomatoes', brand: 'Mutti', source: 'openfoodfacts' } });
    assert.strictEqual(r.status, 200);
    const db = gh.db();
    assert.strictEqual(db.products.length, 1);
    assert.strictEqual(db.products[0].name, 'Peeled tomatoes');
    assert.strictEqual(db.products[0].brand, 'Mutti');
    assert.strictEqual(gh.state.commits.length, 2);
    assert.match(gh.state.commits[0].message, /Save product 8076809513753: Tomato tins \[skip netlify\]/);
  });
});

test('POST keeps known lookup sources and rejects others', async () => {
  await withGitHub({ products: [] }, {}, async () => {
    for (const source of ['openfoodfacts', 'openproductsfacts', 'openbeautyfacts', 'openpetfoodfacts']) {
      const r = await call('POST', { body: { barcode: '12345678', name: 'X', source } });
      assert.strictEqual(r.body.product.source, source);
    }
    const r = await call('POST', { body: { barcode: '12345678', name: 'X', source: 'somewhere' } });
    assert.strictEqual(r.body.product.source, 'manual');
  });
});

test('DELETE removes a product', async () => {
  await withGitHub({ products: [{ barcode: '12345678', name: 'X' }] }, {}, async gh => {
    assert.strictEqual((await call('DELETE', { query: { barcode: '12345678' } })).status, 200);
    assert.strictEqual(gh.db().products.length, 0);
    assert.strictEqual((await call('DELETE', { query: { barcode: '12345678' } })).status, 404);
  });
});

test('WRITE_KEY protects writes but not reads', async () => {
  await withGitHub({ products: [] }, { WRITE_KEY: 's3cret' }, async gh => {
    assert.strictEqual((await call('GET')).status, 200);
    assert.strictEqual((await call('POST', { body: { barcode: '12345678', name: 'X' } })).status, 401);
    assert.strictEqual((await call('POST', { body: { barcode: '12345678', name: 'X' }, headers: { 'X-Binventory-Key': 'wrong' } })).status, 401);
    assert.strictEqual((await call('POST', { body: { barcode: '12345678', name: 'X' }, headers: { 'x-binventory-key': 's3cret' } })).status, 200);
    assert.strictEqual(gh.db().products.length, 1);
  });
});

test('GitHub failures become 502', async () => {
  await withGitHub({ products: [] }, { GITHUB_TOKEN: 'wrong' }, async () => {
    assert.strictEqual((await call('GET')).status, 502);
  });
});
