// E2E stack: the real dev server + real functions, pointed at fake GitHub and
// fake Todoist APIs. A small control API lets tests inspect and reset state.
//
//   app:      http://localhost:8899
//   control:  http://localhost:8898/state | /reset
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fakeGitHub, fakeTodoist } = require('../fakes');

const APP_PORT = Number(process.env.E2E_APP_PORT || 8899);
const CONTROL_PORT = Number(process.env.E2E_CONTROL_PORT || 8898);

const SEED = {
  products: [
    { barcode: '8718265100306', name: 'Halfvolle melk', brand: 'AH', source: 'manual' }
  ]
};

const INVENTORY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'binscan-e2e-'));

(async () => {
  const gh = await fakeGitHub({ initial: SEED });
  const td = await fakeTodoist();

  Object.assign(process.env, {
    GITHUB_TOKEN: 'gh-token',
    GITHUB_REPO: 'me/binventory',
    GITHUB_API_URL: gh.url,
    TODOIST_API_URL: td.url,
    TODOIST_TOKEN: td.token,
    INVENTORY_KEY: 'e2e-key',
    INVENTORY_DIR,
    FACTS_API_URL: gh.url          // knows no products
  });
  delete process.env.PRODUCTS_FILE;

  const { createServer } = require('../../dev-server');
  createServer().listen(APP_PORT, () => console.log(`e2e app on http://localhost:${APP_PORT}`));

  http.createServer((req, res) => {
    if (req.url === '/reset') {
      gh.state.content = JSON.stringify(SEED, null, 2);
      gh.state.commits = [];
      gh.state.conflictsToInject = 0;
      td.state.tasks = [];
      for (const f of fs.readdirSync(INVENTORY_DIR)) fs.rmSync(path.join(INVENTORY_DIR, f));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ db: gh.db(), commits: gh.state.commits, tasks: td.state.tasks, todoistToken: td.token }));
  }).listen(CONTROL_PORT);
})();
