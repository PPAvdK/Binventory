const test = require('node:test');
const assert = require('node:assert');
const GS1 = require('../../gs1');

const P = '8710400317593';
const p = (raw, barcode, expiry = null, batch = null) =>
  assert.deepStrictEqual(GS1.parse(raw), barcode && { barcode, expiry, batch }, raw);

test('plain barcodes', () => {
  p(P, P);
  p(`0${P}`, P);
  p('00000096385074', '96385074');
  p('036000291452', '0036000291452');   // UPC-A and its EAN-13 form are one product
  p('0036000291452', '0036000291452');
});

test('QR codes with a GS1 Digital Link', () => {
  p(`https://id.gs1.org/01/0${P}`, P);
  p(`https://id.gs1.org/01/0${P}/10/LOT%2F1?17=271231`, P, '2027-12-31', 'LOT/1');
  p(`HTTPS://merk.nl/nl/01/0${P}/21/abc?15=280200&x=y`, P, '2028-02-29');
  p(`https://merk.nl/gtin/${P}/lot/A1?exp=270131`, P, '2027-01-31', 'A1');
});

test('GS1 DataMatrix and GS1-128', () => {
  p(`]d2010${P}1727123110AB\x1d2112345`, P, '2027-12-31', 'AB');
  p(`010${P}10AB\x1d15270131`, P, '2027-01-31', 'AB');
  p(`010${P}310300050017271231`, P, '2027-12-31');
  p(`(01)0${P}(17)271231(10)AB`, P, '2027-12-31', 'AB');
});

test('things that are not a product code', () => {
  for (const raw of ['', null, 'hallo', '123', 'https://example.com/recept', `https://id.gs1.org/01/0${P.slice(0, 12)}4`, `010${P.slice(0, 12)}4`]) p(raw, null);
});

test('impossible dates are ignored', () => {
  p(`https://id.gs1.org/01/0${P}?17=271331`, P);
  p(`https://id.gs1.org/01/0${P}?17=270230`, P);
  assert.ok(GS1.isIsoDate('2028-02-29'));
  for (const d of ['2027-02-29', '2027-02-00', '31-12-2027', '']) assert.ok(!GS1.isIsoDate(d));
});
