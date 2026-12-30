// In-memory fakes of the GitHub contents API and the Todoist API, so the real
// function code can be exercised end to end without network access.
const http = require('http');
const crypto = require('crypto');

function listen(server) {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    resolve(`http://127.0.0.1:${server.address().port}`);
  }));
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

// ── GitHub ──────────────────────────────────
async function fakeGitHub({ repo = 'me/binventory', filePath = 'data/products.json', token = 'gh-token', initial } = {}) {
  const state = {
    content: initial === undefined ? null : JSON.stringify(initial, null, 2),
    sha: null,
    commits: [],
    conflictsToInject: 0,
    requests: 0
  };
  const newSha = () => crypto.randomBytes(20).toString('hex');
  if (state.content !== null) state.sha = newSha();

  const route = `/repos/${repo}/contents/${filePath}`;
  const server = http.createServer(async (req, res) => {
    state.requests++;
    const url = new URL(req.url, 'http://x');
    if (req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { message: 'Bad credentials' });
    if (url.pathname !== route) return send(res, 404, { message: 'Not Found' });

    if (req.method === 'GET') {
      if (state.content === null) return send(res, 404, { message: 'Not Found' });
      return send(res, 200, { sha: state.sha, encoding: 'base64', content: Buffer.from(state.content).toString('base64') });
    }
    if (req.method === 'PUT') {
      const body = await readBody(req);
      if (state.conflictsToInject > 0) {
        state.conflictsToInject--;
        // Simulate another device committing in between.
        state.sha = newSha();
        return send(res, 409, { message: 'sha does not match' });
      }
      if ((body.sha || null) !== state.sha) return send(res, 409, { message: 'sha does not match' });
      state.content = Buffer.from(body.content, 'base64').toString('utf8');
      state.sha = newSha();
      state.commits.push({ message: body.message, branch: body.branch });
      return send(res, 200, { content: { sha: state.sha } });
    }
    send(res, 405, { message: 'Method not allowed' });
  });

  const url = await listen(server);
  return {
    url,
    state,
    db: () => (state.content ? JSON.parse(state.content) : null),
    close: () => new Promise(r => server.close(r))
  };
}

// ── Todoist ─────────────────────────────────
async function fakeTodoist({ token = 'todoist-token-123', projects = [{ id: 'p1', name: 'Inbox' }, { id: 'p3', name: 'Thuis' }, { id: 'p2', name: 'Binventory' }] } = {}) {
  const state = { projects, tasks: [], nextId: 1 };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { error: 'Unauthorized' });

    if (req.method === 'GET' && url.pathname === '/projects') {
      return send(res, 200, { results: state.projects, next_cursor: null });
    }
    if (req.method === 'GET' && url.pathname === '/tasks') {
      const pid = url.searchParams.get('project_id');
      // Paginate in pages of 2 to exercise cursor handling.
      const all = state.tasks.filter(t => !pid || t.project_id === pid);
      const start = Number(url.searchParams.get('cursor') || 0);
      const page = all.slice(start, start + 2);
      return send(res, 200, { results: page, next_cursor: start + 2 < all.length ? String(start + 2) : null });
    }
    if (req.method === 'POST' && url.pathname === '/tasks') {
      const body = await readBody(req);
      const task = { id: String(state.nextId++), content: body.content, project_id: String(body.project_id) };
      state.tasks.push(task);
      return send(res, 200, task);
    }
    const c = /^\/tasks\/([^/]+)\/close$/.exec(url.pathname);
    if (req.method === 'POST' && c) {
      const i = state.tasks.findIndex(t => t.id === c[1]);
      if (i < 0) return send(res, 404, { error: 'Not found' });
      state.tasks.splice(i, 1);
      res.writeHead(204); return res.end();
    }
    const m = /^\/tasks\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'POST' && m) {
      const task = state.tasks.find(t => t.id === m[1]);
      if (!task) return send(res, 404, { error: 'Not found' });
      Object.assign(task, await readBody(req));
      return send(res, 200, task);
    }
    send(res, 404, { error: 'Not found' });
  });

  const url = await listen(server);
  return {
    url,
    state,
    token,
    contents: pid => state.tasks.filter(t => !pid || t.project_id === pid).map(t => t.content),
    close: () => new Promise(r => server.close(r))
  };
}

module.exports = { fakeGitHub, fakeTodoist, listen };
