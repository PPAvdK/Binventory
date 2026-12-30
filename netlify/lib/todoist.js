// Todoist helpers shared by the todoist proxy and the stock functions.

const API = () => process.env.TODOIST_API_URL || 'https://api.todoist.com/api/v1';

class TodoistError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function todoist(token, method, path, body) {
  const r = await fetch(API() + path, {
    method,
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000)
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

module.exports = { todoist, getAll, parseQuantity, withQuantity };
