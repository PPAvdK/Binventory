const { defineConfig, devices } = require('@playwright/test');
const path = require('path');
const { makeVideo, makePhoto, makeBlankPhoto } = require('./tests/e2e/make-barcode-video');

const CAMERA_CODE = '5000112637922';
const CACHE = path.join(__dirname, 'tests', 'e2e', '.cache');
const video = makeVideo(CAMERA_CODE, path.join(CACHE, 'barcode.y4m'));
const PHOTO_CODE = '8710400003601';   // AH Verse Halfvolle Melk
const photo = makePhoto(PHOTO_CODE, path.join(CACHE, 'photo', 'milk.jpg'));
const blankPhoto = makeBlankPhoto(path.join(CACHE, 'blank.jpg'));
const executablePath = process.env.CHROMIUM_PATH || undefined;

module.exports = defineConfig({
  testDir: 'tests/e2e',
  workers: 1,                 // tests share the fake GitHub/Todoist state
  fullyParallel: false,
  retries: 0,
  timeout: 30000,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:8899',
    trace: 'retain-on-failure',
    launchOptions: { executablePath }
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: /camera\.spec/,
      use: { ...devices['Desktop Chrome'] }
    },
    {
      name: 'phone',
      testMatch: /(app|camera|photo|stock)\.spec/,
      use: {
        ...devices['Pixel 7'],
        permissions: ['camera'],
        launchOptions: {
          executablePath,
          args: [
            '--use-fake-ui-for-media-stream',
            '--use-fake-device-for-media-stream',
            `--use-file-for-fake-video-capture=${video}`
          ]
        }
      }
    }
  ],
  webServer: {
    command: 'node tests/e2e/server.js',
    url: 'http://localhost:8899/index.html',
    reuseExistingServer: false,
    timeout: 20000
  }
});

Object.assign(module.exports, { CAMERA_CODE, PHOTO_CODE, photo, blankPhoto });
