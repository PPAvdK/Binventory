export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// Geeft een foutantwoord als de sleutel ontbreekt of niet klopt, anders null.
export function denied(req) {
  const key = process.env.INVENTORY_KEY;
  if (!key) return json(503, { error: 'INVENTORY_KEY is niet ingesteld in Netlify' });
  if (req.headers.get('x-inventory-key') !== key) return json(401, { error: 'Ongeldige sleutel' });
  return null;
}
