# BinScan (Binventory)

Scan a grocery product when it runs out, and it lands on your shopping list.

- **Three ways to scan**
  - **Phone camera:** *Take photo of barcode* opens the phone's own camera app (autofocus, flash), and the barcode is read from the photo. *Upload image* picks one from the gallery. *Live scan* reads from the camera stream, with a flashlight button where supported. All three use the browser's built-in barcode detector when there is one (Chrome on Android) and fall back to a bundled detector (ZXing), then Quagga2, otherwise.
  - **USB or Bluetooth barcode scanner:** just scan, nothing needs to be focused.
  - **By hand:** type a barcode or a product name in the box (it autocompletes known products).
- **Name a product once.** An unknown barcode is looked up on Open Food Facts, and if it isn't there, in its sister databases for things that aren't food: Open Products Facts (household), Open Beauty Facts (cosmetics) and Open Pet Food Facts. You confirm or change the suggested name (or type one if it isn't found), and it is saved in the shared product database `data/products.json` **in this GitHub repo**. From then on every device knows it, and scanning only adds it to the list.
- **Shopping list in Todoist.** Items go to a Todoist project of your choice. Scanning something that's already on the list bumps it to `Tomato tins ×2` instead of adding a duplicate.
- **Stock (📦).** Switch the scanner to *Restock* or *Used* and it keeps count in the cloud. When a product drops below its minimum it goes on the Todoist list by itself. See it all on `voorraad.html`.
- **QR codes and expiry dates.** Reads the GS1 QR and DataMatrix codes that are replacing the barcode. An expiry date in the code is saved; otherwise add it by hand. A daily check puts products that are about to expire on the Todoist list.
- **Raspberry Pi scanner:** see [pi/README.md](pi/README.md) (Dutch).
- **Products tab:** search, rename, delete, or add any known product to the list.
- If the connection drops, names are queued on the device and synced later. Failed list adds can be retried.

## How it fits together

```
browser (index.html + app.js)
  ├─ Open Food Facts + Open Products/Beauty/Pet Food Facts (name suggestions, from the browser)
  ├─ /api/products  → netlify/functions/products.js → GitHub API → data/products.json
  ├─ /api/todoist   → netlify/functions/todoist.js  → Todoist API
  └─ /api/inventory → netlify/functions/inventory.mjs → Netlify Blobs (stock) + Todoist
Raspberry Pi (pi/binscan.py) → /api/inventory
netlify/functions/expiry-check.mjs: runs daily on the published site
```

Commits made by the app include `[skip netlify]`, so adding a product doesn't trigger a redeploy.

## Setup on Netlify

1. **Create a GitHub token** that can write to this repo:
   GitHub → Settings → Developer settings → *Fine-grained tokens* → *Generate new token*.
   - Repository access: *Only select repositories* → `Binventory`
   - Permissions: *Contents* → **Read and write**
2. In Netlify go to **Site configuration → Environment variables** and add:

   | Variable | Value |
   |---|---|
   | `GITHUB_TOKEN` | the token from step 1 |
   | `GITHUB_REPO` | `PPAvdK/Binventory` |
   | `GITHUB_BRANCH` | *(optional)* branch holding the database, e.g. `main`. Defaults to the repo's default branch |
   | `GITHUB_FILE` | *(optional)* defaults to `data/products.json` |
   | `INVENTORY_KEY` | a long secret you make up; needed for the stock page and the Raspberry Pi |
   | `TODOIST_TOKEN` | your Todoist API token, used by the stock system to fill the list by itself |
   | `TODOIST_PROJECT_ID` | *(optional)* the shopping project; picked by name when not set |
   | `WRITE_KEY` | *(optional)* a password. If set, only devices that enter it under Settings can add or rename products |

3. Redeploy. Open the site, paste your **Todoist API token** (Todoist → Settings → Integrations → Developer), and choose your shopping project under ⚙️ Settings. A project with "Binventory", "shop", "grocer" or "boodschap" in its name is picked automatically.
4. On your phone: open the site, then *Add to Home screen*. It runs like an app. The camera needs HTTPS, which Netlify provides.

Without `GITHUB_TOKEN`, the app still works, but new names are only remembered on the device where you entered them. The Products tab warns about this.

### Barcode scanner tips

Any cheap USB or Bluetooth scanner in its default "keyboard" (HID) mode works. It must send **Enter** after the code (almost all do by default). Keep the BinScan tab open on the computer and scan.

## Development

```bash
npm install
npm run dev          # http://localhost:8888, database = local data/products.json
npm test             # unit + end-to-end tests
npm run test:pi      # Raspberry Pi script
```

Tests:
- `tests/unit`: the GitHub storage (including two devices saving at the same time), the products API and the Todoist proxy, run against in-memory fakes of GitHub and Todoist.
- `tests/e2e`: Playwright in desktop Chrome and on an emulated Pixel phone, running the real app and functions against those fakes:
  - setup, naming a new product, a second device recognising it, the quantity merge
  - USB-scanner input (fast vs. slow typing, queued scans), free-text entry
  - renaming and deleting products
  - Todoist failures with retry, the offline sync queue
  - migrating names saved by the old version, HTML injection
  - **real camera decoding** of a generated EAN-13 video fed to Chromium's fake camera, and of a rotated, blurred, noisy "phone photo"
  - the built-in-detector path (simulated), including releasing the camera when live scanning stops

The camera decoder is [Quagga2](https://github.com/ericblade/quagga2) (MIT), vendored in `vendor/`.
