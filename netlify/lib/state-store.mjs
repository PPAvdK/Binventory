// Opslag van de voorraad en de foto's.
//   - op Netlify: Netlify Blobs (hoort bij je site, geen extra account nodig)
//   - lokaal en in tests: bestanden in de map INVENTORY_DIR

import fs from 'node:fs/promises';
import path from 'node:path';
import { getStore } from '@netlify/blobs';
import { emptyState } from './inventory-core.mjs';

const KEY = 'state';
const photoKey = (barcode) => `photo-${barcode}`;

function fileBackend(dir) {
  const file = (k) => path.join(dir, k);
  let chain = Promise.resolve(); // wijzigingen één voor één
  return {
    async read() {
      try { return JSON.parse(await fs.readFile(file(KEY), 'utf8')); }
      catch (e) { if (e.code === 'ENOENT') return emptyState(); throw e; }
    },
    update(mutate) {
      const run = async () => {
        const state = await this.read();
        const result = mutate(state);
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(file('state.tmp'), JSON.stringify(state));
        await fs.rename(file('state.tmp'), file(KEY));
        return result;
      };
      chain = chain.then(run, run);
      return chain;
    },
    async getPhoto(b) { try { return await fs.readFile(file(photoKey(b))); } catch { return null; } },
    async setPhoto(b, data) { await fs.mkdir(dir, { recursive: true }); await fs.writeFile(file(photoKey(b)), data); },
    async deletePhoto(b) { await fs.rm(file(photoKey(b)), { force: true }); },
  };
}

function blobsBackend() {
  const store = getStore({ name: 'binventory', consistency: 'strong' });
  return {
    async read() { return (await store.get(KEY, { type: 'json' })) || emptyState(); },
    // Schrijft alleen als niemand anders tussendoor schreef; anders opnieuw proberen.
    async update(mutate) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const current = await store.getWithMetadata(KEY, { type: 'json' });
        const state = current ? current.data : emptyState();
        const result = mutate(state);
        const w = await store.setJSON(KEY, state, current ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
        if (w.modified) return result;
        await new Promise((r) => setTimeout(r, 40 + Math.random() * 120));
      }
      throw new Error('Voorraad is bezet, probeer het opnieuw');
    },
    async getPhoto(b) { return store.get(photoKey(b), { type: 'arrayBuffer' }); },
    async setPhoto(b, data) { await store.set(photoKey(b), new Blob([data])); },
    async deletePhoto(b) { await store.delete(photoKey(b)); },
  };
}

let local;
export function openStore() {
  if (process.env.INVENTORY_DIR) return (local ||= fileBackend(process.env.INVENTORY_DIR));
  return blobsBackend();
}
