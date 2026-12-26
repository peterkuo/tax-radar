'use strict';

(function (global) {
  function drawRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  /**
   * Generate a clean red-box rejection card PNG (no raw receipt photo retained!).
   * Designed for pasting directly into LINE/chat to request invoice re-issue or review.
   */
  function renderRejectCardCanvas(records, meta, t) {
    const issuesList = records.length ? records : [];
    const width = 1080;
    const rowHeight = 228;
    const headerH = 200;
    const footerH = 110;
    const height = Math.max(580, headerH + issuesList.length * rowHeight + footerH + 40);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    // Warm paper background
    ctx.fillStyle = '#f4f2eb';
    ctx.fillRect(0, 0, width, height);

    // Top banner strip
    ctx.fillStyle = '#b83a2d';
    ctx.fillRect(0, 0, width, 16);

    // Header
    ctx.fillStyle = '#24302a';
    ctx.font = 'bold 42px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(t.cardTitle, 56, 86);

    ctx.fillStyle = '#5a665f';
    ctx.font = '24px system-ui, sans-serif';
    const sub = `${t.cardTarget}: ${meta.targetTaxId || '—'}   ·   ${t.cardPeriod}: ${meta.targetPeriod || '—'}`;
    ctx.fillText(sub, 56, 132);

    // Count pill on right
    const badgeText = `${issuesList.length} ${t.cardCountUnit}`;
    ctx.font = 'bold 26px system-ui, sans-serif';
    const bw = ctx.measureText(badgeText).width + 44;
    drawRoundRect(ctx, width - 56 - bw, 52, bw, 56, 28);
    ctx.fillStyle = '#f7e4e2';
    ctx.fill();
    ctx.strokeStyle = '#b83a2d';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#b83a2d';
    ctx.textAlign = 'center';
    ctx.fillText(badgeText, width - 56 - bw / 2, 89);

    // Divider
    ctx.strokeStyle = '#d4d0c4';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(56, 164);
    ctx.lineTo(width - 56, 164);
    ctx.stroke();

    // Issue rows with red highlight boxes around offending fields
    issuesList.forEach((rec, idx) => {
      const y = headerH + idx * rowHeight;
      drawRoundRect(ctx, 56, y, width - 112, rowHeight - 24, 18);
      ctx.fillStyle = '#fffef9';
      ctx.fill();
      ctx.strokeStyle = '#b83a2d';
      ctx.lineWidth = 4;
      ctx.stroke();

      // Index + Invoice Track No.
      ctx.textAlign = 'left';
      ctx.fillStyle = '#b83a2d';
      ctx.font = 'bold 22px system-ui, sans-serif';
      const issueNames = (rec.issues || [rec.status]).map((code) => t.issueLabel(code)).join(' · ');
      ctx.fillText(`#${idx + 1}  ${issueNames}`, 88, y + 46);

      ctx.fillStyle = '#1e2723';
      ctx.font = 'bold 34px ui-monospace, monospace';
      ctx.fillText(`${rec.invoiceNo.slice(0, 2)}-${rec.invoiceNo.slice(2)}`, 88, y + 96);

      // Amount right-aligned
      ctx.textAlign = 'right';
      ctx.fillStyle = '#24302a';
      ctx.font = 'bold 32px ui-monospace, monospace';
      ctx.fillText(`NT$ ${Number(rec.totalAmount || 0).toLocaleString('en-US')}`, width - 88, y + 96);

      // Red-boxed detail chips
      ctx.textAlign = 'left';
      const badTax = rec.issues?.some((c) => ['MISSING_TAX_ID', 'WRONG_TAX_ID', 'INVALID_BUYER_ID'].includes(c));
      const badPeriod = rec.issues?.includes('PERIOD_MISMATCH');
      const badDup = rec.issues?.includes('DUPLICATE');

      let cx = 88;
      const cy = y + 124;
      const chips = [
        { label: `${t.cardBuyer}: ${rec.buyerTaxId}`, alert: badTax },
        { label: `${t.cardPeriod}: ${rec.period} (${rec.isoDate})`, alert: badPeriod },
        { label: `${t.cardSeller}: ${rec.sellerTaxId}`, alert: false }
      ];
      if (badDup) {
        chips.push({ label: t.cardDupTag, alert: true });
      }
      ctx.font = 'bold 19px ui-monospace, monospace';
      for (const chip of chips) {
        const cw = ctx.measureText(chip.label).width + 22;
        if (cx + cw > width - 82) break;
        drawRoundRect(ctx, cx, cy, cw, 38, 8);
        ctx.fillStyle = chip.alert ? '#fde8e6' : '#efefea';
        ctx.fill();
        ctx.strokeStyle = chip.alert ? '#b83a2d' : '#c9c6ba';
        ctx.lineWidth = chip.alert ? 3 : 1.5;
        ctx.stroke();
        ctx.fillStyle = chip.alert ? '#9c2519' : '#3a4640';
        ctx.fillText(chip.label, cx + 11, cy + 25);
        cx += cw + 10;
      }

      // Action suggestion line
      ctx.fillStyle = '#47544d';
      ctx.font = '20px system-ui, sans-serif';
      ctx.fillText(t.cardAdvice(rec), 88, y + 186);
    });

    // Privacy footer stamp
    const fy = height - 68;
    ctx.strokeStyle = '#d4d0c4';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(56, fy - 24);
    ctx.lineTo(width - 56, fy - 24);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#1d5b4c';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText(t.cardPrivacy, 56, fy + 10);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#6c7771';
    ctx.font = '20px ui-monospace, monospace';
    ctx.fillText(`TaxRadar ${meta.release || 'v001'} · by TaiOne · ${new Date().toISOString().slice(0, 10)}`, width - 56, fy + 10);

    return canvas;
  }

  function downloadCanvasPng(canvas, filename) {
    return new Promise((resolve) => {
      if (canvas.toBlob) {
        canvas.toBlob((blob) => {
          if (!blob) return resolve(false);
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          resolve(true);
        }, 'image/png');
      } else {
        const a = document.createElement('a');
        a.href = canvas.toDataURL('image/png');
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        resolve(true);
      }
    });
  }

  function copyCanvasPng(canvas) {
    return new Promise((resolve) => {
      if (!canvas?.toBlob || typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        return resolve(false);
      }
      canvas.toBlob(async (blob) => {
        if (!blob) return resolve(false);
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          resolve(true);
        } catch {
          resolve(false);
        }
      }, 'image/png');
    });
  }

  const api = { renderRejectCardCanvas, downloadCanvasPng, copyCanvasPng };
  global.CardExport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
