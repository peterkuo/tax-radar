import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { offlineHTML } from './offline.mjs';
import { isAllowedPreviewFile } from './preview.mjs';
import { validateDirectoryNames } from './directory-names.mjs';

const require = createRequire(import.meta.url);
const { messages, detectLanguage } = require('../locales.js');
const P = require('../invoice-parser.js');
const Q = require('../qr-pipeline.js');
const jsQR = require('../vendor/jsQR.js');
const QrEncode = require('../vendor/qr-encode.js');
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

test('18 languages, complete labels and primary language fallback', () => {
  assert.equal(Object.keys(messages).length, 18);
  for (const [lang, t] of Object.entries(messages)) {
    assert.equal(detectLanguage([lang]), lang);
    for (const field of Object.keys(messages.en)) assert.ok(t[field]?.trim(), lang + ' ' + field);
    for (const [, field] of read('index.html').matchAll(/data-text="([^"]+)"/g)) assert.ok(t[field], field);
  }
  assert.equal(detectLanguage(['pl-PL', 'pt-BR']), 'en');
  assert.equal(detectLanguage(['zh-Hant-CN']), 'zh-TW');
  assert.equal(detectLanguage(['zh-Hans-HK']), 'zh-CN');
  assert.equal(detectLanguage([], 'fr-CA'), 'fr');
});

test('localized 18-language public directory names', () => {
  const names = JSON.parse(read('tools/directory-names.json'));
  assert.deepEqual(Object.keys(names).sort(), Object.keys(messages).sort());
  validateDirectoryNames(names, 'tax-radar');
});

test('one portable offline.html with same version, full license and zero external refs', () => {
  const html = read('offline.html');
  assert.equal(html, offlineHTML(), 'Rebuild with node tools/offline.mjs');
  assert.ok(html.includes(read('LICENSE').trimEnd()));
  assert.ok(html.includes('jsQR v1.4.0'));
  assert.ok(html.includes('@paulmillr/qr v0.3.0'));
  assert.match(read('version.js').trim(), /^const RELEASE = 'v(?:\d{3}|[1-9]\d{3,})';$/);
  assert.ok(html.includes(read('version.js').trim()));
  assert.doesNotMatch(
    html.replace(/\b(?:a\.href = (?:url|canvas\.toDataURL\('image\/png'\))|img\.src = url);/g, ''),
    /(?:href|src)\s*=|goatcounter|google-site-verification|serviceWorker/i
  );
  assert.doesNotMatch(read('style.css'), /@import\b|url\(/i);
  assert.match(read('index.html'), /href="\.\/offline\.html" download=/);
});

test('manual update instructions, download group, and version history', () => {
  const page = read('index.html');
  assert.match(page, /id="update"[^>]*hidden[^>]*>[^<]*<\/button>\s*<p data-text="browserUpdates"/);
  assert.match(read('style.css'), /#update\[hidden\]\s*\{\s*display:\s*none/);
  assert.match(page, /id="offline"[\s\S]*?<\/a>\s*<p data-text="downloadHelp"/);
  assert.match(page, /id="versions"/);
  assert.match(read('offline.html'), /data-text="fixedVersion"/);
  assert.doesNotMatch(read('offline.html'), /data-text="(?:updates|browserUpdates|downloadHelp)"|id="versions"/);
});

test('no duplicate HTML ids and interactive controls are wired', () => {
  const html = read('index.html');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ids.length, new Set(ids).size, 'Duplicate id found in index.html');

  const scripts = readdirSync('.').filter(f => f.endsWith('.js') && f !== 'sw.js').map(read).join('\n');
  const dialogFormCloseIds = new Set(
    [...html.matchAll(/<form[^>]*method="dialog"[^>]*>[\s\S]*?<\/form>/gi)]
      .flatMap(m => [...m[0].matchAll(/<button\b[^>]*\bid="([^"]+)"/gi)].map(b => b[1]))
  );
  for (const [, tag, id] of html.matchAll(/<(button|select|input)\b[^>]*\bid="([^"]+)"/gi)) {
    if (dialogFormCloseIds.has(id)) continue;
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.ok(new RegExp(`(['"\`#])${escaped}\\b`).test(scripts), `Orphan <${tag} id="${id}">`);
  }
});

test('cache, manifest, and preview server cover every local asset', () => {
  const files = new Set();
  const self = { registration: { scope: 'https://example.org/tax-radar/' }, addEventListener() {} };
  runInNewContext(read('sw.js') + '\nfor (const f of files) seen.add(f);',
    { self, seen: files, importScripts() {}, RELEASE: 'test' });
  for (const f of files) {
    assert.ok(f.startsWith('./') && existsSync(f), 'Missing SW asset: ' + f);
    if (f !== './') assert.ok(isAllowedPreviewFile(f.slice(2)), 'preview.mjs blocked: ' + f);
  }
  for (const [, url] of read('index.html').matchAll(/(?:href|src)="(\.\/[^"]+)"/g)) {
    assert.ok(files.has(url), 'index.html asset missing in sw.js: ' + url);
  }
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.scope, './');
  assert.equal(manifest.start_url, './');
  for (const icon of manifest.icons) assert.ok(files.has(icon.src), icon.src);
});

test('keyboard shortcuts trigger offline download link', () => {
  let keydown, calls = 0;
  runInNewContext(read('download.js'), {
    document: {
      addEventListener(type, fn) { if (type === 'keydown') keydown = fn; },
      getElementById(id) { assert.equal(id, 'offline'); return { click() { calls++; } }; }
    }
  });
  for (const [ctrlKey, metaKey] of [[false, true], [true, false], [false, false]]) {
    keydown({ ctrlKey, metaKey, key: 's', cancelable: true, preventDefault() {} });
  }
  assert.equal(calls, 2);
});

test('one public GoatCounter visit, isolated from private URLs and offline use', () => {
  const entry = 'https://peterkuo.github.io/tax-radar/';
  const code = read('site.js').split('// Count public page visits only.')[1].split('// End page count.')[0];
  function simulate(url, online = true, frame = false) {
    const hits = [], handlers = new Set();
    const document = {
      visibilityState: 'hidden', title: 'private',
      addEventListener: (_, fn) => handlers.add(fn),
      removeEventListener: (_, fn) => handlers.delete(fn)
    };
    const self = {};
    runInNewContext(code.slice(code.indexOf('\n')), {
      location: new URL(url), navigator: { onLine: online }, window: { self, top: frame ? {} : self },
      document, fetch: (u, options) => { hits.push([new URL(u), options]); return Promise.reject(Error('blocked')); }
    });
    document.visibilityState = 'visible';
    for (const fn of handlers) fn();
    return hits;
  }
  const hits = simulate(entry + '?lang=zh-TW#taxid=24536806');
  assert.equal(hits.length, 1);
  assert.equal(hits[0][0].searchParams.get('p'), '/tax-radar/');
  assert.equal(simulate('http://localhost/tax-radar/').length, 0);
  assert.equal(simulate('file:///tax-radar/index.html').length, 0);
  assert.equal(simulate(entry, false).length, 0);
});

test('Taiwan Tax ID validator enforces 2023 mod-5 MoF rule', () => {
  assert.equal(P.isValidTaxId('24536806'), true);
  assert.equal(P.isValidTaxId('04595257'), true);
  assert.equal(P.isValidTaxId('22099131'), true);
  assert.equal(P.isValidTaxId('00000000'), false);
  assert.equal(P.isValidTaxId('12345678'), false);
  assert.equal(P.isValidTaxId('2453680'), false);
  // Special case where 7th digit is '7' and sum+1 is divisible by 5 (e.g. 10458575)
  assert.equal(P.isValidTaxId('10458575'), true);
});

test('MoF Left QR 77-char strict parsing, Right QR fallback, and evaluation logic', () => {
  const demos = P.buildDemoInvoices('24536806', '115-11');
  const pass = P.mergeLeftAndRight(demos[0].leftRaw, demos[0].rightRaw);
  assert.equal(pass.ok, true);
  assert.equal(pass.invoice.invoiceNo, 'TR10000101');
  assert.equal(pass.invoice.period, '115-11');
  assert.equal(pass.invoice.salesAmount, 800);
  assert.equal(pass.invoice.totalAmount, 840);
  assert.equal(pass.invoice.buyerTaxId, '24536806');
  assert.equal(pass.invoice.rightQrStatus, 'OK');
  assert.equal(P.evaluateInvoice(pass.invoice, { targetTaxId: '24536806', targetPeriod: '115-11' }).status, 'PASS');

  // Missing tax ID (00000000)
  const miss = P.mergeLeftAndRight(demos[1].leftRaw, null);
  assert.equal(miss.ok, true);
  assert.equal(miss.invoice.rightQrStatus, 'MISSING');
  assert.equal(P.evaluateInvoice(miss.invoice, { targetTaxId: '24536806', targetPeriod: '115-11' }).status, 'MISSING_TAX_ID');

  // Wrong tax ID
  const wrong = P.mergeLeftAndRight(demos[2].leftRaw, demos[2].rightRaw);
  assert.equal(P.evaluateInvoice(wrong.invoice, { targetTaxId: '24536806', targetPeriod: '115-11' }).status, 'WRONG_TAX_ID');

  // Old period
  const old = P.mergeLeftAndRight(demos[3].leftRaw, demos[3].rightRaw);
  assert.equal(P.evaluateInvoice(old.invoice, { targetTaxId: '24536806', targetPeriod: '115-11' }).status, 'PERIOD_MISMATCH');

  // Duplicate claim
  assert.equal(P.evaluateInvoice(pass.invoice, { targetTaxId: '24536806', targetPeriod: '115-11', isDuplicate: true }).status, 'DUPLICATE');

  // Previous period toggle
  const prev = P.mergeLeftAndRight(demos[5].leftRaw, demos[5].rightRaw);
  assert.equal(P.evaluateInvoice(prev.invoice, { targetTaxId: '24536806', targetPeriod: '115-11', allowPrevPeriod: false }).status, 'PERIOD_MISMATCH');
  assert.equal(P.evaluateInvoice(prev.invoice, { targetTaxId: '24536806', targetPeriod: '115-11', allowPrevPeriod: true }).status, 'PASS');

  // Corrupted right QR degrades gracefully
  const deg = P.mergeLeftAndRight(demos[4].leftRaw, 'GARBLED_TEXT');
  assert.equal(deg.ok, true);
  assert.equal(deg.invoice.rightQrStatus, 'DEGRADED');
  assert.equal(P.evaluateInvoice(deg.invoice, { targetTaxId: '24536806', targetPeriod: '115-11' }).status, 'PASS');

  // Empty or invalid targetTaxId must NEVER return PASS for another company's invoice
  const noTarget = P.evaluateInvoice(pass.invoice, { targetTaxId: '', targetPeriod: '115-11' });
  assert.equal(noTarget.status, 'NO_TARGET_TAX_ID');
  assert.equal(noTarget.ok, false);
  const badTarget = P.evaluateInvoice(pass.invoice, { targetTaxId: '12345678', targetPeriod: '115-11' });
  assert.equal(badTarget.status, 'NO_TARGET_TAX_ID');

  // B2C receipt (buyer 00000000) with salesAmount=0 must report taxAmount=0 (not totalAmount)
  const b2cRaw = 'AB1234567811511184829000000000000017C0000000022099131ABcd1234EFgh5678IJkl9012';
  const b2c = P.parseLeftQr(b2cRaw);
  assert.equal(b2c.ok, true);
  assert.equal(b2c.salesAmount, 0);
  assert.equal(b2c.totalAmount, 380);
  assert.equal(b2c.taxAmount, 0);
});

test('UTF-8 BOM CSV escapes quotes and neutralizes spreadsheet formula injection', () => {
  const csv = P.buildCsv([{
    invoiceNo: 'AB12345678',
    isoDate: '2026-11-18',
    period: '115-11',
    buyerTaxId: '24536806',
    targetTaxId: '24536806',
    sellerTaxId: '53128846',
    salesAmount: 100,
    taxAmount: 5,
    totalAmount: 105,
    randomCode: '1234',
    status: 'PASS',
    issues: [],
    rightQrStatus: 'OK',
    itemSummary: '=CMD|calc',
    source: 'demo',
    scannedAt: '2026-12-25T00:00:00Z'
  }]);
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  assert.ok(csv.includes("'=CMD|calc"));
});

test('real QR encode -> adaptive binarize -> jsQR decode round-trip', () => {
  const demos = P.buildDemoInvoices('24536806', '115-11');
  const payload = demos[0].leftRaw;
  const matrix = QrEncode(payload, 'raw', { ecc: 'low', border: 2 });
  const scale = 4;
  const size = matrix.length * scale;
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const mr = Math.floor(y / scale);
    for (let x = 0; x < size; x++) {
      const mc = Math.floor(x / scale);
      const dark = matrix[mr][mc];
      // Add subtle synthetic lighting gradient across receipt to test adaptive binarization
      const shade = Math.round(60 * (x / size));
      const v = dark ? Math.min(90, 20 + shade) : Math.max(150, 250 - shade);
      const p = (y * size + x) * 4;
      rgba[p] = v; rgba[p + 1] = v; rgba[p + 2] = v; rgba[p + 3] = 255;
    }
  }
  const bin = Q.adaptiveBinarize({ data: rgba, width: size, height: size }, 0.12);
  const decoded = jsQR(bin.data, bin.width, bin.height, { inversionAttempts: 'dontInvert' });
  assert.ok(decoded && decoded.data === payload, 'jsQR failed to decode adaptive-binarized e-Invoice QR');
});

test('history/index.json exists and is valid empty array on v001', () => {
  const rows = JSON.parse(read('history/index.json'));
  assert.ok(Array.isArray(rows));
  assert.deepEqual(readdirSync('history'), ['index.json', ...rows.map(r => r.version + '.html')]);
});
