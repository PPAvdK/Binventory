// Todoist proxy with a fixed set of actions (not an open proxy).
// The user's Todoist API token travels in the Authorization header.
//
//   GET  /api/todoist?action=projects                 → [{ id, name }]
//   GET  /api/todoist?action=list&projectId=…         → [{ id, content }]
//   POST /api/todoist?action=add  { projectId, name } → { task, quantity, merged }
//
// "add" merges duplicates: adding "Tomatoes" when "Tomatoes" is already on the
// list turns it into "Tomatoes ×2" instead of creating a second task.

const API = () => process.env.TODOIST_API_URL || 'https://api.todoist.com/api/v1';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store'
};

const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });

class TodoistError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function todoist(token, method, path, body) {
  const r = await fetch(API() + path, {
    method,
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  if (!r.ok) throw new TodoistError(r.status, `Todoist ${r.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

// Follows next_cursor pagination; also accepts a plain array response.
async function getAll(token, path) {
  const out = [];
  let cursor = null;
  do {
    const sep = path.includes('?') ? '&' : '?';
    const page = await todoist(token, 'GET', path + (cursor ? `${sep}cursor=${encodeURIComponent(cursor)}` : ''));
    if (Array.isArray(page)) return page;
    out.push(...(page.results || []));
    cursor = page.next_cursor;
  } while (cursor);
  return out;
}

// "Tomatoes ×3" → { base: "Tomatoes", qty: 3 }
function parseQuantity(content) {
  const m = /^(.*\S)\s+[×x](\d+)$/i.exec(content.trim());
  return m ? { base: m[1], qty: Number(m[2]) } : { base: content.trim(), qty: 1 };
}

const withQuantity = (base, qty) => (qty > 1 ? `${base} ×${qty}` : base);

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };

  const auth = Object.entries(event.headers || {}).find(([k]) => k.toLowerCase() === 'authorization');
  const token = auth ? auth[1].replace(/^Bearer\s+/i, '').trim() : '';
  if (!token) return reply(401, { error: 'Missing Todoist token' });

  const params = event.queryStringParameters || {};

  try {
    if (event.httpMethod === 'GET' && params.action === 'projects') {
      const projects = await getAll(token, '/projects');
      return reply(200, projects.map(p => ({ id: String(p.id), name: p.name })));
    }

    if (event.httpMethod === 'GET' && params.action === 'list') {
      if (!params.projectId) return reply(400, { error: 'projectId is required' });
      const tasks = await getAll(token, `/tasks?project_id=${encodeURIComponent(params.projectId)}`);
      return reply(200, tasks.map(t => ({ id: String(t.id), content: t.content })));
    }

    if (event.httpMethod === 'POST' && params.action === 'add') {
      let body;
      try { body = JSON.parse(event.body || '{}'); }
      catch { return reply(400, { error: 'Invalid JSON' }); }
      const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
      const projectId = body.projectId ? String(body.projectId) : '';
      if (!name || !projectId) return reply(400, { error: 'name and projectId are required' });

      const tasks = await getAll(token, `/tasks?project_id=${encodeURIComponent(projectId)}`);
      const wanted = parseQuantity(name).base.toLowerCase();
      const existing = tasks.find(t => parseQuantity(t.content).base.toLowerCase() === wanted);

      if (existing) {
        const { base, qty } = parseQuantity(existing.content);
        const task = await todoist(token, 'POST', `/tasks/${existing.id}`, { content: withQuantity(base, qty + 1) });
        return reply(200, { task, quantity: qty + 1, merged: true });
      }
      const task = await todoist(token, 'POST', '/tasks', { content: name, project_id: projectId });
      return reply(200, { task, quantity: 1, merged: false });
    }

    return reply(400, { error: 'Unknown action' });
  } catch (e) {
    const status = e.status === 401 || e.status === 403 ? 401 : 502;
    return reply(status, { error: e.message });
  }
};

exports.parseQuantity = parseQuantity;
