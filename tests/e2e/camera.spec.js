// Phone camera scanning with a real decoder: Chromium's fake camera plays a
// video of an EAN-13 barcode (see make-barcode-video.js).
const { test, expect } = require('@playwright/test');
const { reset, taskContents, dbProduct, mockOpenFoodFacts, connect } = require('./helpers');
const { CAMERA_CODE } = require('../../playwright.config');

test.beforeEach(async () => { await reset(); });

test('camera scans a barcode, names it, and adds it to the list', async ({ page }) => {
  await mockOpenFoodFacts(page, { [CAMERA_CODE]: { product_name: 'Coca-Cola Original Taste', brands: 'Coca-Cola' } });
  await connect(page);

  await page.click('#btn-scan');
  await expect(page.locator('#btn-scan-text')).toHaveText('Stop camera');
  await expect(page.locator('#scanner-viewport video')).toBeVisible();

  await expect(page.locator('#name-modal')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#name-input')).toHaveValue('Coca-Cola Original Taste');
  await page.fill('#name-input', 'Cola');
  await page.click('#name-save');

  await expect.poll(taskContents).toEqual(['Cola']);
  await expect.poll(() => dbProduct(CAMERA_CODE)).toMatchObject({ name: 'Cola' });

  // The camera keeps seeing the barcode; it must not be added again right away.
  await page.waitForTimeout(1500);
  expect(await taskContents()).toEqual(['Cola']);

  await page.click('#btn-scan');
  await expect(page.locator('#btn-scan-text')).toHaveText('Start camera');
  await expect(page.locator('#scanner-viewport video')).toHaveCount(0);
});
