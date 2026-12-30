#!/usr/bin/env node
// Local stand-in for Netlify: serves the static site and runs the functions
// in netlify/functions under /api/<name>, like the redirect in netlify.toml.
//
//   node dev-server.js            → http://localhost:8888
//
// Without GITHUB_TOKEN/GITHUB_REPO the product database is the local file
// data/products.json (override with PRODUCTS_FILE). Stock lives in .data/ and
// its key is "dev" (override with INVENTORY_DIR and INVENTORY_KEY).

const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = __dirname;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json'
};

// Functions in Netlify's newer format: (Request) → Response.
async function runModern(file, req, res, url) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    const { default: handler } = await import(pathToFileURL(file));
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const r = await handler(new Request(url, { method: req.method, headers: req.headers, body: hasBody ? Buffer.concat(chunks) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
}

function createServer() {
  process.env.INVENTORY_DIR ||= path.join(ROOT, '.data');
  process.env.INVENTORY_KEY ||= 'dev';
  if (!process.env.GITHUB_TOKEN && !process.env.PRODUCTS_FILE) {
    process.env.PRODUCTS_FILE = path.join(ROOT, 'data', 'products.json');
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');

    const fn = /^\/(?:api|\.netlify\/functions)\/([a-z0-9-]+)\/?$/.exec(url.pathname);
    if (fn) {
      const modern = path.join(ROOT, 'netlify', 'functions', `${fn[1]}.mjs`);
      if (fs.existsSync(modern)) return runModern(modern, req, res, url);
      const file = path.join(ROOT, 'netlify', 'functions', `${fn[1]}.js`);
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end('Function not found'); }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const event = {
        httpMethod: req.method,
        path: url.pathname,
        headers: req.headers,
        queryStringParameters: Object.fromEntries(url.searchParams),
        body: chunks.length ? Buffer.concat(chunks).toString('utf8') : null
      };
      try {
        const result = await require(file).handler(event);
        res.writeHead(result.statusCode, result.headers || {});
        return res.end(result.body || '');
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: e.message }));
      }
    }

    let filePath = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
    if (!filePath.startsWith(ROOT) || /[\\/](\.git|\.data|node_modules|netlify|tests)([\\/]|$)/.test(filePath.slice(ROOT.length))) {
      res.writeHead(404); return res.end('Not found');
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
    fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8888;
  createServer().listen(port, () => console.log(`BinScan dev server on http://localhost:${port}`));
}

module.exports = { createServer };
