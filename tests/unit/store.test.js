const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileStore, githubStore, upsert, remove, serializeDb } = require('../../netlify/lib/store');
const { fakeGitHub } = require('../fakes');

test('upsert adds and replaces by barcode, remove deletes', () => {
  const db = { products: [] };
  upsert(db, { barcode: '1234567890123', name: 'A' });
  upsert(db, { barcode: '1234567890123', name: 'B' });
  upsert(db, { barcode: '0000000000017', name: 'C' });
  assert.deepStrictEqual(db.products.map(p => p.name), ['B', 'C']);
  assert.strictEqual(remove(db, '1234567890123'), true);
  assert.strictEqual(remove(db, '1234567890123'), false);
  assert.strictEqual(db.products.length, 1);
});

test('serializeDb sorts by barcode for stable diffs', () => {
  const text = serializeDb({ products: [{ barcode: '9' + '0'.repeat(12), name: 'z' }, { barcode: '1' + '0'.repeat(12), name: 'a' }] });
  assert.ok(text.indexOf('"a"') < text.indexOf('"z"'));
  assert.ok(text.endsWith('\n'));
});

test('fileStore reads missing file as empty and persists updates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binscan-'));
  const s = fileStore(path.join(dir, 'sub', 'products.json'));
  assert.deepStrictEqual(await s.read(), { products: [] });
  await s.update(db => upsert(db, { barcode: '12345678', name: 'Milk' }));
  assert.strictEqual((await s.read()).products[0].name, 'Milk');
});

test('githubStore creates the file when it does not exist', async () => {
  const gh = await fakeGitHub();
  try {
    const s = githubStore({ token: 'gh-token', repo: 'me/binventory', filePath: 'data/products.json', apiUrl: gh.url });
    assert.deepStrictEqual(await s.read(), { products: [] });
    await s.update(db => upsert(db, { barcode: '12345678', name: 'Milk' }), 'Save product');
    assert.strictEqual(gh.db().products[0].name, 'Milk');
    assert.match(gh.state.commits[0].message, /\[skip netlify\]$/);
  } finally { await gh.close(); }
});

test('githubStore retries when another device committed in between', async () => {
  const gh = await fakeGitHub({ initial: { products: [{ barcode: '11111111', name: 'Old' }] } });
  try {
    const s = githubStore({ token: 'gh-token', repo: 'me/binventory', filePath: 'data/products.json', apiUrl: gh.url, branch: 'main' });
    gh.state.conflictsToInject = 2;
    await s.update(db => upsert(db, { barcode: '22222222', name: 'New' }), 'Save');
    assert.deepStrictEqual(gh.db().products.map(p => p.name), ['Old', 'New']);
    assert.strictEqual(gh.state.commits.length, 1);
    assert.strictEqual(gh.state.commits[0].branch, 'main');
  } finally { await gh.close(); }
});

test('githubStore gives up after repeated conflicts', async () => {
  const gh = await fakeGitHub({ initial: { products: [] } });
  try {
    const s = githubStore({ token: 'gh-token', repo: 'me/binventory', filePath: 'data/products.json', apiUrl: gh.url });
    gh.state.conflictsToInject = 10;
    await assert.rejects(s.update(db => upsert(db, { barcode: '22222222', name: 'X' }), 'Save'), /too many/);
  } finally { await gh.close(); }
});

test('githubStore surfaces auth errors', async () => {
  const gh = await fakeGitHub({ initial: { products: [] } });
  try {
    const s = githubStore({ token: 'wrong', repo: 'me/binventory', filePath: 'data/products.json', apiUrl: gh.url });
    await assert.rejects(s.read(), /401/);
  } finally { await gh.close(); }
});
