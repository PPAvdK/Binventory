// Draait elke ochtend op Netlify (alleen op je echte site, niet op previews).
import { openStore } from '../lib/state-store.mjs';
import { dailyCheck } from '../lib/inventory-service.mjs';

export default async () => {
  const r = await dailyCheck(openStore());
  console.log(`Houdbaarheid gecontroleerd, ${r.warned} nieuwe waarschuwing(en)`);
};

export const config = { schedule: '0 5 * * *' };
