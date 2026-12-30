// Live camera scanning: Chromium's fake camera plays a video of an EAN-13
// barcode (see make-barcode-video.js).
const { test, expect } = require('@playwright/test');
const { reset, taskContents, dbProduct, mockOpenFoodFacts, connect } = require('./helpers');
const { CAMERA_CODE } = require('../../playwright.config');

test.beforeEach(async () => { await reset(); });

for (const engine of ['bundled detector', 'Quagga fallback']) test(`live scan (${engine}) reads a barcode, names it, and adds it to the list`, async ({ page }) => {
  if (engine === 'Quagga fallback') await page.route('**/vendor/barcode-detector.js', r => r.abort());
  await mockOpenFoodFacts(page, { [CAMERA_CODE]: { product_name: 'Coca-Cola Original Taste', brands: 'Coca-Cola' } });
  await connect(page);
  await expect(page.locator('#scanner-wrap')).toBeHidden();

  await page.click('#btn-scan');
  await expect(page.locator('#btn-scan-text')).toHaveText('Stop live scan');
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
  await expect(page.locator('#btn-scan-text')).toHaveText('Live scan');
  await expect(page.locator('#scanner-viewport video')).toHaveCount(0);
  await expect(page.locator('#scanner-wrap')).toBeHidden();
});

test('live scan uses the built-in detector when available and stops the camera after', async ({ page }) => {
  await page.addInitScript(code => {
    window.BarcodeDetector = class {
      static async getSupportedFormats() { return ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code']; }
      async detect(source) {
        // Only report a code once real video frames are flowing.
        return source instanceof HTMLVideoElement && source.videoWidth > 0 ? [{ rawValue: code, format: 'ean_13' }] : [];
      }
    };
  }, CAMERA_CODE);
  await mockOpenFoodFacts(page, {});
  await connect(page);

  await page.click('#btn-scan');
  await expect(page.locator('#scanner-viewport video')).toBeVisible();
  await expect(page.locator('#name-modal')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#name-desc')).toContainText(CAMERA_CODE);
  await page.fill('#name-input', 'Cola');
  await page.click('#name-save');
  await expect.poll(taskContents).toEqual(['Cola']);

  // Stopping releases the camera stream.
  await page.evaluate(() => { window.__stream = document.querySelector('#scanner-viewport video').srcObject; });
  expect(await page.evaluate(() => window.__stream.getVideoTracks()[0].readyState)).toBe('live');
  await page.click('#btn-scan');
  await expect(page.locator('#scanner-wrap')).toBeHidden();
  expect(await page.evaluate(() => window.__stream.getVideoTracks()[0].readyState)).toBe('ended');
});
