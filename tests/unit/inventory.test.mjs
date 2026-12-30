import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import fakes from '../fakes.js';

const MILK = '8710400317593', OTHER = '8718265100306', NEW = '5000112637922';
const link = (expiry) => `https://id.gs1.org/01/0${MILK}?17=${expiry}`;
let td, facts, handler, photo, dailyCheck, openStore, dir;

test.before(async () => {
  td = await fakes.fakeTodoist();
  facts = http.createServer((q, r) => r.end(JSON.stringify(q.url.includes(MILK) ? { status: 1, product: { product_name: 'Melk' } } : { status: 0 })));
  const url = await fakes.listen(facts);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inv-'));
  Object.assign(process.env, {
    INVENTORY_KEY: 'k', INVENTORY_DIR: dir, FACTS_API_URL: url, TODOIST_API_URL: td.url, TODOIST_TOKEN: td.token,
    PRODUCTS_FILE: path.join(dir, 'products.json'),
  });
  ({ default: handler } = await import('../../netlify/functions/inventory.mjs'));
  ({ default: photo } = await import('../../netlify/functions/photo.mjs'));
  ({ dailyCheck } = await import('../../netlify/lib/inventory-service.mjs'));
  ({ openStore } = await import('../../netlify/lib/state-store.mjs'));
});
test.after(() => { td.close(); facts.close(); });
test.beforeEach(() => {
  td.state.tasks = [];
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
  fs.writeFileSync(process.env.PRODUCTS_FILE, JSON.stringify({ products: [{ barcode: OTHER, name: 'Yoghurt' }] }));
});

const call = async (body, key = 'k') => {
  const r = await handler(new Request('http://x/api/inventory', {
    method: body ? 'POST' : 'GET', headers: { 'x-inventory-key': key }, body: body && JSON.stringify(body),
  }));
  return { status: r.status, ...(await r.json()) };
};
const list = () => td.contents('p2');

test('needs the key', async () => {
  assert.equal((await call(null, 'x')).status, 401);
  assert.equal((await call({ code: MILK, action: 'in' }, 'x')).status, 401);
});

test('barcode and QR code are one product; low stock goes on the list and off again', async () => {
  let r = await call({ code: MILK, action: 'in' });
  assert.deepEqual([r.item.name, r.item.qty, r.todoist], ['Melk', 1, null]);
  r = await call({ code: link('271231'), action: 'in' });
  assert.deepEqual([r.item.qty, r.item.nextExpiry], [2, '2027-12-31']);
  await call({ code: MILK, action: 'out' });
  r = await call({ code: MILK, action: 'out' });
  assert.equal(r.todoist, 'added');
  assert.deepEqual(list(), ['Melk']);
  assert.equal((await call({ code: MILK, action: 'out' })).todoist, 'on_list');
  assert.equal((await call({ code: MILK, action: 'in' })).todoist, 'closed');
  assert.deepEqual(list(), []);
});

test('an item already on the list by hand is not added twice', async () => {
  td.state.tasks.push({ id: 'h', content: 'melk ×2', project_id: 'p2' });
  assert.equal((await call({ code: MILK, action: 'out' })).todoist, 'on_list');
  assert.deepEqual(list(), ['melk ×2']);
});

test('the same scan sent twice counts once', async () => {
  await call({ code: MILK, action: 'in', id: 'a' });
  const r = await call({ code: MILK, action: 'in', id: 'a' });
  assert.deepEqual([r.duplicate, r.item.qty], [true, 1]);
});

test('simultaneous scans all count', async () => {
  await Promise.all(Array.from({ length: 10 }, (_, i) => call({ code: MILK, action: 'in', id: `s${i}` })));
  assert.equal((await call()).items[0].qty, 10);
});

test('oldest date is used first, a scanned date takes precedence', async () => {
  for (const d of ['270301', '270101', '270201']) await call({ code: link(d), action: 'in' });
  let r = await call({ code: MILK, action: 'out' });
  assert.deepEqual(r.item.batches.map((b) => b.expiry), ['2027-02-01', '2027-03-01']);
  r = await call({ code: link('270301'), action: 'out' });
  assert.deepEqual(r.item.batches.map((b) => b.expiry), ['2027-02-01']);
});

test('dates by hand: never more dates than pieces', async () => {
  await call({ code: MILK, action: 'in', amount: 2 });
  const add = (expiry) => call({ code: MILK, action: 'addExpiry', expiry });
  await add('2027-01-01');
  assert.equal((await add('onzin')).status, 400);
  await add('2027-01-02');
  assert.equal((await add('2027-01-03')).status, 400);
  let r = await call({ code: MILK, action: 'removeExpiry', expiry: '2027-01-01' });
  assert.deepEqual([r.item.qty, r.item.batches.length], [2, 1]);
  r = await call({ code: MILK, action: 'set', qty: 0 });
  assert.deepEqual(r.item.batches, []);
});

test('undo restores stock, dates and list, and removes a new product', async () => {
  await call({ code: link('271231'), action: 'in', id: '1' });
  await call({ code: MILK, action: 'out', id: '2' });
  assert.deepEqual(list(), ['Melk']);
  let r = await call({ action: 'undo', undoId: '2', id: '3' });
  assert.deepEqual([r.item.qty, r.item.nextExpiry, list()], [1, '2027-12-31', []]);
  assert.equal((await call({ action: 'undo', undoId: '2' })).status, 400);
  await call({ code: OTHER, action: 'out', id: '4' });
  r = await call({ action: 'undo', undoId: '4' });
  assert.equal(r.deleted, true);
  assert.deepEqual(list(), []);
  assert.equal((await call()).items.length, 1);
});

test('unknown product: photo until it gets a name, which is then shared', async () => {
  const send = (body) => photo(new Request(`http://x/api/photo?barcode=${NEW}`, { method: body ? 'POST' : 'GET', headers: { 'x-inventory-key': 'k' }, body }));
  const r = await call({ code: NEW, action: 'in' });
  assert.equal(r.item.unknown, true);
  assert.equal((await send(Buffer.from('geen foto'))).status, 400);
  assert.equal((await send(Buffer.from([0xff, 0xd8, 1, 2]))).status, 200);
  assert.equal((await send()).status, 200);
  assert.ok((await call()).items[0].photo);
  await call({ code: NEW, action: 'update', name: 'Cola' });
  assert.equal((await send()).status, 404);
  assert.ok(!(await call()).items[0].photo);
  assert.match(fs.readFileSync(process.env.PRODUCTS_FILE, 'utf8'), /Cola/);
  assert.equal((await call({ code: OTHER, action: 'in' })).item.name, 'Yoghurt');
});

test('daily check warns once about dates, and the warning goes away when used up', async () => {
  await call({ code: link('271231'), action: 'in' });
  assert.equal((await dailyCheck(openStore(), '2027-12-27')).warned, 0);
  assert.equal((await dailyCheck(openStore(), '2027-12-28')).warned, 1);
  assert.equal((await dailyCheck(openStore(), '2027-12-29')).warned, 0);
  assert.deepEqual(list(), ['⏰ Opmaken: Melk (t/m 31-12-2027)']);
  await call({ code: MILK, action: 'out' });
  assert.deepEqual(list(), ['Melk']);
});

test('invalid input', async () => {
  assert.equal((await call({ code: 'hallo', action: 'in' })).status, 400);
  assert.equal((await call({ code: MILK, action: 'boem' })).status, 400);
  assert.equal((await call({ code: MILK, action: 'delete' })).status, 400);
});
