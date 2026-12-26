'use strict';

(() => {
  const el = id => document.getElementById(id);
  const langStorageKey = 'tax-radar.language';
  const P = window.InvoiceParser;
  const Q = window.QrPipeline;
  const S = window.TaxRadarStorage;
  const C = window.CardExport;

  // Global escape hatch so unexpected errors never leave a blank dead screen.
  const fatalBanner = el('fatalBanner');
  function showFatal() {
    if (fatalBanner) fatalBanner.hidden = false;
  }
  window.addEventListener('error', showFatal);
  window.addEventListener('unhandledrejection', showFatal);
  el('reloadApp').onclick = () => location.reload();

  const language = el('language');
  const helpDialog = el('helpDialog');
  const cardDialog = el('cardDialog');
  const stageCanvas = el('stageCanvas');
  const cameraVideo = el('cameraVideo');
  const roiOverlay = el('roiOverlay');
  const flashFrame = el('flashFrame');

  const dedupStore = S.createDedupStore();
  let prefs = S.loadPrefs();

  // Language selection strictly following webapp-kit priority.
  let choice = matchLanguage(new URLSearchParams(location.search).get('lang'));
  try { choice ||= matchLanguage(localStorage.getItem(langStorageKey)); } catch {}
  language.add(new Option('', 'auto'));
  for (const [code, text] of Object.entries(messages)) {
    language.add(new Option(text.name, code));
  }

  // Runtime state: mobile/touch devices default to camera-first; desktop defaults to demo
  const isMobileFirst = Boolean(window.matchMedia?.('(max-width: 900px), (pointer: coarse)')?.matches);
  let mode = isMobileFirst ? 'camera' : 'demo'; // 'demo' | 'camera'
  let activeDemoId = 'pass';
  let sessionRecords = [];
  let undoBackup = null;
  let camStream = null;
  let camTimer = null;
  let scanningBusy = false;
  let lastCamHit = { invoiceNo: '', at: 0 };
  let lastCardCanvas = null;
  let lastCardFilename = 'tax-radar-rejection.png';
  let toastTimer = null;
  let flashTimer = null;
  let audioCtx = null;

  const currentLang = () => document.documentElement.lang || 'en';
  const t = () => messages[currentLang()] || messages.en;

  function showToast(msg) {
    const node = el('toast');
    node.textContent = msg;
    node.hidden = false;
    try { if (node.showPopover) node.showPopover(); } catch {}
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try { if (node.hidePopover) node.hidePopover(); } catch {}
      node.hidden = true;
    }, 2200);
  }

  function updateBusyFlag() {
    window.__taxRadarBusy = Boolean(camStream || sessionRecords.length > 0);
  }

  function issueLabel(code) {
    const dict = t();
    switch (code) {
      case 'PASS': return dict.statusPass;
      case 'MISSING_TAX_ID': return dict.statusMissing;
      case 'NO_TARGET_TAX_ID': return dict.statusNoTarget;
      case 'WRONG_TAX_ID': return dict.statusWrong;
      case 'INVALID_BUYER_ID': return dict.statusInvalid;
      case 'DUPLICATE': return dict.statusDup;
      case 'PERIOD_MISMATCH': return dict.statusPeriod;
      default: return code;
    }
  }

  function buildCardAdvice(rec) {
    const isZh = currentLang() === 'zh-TW';
    const target = prefs.targetTaxId || '________';
    const parts = [];
    if (rec.issues?.includes('DUPLICATE')) {
      parts.push(isZh ? '此發票字軌已請過款，請確認是否重複申報。' : 'Already claimed earlier — verify before reimbursing.');
    }
    if (rec.issues?.includes('MISSING_TAX_ID')) {
      parts.push(isZh ? `未登打買方統編，請向店家作廢重開統編 ${target}。` : `Missing buyer Tax ID — request re-issue with ${target}.`);
    }
    if (rec.issues?.includes('NO_TARGET_TAX_ID')) {
      parts.push(isZh ? '尚未設定 8 碼公司統編，無法確認此發票是否歸屬本公司。' : 'Set your 8-digit company Tax ID first to verify this invoice.');
    }
    if (rec.issues?.includes('WRONG_TAX_ID')) {
      parts.push(isZh ? `統編誤開為 ${rec.buyerTaxId}，應為 ${target}。` : `Wrong buyer Tax ID (${rec.buyerTaxId}); expected ${target}.`);
    }
    if (rec.issues?.includes('INVALID_BUYER_ID')) {
      parts.push(isZh ? `買方統編 ${rec.buyerTaxId} 檢查碼異常，請核對紙本。` : `Buyer Tax ID ${rec.buyerTaxId} fails checksum.`);
    }
    if (rec.issues?.includes('PERIOD_MISMATCH')) {
      parts.push(isZh ? `開立期別 ${rec.period} 與申報期別 ${prefs.targetPeriod} 不符。` : `Period ${rec.period} does not match target ${prefs.targetPeriod}.`);
    }
    if (!parts.length) {
      parts.push(isZh ? '請核對發票明細。' : 'Please review invoice details.');
    }
    return parts.join(' ');
  }

  function playFeedback(status) {
    if (prefs.vibrate && typeof navigator.vibrate === 'function') {
      try {
        if (status === 'PASS') navigator.vibrate(45);
        else if (status === 'DUPLICATE') navigator.vibrate([70, 50, 70]);
        else navigator.vibrate([120, 60, 120]);
      } catch {}
    }
    if (!prefs.sound) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const now = audioCtx.currentTime;
      const playTone = (freq, start, dur, type = 'sine', gainVal = 0.08) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + start);
        gain.gain.setValueAtTime(0.0001, now + start);
        gain.gain.linearRampToValueAtTime(gainVal, now + start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + start);
        osc.stop(now + start + dur + 0.02);
      };
      // One-shot short feedback tones only — never silent keep-alive audio.
      if (status === 'PASS') {
        playTone(880, 0, 0.08);
        playTone(1320, 0.085, 0.11);
      } else if (status === 'DUPLICATE') {
        playTone(460, 0, 0.09, 'triangle');
        playTone(340, 0.12, 0.13, 'triangle');
      } else if (status === 'PERIOD_MISMATCH') {
        playTone(540, 0, 0.12, 'triangle');
        playTone(390, 0.13, 0.14, 'triangle');
      } else {
        playTone(240, 0, 0.24, 'sawtooth', 0.06);
      }
    } catch {}
  }

  function flashStage(status) {
    flashFrame.className = 'flash-frame';
    if (status === 'PASS') flashFrame.classList.add('flash-ok');
    else if (status === 'DUPLICATE') flashFrame.classList.add('flash-dup');
    else if (status === 'PERIOD_MISMATCH') flashFrame.classList.add('flash-period');
    else flashFrame.classList.add('flash-bad');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { flashFrame.className = 'flash-frame'; }, 650);
  }

  function syncPeriodOptions() {
    const defaultPeriod = P.periodOfDate();
    if (!/^\d{3}-\d{2}$/.test(prefs.targetPeriod || '')) {
      prefs.targetPeriod = defaultPeriod;
    }
    const sel = el('targetPeriod');
    const prevVal = prefs.targetPeriod;
    sel.replaceChildren();
    const list = P.listPeriodsAround(defaultPeriod, 4, 1);
    if (!list.includes(prevVal)) list.unshift(prevVal);
    for (const p of list) {
      sel.add(new Option(P.formatPeriodLabel(p, currentLang()), p));
    }
    sel.value = prevVal;
  }

  function updateTaxBadge() {
    const val = el('targetTaxId').value.trim();
    const badge = el('taxCheckBadge');
    const bar = el('settingsBar');
    const dict = t();
    badge.className = 'tax-badge';
    if (!val) {
      badge.textContent = dict.taxEmpty;
      bar?.classList.add('needs-tax');
    } else if (P.isValidTaxId(val)) {
      badge.textContent = dict.taxValid;
      badge.classList.add('ok');
      bar?.classList.remove('needs-tax');
    } else {
      badge.textContent = dict.taxInvalid;
      badge.classList.add('bad');
      bar?.classList.add('needs-tax');
    }
  }

  function applyHashParams() {
    const raw = location.hash.replace(/^#/, '');
    if (!raw) return;
    const params = new URLSearchParams(raw);
    const tid = params.get('taxid');
    const per = params.get('period');
    const prev = params.get('prev');
    const startMode = params.get('mode');
    if (tid && /^\d{8}$/.test(tid)) prefs.targetTaxId = tid;
    if (per && /^\d{3}-\d{2}$/.test(per)) prefs.targetPeriod = per;
    if (prev === '1' || prev === '0') prefs.allowPrevPeriod = prev === '1';
    if (startMode === 'camera') mode = 'camera';
    if (startMode === 'demo') mode = 'demo';
    S.savePrefs(prefs);
  }

  function translate() {
    const code = choice || detectLanguage(navigator.languages, navigator.language);
    const dict = messages[code];
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = dict.appTitle;
    language.options[0].textContent = dict.auto;
    language.value = choice || 'auto';
    el('language').setAttribute('aria-label', dict.language);
    el('help').setAttribute('aria-label', dict.help);
    el('close').setAttribute('aria-label', dict.close);
    el('closeCardDialog').setAttribute('aria-label', dict.close);
    el('otherAppsLink')?.setAttribute('aria-label', dict.otherAppsAria);
    for (const node of document.querySelectorAll('[data-text]')) {
      const key = node.dataset.text;
      if (dict[key] !== undefined) node.textContent = dict[key];
    }
    el('targetTaxId').placeholder = dict.targetTaxPlaceholder;
    el('toggleCamera').textContent = camStream ? dict.stopCam : dict.startCam;
    el('version').textContent = RELEASE;
    syncPeriodOptions();
    updateTaxBadge();
    renderList();
    if (mode === 'demo') renderCurrentDemo();
  }

  function renderCurrentDemo() {
    const demos = P.buildDemoInvoices(prefs.targetTaxId, prefs.targetPeriod);
    const demo = demos.find(d => d.id === activeDemoId) || demos[0];
    const wrinkle = Number(el('wrinkleRange').value || 0);
    el('wrinkleVal').textContent = `${wrinkle}%`;
    Q.renderDemoInvoiceCanvas(stageCanvas, demo, {
      wrinkle
    });
    for (const btn of document.querySelectorAll('.preset-btn')) {
      btn.classList.toggle('active', btn.dataset.demo === demo.id);
    }
  }

  function setVerdict(status, metaText, detailText) {
    const banner = el('verdictBanner');
    banner.className = 'verdict-banner';
    if (status === 'IDLE') banner.classList.add('state-idle');
    else if (status === 'PASS') banner.classList.add('state-pass');
    else if (status === 'DUPLICATE') banner.classList.add('state-dup');
    else if (status === 'PERIOD_MISMATCH') banner.classList.add('state-period');
    else banner.classList.add('state-bad');

    el('verdictBadge').textContent = status === 'IDLE' ? 'READY' : issueLabel(status);
    el('verdictMeta').textContent = metaText || '';
    el('verdictDetail').textContent = detailText || '';
  }

  function renderStats() {
    const total = sessionRecords.length;
    const passed = sessionRecords.filter(r => r.status === 'PASS').length;
    const flagged = total - passed;
    const amount = sessionRecords.reduce((acc, r) => acc + (r.status === 'PASS' ? Number(r.totalAmount || 0) : 0), 0);
    el('statTotal').textContent = String(total);
    el('statPass').textContent = String(passed);
    el('statIssue').textContent = String(flagged);
    el('statAmount').textContent = amount.toLocaleString('en-US');
  }

  function renderList() {
    const dict = t();
    const list = el('invoiceList');
    const empty = el('emptyState');
    list.replaceChildren();
    empty.hidden = sessionRecords.length > 0;
    el('undoClearBtn').hidden = !undoBackup;
    renderStats();

    for (const rec of sessionRecords) {
      const li = document.createElement('li');
      li.className = `inv-row status-${rec.status}`;

      const top = document.createElement('div');
      top.className = 'inv-main';
      const track = document.createElement('span');
      track.className = 'inv-track';
      track.dir = 'ltr';
      track.textContent = `${rec.invoiceNo.slice(0, 2)}-${rec.invoiceNo.slice(2)}`;
      const amt = document.createElement('span');
      amt.className = 'inv-amt';
      amt.dir = 'ltr';
      amt.textContent = `NT$ ${Number(rec.totalAmount || 0).toLocaleString('en-US')}`;
      top.append(track, amt);

      const sub = document.createElement('div');
      sub.className = 'inv-sub';
      const badge = document.createElement('span');
      badge.className = 'tag ' + (
        rec.status === 'PASS' ? 'tag-ok' :
        rec.status === 'DUPLICATE' ? 'tag-dup' :
        rec.status === 'PERIOD_MISMATCH' ? 'tag-period' : 'tag-bad'
      );
      badge.textContent = (rec.issues?.length ? rec.issues : [rec.status]).map(issueLabel).join(' · ');

      const info = document.createElement('span');
      info.dir = 'ltr';
      info.textContent = `${rec.isoDate} · ${dict.cardBuyer} ${rec.buyerTaxId} · ${rec.rightQrStatus === 'OK' ? dict.rightOkLabel : dict.noRightLabel}`;
      const srcTag = document.createElement('span');
      srcTag.className = 'tag';
      srcTag.textContent = rec.source === 'camera' ? dict.sourceCam : rec.source === 'file' ? dict.sourceFile : dict.sourceDemo;
      sub.append(badge, info, srcTag);

      const actions = document.createElement('div');
      actions.className = 'inv-actions';
      if (rec.status !== 'PASS') {
        const cardBtn = document.createElement('button');
        cardBtn.type = 'button';
        cardBtn.className = 'btn-ghost';
        cardBtn.textContent = dict.rowCardBtn;
        cardBtn.onclick = () => openRejectCard([rec], `tax-radar-${rec.invoiceNo}.png`);
        actions.append(cardBtn);
      }
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-ghost';
      delBtn.textContent = dict.rowDelBtn;
      delBtn.onclick = async () => {
        sessionRecords = sessionRecords.filter(item => item.uid !== rec.uid);
        if (rec.addedToDedup) {
          await dedupStore.remove(rec.invoiceNo);
          await refreshDedupInfo();
        }
        renderList();
        updateBusyFlag();
      };
      actions.append(delBtn);

      li.append(top, sub, actions);
      list.append(li);
    }
  }

  async function refreshDedupInfo() {
    const cnt = await dedupStore.count();
    const dbMode = await dedupStore.getMode();
    el('dedupCount').textContent = String(cnt);
    el('dedupMode').textContent = `(${dbMode})`;
  }

  async function recordDecodedResult(decoded, source) {
    const dict = t();
    if (!decoded.leftRaw) {
      setVerdict('BAD', `${decoded.elapsedMs}ms`, dict.statusDecodedNone);
      playFeedback('INVALID_FORMAT');
      flashStage('INVALID_FORMAT');
      return null;
    }

    const merged = P.mergeLeftAndRight(decoded.leftRaw, decoded.rightRaw);
    if (!merged.ok) {
      setVerdict('BAD', `${decoded.elapsedMs}ms`, `${dict.statusDecodedNone} (${merged.error})`);
      playFeedback('INVALID_FORMAT');
      flashStage('INVALID_FORMAT');
      return null;
    }

    const inv = merged.invoice;
    const dupInfo = await dedupStore.get(inv.invoiceNo);
    const inSession = sessionRecords.some(r => r.invoiceNo === inv.invoiceNo);
    const isDuplicate = Boolean(dupInfo || inSession);

    const evalRes = P.evaluateInvoice(inv, {
      targetTaxId: prefs.targetTaxId,
      targetPeriod: prefs.targetPeriod,
      allowPrevPeriod: prefs.allowPrevPeriod,
      isDuplicate,
      duplicateInfo: dupInfo
    });

    const record = {
      ...inv,
      ...evalRes,
      uid: `${inv.invoiceNo}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      source,
      scannedAt: new Date().toISOString(),
      addedToDedup: false
    };

    if (!isDuplicate) {
      await dedupStore.put(record);
      record.addedToDedup = true;
    }

    undoBackup = null;
    sessionRecords.unshift(record);
    renderList();
    updateBusyFlag();
    await refreshDedupInfo();

    const meta = `${record.invoiceNo.slice(0, 2)}-${record.invoiceNo.slice(2)} · NT$${record.totalAmount} · ${decoded.elapsedMs}ms`;
    const parts = [record.issues.length ? record.issues.map(issueLabel).join(' / ') : dict.statusPass];
    parts.push(`${dict.cardBuyer}: ${record.buyerTaxId}`);
    if (record.rightQrStatus !== 'OK') parts.push(dict.statusRightDegraded);
    else if (record.itemSummary) parts.push(record.itemSummary);
    setVerdict(record.status, meta, parts.join(' · '));
    playFeedback(record.status);
    flashStage(record.status);
    return record;
  }

  async function scanCanvas(canvas, source) {
    if (scanningBusy) return null;
    scanningBusy = true;
    try {
      const decoded = await Q.decodeDualQrFromCanvas(canvas, {
        enhance: true,
        useNative: source === 'camera'
      });
      return await recordDecodedResult(decoded, source);
    } finally {
      scanningBusy = false;
    }
  }

  async function stopCamera() {
    if (camTimer) {
      clearInterval(camTimer);
      camTimer = null;
    }
    if (camStream) {
      for (const track of camStream.getTracks()) track.stop();
      camStream = null;
    }
    cameraVideo.srcObject = null;
    cameraVideo.hidden = true;
    stageCanvas.hidden = false;
    el('toggleTorch').hidden = true;
    el('toggleCamera').textContent = t().startCam;
    updateBusyFlag();
  }

  async function startCamera() {
    if (camStream) return stopCamera();
    if (!P.isValidTaxId(prefs.targetTaxId)) {
      showToast(t().toastNeedTarget);
      el('targetTaxId').focus();
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast(t().camUnavailable);
      setVerdict('BAD', 'NO CAMERA', t().camUnavailable);
      return;
    }
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
      cameraVideo.srcObject = camStream;
      await cameraVideo.play();
      cameraVideo.hidden = false;
      stageCanvas.hidden = true;
      el('toggleCamera').textContent = t().stopCam;
      setVerdict('IDLE', 'LIVE', t().statusScanning);
      updateBusyFlag();

      const track = camStream.getVideoTracks()[0];
      const caps = track?.getCapabilities?.();
      if (caps?.torch) {
        el('toggleTorch').hidden = false;
        let torchOn = false;
        el('toggleTorch').onclick = async () => {
          torchOn = !torchOn;
          try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch {}
        };
      }

      const scratch = document.createElement('canvas');
      camTimer = setInterval(async () => {
        if (!camStream || scanningBusy || cameraVideo.readyState < 2) return;
        const vw = cameraVideo.videoWidth;
        const vh = cameraVideo.videoHeight;
        if (!vw || !vh) return;
        const scale = Math.min(1, 720 / vw);
        scratch.width = Math.round(vw * scale);
        scratch.height = Math.round(vh * scale);
        const ctx = scratch.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(cameraVideo, 0, 0, scratch.width, scratch.height);

        scanningBusy = true;
        try {
          const decoded = await Q.decodeDualQrFromCanvas(scratch, {
            enhance: true,
            useNative: true
          });
          if (decoded.leftRaw) {
            const trackNo = decoded.leftRaw.slice(0, 10).toUpperCase();
            const now = Date.now();
            if (lastCamHit.invoiceNo === trackNo && now - lastCamHit.at < 5000) {
              return;
            }
            lastCamHit = { invoiceNo: trackNo, at: now };
            await recordDecodedResult(decoded, 'camera');
          }
        } finally {
          scratch.width = 0;
          scratch.height = 0;
          scanningBusy = false;
        }
      }, 280);
    } catch {
      showToast(t().camUnavailable);
      setVerdict('BAD', 'CAMERA', t().camUnavailable);
    }
  }

  function switchMode(next) {
    mode = next;
    const isCam = mode === 'camera';
    el('tabCamera').setAttribute('aria-selected', String(isCam));
    el('tabDemo').setAttribute('aria-selected', String(!isCam));
    el('cameraControls').hidden = !isCam;
    const demoPanel = el('demoControls');
    demoPanel.hidden = isCam;
    if (!isCam && !isMobileFirst) demoPanel.open = true;
    roiOverlay.hidden = !isCam;
    if (!isCam) {
      stopCamera();
      cameraVideo.hidden = true;
      stageCanvas.hidden = false;
      renderCurrentDemo();
    } else if (!camStream) {
      const ctx = stageCanvas.getContext('2d');
      stageCanvas.width = 640;
      stageCanvas.height = 420;
      ctx.fillStyle = '#1d2623';
      ctx.fillRect(0, 0, 640, 420);
      ctx.fillStyle = '#d7e2dc';
      ctx.font = 'bold 20px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t().startCam, 320, 210);
    }
  }

  function handlePhotoUpload(input) {
    const file = input.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = async () => {
      const tmp = document.createElement('canvas');
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      tmp.width = Math.max(1, Math.round(img.width * scale));
      tmp.height = Math.max(1, Math.round(img.height * scale));
      tmp.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, tmp.width, tmp.height);
      URL.revokeObjectURL(url);
      input.value = '';
      await scanCanvas(tmp, 'file');
      // Burn temporary image buffer immediately.
      tmp.width = 0;
      tmp.height = 0;
      showToast(t().toastPhotoDone);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      input.value = '';
      showToast(t().statusDecodedNone);
    };
    img.src = url;
  }

  function openRejectCard(records, filename) {
    const dict = t();
    lastCardCanvas = C.renderRejectCardCanvas(records, {
      targetTaxId: prefs.targetTaxId,
      targetPeriod: prefs.targetPeriod,
      release: RELEASE
    }, {
      cardTitle: dict.cardTitle,
      cardTarget: dict.cardTarget,
      cardPeriod: dict.cardPeriod,
      cardBuyer: dict.cardBuyer,
      cardSeller: dict.cardSeller,
      cardDupTag: dict.cardDupTag,
      cardCountUnit: dict.cardCountUnit,
      cardPrivacy: dict.cardPrivacy,
      issueLabel,
      cardAdvice: buildCardAdvice
    });
    lastCardFilename = filename || `tax-radar-reject-${prefs.targetPeriod}.png`;
    const host = el('cardPreviewHost');
    host.replaceChildren(lastCardCanvas);
    cardDialog.showModal();
  }

  // Event wiring
  language.onchange = () => {
    choice = matchLanguage(language.value);
    try {
      if (choice) localStorage.setItem(langStorageKey, choice);
      else localStorage.removeItem(langStorageKey);
    } catch {}
    if (location.protocol !== 'file:') {
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      history.replaceState(null, '', url);
    }
    translate();
  };
  window.addEventListener('languagechange', () => { if (!choice) translate(); });

  el('help').onclick = () => {
    helpDialog.showModal();
    refreshDedupInfo();
  };
  document.addEventListener('keydown', e => {
    if (e.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      if (!helpDialog.open) {
        refreshDedupInfo();
        helpDialog.showModal();
      }
    }
  });

  el('shareLink').onclick = async () => {
    const base = location.protocol === 'file:' ? 'https://peterkuo.github.io/tax-radar/' : location.origin + location.pathname;
    const hash = new URLSearchParams();
    if (prefs.targetTaxId) hash.set('taxid', prefs.targetTaxId);
    if (prefs.targetPeriod) hash.set('period', prefs.targetPeriod);
    if (prefs.allowPrevPeriod) hash.set('prev', '1');
    const url = `${base}#${hash.toString()}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast(t().shareCopied);
    } catch {
      window.prompt(t().shareLinkBtn, url);
    }
  };

  el('tabCamera').onclick = () => switchMode('camera');
  el('tabDemo').onclick = () => switchMode('demo');
  el('toggleCamera').onclick = () => startCamera();
  el('photoInput').onchange = e => handlePhotoUpload(e.target);
  el('demoPhotoInput').onchange = e => handlePhotoUpload(e.target);

  el('demoPresets').onclick = e => {
    const btn = e.target.closest('.preset-btn');
    if (!btn) return;
    activeDemoId = btn.dataset.demo;
    renderCurrentDemo();
  };
  el('wrinkleRange').oninput = () => renderCurrentDemo();

  el('scanDemoBtn').onclick = async () => {
    if (!prefs.targetTaxId) showToast(t().toastNeedTarget);
    renderCurrentDemo();
    await scanCanvas(stageCanvas, 'demo');
  };

  el('scanDemoAllBtn').onclick = async () => {
    const demos = P.buildDemoInvoices(prefs.targetTaxId, prefs.targetPeriod);
    for (const d of demos.slice(0, 5)) {
      activeDemoId = d.id;
      renderCurrentDemo();
      await scanCanvas(stageCanvas, 'demo');
    }
  };

  el('targetTaxId').oninput = e => {
    const cleaned = e.target.value.replace(/\D/g, '').slice(0, 8);
    if (e.target.value !== cleaned) e.target.value = cleaned;
    prefs.targetTaxId = cleaned;
    S.savePrefs(prefs);
    updateTaxBadge();
    if (mode === 'demo') renderCurrentDemo();
  };
  el('targetPeriod').onchange = e => {
    prefs.targetPeriod = e.target.value;
    S.savePrefs(prefs);
    if (mode === 'demo') renderCurrentDemo();
  };
  el('allowPrevPeriod').onchange = e => {
    prefs.allowPrevPeriod = e.target.checked;
    S.savePrefs(prefs);
  };
  el('chkSound').onchange = e => {
    prefs.sound = e.target.checked;
    S.savePrefs(prefs);
  };
  el('chkVibrate').onchange = e => {
    prefs.vibrate = e.target.checked;
    S.savePrefs(prefs);
  };

  el('exportCsvBtn').onclick = () => {
    if (!sessionRecords.length) {
      showToast(t().listEmpty);
      return;
    }
    const headers = currentLang() === 'zh-TW'
      ? ['發票字軌', '開立日期', '期別', '買方統編', '目標統編', '賣方統編', '銷售額', '推算稅額', '總額', '隨機碼', '判定狀態', '異常原因', '右碼狀態', '品項摘要', '來源', '掃描時間']
      : undefined;
    const csv = P.buildCsv(sessionRecords, headers);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tax-radar-${prefs.targetPeriod || 'batch'}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(t().toastCsv);
  };

  el('exportCardBtn').onclick = () => {
    const flagged = sessionRecords.filter(r => r.status !== 'PASS');
    if (!flagged.length) {
      showToast(t().toastNoIssues);
      return;
    }
    openRejectCard(flagged, `tax-radar-reject-${prefs.targetPeriod || 'batch'}.png`);
    showToast(t().toastCard);
  };

  el('copyCardBtn').onclick = async () => {
    if (!lastCardCanvas) return;
    const ok = await C.copyCanvasPng(lastCardCanvas);
    showToast(ok ? t().toastCardCopied : t().toastCopyUnsupported);
  };

  el('downloadCardBtn').onclick = async () => {
    if (!lastCardCanvas) return;
    await C.downloadCanvasPng(lastCardCanvas, lastCardFilename);
  };

  el('clearBatchBtn').onclick = () => {
    if (!sessionRecords.length) return;
    undoBackup = [...sessionRecords];
    sessionRecords = [];
    renderList();
    updateBusyFlag();
    setVerdict('IDLE', '', t().toastCleared);
    showToast(t().toastCleared);
  };
  el('undoClearBtn').onclick = () => {
    if (!undoBackup) return;
    sessionRecords = undoBackup;
    undoBackup = null;
    renderList();
    updateBusyFlag();
  };

  el('clearDedupBtn').onclick = async () => {
    if (!window.confirm(t().confirmClearDedup)) return;
    await dedupStore.clear();
    await refreshDedupInfo();
    showToast(t().toastDupReset);
  };

  // Init
  applyHashParams();
  el('targetTaxId').value = prefs.targetTaxId;
  el('allowPrevPeriod').checked = prefs.allowPrevPeriod;
  el('chkSound').checked = prefs.sound;
  el('chkVibrate').checked = prefs.vibrate;
  translate();
  switchMode(mode);
  refreshDedupInfo();
  updateBusyFlag();

  // Lightweight inspection hook for automated tests
  window.taxRadar = {
    getRecords: () => sessionRecords.slice(),
    getPrefs: () => ({ ...prefs }),
    getDedupCount: () => dedupStore.count(),
    resetForTest: async () => {
      sessionRecords = [];
      undoBackup = null;
      await dedupStore.clear();
      renderList();
      await refreshDedupInfo();
    }
  };
})();
