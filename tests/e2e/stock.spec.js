// Stock: the phone app, the stock page and QR codes with a use-by date.
const { test, expect } = require('@playwright/test');
const QRCode = require('qrcode');
const { reset, taskContents, mockOpenFoodFacts, connect } = require('./helpers');

const MILK = '8710400317593', NEW = '5000112637922';
const LINK = `https://id.gs1.org/01/0${MILK}/10/LOT1?17=991231`;
const headers = { 'x-inventory-key': 'e2e-key' };
const change = (request, data) => request.post('/api/inventory', { headers, data });
const items = async request => (await (await request.get('/api/inventory', { headers })).json()).items;

test.beforeEach(async () => { await reset(); });

const useKey = page => page.addInitScript(() => localStorage.setItem('bs_inv_key', 'e2e-key'));

test('a photo of a QR code restocks the same product as its barcode, with the date', async ({ page, request }) => {
  await useKey(page);
  await mockOpenFoodFacts(page);
  await change(request, { code: MILK, action: 'in', name: 'Melk' });
  await connect(page);
  await page.click('[data-mode="in"]');
  await page.setInputFiles('#photo-input', { name: 'qr.png', mimeType: 'image/png', buffer: await QRCode.toBuffer(LINK, { width: 700, margin: 12 }) });
  await expect(page.locator('#toast-title')).toHaveText('+1 Melk', { timeout: 15000 });
  expect(await items(request)).toMatchObject([{ barcode: MILK, qty: 2, nextExpiry: '2099-12-31' }]);
});

test('USB scanner: QR codes work, and "used" puts the last one on the list', async ({ page, request }) => {
  await useKey(page);
  await mockOpenFoodFacts(page);
  await change(request, { code: LINK, action: 'in', name: 'Melk' });
  await connect(page);
  await page.click('[data-mode="out"]');
  await page.locator('.brand').last().click();
  await page.keyboard.type(LINK);
  await page.keyboard.press('Enter');
  await expect(page.locator('#toast-title')).toHaveText('−1 Melk');
  await expect.poll(taskContents).toEqual(['Melk']);
  await expect(page.locator('#recents')).toContainText('0 in stock');
});

test('without the stock key, scans keep going to the list', async ({ page }) => {
  await mockOpenFoodFacts(page);
  await connect(page);
  await page.click('[data-mode="in"]');
  await expect(page.locator('#toast-title')).toHaveText('Stock key needed');
  await expect(page.locator('[data-mode="list"]')).toHaveClass(/active/);
});

test('stock page: key, amounts, dates, photo and naming an unknown product', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await change(request, { code: NEW, action: 'in', amount: 2 });
  await page.goto('/voorraad.html');
  await page.fill('#key-input', 'fout');
  await page.click('#key-save');
  await expect(page.locator('#key-error')).toHaveText('Sleutel klopt niet.');
  await page.fill('#key-input', 'e2e-key');
  await page.click('#key-save');
  await expect(page.locator('.item')).toHaveCount(1);
  await expect(page.locator('.badge.unknown')).toBeVisible();

  await page.click('[data-act="date-add"]');
  await page.fill('#date-input', '2020-01-31');
  await page.click('#date-dialog .btn:not(.ghost)');
  await expect(page.locator('.chip.over')).toContainText('31 jan 2020');
  await expect(page.locator('#s-date')).toHaveText('1');

  await page.click('[data-act="photo"]');
  await page.setInputFiles('#photo-input', { name: 'p.png', mimeType: 'image/png', buffer: await QRCode.toBuffer('x', { width: 900 }) });
  await expect(page.locator('img.photo')).toBeVisible();

  page.once('dialog', d => d.accept('<b>Cola</b>'));
  await page.click('[data-act="rename"]');
  await expect(page.locator('.item-name')).toHaveText('<b>Cola</b>');
  await expect(page.locator('img.photo')).toHaveCount(0);

  await page.click('[data-act="out"]');
  await expect(page.locator('.qty-val')).toHaveText('1');
  await expect(page.locator('.chip.over')).toHaveCount(0);

  await page.fill('#add-code', MILK);
  await page.fill('#add-name', 'Melk');
  await page.fill('#add-qty', '3');
  await page.fill('#add-expiry', '2099-05-01');
  await page.fill('#add-min', '4');
  await page.click('#add-btn');
  await expect(page.locator('.item')).toHaveCount(2);
  await expect(page.locator('.item.low .item-name')).toHaveText('Melk');
  expect(await taskContents()).toEqual(['Melk']);
  expect(errors).toEqual([]);
});

test('the printable control codes are drawn', async ({ page }) => {
  await page.goto('/codes.html');
  await expect(page.locator('svg rect').first()).toBeAttached();
  await expect(page.locator('.code')).toHaveCount(4);
});
