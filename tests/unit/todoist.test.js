const test = require('node:test');
const assert = require('node:assert');
const { handler, parseQuantity } = require('../../netlify/functions/todoist');
const { fakeTodoist } = require('../fakes');

let td;
test.before(async () => {
  td = await fakeTodoist();
  process.env.TODOIST_API_URL = td.url;
});
test.after(async () => {
  delete process.env.TODOIST_API_URL;
  await td.close();
});
test.beforeEach(() => { td.state.tasks = []; });

const call = (httpMethod, action, { body, params, token = td.token } = {}) =>
  handler({
    httpMethod,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    queryStringParameters: { action, ...(params || {}) },
    body: body ? JSON.stringify(body) : null
  }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));

test('parseQuantity', () => {
  assert.deepStrictEqual(parseQuantity('Tomatoes'), { base: 'Tomatoes', qty: 1 });
  assert.deepStrictEqual(parseQuantity('Tomatoes ×3'), { base: 'Tomatoes', qty: 3 });
  assert.deepStrictEqual(parseQuantity('Tomatoes x2'), { base: 'Tomatoes', qty: 2 });
  assert.deepStrictEqual(parseQuantity('Milk 1L'), { base: 'Milk 1L', qty: 1 });
});

test('requires a token', async () => {
  assert.strictEqual((await call('GET', 'projects', { token: '' })).status, 401);
});

test('maps a rejected token to 401', async () => {
  assert.strictEqual((await call('GET', 'projects', { token: 'nope' })).status, 401);
});

test('lists projects', async () => {
  const r = await call('GET', 'projects');
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body, [{ id: 'p1', name: 'Inbox' }, { id: 'p3', name: 'Thuis' }, { id: 'p2', name: 'Binventory' }]);
});

test('rejects unknown actions (not an open proxy)', async () => {
  assert.strictEqual((await call('GET', 'delete-everything')).status, 400);
  assert.strictEqual((await call('POST', 'projects')).status, 400);
});

test('add creates a task, then merges duplicates into a quantity', async () => {
  let r = await call('POST', 'add', { body: { name: 'Tomato tins', projectId: 'p2' } });
  assert.deepStrictEqual([r.status, r.body.quantity, r.body.merged], [200, 1, false]);
  r = await call('POST', 'add', { body: { name: 'tomato TINS', projectId: 'p2' } });
  assert.deepStrictEqual([r.body.quantity, r.body.merged], [2, true]);
  r = await call('POST', 'add', { body: { name: 'Tomato tins', projectId: 'p2' } });
  assert.strictEqual(r.body.quantity, 3);
  assert.deepStrictEqual(td.contents('p2'), ['Tomato tins ×3']);
});

test('add only merges within the same project and finds tasks across pages', async () => {
  for (const name of ['A', 'B', 'C', 'D', 'Milk']) await call('POST', 'add', { body: { name, projectId: 'p2' } });
  await call('POST', 'add', { body: { name: 'Milk', projectId: 'p1' } });
  await call('POST', 'add', { body: { name: 'Milk', projectId: 'p2' } });
  assert.deepStrictEqual(td.contents('p2'), ['A', 'B', 'C', 'D', 'Milk ×2']);
  assert.deepStrictEqual(td.contents('p1'), ['Milk']);
});

test('list returns open tasks of a project', async () => {
  await call('POST', 'add', { body: { name: 'Bananas', projectId: 'p2' } });
  const r = await call('GET', 'list', { params: { projectId: 'p2' } });
  assert.deepStrictEqual(r.body.map(t => t.content), ['Bananas']);
  assert.strictEqual((await call('GET', 'list')).status, 400);
});

test('add validates input', async () => {
  assert.strictEqual((await call('POST', 'add', { body: { name: '', projectId: 'p2' } })).status, 400);
  assert.strictEqual((await call('POST', 'add', { body: { name: 'X' } })).status, 400);
});
