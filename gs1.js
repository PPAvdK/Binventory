// Eén plek die elke productcode begrijpt, voor de server én de browser:
//   - streepjescodes:            8710400317593
//   - QR met GS1 Digital Link:   https://id.gs1.org/01/08710400317593?17=271231
//   - GS1 DataMatrix / GS1-128:  ]d2010871040031759317271231...
//
// parse(raw) → { barcode, expiry, batch } of null als er geen productnummer in zit.
// Het productnummer krijgt altijd dezelfde vorm, zodat de streepjescode en de
// QR-code op hetzelfde pak ook hetzelfde product zijn.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GS1 = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GS = '\x1d'; // scheidingsteken in GS1-codes

  function validCheckDigit(code) {
    if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
    const digits = code.split('').map(Number);
    const check = digits.pop();
    const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
    return (10 - (sum % 10)) % 10 === check;
  }

  // GTIN-14 → het nummer dat onder de streepjescode staat (EAN-13 of EAN-8).
  function normalize(code) {
    if (code.length === 14 && code.startsWith('000000')) return code.slice(6);
    if (code.length === 14 && code.startsWith('0')) return code.slice(1);
    if (code.length === 12 && validCheckDigit(code)) return '0' + code; // UPC-A
    return code;
  }

  // JJMMDD → JJJJ-MM-DD. Dag 00 betekent: laatste dag van de maand.
  function parseDate(s) {
    const m = /^(\d\d)(\d\d)(\d\d)/.exec(s || '');
    if (!m) return null;
    const year = 2000 + Number(m[1]), month = Number(m[2]);
    if (month < 1 || month > 12) return null;
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const day = Number(m[3]) || last;
    if (day > last) return null;
    return `${year}-${m[2]}-${String(day).padStart(2, '0')}`;
  }

  function isIsoDate(s) {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || '');
    return Boolean(m) && parseDate(m[1].slice(2) + m[2] + m[3]) === s && m[3] !== '00';
  }

  // Velden (AI's): 01 = productnummer, 17 = TGT, 15 = THT, 7003 = datum+tijd, 10 = partij
  function result(ai) {
    const gtin = (ai['01'] || '').padStart(14, '0');
    if (!ai['01'] || !validCheckDigit(gtin)) return null;
    return {
      barcode: normalize(gtin),
      expiry: parseDate(ai['17']) || parseDate(ai['7003']) || parseDate(ai['15']),
      batch: ai['10'] || null
    };
  }

  function parseLink(raw) {
    let url;
    try { url = new URL(raw); } catch { return null; }
    const ai = {};
    const parts = url.pathname.split('/').filter(Boolean).map(p => {
      try { return decodeURIComponent(p); } catch { return p; }
    });
    const start = parts.findIndex((p, i) => /^(01|gtin)$/i.test(p) && /^\d{8,14}$/.test(parts[i + 1] || ''));
    if (start < 0) return null;
    ai['01'] = parts[start + 1];
    const names = { lot: '10', ser: '21', exp: '17' };
    for (let i = start + 2; i + 1 < parts.length; i += 2) ai[names[parts[i].toLowerCase()] || parts[i]] = parts[i + 1];
    for (const [k, v] of url.searchParams) ai[names[k.toLowerCase()] || k] = v;
    return result(ai);
  }

  const FIXED = { '00': 18, '01': 14, '02': 14, '03': 14, '11': 6, '12': 6, '13': 6, '15': 6, '16': 6, '17': 6, '20': 2 };

  function parseElements(raw) {
    const ai = {};
    if (raw.startsWith('(')) {
      for (const m of raw.matchAll(/\((\d{2,4})\)([^(]*)/g)) ai[m[1]] = m[2].trim();
      return result(ai);
    }
    let s = raw;
    while (s) {
      if (s[0] === GS) { s = s.slice(1); continue; }
      const two = s.slice(0, 2);
      if (!/^\d\d$/.test(two)) break;
      let len = 2, size = FIXED[two];
      if (/^3[1-6]/.test(two)) { len = 4; size = 6; }        // gewicht, inhoud, …
      else if (two === '41') { len = 3; size = 13; }         // adresnummers
      else if (/^(7|8|39)/.test(two)) len = 4;
      else if (/^(2[3-5]|4)/.test(two)) len = 3;
      const value = s.slice(len);
      const end = size ? size : (value.indexOf(GS) < 0 ? value.length : value.indexOf(GS));
      if (size && value.length < size) break;
      ai[s.slice(0, len)] = value.slice(0, end);
      s = value.slice(end);
    }
    return result(ai);
  }

  function parse(raw) {
    let s = String(raw == null ? '' : raw).trim();
    s = s.replace(/^\][A-Za-z]\d/, '');                      // soort-aanduiding van de scanner
    while (s[0] === GS) s = s.slice(1);
    if (/^\d{6,14}$/.test(s)) return { barcode: normalize(s), expiry: null, batch: null };
    if (/^https?:\/\//i.test(s)) return parseLink(s);
    if (/^\(?01\)?\d{14}/.test(s)) return parseElements(s);
    return null;
  }

  return { parse, normalize, validCheckDigit, isIsoDate };
});
