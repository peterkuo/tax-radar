'use strict';

(function (global) {
  /**
   * Bradley-Roth adaptive thresholding using a 32-bit integral image.
   * Handles crumpled thermal paper shadows, glare gradients, and faded ink.
   */
  function adaptiveBinarize(imageData, t = 0.12) {
    const { width, height, data } = imageData;
    const len = width * height;
    const gray = new Uint8Array(len);
    const integral = new Uint32Array(len);

    for (let y = 0; y < height; y++) {
      let rowSum = 0;
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const p = (rowOff + x) * 4;
        const g = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
        gray[rowOff + x] = g;
        rowSum += g;
        integral[rowOff + x] = y === 0 ? rowSum : integral[rowOff - width + x] + rowSum;
      }
    }

    const s = Math.max(11, (Math.round(Math.min(width, height) / 8) | 1));
    const half = s >> 1;
    const factor = 1 - t;
    const out = new Uint8ClampedArray(len * 4);

    for (let y = 0; y < height; y++) {
      const y1 = Math.max(0, y - half);
      const y2 = Math.min(height - 1, y + half);
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const x1 = Math.max(0, x - half);
        const x2 = Math.min(width - 1, x + half);
        const count = (x2 - x1 + 1) * (y2 - y1 + 1);
        let sum = integral[y2 * width + x2];
        if (x1 > 0) sum -= integral[y2 * width + (x1 - 1)];
        if (y1 > 0) sum -= integral[(y1 - 1) * width + x2];
        if (x1 > 0 && y1 > 0) sum += integral[(y1 - 1) * width + (x1 - 1)];
        const val = gray[rowOff + x] * count < sum * factor ? 0 : 255;
        const p = (rowOff + x) * 4;
        out[p] = val;
        out[p + 1] = val;
        out[p + 2] = val;
        out[p + 3] = 255;
      }
    }
    return { data: out, width, height };
  }

  const ROI_LAYOUT = { padX: 0.04, padY: 0.16, gap: 0.02 };

  /**
   * Dual-ROI boxes positioned for side-by-side Taiwan e-Invoice QR codes.
   * Aligned with .roi-overlay CSS padding (16% 4%) and gap (2%).
   */
  function computeRoiBoxes(width, height) {
    const padX = Math.round(width * ROI_LAYOUT.padX);
    const padY = Math.round(height * ROI_LAYOUT.padY);
    const roiH = Math.round(height * (1 - ROI_LAYOUT.padY * 2));
    const gap = Math.round(width * ROI_LAYOUT.gap);
    const halfW = Math.floor((width - padX * 2 - gap) / 2);
    return {
      left: { x: padX, y: padY, w: Math.max(32, halfW), h: Math.max(32, roiH) },
      right: { x: padX + halfW + gap, y: padY, w: Math.max(32, halfW), h: Math.max(32, roiH) },
      full: { x: 0, y: 0, w: width, h: height }
    };
  }

  let sharedDetector = null;
  function getBarcodeDetector() {
    if (sharedDetector !== null) return sharedDetector;
    if (typeof global.BarcodeDetector === 'function') {
      try {
        sharedDetector = new global.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        sharedDetector = false;
      }
    } else {
      sharedDetector = false;
    }
    return sharedDetector;
  }

  function decodeWithJsQr(imageData, binarized) {
    const jsQR = global.jsQR;
    if (typeof jsQR !== 'function') return null;
    const hit = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'dontInvert'
    });
    if (hit && hit.data) return hit.data;
    if (binarized) {
      const bin = adaptiveBinarize(imageData, 0.12);
      const hitBin = jsQR(bin.data, bin.width, bin.height, {
        inversionAttempts: 'attemptBoth'
      });
      if (hitBin && hitBin.data) return hitBin.data;
    }
    return null;
  }

  function cropToCanvas(srcCanvas, box, scratch) {
    scratch.width = box.w;
    scratch.height = box.h;
    const ctx = scratch.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(srcCanvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
    return ctx.getImageData(0, 0, box.w, box.h);
  }

  async function detectMultiNative(canvas) {
    const detector = getBarcodeDetector();
    if (!detector) return [];
    try {
      const hits = await detector.detect(canvas);
      return hits.map((h) => h.rawValue).filter(Boolean);
    } catch {
      return [];
    }
  }

  /**
   * Dual-ROI + adaptive binarization + native BarcodeDetector / local jsQR fallback.
   * Immediately discriminates LEFT (MoF fixed 77+) vs RIGHT ("**...") QR strings.
   */
  async function decodeDualQrFromCanvas(srcCanvas, options = {}) {
    const parser = global.InvoiceParser;
    const enhance = options.enhance !== false;
    const useNative = options.useNative !== false;
    const width = srcCanvas.width;
    const height = srcCanvas.height;
    if (!width || !height) return { leftRaw: null, rightRaw: null, engine: 'none', elapsedMs: 0 };

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let leftRaw = null;
    let rightRaw = null;
    let engine = 'jsQR';

    const absorb = (text) => {
      if (!text) return;
      if (!leftRaw && parser.isLeftQrCandidate(text)) leftRaw = text;
      else if (!rightRaw && parser.isRightQrCandidate(text)) rightRaw = text;
    };

    if (useNative) {
      const nativeHits = await detectMultiNative(srcCanvas);
      if (nativeHits.length) {
        for (const h of nativeHits) absorb(h);
        if (leftRaw) engine = 'BarcodeDetector';
      }
    }

    if ((!leftRaw || !rightRaw) && typeof document !== 'undefined') {
      const scratch = document.createElement('canvas');
      const boxes = computeRoiBoxes(width, height);

      if (!leftRaw) {
        const leftData = cropToCanvas(srcCanvas, boxes.left, scratch);
        const found = decodeWithJsQr(leftData, enhance);
        absorb(found);
        if (found) engine = enhance ? 'jsQR+adaptive' : 'jsQR';
      }
      if (!rightRaw) {
        const rightData = cropToCanvas(srcCanvas, boxes.right, scratch);
        absorb(decodeWithJsQr(rightData, enhance));
      }
      // Fallback: try full frame once if left ROI missed (e.g. phone held sideways or zoomed)
      if (!leftRaw) {
        const fullData = cropToCanvas(srcCanvas, boxes.full, scratch);
        const found = decodeWithJsQr(fullData, enhance);
        absorb(found);
        if (found && engine === 'none') engine = enhance ? 'jsQR+adaptive' : 'jsQR';
      }
      // Immediately clear scratch pixel memory ("burn after read")
      scratch.width = 0;
      scratch.height = 0;
    }

    const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
    return { leftRaw, rightRaw, engine, elapsedMs };
  }

  function drawQrOnCanvas(ctx, text, x, y, size) {
    const encoder = global.QrEncode;
    if (typeof encoder !== 'function') return;
    const matrix = encoder(text, 'raw', { ecc: 'low', border: 2 });
    const count = matrix.length;
    const cell = size / count;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#141917';
    for (let r = 0; r < count; r++) {
      const row = matrix[r];
      for (let c = 0; c < count; c++) {
        if (row[c]) {
          ctx.fillRect(
            Math.floor(x + c * cell),
            Math.floor(y + r * cell),
            Math.ceil(cell),
            Math.ceil(cell)
          );
        }
      }
    }
  }

  /**
   * Render a realistic Taiwan thermal e-Invoice with REAL scannable dual QR codes
   * onto a Canvas so desktop/headless users can test the full decoding pipeline.
   */
  function renderDemoInvoiceCanvas(canvas, demo, options = {}) {
    const wrinkle = Number(options.wrinkle || 0); // 0..100
    const showBinarized = Boolean(options.showBinarized);
    const w = 640;
    const h = 420;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    // Desk backdrop
    ctx.fillStyle = '#202b27';
    ctx.fillRect(0, 0, w, h);

    // Thermal paper receipt card
    const rx = 28, ry = 18, rw = w - 56, rh = h - 36;
    ctx.fillStyle = '#faf8f2';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = '#d4d0c4';
    ctx.lineWidth = 2;
    ctx.strokeRect(rx, ry, rw, rh);

    // Header text matching Taiwan e-Invoice proof sheet layout
    ctx.fillStyle = '#1e2723';
    ctx.textAlign = 'center';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText(demo.sellerName || 'Sample Store', w / 2, ry + 32);
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.fillText(`電子發票證明聯  ${demo.invoiceNo.slice(0, 2)}-${demo.invoiceNo.slice(2)}`, w / 2, ry + 62);
    ctx.font = '14px ui-monospace, monospace';
    ctx.fillStyle = '#3b4640';
    ctx.fillText(
      `期別 ${demo.period}   總計 NT$${demo.totalAmount}   買方 ${demo.buyerTaxId}   賣方 ${demo.sellerTaxId}`,
      w / 2,
      ry + 88
    );

    // Left and Right REAL scannable QR codes positioned inside the dual-ROI area
    const qrSize = 200;
    const qrY = ry + 108;
    const leftX = Math.round(w / 2 - qrSize - 26);
    const rightX = Math.round(w / 2 + 26);

    drawQrOnCanvas(ctx, demo.leftRaw, leftX, qrY, qrSize);
    drawQrOnCanvas(ctx, demo.rightRaw, rightX, qrY, qrSize);

    if (demo.corruptRight) {
      // Simulate torn/smudged thermal ink on RIGHT QR only to demonstrate fallback degradation
      ctx.fillStyle = 'rgba(218, 212, 198, 0.92)';
      ctx.fillRect(rightX + 8, qrY + 26, qrSize - 16, qrSize - 52);
      ctx.fillStyle = '#9a3b2e';
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.fillText('右碼破損模擬', rightX + qrSize / 2, qrY + qrSize / 2);
    }

    // Subtle labels under each QR
    ctx.fillStyle = '#5c6660';
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText('LEFT QR · 77+ CHARS', leftX + qrSize / 2, qrY + qrSize + 22);
    ctx.fillText('RIGHT QR · ITEMS', rightX + qrSize / 2, qrY + qrSize + 22);

    ctx.fillStyle = '#737d77';
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText('DEMO SAMPLE · 100% LOCAL · NO REAL TAX DATA', w / 2, ry + rh - 18);

    // Optional thermal paper wrinkle/shadow gradient simulation
    if (wrinkle > 0) {
      const alpha = (wrinkle / 100) * 0.58;
      const grad = ctx.createLinearGradient(rx, ry, rx + rw, ry + rh);
      grad.addColorStop(0, `rgba(60, 56, 48, ${alpha * 0.65})`);
      grad.addColorStop(0.28, `rgba(255, 255, 255, ${alpha * 0.2})`);
      grad.addColorStop(0.52, `rgba(45, 42, 36, ${alpha * 0.85})`);
      grad.addColorStop(0.76, `rgba(255, 255, 255, ${alpha * 0.15})`);
      grad.addColorStop(1, `rgba(55, 50, 42, ${alpha * 0.6})`);
      ctx.fillStyle = grad;
      ctx.fillRect(rx, ry, rw, rh);

      // Draw a few diagonal crease shadow lines
      ctx.strokeStyle = `rgba(38, 34, 28, ${alpha * 0.5})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(rx + 10, qrY + 45);
      ctx.lineTo(rx + rw - 10, qrY + 95);
      ctx.moveTo(rx + 40, qrY + 150);
      ctx.lineTo(rx + rw - 20, qrY + 120);
      ctx.stroke();
    }

    if (showBinarized) {
      const img = ctx.getImageData(0, 0, w, h);
      const bin = adaptiveBinarize(img, 0.12);
      ctx.putImageData(new ImageData(bin.data, w, h), 0, 0);
    }
  }

  const api = {
    ROI_LAYOUT,
    adaptiveBinarize,
    computeRoiBoxes,
    decodeDualQrFromCanvas,
    renderDemoInvoiceCanvas
  };

  global.QrPipeline = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
