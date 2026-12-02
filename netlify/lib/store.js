// Product database storage.
//
// The database is a single JSON file (data/products.json) shaped like:
//   { "products": [ { "barcode", "name", "brand", "source", "updatedAt" } ] }
//
// Two backends:
//   - github: reads/commits the file in a GitHub repo through the contents API
//             (used on Netlify; needs GITHUB_TOKEN + GITHUB_REPO)
//   - file:   reads/writes a local file (used by the local dev server and tests)

const fs = require('fs');
const path = require('path');

const MAX_RETRIES = 4;

function emptyDb() {
  return { products: [] };
}

function parseDb(text) {
  if (!text || !text.trim()) return emptyDb();
  const data = JSON.parse(text);
  if (!Array.isArray(data.products)) data.products = [];
  return data;
}

function serializeDb(db) {
  const products = [...db.products].sort((a, b) => a.barcode.localeCompare(b.barcode));
  return JSON.stringify({ ...db, products }, null, 2) + '\n';
}

function upsert(db, product) {
  const i = db.products.findIndex(p => p.barcode === product.barcode);
  if (i >= 0) db.products[i] = { ...db.products[i], ...product };
  else db.products.push(product);
  return db;
}

function remove(db, barcode) {
  const before = db.products.length;
  db.products = db.products.filter(p => p.barcode !== barcode);
  return db.products.length !== before;
}

// ── File backend ────────────────────────────
function fileStore(file) {
  return {
    kind: 'file',
    async read() {
      try { return parseDb(fs.readFileSync(file, 'utf8')); }
      catch (e) { if (e.code === 'ENOENT') return emptyDb(); throw e; }
    },
    async update(mutate) {
      const db = await this.read();
      const result = mutate(db);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, serializeDb(db));
      return result;
    }
  };
}

// ── GitHub backend ──────────────────────────
function githubStore({ token, repo, branch, filePath, apiUrl = 'https://api.github.com' }) {
  const url = `${apiUrl}/repos/${repo}/contents/${filePath}`;
  const headers = {
    'Authorization': `Bearer ${token}`,
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'BinScan',
    'X-GitHub-Api-Version': '2022-11-28'
  };

  async function fetchFile() {
    const r = await fetch(branch ? `${url}?ref=${encodeURIComponent(branch)}` : url, { headers });
    if (r.status === 404) return { db: emptyDb(), sha: undefined };
    if (!r.ok) throw new Error(`GitHub read failed: ${r.status} ${await r.text()}`);
    const body = await r.json();
    const text = Buffer.from(body.content || '', 'base64').toString('utf8');
    return { db: parseDb(text), sha: body.sha };
  }

  return {
    kind: 'github',
    async read() {
      return (await fetchFile()).db;
    },
    // Read-modify-write with optimistic locking on the file's sha; retries
    // when another device committed in between.
    async update(mutate, message) {
      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        const { db, sha } = await fetchFile();
        const result = mutate(db);
        const r = await fetch(url, {
          method: 'PUT',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            // [skip netlify] stops every new product from triggering a redeploy
            message: `${message} [skip netlify]`,
            content: Buffer.from(serializeDb(db)).toString('base64'),
            sha,
            ...(branch ? { branch } : {})
          })
        });
        if (r.ok) return result;
        if (r.status === 409 || r.status === 422) continue;
        throw new Error(`GitHub write failed: ${r.status} ${await r.text()}`);
      }
      throw new Error('GitHub write failed: too many concurrent updates');
    }
  };
}

function storeFromEnv(env = process.env) {
  if (env.GITHUB_TOKEN && env.GITHUB_REPO) {
    return githubStore({
      token: env.GITHUB_TOKEN,
      repo: env.GITHUB_REPO,
      branch: env.GITHUB_BRANCH || undefined,
      filePath: env.GITHUB_FILE || 'data/products.json',
      apiUrl: env.GITHUB_API_URL || undefined
    });
  }
  if (env.PRODUCTS_FILE) return fileStore(env.PRODUCTS_FILE);
  return null;
}

module.exports = { storeFromEnv, fileStore, githubStore, upsert, remove, parseDb, serializeDb };
