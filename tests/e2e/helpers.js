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

// Open Food Facts mock: { barcode: { product_name, brands } } or 'offline'.
async function mockOpenFoodFacts(page, products = {}) {
  await page.route('https://world.openfoodfacts.org/**', route => {
    if (products === 'offline') return route.abort('internetdisconnected');
    const code = new URL(route.request().url()).pathname.split('/').pop();
    const p = products[code];
    return route.fulfill({
      status: p ? 200 : 404,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(p ? { status: 1, code, product: p } : { status: 0, code, status_verbose: 'product not found' })
    });
  });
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
