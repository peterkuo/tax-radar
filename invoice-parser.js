'use strict';

(function (global) {
  const TAX_WEIGHTS = [1, 2, 1, 2, 1, 2, 4, 1];
  const LEFT_FIXED_LEN = 77;
  const ZERO_TAX_ID = '00000000';

  function digitSum(n) {
    return Math.floor(n / 10) + (n % 10);
  }

  /**
   * Taiwan Business Administration Number (統一編號) validator.
   * Implements the Ministry of Finance rule effective April 2023 (divisor 5).
   */
  function isValidTaxId(input) {
    const id = String(input || '').trim();
    if (!/^\d{8}$/.test(id)) return false;
    if (id === ZERO_TAX_ID) return false;
    let sum = 0;
    for (let i = 0; i < 8; i++) {
      sum += digitSum(Number(id[i]) * TAX_WEIGHTS[i]);
    }
    if (sum % 5 === 0) return true;
    if (id[6] === '7' && (sum + 1) % 5 === 0) return true;
    return false;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function pad3(n) {
    return String(n).padStart(3, '0');
  }

  /**
   * Convert ROC YYYMMDD (e.g. "1151118") to ISO YYYY-MM-DD and bimonthly period ("115-11").
   */
  function parseRocDate(roc) {
    const s = String(roc || '').trim();
    if (!/^\d{7}$/.test(s)) return null;
    const rocYear = Number(s.slice(0, 3));
    const month = Number(s.slice(3, 5));
    const day = Number(s.slice(5, 7));
    if (rocYear < 100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const year = rocYear + 1911;
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
      return null;
    }
    const startMonth = month % 2 === 1 ? month : month - 1;
    return {
      roc: s,
      rocYear,
      year,
      month,
      day,
      isoDate: `${year}-${pad2(month)}-${pad2(day)}`,
      period: `${pad3(rocYear)}-${pad2(startMonth)}`
    };
  }

  function periodOfDate(date = new Date()) {
    const rocYear = date.getFullYear() - 1911;
    const month = date.getMonth() + 1;
    const startMonth = month % 2 === 1 ? month : month - 1;
    return `${pad3(rocYear)}-${pad2(startMonth)}`;
  }

  function shiftPeriod(period, deltaBimonths) {
    const m = /^(\d{3})-(\d{2})$/.exec(String(period || ''));
    if (!m) return periodOfDate();
    const total = Number(m[1]) * 6 + Math.floor((Number(m[2]) - 1) / 2) + deltaBimonths;
    const rocYear = Math.floor(total / 6);
    const startMonth = (total % 6) * 2 + 1;
    return `${pad3(rocYear)}-${pad2(startMonth)}`;
  }

  function listPeriodsAround(anchor, before = 4, after = 1) {
    const list = [];
    for (let d = after; d >= -before; d--) {
      list.push(shiftPeriod(anchor, d));
    }
    return list;
  }

  function formatPeriodLabel(period, lang) {
    const m = /^(\d{3})-(\d{2})$/.exec(String(period || ''));
    if (!m) return String(period || '');
    const y = Number(m[1]);
    const sm = Number(m[2]);
    const em = sm + 1;
    if (lang === 'zh-TW' || lang === 'zh-CN') {
      return `${y}年 ${pad2(sm)}–${pad2(em)}月`;
    }
    return `ROC ${y} · ${pad2(sm)}–${pad2(em)}`;
  }

  function parseItemsTail(rawTail) {
    if (!rawTail) return [];
    const tokens = rawTail.split(':').filter((t) => t !== '');
    // Skip leading metadata pairs when present: keep triples (name, qty, price)
    const items = [];
    for (let i = 0; i + 2 < tokens.length; i += 3) {
      const name = tokens[i].trim();
      const qty = tokens[i + 1].trim();
      const price = tokens[i + 2].trim();
      if (!name) continue;
      if (/^-?\d+(\.\d+)?$/.test(qty) && /^-?\d+(\.\d+)?$/.test(price)) {
        items.push({ name, qty: Number(qty), price: Number(price) });
      }
    }
    return items;
  }

  function decodeMaybeBase64Utf8(str) {
    if (!str) return '';
    try {
      const binary = atob(str.trim());
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      }
      return str;
    } catch {
      return str;
    }
  }

  /**
   * Strict parser for Taiwan MoF e-Invoice LEFT QR code.
   * Fixed first 77 characters are deterministic per official spec.
   */
  function parseLeftQr(raw) {
    const text = String(raw || '').replace(/[\r\n]+$/g, '');
    if (text.length < LEFT_FIXED_LEN) {
      return { ok: false, reason: 'TOO_SHORT', rawLength: text.length };
    }
    const invoiceNo = text.slice(0, 10).toUpperCase();
    if (!/^[A-Z]{2}\d{8}$/.test(invoiceNo)) {
      return { ok: false, reason: 'BAD_TRACK_NUMBER', invoiceNo };
    }
    const dateInfo = parseRocDate(text.slice(10, 17));
    if (!dateInfo) {
      return { ok: false, reason: 'BAD_DATE', invoiceNo };
    }
    const randomCode = text.slice(17, 21);
    const salesHex = text.slice(21, 29);
    const totalHex = text.slice(29, 37);
    if (!/^[0-9A-Fa-f]{8}$/.test(salesHex) || !/^[0-9A-Fa-f]{8}$/.test(totalHex)) {
      return { ok: false, reason: 'BAD_AMOUNT_HEX', invoiceNo };
    }
    const salesAmount = parseInt(salesHex, 16);
    const totalAmount = parseInt(totalHex, 16);
    if (!Number.isSafeInteger(salesAmount) || !Number.isSafeInteger(totalAmount)) {
      return { ok: false, reason: 'BAD_AMOUNT_VALUE', invoiceNo };
    }
    const buyerTaxId = text.slice(37, 45);
    const sellerTaxId = text.slice(45, 53);
    if (!/^\d{8}$/.test(buyerTaxId) || !/^\d{8}$/.test(sellerTaxId)) {
      return { ok: false, reason: 'BAD_TAX_ID_FORMAT', invoiceNo };
    }
    const verifyCode = text.slice(53, 77);
    // B2C receipts without buyer Tax ID often encode salesAmount as 00000000; avoid misreporting total as tax.
    const taxAmount = (buyerTaxId === ZERO_TAX_ID && salesAmount === 0) ? 0 : Math.max(0, totalAmount - salesAmount);

    // Optional tail after position 77: :custom:itemCount:totalItemCount:encoding:item1:qty1:price1...
    let items = [];
    let encodingFlag = null;
    if (text.length > LEFT_FIXED_LEN && text[LEFT_FIXED_LEN] === ':') {
      const parts = text.slice(LEFT_FIXED_LEN + 1).split(':');
      // Spec positions: [0]=custom, [1]=thisCount, [2]=totalCount, [3]=encoding (0=Big5, 1=UTF-8, 2=Base64)
      if (parts.length >= 4 && /^[012]$/.test(parts[3])) {
        encodingFlag = parts[3];
        let itemParts = parts.slice(4);
        if (encodingFlag === '2') {
          itemParts = itemParts.map((p, idx) => (idx % 3 === 0 ? decodeMaybeBase64Utf8(p) : p));
        }
        items = parseItemsTail(itemParts.join(':'));
      }
    }

    return {
      ok: true,
      invoiceNo,
      track: invoiceNo.slice(0, 2),
      number: invoiceNo.slice(2),
      rocDate: dateInfo.roc,
      isoDate: dateInfo.isoDate,
      period: dateInfo.period,
      randomCode,
      salesAmount,
      totalAmount,
      taxAmount,
      buyerTaxId,
      sellerTaxId,
      verifyCode,
      encodingFlag,
      items,
      hasFixed77: true
    };
  }

  /**
   * Fault-tolerant parser for Taiwan MoF e-Invoice RIGHT QR code (starts with "**").
   * Never throws; missing or garbled right QR gracefully degrades.
   */
  function parseRightQr(raw) {
    if (!raw) return { ok: false, degraded: true, items: [], reason: 'MISSING' };
    const text = String(raw).trim();
    if (!text.startsWith('**')) {
      return { ok: false, degraded: true, items: [], reason: 'NOT_RIGHT_QR' };
    }
    const items = parseItemsTail(text.slice(2));
    return {
      ok: items.length > 0,
      degraded: items.length === 0,
      items,
      rawSummary: text.slice(2, 120)
    };
  }

  function isLeftQrCandidate(raw) {
    const text = String(raw || '');
    return text.length >= LEFT_FIXED_LEN && /^[A-Za-z]{2}\d{15}/.test(text);
  }

  function isRightQrCandidate(raw) {
    return String(raw || '').trim().startsWith('**');
  }

  function mergeLeftAndRight(leftRaw, rightRaw) {
    const left = parseLeftQr(leftRaw);
    if (!left.ok) return { ok: false, error: left.reason, left };
    const right = parseRightQr(rightRaw);
    const items = [...left.items];
    for (const item of right.items) {
      if (!items.some((x) => x.name === item.name && x.qty === item.qty && x.price === item.price)) {
        items.push(item);
      }
    }
    return {
      ok: true,
      invoice: {
        ...left,
        items,
        itemSummary: items.map((x) => `${x.name}×${x.qty}`).join(', '),
        rightQrStatus: right.ok ? 'OK' : (rightRaw ? 'DEGRADED' : 'MISSING')
      }
    };
  }

  /**
   * Evaluate a parsed invoice against target tax ID, period, and dedup index.
   * Returns primary status + full list of issue codes so combined errors are visible.
   */
  function evaluateInvoice(invoice, context = {}) {
    const targetTaxId = String(context.targetTaxId || '').trim();
    const targetPeriod = String(context.targetPeriod || periodOfDate()).trim();
    const allowPrevPeriod = Boolean(context.allowPrevPeriod);
    const isDuplicate = Boolean(context.isDuplicate);
    const duplicateInfo = context.duplicateInfo || null;
    const issues = [];

    const hasValidTarget = isValidTaxId(targetTaxId);

    if (isDuplicate) {
      issues.push('DUPLICATE');
    }

    if (invoice.buyerTaxId === ZERO_TAX_ID) {
      issues.push('MISSING_TAX_ID');
    } else if (!isValidTaxId(invoice.buyerTaxId)) {
      issues.push('INVALID_BUYER_ID');
    }

    if (!hasValidTarget) {
      issues.push('NO_TARGET_TAX_ID');
    } else if (invoice.buyerTaxId !== ZERO_TAX_ID && invoice.buyerTaxId !== targetTaxId) {
      issues.push('WRONG_TAX_ID');
    }

    const prevPeriod = shiftPeriod(targetPeriod, -1);
    const periodOk = invoice.period === targetPeriod || (allowPrevPeriod && invoice.period === prevPeriod);
    if (!periodOk) {
      issues.push('PERIOD_MISMATCH');
    }

    let status = 'PASS';
    if (issues.includes('DUPLICATE')) status = 'DUPLICATE';
    else if (issues.includes('MISSING_TAX_ID')) status = 'MISSING_TAX_ID';
    else if (issues.includes('NO_TARGET_TAX_ID')) status = 'NO_TARGET_TAX_ID';
    else if (issues.includes('WRONG_TAX_ID')) status = 'WRONG_TAX_ID';
    else if (issues.includes('INVALID_BUYER_ID')) status = 'INVALID_BUYER_ID';
    else if (issues.includes('PERIOD_MISMATCH')) status = 'PERIOD_MISMATCH';

    return {
      status,
      ok: issues.length === 0,
      issues,
      degradedRightQr: invoice.rightQrStatus !== 'OK',
      targetTaxId,
      targetPeriod,
      duplicateInfo
    };
  }

  function toHex8(amount) {
    return Math.max(0, Math.round(amount)).toString(16).toUpperCase().padStart(8, '0');
  }

  function buildFakeLeftPayload(opts) {
    const period = opts.period || periodOfDate();
    const [ry, sm] = period.split('-');
    const rocDate = `${ry}${sm}${pad2(opts.day || 15)}`;
    const verify = 'ABcd1234EFgh5678IJkl9012';
    const tail = opts.items && opts.items.length
      ? `::${opts.items.length}:${opts.items.length}:1:${opts.items.map((x) => `${x.name}:${x.qty}:${x.price}`).join(':')}`
      : '';
    return (
      `${opts.invoiceNo}${rocDate}${opts.randomCode || '4829'}` +
      `${toHex8(opts.salesAmount)}${toHex8(opts.totalAmount)}` +
      `${opts.buyerTaxId}${opts.sellerTaxId || '22099131'}${verify}${tail}`
    );
  }

  function buildDemoInvoices(targetTaxId, targetPeriod) {
    const safeTarget = isValidTaxId(targetTaxId) ? targetTaxId : '24536806';
    const period = /^\d{3}-\d{2}$/.test(targetPeriod || '') ? targetPeriod : periodOfDate();
    const prevPeriod = shiftPeriod(period, -1);
    const oldPeriod = shiftPeriod(period, -2);
    const presets = [
      {
        id: 'pass',
        labelKey: 'demoPass',
        invoiceNo: 'TR10000101',
        day: 12,
        period,
        salesAmount: 800,
        totalAmount: 840,
        buyerTaxId: safeTarget,
        sellerTaxId: '22099131',
        sellerName: 'TaiOne Paper Co.',
        items: [{ name: 'A4 Paper', qty: 2, price: 210 }, { name: 'Ink', qty: 1, price: 420 }],
        rightRaw: '**Stapler:1:120:Folder:3:40',
        corruptRight: false
      },
      {
        id: 'missing',
        labelKey: 'demoMissing',
        invoiceNo: 'TR10000202',
        day: 14,
        period,
        salesAmount: 362,
        totalAmount: 380,
        buyerTaxId: ZERO_TAX_ID,
        sellerTaxId: '22099131',
        sellerName: 'Corner Cafe',
        items: [{ name: 'Coffee', qty: 2, price: 190 }],
        rightRaw: '**Bag:1:0',
        corruptRight: false
      },
      {
        id: 'wrong',
        labelKey: 'demoWrong',
        invoiceNo: 'TR10000303',
        day: 16,
        period,
        salesAmount: 1200,
        totalAmount: 1260,
        buyerTaxId: safeTarget === '04595257' ? '24536806' : '04595257',
        sellerTaxId: '20828393',
        sellerName: 'Metro Office Supply',
        items: [{ name: 'Toner', qty: 1, price: 1260 }],
        rightRaw: '**Cable:1:260',
        corruptRight: false
      },
      {
        id: 'period',
        labelKey: 'demoPeriod',
        invoiceNo: 'TR10000404',
        day: 8,
        period: oldPeriod,
        salesAmount: 500,
        totalAmount: 525,
        buyerTaxId: safeTarget,
        sellerTaxId: '16606102',
        sellerName: 'Express Courier',
        items: [{ name: 'Freight', qty: 1, price: 525 }],
        rightRaw: '**Box:1:25',
        corruptRight: false
      },
      {
        id: 'degraded',
        labelKey: 'demoDegraded',
        invoiceNo: 'TR10000505',
        day: 19,
        period,
        salesAmount: 248,
        totalAmount: 260,
        buyerTaxId: safeTarget,
        sellerTaxId: '22099131',
        sellerName: 'QuickMart',
        items: [{ name: 'Tape', qty: 2, price: 130 }],
        rightRaw: '**GARBLED_RECEIPT_FOLD',
        corruptRight: true
      },
      {
        id: 'prev',
        labelKey: 'demoPrev',
        invoiceNo: 'TR10000606',
        day: 25,
        period: prevPeriod,
        salesAmount: 600,
        totalAmount: 630,
        buyerTaxId: safeTarget,
        sellerTaxId: '23999114',
        sellerName: 'City Taxi Fleet',
        items: [{ name: 'Trip', qty: 1, price: 630 }],
        rightRaw: '**Receipt:1:630',
        corruptRight: false
      }
    ];
    return presets.map((p) => ({
      ...p,
      leftRaw: buildFakeLeftPayload(p)
    }));
  }

  function csvCell(value) {
    let s = String(value ?? '');
    // Prevent spreadsheet formula injection (=, +, -, @, tab, CR)
    if (/^[=+\-@\t\r]/.test(s)) {
      s = "'" + s;
    }
    if (/[",\r\n]/.test(s)) {
      s = '"' + s.replaceAll('"', '""') + '"';
    }
    return s;
  }

  function buildCsv(records, headers) {
    const h = headers || [
      'InvoiceNo', 'Date', 'Period', 'BuyerTaxId', 'TargetTaxId', 'SellerTaxId',
      'SalesAmount', 'TaxAmount', 'TotalAmount', 'RandomCode', 'Status',
      'Issues', 'RightQR', 'Items', 'Source', 'ScannedAt'
    ];
    const lines = [h.map(csvCell).join(',')];
    for (const r of records) {
      lines.push([
        r.invoiceNo,
        r.isoDate,
        r.period,
        r.buyerTaxId,
        r.targetTaxId || '',
        r.sellerTaxId,
        r.salesAmount,
        r.taxAmount,
        r.totalAmount,
        r.randomCode,
        r.status,
        (r.issues || []).join('|'),
        r.rightQrStatus || 'MISSING',
        r.itemSummary || '',
        r.source || 'camera',
        r.scannedAt || ''
      ].map(csvCell).join(','));
    }
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  const api = {
    LEFT_FIXED_LEN,
    ZERO_TAX_ID,
    isValidTaxId,
    parseRocDate,
    periodOfDate,
    shiftPeriod,
    listPeriodsAround,
    formatPeriodLabel,
    parseLeftQr,
    parseRightQr,
    isLeftQrCandidate,
    isRightQrCandidate,
    mergeLeftAndRight,
    evaluateInvoice,
    buildDemoInvoices,
    buildCsv,
    csvCell
  };

  global.InvoiceParser = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
