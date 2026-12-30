const { test, expect } = require('@playwright/test');
const { reset, state, taskContents, dbProduct, mockOpenFoodFacts, blockExternal, connect, hardwareScan, typeEntry } = require('./helpers');

const TOMATO = '8076809513753';
const UNKNOWN = '4006381333931';
const MILK = '8718265100306';   // seeded in the database

test.beforeEach(async () => { await reset(); });

test('setup rejects a bad token and accepts a good one', async ({ page }) => {
  await blockExternal(page);
  await page.goto('/');
  await page.fill('#input-token', 'definitely-wrong-token');
  await page.click('#btn-connect');
  await expect(page.locator('#setup-error')).toContainText('rejected');

  await page.fill('#input-token', 'todoist-token-123');
  await page.click('#btn-connect');
  await expect(page.locator('#screen-main')).toBeVisible();
  // The project named "Binventory" is picked automatically, not the first one.
  await expect(page.locator('#project-label')).toHaveText('List: Binventory');

  // Stays logged in after a reload.
  await page.reload();
  await expect(page.locator('#screen-main')).toBeVisible();
});

test('new product: Open Food Facts suggestion, name it once, remembered everywhere', async ({ page, browser }) => {
  await mockOpenFoodFacts(page, { [TOMATO]: { product_name: 'Pomodori pelati', brands: 'Mutti,Parma' } });
  await connect(page);

  await typeEntry(page, TOMATO);
  const modal = page.locator('#name-modal');
  await expect(modal).toBeVisible();
  await expect(page.locator('#name-tag')).toHaveText('Found on Open Food Facts');
  await expect(page.locator('#name-input')).toHaveValue('Pomodori pelati (Mutti)');

  await page.fill('#name-input', 'Tomato tins');
  await page.click('#name-save');
  await expect(modal).toBeHidden();
  await expect(page.locator('#toast-title')).toHaveText('Tomato tins');

  // Saved to the shared database (GitHub) and put on the Todoist list.
  await expect.poll(() => dbProduct(TOMATO)).toMatchObject({ name: 'Tomato tins', brand: 'Mutti', source: 'manual' });
  expect((await state()).commits[0].message).toBe(`Save product ${TOMATO}: Tomato tins [skip netlify]`);
  expect(await taskContents()).toEqual(['Tomato tins']);

  // Scanning again with a USB scanner: no questions, quantity goes up.
  await hardwareScan(page, TOMATO);
  await expect(page.locator('#toast-title')).toHaveText('Tomato tins ×2');
  await expect(modal).toBeHidden();
  expect(await taskContents()).toEqual(['Tomato tins ×2']);

  // Another device (fresh browser, nothing cached) already knows the name.
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await mockOpenFoodFacts(other, {});
  await connect(other);
  await typeEntry(other, TOMATO);
  await expect(other.locator('#toast-title')).toHaveText('Tomato tins ×3');
  await expect(other.locator('#name-modal')).toBeHidden();
  expect(await taskContents()).toEqual(['Tomato tins ×3']);
  await ctx.close();
});

test('unknown product: cancel adds nothing, naming saves it', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);

  await typeEntry(page, UNKNOWN);
  await expect(page.locator('#name-tag')).toHaveText('Unknown product');
  await expect(page.locator('#name-input')).toHaveValue('');
  await page.click('#name-cancel');
  await expect(page.locator('#name-modal')).toBeHidden();
  expect(await taskContents()).toEqual([]);
  expect(await dbProduct(UNKNOWN)).toBeUndefined();

  await typeEntry(page, UNKNOWN);
  await page.fill('#name-input', 'Pencils');
  await page.press('#name-input', 'Enter');
  await expect.poll(taskContents).toEqual(['Pencils']);
  await expect.poll(() => dbProduct(UNKNOWN)).toMatchObject({ name: 'Pencils' });
});

test('save a name without adding it to the list', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);
  await typeEntry(page, UNKNOWN);
  await page.fill('#name-input', 'Pencils');
  await page.uncheck('#name-add-to-list');
  await expect(page.locator('#name-save')).toHaveText('Save');
  await page.click('#name-save');
  await expect.poll(() => dbProduct(UNKNOWN)).toMatchObject({ name: 'Pencils' });
  expect(await taskContents()).toEqual([]);
});

test('non-food products are found in the sister databases', async ({ page }) => {
  const SHAMPOO = '8710447348773';
  const asked = await mockOpenFoodFacts(page, {}, {
    'world.openbeautyfacts.org': { [SHAMPOO]: { product_name: 'Shampoo Anti-Roos', brands: 'Andrélon' } },
    'world.openproductsfacts.org': {}
  });
  await connect(page);
  await typeEntry(page, SHAMPOO);
  await expect(page.locator('#name-tag')).toHaveText('Found on Open Beauty Facts');
  await expect(page.locator('#name-input')).toHaveValue('Shampoo Anti-Roos (Andrélon)');
  await page.click('#name-save');
  await expect.poll(() => dbProduct(SHAMPOO)).toMatchObject({ name: 'Shampoo Anti-Roos (Andrélon)', source: 'openbeautyfacts' });
  // Open Food Facts is always asked first.
  expect(asked[0]).toBe('world.openfoodfacts.org');
  expect(new Set(asked)).toEqual(new Set(['world.openfoodfacts.org', 'world.openproductsfacts.org', 'world.openbeautyfacts.org', 'world.openpetfoodfacts.org']));

  await page.click('.tab[data-tab="products"]');
  await expect(page.locator('#products')).toContainText('Open Beauty Facts');
});

test('Open Food Facts wins over the sister databases, which are then not asked', async ({ page }) => {
  const asked = await mockOpenFoodFacts(page, { [TOMATO]: { product_name: 'Peeled tomatoes' } }, {
    'world.openproductsfacts.org': { [TOMATO]: { product_name: 'Wrong one' } }
  });
  await connect(page);
  await typeEntry(page, TOMATO);
  await expect(page.locator('#name-input')).toHaveValue('Peeled tomatoes');
  await expect(page.locator('#name-tag')).toHaveText('Found on Open Food Facts');
  expect(asked).toEqual(['world.openfoodfacts.org']);
});

test('the first sister database in order wins when several know the product', async ({ page }) => {
  await mockOpenFoodFacts(page, {}, {
    'world.openproductsfacts.org': { [UNKNOWN]: { product_name: 'Batteries AA' } },
    'world.openpetfoodfacts.org': { [UNKNOWN]: { product_name: 'Cat food' } }
  });
  await connect(page);
  await typeEntry(page, UNKNOWN);
  await expect(page.locator('#name-tag')).toHaveText('Found on Open Products Facts');
  await expect(page.locator('#name-input')).toHaveValue('Batteries AA');
});

test('Open Food Facts unreachable still lets you name the product', async ({ page }) => {
  await mockOpenFoodFacts(page, 'offline');
  await connect(page);
  await typeEntry(page, TOMATO);
  await expect(page.locator('#name-tag')).toHaveText('Unknown product');
  await page.fill('#name-input', 'Tomato tins');
  await page.click('#name-save');
  await expect.poll(taskContents).toEqual(['Tomato tins']);
});

test('auto-accept Open Food Facts names when confirmation is turned off', async ({ page }) => {
  await mockOpenFoodFacts(page, { [TOMATO]: { product_name: 'Peeled tomatoes', brands: 'Mutti' } });
  await connect(page);
  await page.click('#btn-settings');
  await page.uncheck('#opt-confirm');
  await page.click('#btn-settings-close');

  await typeEntry(page, TOMATO);
  await expect.poll(taskContents).toEqual(['Peeled tomatoes (Mutti)']);
  await expect(page.locator('#name-modal')).toBeHidden();
  await expect.poll(() => dbProduct(TOMATO)).toMatchObject({ name: 'Peeled tomatoes (Mutti)', source: 'openfoodfacts' });
});

test('typing a product name or free text adds it to the list', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);
  await typeEntry(page, 'halfvolle MELK');   // matches a known product
  await expect.poll(taskContents).toEqual(['Halfvolle melk']);
  await typeEntry(page, 'Bananas');
  await expect.poll(taskContents).toEqual(['Halfvolle melk', 'Bananas']);
  await typeEntry(page, MILK);                // known barcode
  await expect.poll(taskContents).toEqual(['Halfvolle melk ×2', 'Bananas']);

  // Recent scans show what happened.
  await expect(page.locator('#recents .item')).toHaveCount(3);
  await expect(page.locator('#recents .item').first()).toContainText('on list ×2');
});

test('USB scanner: rapid scans are queued, slow typing is ignored', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);

  // Human typing digits slowly on the page is not a scan.
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.type(MILK, { delay: 120 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  expect(await taskContents()).toEqual([]);

  // Three scans fired back to back all land on the list.
  await hardwareScan(page, MILK);
  await hardwareScan(page, MILK);
  await hardwareScan(page, MILK);
  await expect.poll(taskContents).toEqual(['Halfvolle melk ×3']);
});

test('USB scanner works while the text box has focus', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);
  await page.focus('#entry-input');
  await page.keyboard.type(MILK, { delay: 5 });
  await page.keyboard.press('Enter');
  await expect.poll(taskContents).toEqual(['Halfvolle melk']);
  await expect(page.locator('#entry-input')).toHaveValue('');
});

test('products tab: rename and delete update the shared database', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);
  await page.click('.tab[data-tab="products"]');
  await expect(page.locator('#products .item')).toHaveCount(1);
  await expect(page.locator('#products-count')).toHaveText(' 1');

  await page.click(`[data-edit="${MILK}"]`);
  await expect(page.locator('#name-input')).toHaveValue('Halfvolle melk');
  await expect(page.locator('#name-add-row')).toBeHidden();
  await page.fill('#name-input', 'Milk (semi-skimmed)');
  await page.click('#name-save');
  await expect(page.locator('#products')).toContainText('Milk (semi-skimmed)');
  await expect.poll(() => dbProduct(MILK)).toMatchObject({ name: 'Milk (semi-skimmed)', brand: 'AH' });

  await page.click(`[data-add="${MILK}"]`);
  await expect.poll(taskContents).toEqual(['Milk (semi-skimmed)']);

  await page.fill('#product-search', 'zzz');
  await expect(page.locator('#products')).toContainText('No matches');
  await page.fill('#product-search', '');

  page.once('dialog', d => d.accept());
  await page.click(`[data-del="${MILK}"]`);
  await expect(page.locator('#products')).toContainText('No products yet');
  await expect.poll(() => dbProduct(MILK)).toBeUndefined();
});

test('shopping list tab shows the Todoist list', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);
  await typeEntry(page, 'Bananas');
  await typeEntry(page, 'Bread');
  await expect.poll(taskContents).toEqual(['Bananas', 'Bread']);
  await page.click('.tab[data-tab="list"]');
  await expect(page.locator('#shopping-list .item')).toHaveCount(2);
  await expect(page.locator('#list-title')).toHaveText('Binventory');
});

test('product names are shown as text, never as HTML', async ({ page }) => {
  await mockOpenFoodFacts(page, { [TOMATO]: { product_name: '<img src=x onerror="window.pwned=1">Tomatoes' } });
  await connect(page);
  await typeEntry(page, TOMATO);
  await page.click('#name-save');
  await expect.poll(taskContents).toHaveLength(1);
  await expect(page.locator('#recents .item-name').first()).toContainText('<img');
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
});

test('names saved by the old version are uploaded to the shared database', async ({ page }) => {
  await blockExternal(page);
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('bs_barcode_cache', JSON.stringify({ '4006381333931': { name: 'Stabilo pen', ts: 1 } }));
      sessionStorage.setItem('seeded', '1');
    }
  });
  await connect(page);
  await expect.poll(() => dbProduct(UNKNOWN)).toMatchObject({ name: 'Stabilo pen' });
  expect(await page.evaluate(() => localStorage.getItem('bs_barcode_cache'))).toBeNull();
});

test('works with Todoist down: failed adds can be retried', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);
  await page.route('**/api/todoist?action=add', route => route.fulfill({ status: 502, body: '{"error":"Todoist 500"}', contentType: 'application/json' }));
  await typeEntry(page, 'Bananas');
  await expect(page.locator('#toast-title')).toHaveText('Could not add to list');
  await expect(page.locator('#recents .item.err')).toHaveCount(1);

  await page.unroute('**/api/todoist?action=add');
  await page.click('[data-retry="0"]');
  await expect.poll(taskContents).toEqual(['Bananas']);
  await expect(page.locator('#recents .item.err')).toHaveCount(0);
});

test('offline database: names are queued and synced later', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);
  await page.route('**/api/products*', route => route.abort('internetdisconnected'));
  await typeEntry(page, UNKNOWN);
  await page.fill('#name-input', 'Pencils');
  await page.click('#name-save');
  await expect.poll(taskContents).toEqual(['Pencils']);
  expect(await dbProduct(UNKNOWN)).toBeUndefined();

  await page.unroute('**/api/products*');
  await page.reload();
  await expect.poll(() => dbProduct(UNKNOWN)).toMatchObject({ name: 'Pencils' });
});
