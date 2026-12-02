const { expect } = require('@playwright/test');

const CONTROL = 'http://localhost:8898';
const TOKEN = 'todoist-token-123';

async function control(path) {
  const r = await fetch(CONTROL + path);
  return r.json();
}

const reset = () => control('/reset');
const state = () => control('/state');
const taskContents = async () => (await state()).tasks.map(t => t.content);
const dbProduct = async barcode => ((await state()).db.products || []).find(p => p.barcode === barcode);

// Mock of Open Food Facts and its sister databases.
//   products: { barcode: { product_name, brands } } served by Open Food Facts, or 'offline'
//   others:   { 'world.openbeautyfacts.org': { barcode: {...} }, ... } for the other databases
// Returns the list of hosts that were asked, in order.
async function mockOpenFoodFacts(page, products = {}, others = {}) {
  const asked = [];
  await page.route(/^https:\/\/world\.open(food|products|beauty|petfood)facts\.org\//, route => {
    const url = new URL(route.request().url());
    asked.push(url.host);
    if (products === 'offline') return route.abort('internetdisconnected');
    const code = url.pathname.split('/').pop();
    const db = url.host === 'world.openfoodfacts.org' ? products : (others[url.host] || {});
    const p = db[code];
    return route.fulfill({
      status: p ? 200 : 404,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(p ? { status: 1, code, product: p } : { status: 0, code, status_verbose: 'product not found' })
    });
  });
  return asked;
}

// Block third-party font requests so tests don't depend on the network.
async function blockExternal(page) {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
}

async function connect(page, token = TOKEN) {
  await blockExternal(page);
  await page.goto('/');
  await page.fill('#input-token', token);
  await page.click('#btn-connect');
  await expect(page.locator('#screen-main')).toBeVisible();
  await expect(page.locator('#db-status')).toContainText('GitHub');
}

// A USB/Bluetooth scanner is a keyboard that types very fast and hits Enter.
async function hardwareScan(page, code) {
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.type(code, { delay: 5 });
  await page.keyboard.press('Enter');
}

async function typeEntry(page, text) {
  await page.fill('#entry-input', text);
  await page.press('#entry-input', 'Enter');
}

module.exports = { reset, state, taskContents, dbProduct, mockOpenFoodFacts, blockExternal, connect, hardwareScan, typeEntry, TOKEN };
