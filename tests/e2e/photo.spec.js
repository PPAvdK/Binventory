// Reading barcodes from a photo taken with the phone's own camera app, or an
// uploaded image. Headless Chromium on Linux has no BarcodeDetector, so these
// exercise the Quagga2 fallback on a realistic (rotated, blurred, noisy) photo.
const { test, expect } = require('@playwright/test');
const { reset, taskContents, dbProduct, mockOpenFoodFacts, connect } = require('./helpers');
const { PHOTO_CODE, photo, blankPhoto } = require('../../playwright.config');

test.beforeEach(async () => { await reset(); });

test('take photo: the barcode in the picture is read and named', async ({ page }) => {
  await mockOpenFoodFacts(page, { [PHOTO_CODE]: { product_name: 'Verse Halfvolle Melk', brands: 'Albert Heijn' } });
  await connect(page);

  // The photo button opens the native camera (capture="environment").
  await expect(page.locator('#photo-input')).toHaveAttribute('capture', 'environment');
  const chooser = page.waitForEvent('filechooser');
  await page.click('#btn-photo');
  await (await chooser).setFiles(photo);

  await expect(page.locator('#name-modal')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('#name-input')).toHaveValue('Verse Halfvolle Melk (Albert Heijn)');
  await page.fill('#name-input', 'Melk');
  await page.click('#name-save');
  await expect.poll(taskContents).toEqual(['Melk']);
  await expect.poll(() => dbProduct(PHOTO_CODE)).toMatchObject({ name: 'Melk' });
});

test('upload image: a known product goes straight to the list', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);
  // Name it once by typing the number...
  await page.fill('#entry-input', PHOTO_CODE);
  await page.press('#entry-input', 'Enter');
  await page.fill('#name-input', 'Melk');
  await page.click('#name-save');
  await expect.poll(taskContents).toEqual(['Melk']);

  // ...then an uploaded photo of it needs no questions.
  await page.setInputFiles('#upload-input', photo);
  await expect.poll(taskContents, { timeout: 20000 }).toEqual(['Melk ×2']);
  await expect(page.locator('#name-modal')).toBeHidden();
});

test('a photo without a barcode gives a helpful message', async ({ page }) => {
  await mockOpenFoodFacts(page, {});
  await connect(page);
  await page.setInputFiles('#upload-input', blankPhoto);
  await expect(page.locator('#toast-title')).toHaveText('No barcode found', { timeout: 30000 });
  await expect(page.locator('#toast-sub')).toContainText('type the number');
  expect(await taskContents()).toEqual([]);
});

test('uses the phone\'s built-in barcode detector when the browser has one', async ({ page }) => {
  // Stand-in for Chrome-on-Android's BarcodeDetector.
  await page.addInitScript(code => {
    window.__detectCalls = 0;
    window.BarcodeDetector = class {
      static async getSupportedFormats() { return ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code']; }
      constructor(opts) { window.__detectorFormats = opts.formats; }
      async detect() { window.__detectCalls++; return [{ rawValue: code, format: 'ean_13' }]; }
    };
  }, PHOTO_CODE);
  await mockOpenFoodFacts(page, {});
  await connect(page);

  await page.setInputFiles('#upload-input', blankPhoto);
  await expect(page.locator('#name-modal')).toBeVisible();
  await expect(page.locator('#name-desc')).toContainText(PHOTO_CODE);
  expect(await page.evaluate(() => window.__detectorFormats)).toEqual(['ean_13', 'ean_8', 'upc_a', 'upc_e']);
  expect(await page.evaluate(() => window.__detectCalls)).toBe(1);
});
