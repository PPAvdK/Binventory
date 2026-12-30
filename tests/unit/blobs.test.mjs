// The Netlify Blobs backend against Netlify's own local Blobs server.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { BlobsServer } from '@netlify/blobs/server';
import { openStore } from '../../netlify/lib/state-store.mjs';

test('stock and photos in Netlify Blobs, with simultaneous writers', async (t) => {
  delete process.env.INVENTORY_DIR;
  const server = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'blobs-')), token: 't' });
  const { port } = await server.start();
  t.after(() => server.stop());
  // The local server checks and writes in two steps. Handle requests one at a
  // time, so conditional writes are atomic, as they are on Netlify.
  let chain = Promise.resolve(), conflicts = 0;
  const proxy = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    chain = chain.then(async () => {
      const { host, connection, 'content-length': _, 'transfer-encoding': __, ...headers } = req.headers;
      const r = await fetch(`http://localhost:${port}${req.url}`, { method: req.method, headers, body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined });
      if (r.status === 412) conflicts++;
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
    });
  }).listen(0);
  t.after(() => proxy.close());
  const url = `http://localhost:${proxy.address().port}`;
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: url, uncachedEdgeURL: url, token: 't', siteID: 's' })).toString('base64');

  const store = openStore();
  assert.deepEqual((await store.read()).items, {});
  await store.update((s) => { s.n = 0; });
  await Promise.all([1, 2, 3].map(() => openStore().update((s) => { s.n++; })));
  assert.equal((await store.read()).n, 3);
  assert.ok(conflicts > 0, 'writers got in each other\'s way and tried again');

  assert.equal(await store.getPhoto('1'), null);
  await store.setPhoto('1', Buffer.from([0xff, 0xd8, 7]));
  assert.deepEqual([...new Uint8Array(await store.getPhoto('1'))], [0xff, 0xd8, 7]);
  await store.deletePhoto('1');
  assert.equal(await store.getPhoto('1'), null);
});
