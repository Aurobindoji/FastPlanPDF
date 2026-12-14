/**
 * FastPlanPDF Mobile v1.1 — Clean From-Scratch Smartphone PDF Reader
 * Shares ONLY the proven 60 FPS CAD Vector & Offline HD Raster engines (zero desktop UI code!).
 *  - Full 1.6s cinematic animated Splash Screen (preloads incoming PDF behind splash -> opens straight into PDF!)
 *  - Minimal Top Bar: ☰ Hamburger (Recent Files Drawer) + Title + 🔍 Magnifying Glass Search + Share
 *  - Full Search in BOTH Vector & Raster modes (auto-zoom pinpoint + pulsing highlight ring)
 *  - 60 FPS Pinch-to-Zoom (up to 12,000%), 1-Finger Pan, Double-Tap Zoom, Single-Tap Immersive Mode
 */
(function (root) {
  'use strict';

  const VectorEngine = root.FP && root.FP.VectorEngine;
  const RasterEngine = root.FP && root.FP.RasterEngine;
  const MIN_ZOOM = 0.05;
  const MAX_ZOOM = 120.0;

  const $ = (id) => document.getElementById(id);
  const canvas = $('mCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const stage = $('mStage');

  let viewW = 390, viewH = 844, dpr = 2;
  let docState = null; // Active PDF document state
  let splashDone = false;
  let splashTimerFinished = false;
  let incomingPdfPromise = null;
  let immersive = false;
  let searchOpen = false;
  let drawerOpen = false;
  let lang = 'hi';
  try {
    const savedLang = localStorage.getItem('fp_mobile_lang');
    if (savedLang === 'en' || savedLang === 'hi') lang = savedLang;
  } catch (_) {}

  const I18N = {
    hi: {
      recent: 'हाल की फ़ाइलें',
      openPdf: 'नई PDF खोलें',
      noRecent: 'अभी कोई हाल की PDF नहीं है',
      noRecentSub: 'नई PDF खोलने के लिए + बटन दबाएँ',
      searchPh: 'PDF में खोजें…',
      goToPage: 'पेज पर जाएँ',
      cancel: 'रद्द करें',
      go: 'जाएँ',
      langLabel: 'भाषा',
      aboutApp: 'ऐप के बारे में',
      aboutDesc: 'बड़े इंजीनियरिंग प्लान (A0/A1 AutoCAD, GIS) और सैकड़ों पेजों की PDF के लिए 60 FPS वेक्टर व HD रास्टर व्यूअर।',
      aboutTrust: '100% ऑफ़लाइन • शून्य ट्रैकिंग • शून्य विज्ञापन',
      otherAppsHdr: 'अन्य ऐप्स भी देखें — पूर्ण ऑफ़लाइन, शून्य ट्रैकिंग, शून्य विज्ञापन',
      checkUpdate: 'अपडेट जाँचें',
      checkingUpdate: 'अपडेट जाँचा जा रहा है…',
      updateTitle: 'ऐप अपडेट',
      updateClose: 'बंद करें',
      updateDownload: 'APK डाउनलोड करें',
      updateFound: 'नया अपडेट उपलब्ध है:',
      updateUpToDate: 'आपका ऐप नवीनतम वर्ज़न पर है ✅',
      updateErr: 'अपडेट जाँच नहीं हो सकी (इंटरनेट चेक करें): ',
      loading: 'फ़ाइल खुल रही है…',
      pageLbl: 'पेज',
      invalidPdf: 'यह PDF एन्क्रिप्टेड या अमान्य है।',
      shareOnlyAndroid: 'शेयर शीट केवल Android ऐप में उपलब्ध है',
      openErr: 'PDF खोलने में त्रुटि: ',
      errPrefix: 'त्रुटि: ',
      locale: 'hi-IN'
    },
    en: {
      recent: 'Recent Files',
      openPdf: 'Open New PDF',
      noRecent: 'No recent PDFs yet',
      noRecentSub: 'Tap the + button to open a PDF',
      searchPh: 'Search in PDF…',
      goToPage: 'Go to Page',
      cancel: 'Cancel',
      go: 'Go',
      langLabel: 'Language',
      aboutApp: 'About App',
      aboutDesc: 'Ultra-fast 60 FPS CAD vector & HD raster PDF viewer for large engineering plans and multi-page documents.',
      aboutTrust: 'Full Offline • Zero Telemetry Tracking • Zero Ads',
      otherAppsHdr: 'Check out other apps — Full Offline, Zero Telemetry Tracking, Zero Ads',
      checkUpdate: 'Check for Updates',
      checkingUpdate: 'Checking for updates…',
      updateTitle: 'App Update',
      updateClose: 'Close',
      updateDownload: 'Download APK',
      updateFound: 'New update available:',
      updateUpToDate: 'You are already on the latest version ✅',
      updateErr: 'Update check failed (check internet): ',
      loading: 'Opening file…',
      pageLbl: 'Page',
      invalidPdf: 'This PDF is encrypted or invalid.',
      shareOnlyAndroid: 'Share sheet is available in the Android app',
      openErr: 'Failed to open PDF: ',
      errPrefix: 'Error: ',
      locale: 'en-IN'
    }
  };
  const tr = (k) => (I18N[lang] && I18N[lang][k]) || I18N.hi[k] || k;

  function applyLanguage() {
    document.documentElement.lang = lang;
    if ($('mHomeSecTitle')) $('mHomeSecTitle').textContent = tr('recent');
    if ($('mDrawerSecTitle')) $('mDrawerSecTitle').textContent = tr('recent');
    if ($('mDrawerOpenLbl')) $('mDrawerOpenLbl').textContent = tr('openPdf');
    if ($('mLangLabel')) $('mLangLabel').textContent = tr('langLabel');
    if ($('mUpdateLbl')) $('mUpdateLbl').textContent = tr('checkUpdate');
    if ($('mUpdTitle')) $('mUpdTitle').textContent = tr('updateTitle');
    if ($('mUpdClose')) $('mUpdClose').textContent = tr('updateClose');
    if ($('mUpdDownload')) $('mUpdDownload').textContent = tr('updateDownload');
    if ($('mAboutLbl')) $('mAboutLbl').textContent = tr('aboutApp');
    if ($('mAboutDesc')) $('mAboutDesc').textContent = tr('aboutDesc');
    if ($('mAboutTrust')) $('mAboutTrust').textContent = tr('aboutTrust');
    if ($('mOtherAppsHdr')) $('mOtherAppsHdr').textContent = tr('otherAppsHdr');
    if ($('mAboutClose')) $('mAboutClose').textContent = tr('updateClose');
    if ($('mSearchInput')) $('mSearchInput').placeholder = tr('searchPh');
    if ($('mJumpTitle')) $('mJumpTitle').textContent = tr('goToPage');
    if ($('mJumpCancel')) $('mJumpCancel').textContent = tr('cancel');
    if ($('mJumpGo')) $('mJumpGo').textContent = tr('go');
    if ($('mHomeLangBtn')) $('mHomeLangBtn').textContent = lang === 'hi' ? 'EN' : 'हिन्दी';
    if ($('mLangHi')) $('mLangHi').classList.toggle('active', lang === 'hi');
    if ($('mLangEn')) $('mLangEn').classList.toggle('active', lang === 'en');
    renderRecentListInto($('mHomeRecents'));
    if (drawerOpen) renderRecentListInto($('mDrawerRecents'));
  }

  function setLanguage(nextLang) {
    lang = nextLang === 'en' ? 'en' : 'hi';
    try { localStorage.setItem('fp_mobile_lang', lang); } catch (_) {}
    applyLanguage();
  }

  let rafId = 0, animId = 0, hdTimer = 0, toastTimer = 0, singleTapTimer = 0;

  const VECTOR_FONT_STACKS = {
    calibri: 'Calibri, "Segoe UI", Arial, Helvetica, sans-serif',
    narrow: '"Arial Narrow", Calibri, Arial, Helvetica, sans-serif',
    tahoma: 'Tahoma, "Segoe UI", Arial, Helvetica, sans-serif',
    verdana: 'Verdana, "Segoe UI", Arial, Helvetica, sans-serif',
    segoe: '"Segoe UI", Calibri, Arial, Helvetica, sans-serif',
    cambria: 'Cambria, Georgia, "Times New Roman", serif',
    times: '"Times New Roman", Times, Georgia, serif',
    serif: 'Georgia, "Times New Roman", serif',
    mono: 'Consolas, "Courier New", monospace',
    sans: 'Arial, "Segoe UI", Helvetica, sans-serif'
  };

  function showToast(msg, ms = 2600) {
    const el = $('mToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function setBusy(on, text) {
    const el = $('mBusy');
    if (!el) return;
    // Never show busy spinner on top of the splash screen — let splash glide smoothly!
    if (!splashDone) { el.classList.add('hidden'); return; }
    if (text && $('mBusyText')) $('mBusyText').textContent = text;
    el.classList.toggle('hidden', !on);
  }

  function formatBytes(sz) {
    if (!sz || sz <= 0) return 'PDF';
    if (sz >= 1048576) return `${(sz / 1048576).toFixed(1)} MB`;
    if (sz >= 1024) return `${Math.round(sz / 1024)} KB`;
    return `${sz} B`;
  }

  function isNearWhite(hex) {
    const s = String(hex || '').replace('#', '');
    if (s.length !== 6) return false;
    return parseInt(s.slice(0, 2), 16) > 230 && parseInt(s.slice(2, 4), 16) > 230 && parseInt(s.slice(4, 6), 16) > 230;
  }

  function pageDims() {
    const p = docState && (docState.mode === 'vector' ? docState.vecPage : docState.rasPage);
    return p ? { w: p.pageW, h: p.pageH } : { w: 595, h: 842 };
  }

  function effW() {
    return (docState && docState.pageCount > 1) ? Math.max(120, viewW - 18) : viewW;
  }

  function fitPage() {
    if (!docState) return;
    const d = pageDims();
    const ew = effW();
    const padX = 12, padTop = 64, padBot = 24;
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min((ew - padX * 2) / Math.max(10, d.w), (viewH - padTop - padBot) / Math.max(10, d.h))));
    docState.view.zoom = z;
    docState.view.x = (ew - d.w * z) * 0.5;
    docState.view.y = padTop + Math.max(0, (viewH - padTop - padBot - d.h * z) * 0.5);
    scheduleRender();
    scheduleHdPatch();
  }

  function centerLockPage(preserveZoom) {
    if (!docState) return;
    if (!preserveZoom || !Number.isFinite(docState.view.zoom) || docState.view.zoom <= 0) {
      fitPage();
      return;
    }
    const d = pageDims();
    const ew = effW();
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, docState.view.zoom));
    docState.view.zoom = z;
    docState.view.x = (ew - d.w * z) * 0.5;
    docState.view.y = (d.h * z <= viewH - 80) ? (56 + (viewH - 72 - d.h * z) * 0.5) : 60;
    scheduleRender();
    scheduleHdPatch();
  }

  function zoomAt(sx, sy, factor) {
    if (!docState) return;
    const oldZ = docState.view.zoom || 1;
    const newZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, oldZ * factor));
    if (Math.abs(newZ - oldZ) < 1e-9) return;
    const wx = (sx - docState.view.x) / oldZ;
    const wy = (sy - docState.view.y) / oldZ;
    docState.view.zoom = newZ;
    docState.view.x = sx - wx * newZ;
    docState.view.y = sy - wy * newZ;
    scheduleRender();
    scheduleHdPatch();
  }

  function zoomToPoint(px, py, fontSize) {
    if (!docState) return;
    const d = pageDims();
    const fitZ = Math.min(effW() / Math.max(10, d.w), viewH / Math.max(10, d.h));
    const idealZ = fontSize ? Math.max(fitZ * 3.2, Math.min(40, 20 / Math.max(1.2, fontSize))) : Math.max(fitZ * 4, 3.0);
    docState.view.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, idealZ));
    docState.view.x = effW() * 0.5 - px * docState.view.zoom;
    docState.view.y = viewH * 0.5 - py * docState.view.zoom;
    scheduleRender();
    scheduleHdPatch();
  }

  // --- Vector Sheet Backing Cache & Live Spatial Renderer ---
  function drawVectorText(c, tx, col) {
    const fSize = tx.fontSize || 1;
    const up = fSize < 12 ? (12 / Math.max(0.15, fSize)) : 1;
    const drawFs = fSize * up;
    const fam = VECTOR_FONT_STACKS[tx.fontFamily] || VECTOR_FONT_STACKS.sans;
    const style = tx.fontItalic ? 'italic ' : '';
    const weight = tx.fontWeight || '400';
    const sx = (tx.scaleXRatio && Math.abs(tx.scaleXRatio - 1) > 0.03) ? tx.scaleXRatio : 1;
    c.fillStyle = col;
    c.font = `${style}${weight} ${drawFs.toFixed(2)}px ${fam}`;
    const hasRot = Math.abs(tx.angleRad || 0) > 0.005;
    if (hasRot || up !== 1 || sx !== 1) {
      c.save();
      c.translate(tx.x, tx.y);
      if (hasRot) c.rotate(tx.angleRad);
      if (up !== 1 || sx !== 1) c.scale(sx / up, 1 / up);
      c.fillText(tx.text, 0, 0);
      c.restore();
    } else {
      c.fillText(tx.text, tx.x, tx.y);
    }
  }

  function rebuildVectorCache() {
    if (!docState || !docState.vecPage) return;
    const vp = docState.vecPage;
    const maxDim = Math.max(vp.pageW, vp.pageH);
    const sc = Math.min(2.0, Math.max(0.45, 2000 / Math.max(100, maxDim)));
    const cw = Math.max(10, Math.round(vp.pageW * sc));
    const ch = Math.max(10, Math.round(vp.pageH * sc));
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const c = cv.getContext('2d', { alpha: false });
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, cw, ch);

    c.save();
    c.scale(sc, sc);
    c.lineCap = 'round';
    c.lineJoin = 'round';

    if (vp.fills && vp.fills.length) {
      const fb = new Map();
      for (let i = 0; i < vp.fills.length; i++) {
        const fl = vp.fills[i];
        const col = fl.rgbHex || '#000000';
        const k = `${col}|${fl.rule}|${fl.seam ? 1 : 0}`;
        let b = fb.get(k);
        if (!b) { b = { col, rule: fl.rule, seam: fl.seam, list: [] }; fb.set(k, b); }
        b.list.push(fl.polys);
      }
      fb.forEach((b) => {
        c.fillStyle = b.col;
        if (b.seam) { c.strokeStyle = b.col; c.lineWidth = 0.65 / sc; }
        for (let i = 0; i < b.list.length; i++) {
          const polys = b.list[i];
          c.beginPath();
          for (let p = 0; p < polys.length; p++) {
            const pts = polys[p];
            c.moveTo(pts[0].x, pts[0].y);
            for (let k = 1; k < pts.length; k++) c.lineTo(pts[k].x, pts[k].y);
            c.closePath();
          }
          c.fill(b.rule);
          if (b.seam) c.stroke();
        }
      });
    }

    const lb = new Map();
    for (let i = 0; i < vp.lines.length; i++) {
      const ln = vp.lines[i];
      let col = ln.rgbHex || '#000000';
      if (isNearWhite(col)) col = '#334155';
      const lwPx = ln.lw === 0 ? 0.85 : Math.max(0.65, Math.min(20, ln.lw * sc));
      const k = `${col}|${lwPx.toFixed(1)}`;
      let b = lb.get(k);
      if (!b) { b = { col, lw: lwPx / sc, list: [] }; lb.set(k, b); }
      b.list.push(ln.pts);
    }
    lb.forEach((b) => {
      c.strokeStyle = b.col;
      c.lineWidth = b.lw;
      c.beginPath();
      for (let i = 0; i < b.list.length; i++) {
        const pts = b.list[i];
        c.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k < pts.length; k++) c.lineTo(pts[k].x, pts[k].y);
      }
      c.stroke();
    });

    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    for (let i = 0; i < vp.texts.length; i++) {
      const tx = vp.texts[i];
      if (!tx || tx.hidden || tx.fontSize * sc < 3.6) continue;
      let col = tx.rgbHex || '#000000';
      if (isNearWhite(col)) col = '#1e293b';
      drawVectorText(c, tx, col);
    }
    c.restore();

    docState._vecCache = cv;
    docState._vecCacheScale = sc;
  }

  function renderNow() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#1e2026';
    ctx.fillRect(0, 0, viewW, viewH);
    if (!docState) return;

    const d = pageDims();
    const v = docState.view;

    // Crisp White Sheet + Shadow
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.48)';
    ctx.shadowBlur = 14;
    ctx.fillRect(v.x, v.y, d.w * v.zoom, d.h * v.zoom);
    ctx.restore();

    if (docState.mode === 'raster' && docState.rasPage) {
      const rp = docState.rasPage;
      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.scale(v.zoom, v.zoom);
      ctx.imageSmoothingEnabled = true;
      if (rp.canvas) ctx.drawImage(rp.canvas, 0, 0, rp.pageW, rp.pageH);
      if (rp.hdPatch && rp.hdPatch.canvas) {
        const hp = rp.hdPatch;
        ctx.drawImage(hp.canvas, hp.minX, hp.minY, hp.maxX - hp.minX, hp.maxY - hp.minY);
      }
      ctx.restore();
    } else if (docState.vecPage) {
      const vp = docState.vecPage;
      if (!docState._vecCache) rebuildVectorCache();
      const visMinX = (0 - v.x) / v.zoom;
      const visMaxX = (viewW - v.x) / v.zoom;
      const visMinY = (0 - v.y) / v.zoom;
      const visMaxY = (viewH - v.y) / v.zoom;
      const cell = vp.gridCell || 20;
      const gx0 = Math.floor(visMinX / cell), gx1 = Math.floor(visMaxX / cell);
      const gy0 = Math.floor(visMinY / cell), gy1 = Math.floor(visMaxY / cell);
      const cellSpan = (gx1 - gx0 + 1) * (gy1 - gy0 + 1);

      const useFastCache = Boolean(docState._vecCache && vp.lines.length > 20000 && v.zoom * dpr <= (docState._vecCacheScale || 0.7) * 1.15);
      if (useFastCache) {
        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.scale(v.zoom, v.zoom);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(docState._vecCache, 0, 0, vp.pageW, vp.pageH);
        ctx.restore();
      } else {
        const fBatches = new Map();
        if (vp.fills && vp.fills.length && vp.fillGrid) {
          const seenF = new Uint8Array(vp.fills.length);
          const addF = (idx) => {
            if (seenF[idx]) return;
            seenF[idx] = 1;
            const fl = vp.fills[idx];
            if (!fl || fl.maxX < visMinX || fl.minX > visMaxX || fl.maxY < visMinY || fl.minY > visMaxY) return;
            const col = fl.rgbHex || '#000000';
            const k = `${col}|${fl.rule}|${fl.seam ? 1 : 0}`;
            let b = fBatches.get(k);
            if (!b) { b = { col, rule: fl.rule, seam: fl.seam, list: [] }; fBatches.set(k, b); }
            b.list.push(fl.polys);
          };
          const bigF = vp.fillGrid.get('__BIG__');
          if (bigF) for (let i = 0; i < bigF.length; i++) addF(bigF[i]);
          if (cellSpan > 4500) { for (let i = 0; i < vp.fills.length; i++) addF(i); }
          else {
            for (let gx = gx0; gx <= gx1; gx++) {
              for (let gy = gy0; gy <= gy1; gy++) {
                const fb = vp.fillGrid.get(`${gx},${gy}`);
                if (fb) for (let i = 0; i < fb.length; i++) addF(fb[i]);
              }
            }
          }
        }

        const seenL = new Uint8Array(vp.lines.length);
        const lBatches = new Map();
        const addL = (idx) => {
          if (seenL[idx]) return;
          seenL[idx] = 1;
          const ln = vp.lines[idx];
          if (!ln || ln.maxX < visMinX || ln.minX > visMaxX || ln.maxY < visMinY || ln.minY > visMaxY) return;
          let col = ln.rgbHex || '#000000';
          if (isNearWhite(col)) col = '#334155';
          const lwPx = ln.lw === 0 ? 0.95 : Math.max(0.75, Math.min(60, ln.lw * v.zoom));
          const k = `${col}|${lwPx.toFixed(1)}`;
          let b = lBatches.get(k);
          if (!b) { b = { col, lw: lwPx / v.zoom, list: [] }; lBatches.set(k, b); }
          b.list.push(ln.pts);
        };
        const bigL = vp.lineGrid.get('__BIG__');
        if (bigL) for (let i = 0; i < bigL.length; i++) addL(bigL[i]);
        if (cellSpan > 4500) { for (let i = 0; i < vp.lines.length; i++) addL(i); }
        else {
          for (let gx = gx0; gx <= gx1; gx++) {
            for (let gy = gy0; gy <= gy1; gy++) {
              const lb = vp.lineGrid.get(`${gx},${gy}`);
              if (lb) for (let i = 0; i < lb.length; i++) addL(lb[i]);
            }
          }
        }

        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.scale(v.zoom, v.zoom);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        fBatches.forEach((b) => {
          ctx.fillStyle = b.col;
          if (b.seam) { ctx.strokeStyle = b.col; ctx.lineWidth = 0.6 / v.zoom; }
          for (let i = 0; i < b.list.length; i++) {
            const polys = b.list[i];
            ctx.beginPath();
            for (let p = 0; p < polys.length; p++) {
              const pts = polys[p];
              ctx.moveTo(pts[0].x, pts[0].y);
              for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
              ctx.closePath();
            }
            ctx.fill(b.rule);
            if (b.seam) ctx.stroke();
          }
        });

        lBatches.forEach((b) => {
          ctx.strokeStyle = b.col;
          ctx.lineWidth = b.lw;
          ctx.beginPath();
          for (let i = 0; i < b.list.length; i++) {
            const pts = b.list[i];
            ctx.moveTo(pts[0].x, pts[0].y);
            for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
          }
          ctx.stroke();
        });

        if (vp.texts.length) {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          let drawn = 0;
          const maxTxt = 3500;
          const drawT = (tx) => {
            if (drawn >= maxTxt || !tx || tx.hidden) return;
            if (tx.x < visMinX - 80 || tx.x > visMaxX + 80 || tx.y < visMinY - 80 || tx.y > visMaxY + 80) return;
            if (tx.fontSize * v.zoom < 3.6) return;
            let col = tx.rgbHex || '#000000';
            if (isNearWhite(col)) col = '#1e293b';
            drawVectorText(ctx, tx, col);
            drawn++;
          };
          if (cellSpan > 4500) { for (let i = 0; i < vp.texts.length && drawn < maxTxt; i++) drawT(vp.texts[i]); }
          else {
            for (let gx = gx0 - 1; gx <= gx1 + 1 && drawn < maxTxt; gx++) {
              for (let gy = gy0 - 1; gy <= gy1 + 1 && drawn < maxTxt; gy++) {
                const tb = vp.textGrid.get(`${gx},${gy}`);
                if (tb) for (let i = 0; i < tb.length && drawn < maxTxt; i++) drawT(vp.texts[tb[i]]);
              }
            }
          }
        }
        ctx.restore();
      }
    }

    // Search Highlight & Pulsing Pinpoint Ring (Works in BOTH Vector & Raster!)
    if (docState.searchMatches && docState.searchMatches.length) {
      const pulse = (Date.now() % 1100) / 1100;
      ctx.save();
      for (let i = 0; i < docState.searchMatches.length; i++) {
        const m = docState.searchMatches[i];
        const sx = m.x * v.zoom + v.x;
        const sy = m.y * v.zoom + v.y;
        if (sx < -80 || sx > viewW + 80 || sy < -80 || sy > viewH + 80) continue;
        const isCur = i === docState.searchIdx;
        const bw = Math.max(26, (m.text.length * (m.fontSize || 8) * 0.62) * v.zoom + 10);
        const bh = Math.max(16, (m.fontSize || 8) * v.zoom + 8);
        ctx.fillStyle = isCur ? 'rgba(250, 204, 21, 0.38)' : 'rgba(59, 130, 246, 0.22)';
        ctx.strokeStyle = isCur ? '#f59e0b' : '#3b82f6';
        ctx.lineWidth = isCur ? 2.4 : 1.3;
        ctx.fillRect(sx - 4, sy - bh + 4, bw, bh);
        ctx.strokeRect(sx - 4, sy - bh + 4, bw, bh);
        if (isCur) {
          const cx = sx + bw * 0.45, cy = sy - bh * 0.45;
          ctx.beginPath(); ctx.arc(cx, cy, 14 + pulse * 30, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(245, 158, 11, ${(1 - pulse) * 0.9})`;
          ctx.lineWidth = 2.6; ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  function scheduleRender() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => { rafId = 0; renderNow(); });
  }

  function ensurePulseLoop() {
    if (!docState || !docState.searchMatches || !docState.searchMatches.length) {
      if (animId) { cancelAnimationFrame(animId); animId = 0; }
      return;
    }
    if (animId) return;
    let last = 0;
    const tick = (ts) => {
      if (!docState || !docState.searchMatches || !docState.searchMatches.length) { animId = 0; return; }
      if (ts - last >= 45) { last = ts; renderNow(); }
      animId = requestAnimationFrame(tick);
    };
    animId = requestAnimationFrame(tick);
  }

  function scheduleHdPatch() {
    clearTimeout(hdTimer);
    if (!docState || docState.mode !== 'raster' || !docState.rasPage || !RasterEngine) return;
    const snap = docState;
    hdTimer = setTimeout(async () => {
      if (!docState || docState !== snap || docState.mode !== 'raster' || !docState.rasPage) return;
      const v = docState.view;
      const rect = {
        minX: (0 - v.x) / v.zoom,
        maxX: (viewW - v.x) / v.zoom,
        minY: (0 - v.y) / v.zoom,
        maxY: (viewH - v.y) / v.zoom
      };
      const patch = await RasterEngine.renderHdViewportPatch(docState.rasPage, rect, viewW, viewH, v.zoom, dpr);
      if (patch && docState === snap && docState.rasPage) {
        docState.rasPage.hdPatch = patch;
        scheduleRender();
      }
    }, 150);
  }

  // --- Splash Lifecycle (ALWAYS plays full 1.6s, waits if incoming PDF still loading, NEVER flashes Recent!) ---
  function maybeFinishSplash() {
    if (splashDone || !splashTimerFinished) return;
    if (incomingPdfPromise) return; // Wait cleanly until incoming PDF finishes rendering behind splash!
    splashDone = true;
    const sp = $('mSplash');
    if (sp) sp.classList.add('fade-out');
    syncUi();
  }

  // --- Chrome, Drawer & Recent Files ---
  function getRecentItems() {
    try {
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.getRecentPdfs === 'function') {
        return JSON.parse(root.FastPlanAndroid.getRecentPdfs() || '[]');
      }
      if (Array.isArray(root.__demoRecents)) return root.__demoRecents;
    } catch (_) {}
    return [];
  }

  function renderRecentListInto(container) {
    if (!container) return;
    const items = getRecentItems();
    if (!items.length) {
      container.innerHTML = `
        <div class="m-empty-box">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
            <line x1="8" y1="13" x2="16" y2="13"/>
            <line x1="8" y1="17" x2="13" y2="17"/>
          </svg>
          <b>${tr('noRecent')}</b>
          <span>${tr('noRecentSub')}</span>
        </div>`;
      return;
    }
    container.innerHTML = '';
    const activeName = docState ? docState.name : '';
    items.forEach((it) => {
      const card = document.createElement('div');
      card.className = `m-recent-item${activeName && it.name === activeName ? ' current' : ''}`;
      const dtStr = it.ts ? new Date(it.ts).toLocaleDateString(tr('locale'), { day: 'numeric', month: 'short' }) : '';
      card.innerHTML = `
        <div class="m-recent-ic">PDF</div>
        <div class="m-recent-info">
          <div class="m-recent-name"></div>
          <div class="m-recent-meta">${formatBytes(it.size)}${dtStr ? ' • ' + dtStr : ''}</div>
        </div>
        <span class="m-recent-chev">›</span>`;
      card.querySelector('.m-recent-name').textContent = it.name || 'Document.pdf';
      card.addEventListener('click', () => {
        showOpeningCanvas(it.name || 'Document.pdf');
        if (root.FastPlanAndroid && typeof root.FastPlanAndroid.openRecentPdf === 'function') {
          root.FastPlanAndroid.openRecentPdf(it.uri || '');
        }
      });
      container.appendChild(card);
    });
  }

  function setDrawerOpen(on) {
    drawerOpen = Boolean(on);
    $('mDrawer').classList.toggle('open', drawerOpen);
    $('mDrawer').setAttribute('aria-hidden', drawerOpen ? 'false' : 'true');
    $('mDrawerBackdrop').classList.toggle('hidden', !drawerOpen);
    if (drawerOpen) renderRecentListInto($('mDrawerRecents'));
  }

  function setSearchOpen(on) {
    searchOpen = Boolean(on);
    $('mNormalRow').classList.toggle('hidden', searchOpen);
    $('mSearchRow').classList.toggle('hidden', !searchOpen);
    if (searchOpen) {
      immersive = false;
      syncUi();
      setTimeout(() => { $('mSearchInput').focus(); $('mSearchInput').select(); }, 35);
    } else {
      $('mSearchInput').value = '';
      $('mSearchCount').textContent = '';
      runSearch('');
    }
  }

  function updateScrollbar(overrideIdx) {
    const bar = $('mScrollbar'), track = $('mScrollTrack'), thumb = $('mScrollThumb');
    if (!docState || (docState.pageCount || 1) <= 1) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const n = docState.pageCount;
    const idx = Math.max(0, Math.min(n - 1, overrideIdx !== undefined ? overrideIdx : docState.pageIndex));
    const trackH = Math.max(80, track.clientHeight || (viewH - 90));
    const thumbH = Math.max(34, Math.min(84, Math.round(trackH / Math.max(1, n * 0.14))));
    const topPx = Math.round((idx / Math.max(1, n - 1)) * Math.max(0, trackH - thumbH));
    thumb.style.height = `${thumbH}px`;
    thumb.style.top = `${topPx}px`;
  }

  function syncUi() {
    const hasDoc = Boolean(docState);
    const launchedWithPdf = Boolean(root.FastPlanAndroid && typeof root.FastPlanAndroid.wasLaunchedWithPdf === 'function' && root.FastPlanAndroid.wasLaunchedWithPdf());
    // Never show #mHome while splash is active or while an incoming PDF is opening!
    const showHome = !hasDoc && splashDone && !incomingPdfPromise && !launchedWithPdf;
    $('mHome').classList.toggle('hidden', !showHome);
    if (showHome) renderRecentListInto($('mHomeRecents'));

    $('mTopBar').classList.toggle('hidden', !hasDoc);
    $('mTopBar').classList.toggle('immersive-hide', hasDoc && immersive && !searchOpen);
    if (hasDoc) $('mDocTitle').textContent = docState.name || 'Document.pdf';

    const showPill = hasDoc && (docState.pageCount || 1) > 1;
    $('mPagePill').classList.toggle('hidden', !showPill);
    $('mPagePill').classList.toggle('immersive-hide', showPill && immersive && !searchOpen);
    if (showPill) $('mPagePill').textContent = `${docState.pageIndex + 1} / ${docState.pageCount}`;
    updateScrollbar();
  }

  function showOpeningCanvas(fileName) {
    setDrawerOpen(false);
    $('mHome').classList.add('hidden');
    $('mTopBar').classList.remove('hidden');
    $('mTopBar').classList.remove('immersive-hide');
    if (fileName) $('mDocTitle').textContent = fileName;
    setBusy(true, tr('loading'));
  }

  // --- PDF Open & Page Loading ---
  async function openPdfBytes(name, uint8Bytes, androidPdfId) {
    showOpeningCanvas(name || 'Document.pdf');
    // Yield 1 frame so the viewer canvas + "Opening file…" spinner paint immediately before heavy parsing!
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    try {
      const next = {
        androidPdfId: androidPdfId || null,
        name: name || 'Document.pdf',
        bytes: uint8Bytes,
        pageIndex: 0,
        pageCount: 1,
        mode: 'vector',
        vecDoc: null,
        vecPage: null,
        rasDoc: null,
        rasPage: null,
        _vecCache: null,
        _loadSeq: 0,
        view: { x: 0, y: 0, zoom: 1.0 },
        searchMatches: [],
        searchIdx: 0
      };
      const vInfo = VectorEngine ? await VectorEngine.inspectPdfBytes(uint8Bytes) : { ok: false };
      if (vInfo.ok) { next.vecDoc = vInfo.doc; next.pageCount = vInfo.pageCount; }
      else if (RasterEngine) {
        try {
          next.rasDoc = await RasterEngine.openDocument(uint8Bytes);
          if (next.rasDoc && next.rasDoc.numPages) next.pageCount = Math.max(next.pageCount, next.rasDoc.numPages);
        } catch (_) {}
      }
      if (!next.vecDoc && !next.rasDoc) {
        setBusy(false);
        syncUi();
        showToast(tr('invalidPdf'));
        return;
      }
      docState = next;
      immersive = false;
      setSearchOpen(false);
      setDrawerOpen(false);
      await loadPage(0, true, false);
      setBusy(false);
    } catch (err) {
      setBusy(false);
      syncUi();
      showToast(`${tr('errPrefix')}${err && err.message ? err.message : err}`);
    }
  }

  async function loadPage(pageIdx, autoPickMode, preserveZoom) {
    if (!docState) return;
    const d = docState;
    const pIdx = Math.max(0, Math.min((d.pageCount || 1) - 1, Number(pageIdx) || 0));
    const mySeq = (d._loadSeq || 0) + 1;
    d._loadSeq = mySeq;
    d.pageIndex = pIdx;
    d.searchMatches = [];
    d.searchIdx = 0;
    d.vecPage = null;
    d.rasPage = null;
    d._vecCache = null;

    if (!autoPickMode) setBusy(true, `${tr('pageLbl')} ${pIdx + 1}/${d.pageCount}…`);
    updateScrollbar(pIdx);

    let vecOk = false;
    if ((autoPickMode || d.mode === 'vector') && d.vecDoc && VectorEngine) {
      const vp = await VectorEngine.buildVectorPage(d.vecDoc, pIdx);
      if (d._loadSeq !== mySeq) return;
      if (vp && vp.ok) { d.vecPage = vp; vecOk = true; }
    }

    if (autoPickMode) {
      const vp = d.vecPage;
      d.mode = (vecOk && vp && vp.isRichVector && vp.imageCount === 0) ? 'vector' : 'raster';
    }

    if (d.mode === 'raster' && RasterEngine) {
      if (!d.rasDoc) {
        try { d.rasDoc = await RasterEngine.openDocument(d.bytes); } catch (_) {}
        if (d._loadSeq !== mySeq) return;
      }
      if (d.rasDoc) {
        if (d.rasDoc.numPages) d.pageCount = Math.max(d.pageCount, d.rasDoc.numPages);
        const rp = await RasterEngine.renderBasePage(d.rasDoc, pIdx);
        if (d._loadSeq !== mySeq) return;
        d.rasPage = rp;
      } else if (d.vecPage) {
        d.mode = 'vector';
        rebuildVectorCache();
      }
    } else if (d.mode === 'vector' && d.vecPage) {
      rebuildVectorCache();
    }

    if (d._loadSeq !== mySeq) return;
    resizeCanvas(false);
    if (preserveZoom) centerLockPage(true);
    else fitPage();
    syncUi();
    setBusy(false);
  }

  // --- Full Vector & Raster Search ---
  function runSearch(q) {
    if (!docState || !q.trim()) {
      if (docState) { docState.searchMatches = []; docState.searchIdx = 0; }
      $('mSearchCount').textContent = '';
      scheduleRender(); ensurePulseLoop();
      return;
    }
    const pool = (docState.mode === 'vector' && docState.vecPage && docState.vecPage.texts.length)
      ? docState.vecPage.texts
      : ((docState.rasPage && docState.rasPage.texts) || (docState.vecPage && docState.vecPage.texts) || []);
    docState.searchMatches = VectorEngine.searchTexts(pool, q, 150);
    docState.searchIdx = 0;
    $('mSearchCount').textContent = docState.searchMatches.length ? `1/${docState.searchMatches.length}` : '0/0';
    if (docState.searchMatches.length) jumpToMatch(0);
    else { scheduleRender(); ensurePulseLoop(); }
  }

  function jumpToMatch(idx) {
    if (!docState || !docState.searchMatches.length) return;
    const n = docState.searchMatches.length;
    docState.searchIdx = ((idx % n) + n) % n;
    $('mSearchCount').textContent = `${docState.searchIdx + 1}/${n}`;
    const m = docState.searchMatches[docState.searchIdx];
    zoomToPoint(m.x, m.y, m.fontSize);
    ensurePulseLoop();
  }

  function resizeCanvas(doRender = true) {
    dpr = Math.min(2, root.devicePixelRatio || 1);
    const rect = stage.getBoundingClientRect();
    const nw = Math.max(100, Math.round(rect.width || root.innerWidth || 390));
    const nh = Math.max(100, Math.round(rect.height || root.innerHeight || 844));
    if (nw !== viewW || nh !== viewH || canvas.width !== Math.round(nw * dpr)) {
      viewW = nw; viewH = nh;
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
      canvas.style.width = viewW + 'px';
      canvas.style.height = viewH + 'px';
    }
    if (doRender) { updateScrollbar(); scheduleRender(); }
  }

  function triggerOpenPdf() {
    if (root.FastPlanAndroid && typeof root.FastPlanAndroid.pickPdf === 'function') {
      root.FastPlanAndroid.pickPdf();
      return;
    }
    $('mFileInput').click();
  }

  function wireEvents() {
    root.addEventListener('resize', () => resizeCanvas(true));
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => resizeCanvas(true)).observe(stage);

    // Tap anywhere on Splash to skip immediately (if PDF is already loaded or no incoming PDF)
    $('mSplash').addEventListener('click', () => {
      splashTimerFinished = true;
      maybeFinishSplash();
    });

    $('mFabOpen').addEventListener('click', triggerOpenPdf);
    $('mBtnDrawerOpen').addEventListener('click', () => { setDrawerOpen(false); triggerOpenPdf(); });
    $('mFileInput').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => openPdfBytes(f.name, new Uint8Array(r.result), null);
      r.readAsArrayBuffer(f);
      e.target.value = '';
    });

    // ☰ Hamburger Menu, Recent Files Drawer & HI/EN Language Switcher
    $('mBtnMenu').addEventListener('click', () => setDrawerOpen(true));
    $('mBtnDrawerClose').addEventListener('click', () => setDrawerOpen(false));
    $('mDrawerBackdrop').addEventListener('click', () => setDrawerOpen(false));
    if ($('mLangHi')) $('mLangHi').addEventListener('click', () => setLanguage('hi'));
    if ($('mLangEn')) $('mLangEn').addEventListener('click', () => setLanguage('en'));
    if ($('mHomeLangBtn')) $('mHomeLangBtn').addEventListener('click', () => setLanguage(lang === 'hi' ? 'en' : 'hi'));

    // About App & Other Offline Apps Modal
    const OTHER_APPS = [
      {
        name: 'FastPlanDWG',
        url: 'https://github.com/Aurobindoji/FastPlanDWG/releases/latest',
        hi: 'लेयर्स, माप (OSNAP), सर्च और 360° रोटेशन के साथ हल्का 60 FPS ऑफ़लाइन AutoCAD .dwg/.dxf व्यूअर।',
        en: 'Lightweight 60 FPS offline AutoCAD .dwg & .dxf viewer with layers, OSNAP measure, search & 360° rotation.'
      },
      {
        name: 'GPS Photo Stamp',
        url: 'https://github.com/Aurobindoji/gps-photo-stamp/releases/latest',
        hi: 'लाइव GPS कैमरा और गैलरी फ़ोटो पर लोकेशन, कोऑर्डिनेट, समय, मौसम व EXIF स्टैम्प लगाने का ऐप।',
        en: 'Live GPS camera & gallery stamper with editable location, coordinates, timestamp, weather & EXIF.'
      },
      {
        name: 'FileSetu',
        url: 'https://github.com/Aurobindoji/FileSetu/releases/latest',
        hi: 'बिना इंटरनेट Wi-Fi/हॉटस्पॉट/USB से PC ↔ Android तेज़ फ़ाइल ट्रांसफ़र (केवल PC ब्राउज़र से) व MB रजिस्टर।',
        en: 'Offline PC ↔ Android file transfer over Wi-Fi/Hotspot/USB using only a PC browser, plus MB Register.'
      }
    ];
    const openAbout = () => {
      setDrawerOpen(false);
      if ($('mAboutDesc')) $('mAboutDesc').textContent = tr('aboutDesc');
      if ($('mAboutTrust')) $('mAboutTrust').textContent = tr('aboutTrust');
      if ($('mOtherAppsHdr')) $('mOtherAppsHdr').textContent = tr('otherAppsHdr');
      const vStr = (root.FastPlanAndroid && typeof root.FastPlanAndroid.getAppVersion === 'function')
        ? ('v' + root.FastPlanAndroid.getAppVersion()) : 'v1.1.5';
      if ($('mAboutVer')) $('mAboutVer').textContent = vStr;
      const list = $('mOtherAppsList');
      if (list) {
        list.innerHTML = '';
        OTHER_APPS.forEach((app) => {
          const item = document.createElement('div');
          item.className = 'm-other-item';
          item.innerHTML = '<div class="m-other-body"><div class="m-other-name"></div><div class="m-other-desc"></div></div><span class="m-other-arrow">↗</span>';
          item.querySelector('.m-other-name').textContent = app.name;
          item.querySelector('.m-other-desc').textContent = lang === 'hi' ? app.hi : app.en;
          item.addEventListener('click', () => {
            if (root.FastPlanAndroid && typeof root.FastPlanAndroid.openExternalUrl === 'function') {
              root.FastPlanAndroid.openExternalUrl(app.url);
            } else {
              root.open(app.url, '_blank');
            }
          });
          list.appendChild(item);
        });
      }
      if ($('mAboutSheet')) $('mAboutSheet').classList.remove('hidden');
    };
    const closeAbout = () => { if ($('mAboutSheet')) $('mAboutSheet').classList.add('hidden'); };
    if ($('mBtnAbout')) $('mBtnAbout').addEventListener('click', openAbout);
    if ($('mAboutClose')) $('mAboutClose').addEventListener('click', closeAbout);
    if ($('mAboutSheet')) $('mAboutSheet').addEventListener('click', (e) => { if (e.target === $('mAboutSheet')) closeAbout(); });

    // Check for Updates (GitHub Releases)
    let pendingUpdateUrl = '';
    const closeUpd = () => $('mUpdateSheet').classList.add('hidden');
    if ($('mUpdClose')) $('mUpdClose').addEventListener('click', closeUpd);
    if ($('mUpdateSheet')) $('mUpdateSheet').addEventListener('click', (e) => { if (e.target === $('mUpdateSheet')) closeUpd(); });
    if ($('mUpdDownload')) $('mUpdDownload').addEventListener('click', () => {
      closeUpd();
      if (!pendingUpdateUrl) return;
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.openExternalUrl === 'function') {
        root.FastPlanAndroid.openExternalUrl(pendingUpdateUrl);
      } else {
        root.open(pendingUpdateUrl, '_blank');
      }
    });
    const compareSemver = (a, b) => {
      const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
      const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
      for (let i = 0; i < 3; i++) {
        if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
      }
      return 0;
    };
    root.__fpOnUpdateResult = function (jsonStr) {
      try {
        const res = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
        if (!res || !res.ok) {
          showToast(`${tr('updateErr')}${(res && res.error) || ''}`);
          return;
        }
        const curVer = String(res.currentVersion || '1.1.5').replace(/^v/i, '');
        const latestTag = String(res.tag || ('v' + curVer));
        const hasNewer = compareSemver(latestTag, curVer) > 0;
        pendingUpdateUrl = res.downloadUrl || res.releaseUrl || 'https://github.com/Aurobindoji/FastPlanPDF/releases';
        const dt = res.updatedAt ? new Date(res.updatedAt).toLocaleDateString(tr('locale'), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
        const instLbl = lang === 'hi' ? 'वर्तमान वर्ज़न' : 'Installed';
        if (hasNewer) {
          $('mUpdBody').innerHTML = `${tr('updateFound')}<br/><br/><b>${latestTag}</b>${dt ? ' &nbsp;•&nbsp; ' + dt : ''}<br/><span style="font-size:11.5px;color:#94a3b8">${instLbl}: v${curVer}</span>`;
          $('mUpdDownload').classList.remove('hidden');
        } else {
          $('mUpdBody').innerHTML = `<span style="color:#4ade80;font-weight:700">${tr('updateUpToDate')}</span><br/><br/><span style="font-size:12px;color:#cbd5e1">${instLbl}: <b>v${curVer}</b></span>`;
          $('mUpdDownload').classList.add('hidden');
        }
        $('mUpdateSheet').classList.remove('hidden');
      } catch (err) {
        showToast(`${tr('updateErr')}${err && err.message ? err.message : err}`);
      }
    };
    if ($('mBtnUpdate')) $('mBtnUpdate').addEventListener('click', () => {
      setDrawerOpen(false);
      showToast(tr('checkingUpdate'), 2000);
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.checkForUpdates === 'function') {
        root.FastPlanAndroid.checkForUpdates();
      } else {
        fetch('https://api.github.com/repos/Aurobindoji/FastPlanPDF/releases/latest')
          .then((r) => r.json())
          .then((rel) => {
            const apk = (rel.assets || []).find((a) => String(a.name || '').toLowerCase().endsWith('.apk'));
            root.__fpOnUpdateResult({ ok: true, currentVersion: '1.1.5', tag: rel.tag_name, downloadUrl: (apk && apk.browser_download_url) || rel.html_url, updatedAt: apk && apk.updated_at });
          })
          .catch((e) => root.__fpOnUpdateResult({ ok: false, error: e.message }));
      }
    });

    // 🔍 Magnifying Glass Search
    $('mBtnSearch').addEventListener('click', () => setSearchOpen(true));
    $('mBtnSearchClose').addEventListener('click', () => setSearchOpen(false));
    $('mSearchInput').addEventListener('input', (e) => runSearch(e.target.value));
    $('mSearchInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); jumpToMatch((docState ? docState.searchIdx : 0) + 1); }
      else if (e.key === 'Escape') setSearchOpen(false);
    });
    $('mBtnSearchPrev').addEventListener('click', () => jumpToMatch((docState ? docState.searchIdx : 0) - 1));
    $('mBtnSearchNext').addEventListener('click', () => jumpToMatch((docState ? docState.searchIdx : 0) + 1));
    $('mBtnSearchClear').addEventListener('click', () => { $('mSearchInput').value = ''; runSearch(''); });

    // Network-Topology Share Button
    $('mBtnShare').addEventListener('click', () => {
      if (!docState) return;
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.sharePdf === 'function' && docState.androidPdfId) {
        root.FastPlanAndroid.sharePdf(String(docState.androidPdfId), docState.name);
      } else {
        showToast(tr('shareOnlyAndroid'));
      }
    });

    // Floating Page Pill -> Jump Modal
    $('mPagePill').addEventListener('click', () => {
      if (!docState || docState.pageCount <= 1) return;
      $('mJumpInput').value = String(docState.pageIndex + 1);
      $('mJumpMax').textContent = `/ ${docState.pageCount}`;
      $('mJumpSheet').classList.remove('hidden');
      setTimeout(() => { $('mJumpInput').focus(); $('mJumpInput').select(); }, 30);
    });
    const closeJump = () => $('mJumpSheet').classList.add('hidden');
    const goJump = () => {
      if (!docState) { closeJump(); return; }
      const n = parseInt(String($('mJumpInput').value || '').replace(/[^\d]/g, ''), 10);
      closeJump();
      if (Number.isFinite(n)) {
        const idx = Math.max(0, Math.min(docState.pageCount - 1, n - 1));
        if (idx !== docState.pageIndex) loadPage(idx, false, true);
      }
    };
    $('mJumpCancel').addEventListener('click', closeJump);
    $('mJumpGo').addEventListener('click', goJump);
    $('mJumpInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); goJump(); } });
    $('mJumpSheet').addEventListener('click', (e) => { if (e.target === $('mJumpSheet')) closeJump(); });

    // 60 FPS Touch Gestures (Pinch-to-Zoom, 1-Finger Pan, Double-Tap Zoom/Fit, Single-Tap Immersive)
    let panning = false, pinching = false;
    let sx0 = 0, sy0 = 0, vx0 = 0, vy0 = 0;
    let pDist0 = 0, pZoom0 = 1, pWx = 0, pWy = 0;
    let lastTapTs = 0, lastTapX = 0, lastTapY = 0;

    canvas.addEventListener('touchstart', (e) => {
      if (!docState) return;
      if (e.touches.length === 1) {
        e.preventDefault();
        const t = e.touches[0];
        const now = Date.now();
        if (now - lastTapTs < 300 && Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY) < 28) {
          clearTimeout(singleTapTimer);
          lastTapTs = 0;
          const d = pageDims();
          const fitZ = Math.min((effW() - 24) / Math.max(10, d.w), (viewH - 88) / Math.max(10, d.h));
          if (docState.view.zoom > fitZ * 1.45) fitPage();
          else zoomAt(t.clientX, t.clientY, (fitZ * 2.6) / Math.max(0.05, docState.view.zoom));
          return;
        }
        lastTapTs = now; lastTapX = t.clientX; lastTapY = t.clientY;
        pinching = false; panning = true;
        sx0 = t.clientX; sy0 = t.clientY;
        vx0 = docState.view.x; vy0 = docState.view.y;
      } else if (e.touches.length >= 2) {
        e.preventDefault();
        panning = false; pinching = true;
        const a = e.touches[0], b = e.touches[1];
        const mx = (a.clientX + b.clientX) * 0.5, my = (a.clientY + b.clientY) * 0.5;
        pDist0 = Math.max(10, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY));
        pZoom0 = docState.view.zoom || 1;
        pWx = (mx - docState.view.x) / pZoom0;
        pWy = (my - docState.view.y) / pZoom0;
      }
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
      if (!docState) return;
      if (pinching && e.touches.length >= 2) {
        e.preventDefault();
        const a = e.touches[0], b = e.touches[1];
        const mx = (a.clientX + b.clientX) * 0.5, my = (a.clientY + b.clientY) * 0.5;
        const dist = Math.max(10, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY));
        const newZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, pZoom0 * (dist / pDist0)));
        docState.view.zoom = newZ;
        docState.view.x = mx - pWx * newZ;
        docState.view.y = my - pWy * newZ;
        scheduleRender();
      } else if (panning && e.touches.length === 1) {
        e.preventDefault();
        const t = e.touches[0];
        docState.view.x = vx0 + (t.clientX - sx0);
        docState.view.y = vy0 + (t.clientY - sy0);
        scheduleRender();
      }
    }, { passive: false });

    const endTouch = (e) => {
      if (panning && !pinching && e && e.changedTouches && e.changedTouches.length === 1) {
        const ct = e.changedTouches[0];
        if (Math.hypot(ct.clientX - sx0, ct.clientY - sy0) < 9) {
          clearTimeout(singleTapTimer);
          singleTapTimer = setTimeout(() => {
            if (!searchOpen && !drawerOpen && docState) {
              immersive = !immersive;
              syncUi();
            }
          }, 270);
        }
      }
      if (panning || pinching) {
        panning = false; pinching = false;
        scheduleRender(); scheduleHdPatch();
      }
    };
    canvas.addEventListener('touchend', endTouch, { passive: true });
    canvas.addEventListener('touchcancel', endTouch, { passive: true });

    // Right-Edge Multi-Page Touch Scrub Bar
    const track = $('mScrollTrack'), thumb = $('mScrollThumb'), tip = $('mScrollTip');
    let scrubDragging = false, scrubIdx = 0, scrubTimer = 0;
    const idxFromY = (cy) => {
      const r = track.getBoundingClientRect();
      const th = thumb.offsetHeight || 40;
      const frac = Math.max(0, Math.min(1, (cy - r.top - th * 0.5) / Math.max(1, r.height - th)));
      return Math.round(frac * Math.max(0, (docState.pageCount || 1) - 1));
    };
    const showTip = (idx) => {
      tip.textContent = `${tr('pageLbl')} ${idx + 1} / ${docState.pageCount}`;
      tip.style.top = `${Math.max(4, Math.min((track.clientHeight || 300) - 28, parseFloat(thumb.style.top) || 0))}px`;
      tip.classList.remove('hidden');
    };
    track.addEventListener('touchstart', (e) => {
      if (!docState || docState.pageCount <= 1 || !e.touches.length) return;
      e.preventDefault();
      scrubDragging = true;
      thumb.classList.add('dragging');
      scrubIdx = idxFromY(e.touches[0].clientY);
      updateScrollbar(scrubIdx);
      showTip(scrubIdx);
    }, { passive: false });
    track.addEventListener('touchmove', (e) => {
      if (!scrubDragging || !docState || !e.touches.length) return;
      e.preventDefault();
      scrubIdx = idxFromY(e.touches[0].clientY);
      updateScrollbar(scrubIdx);
      showTip(scrubIdx);
      clearTimeout(scrubTimer);
      scrubTimer = setTimeout(() => {
        if (docState && docState.pageIndex !== scrubIdx) loadPage(scrubIdx, false, true);
      }, 130);
    }, { passive: false });
    track.addEventListener('touchend', () => {
      if (!scrubDragging) return;
      scrubDragging = false;
      clearTimeout(scrubTimer);
      thumb.classList.remove('dragging');
      tip.classList.add('hidden');
      if (docState && docState.pageIndex !== scrubIdx) loadPage(scrubIdx, false, true);
    }, { passive: true });
  }

  // --- Android Native Bridge Callbacks ---
  root.__fpCancelOpening = function () {
    setBusy(false);
    syncUi();
  };

  root.__fpOpenAndroidPdf = async function (pdfId, fileName) {
    const p = (async () => {
      try {
        if (splashDone) showOpeningCanvas(fileName || 'Document.pdf');
        const resp = await fetch(`/pdf/${encodeURIComponent(String(pdfId))}`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = new Uint8Array(await resp.arrayBuffer());
        await openPdfBytes(fileName || 'Document.pdf', buf, String(pdfId));
      } catch (err) {
        setBusy(false);
        syncUi();
        showToast(`${tr('openErr')}${err && err.message ? err.message : err}`);
      } finally {
        incomingPdfPromise = null;
        maybeFinishSplash();
      }
    })();
    incomingPdfPromise = p;
    return p;
  };

  root.__fpHandleAndroidBack = function () {
    if ($('mAboutSheet') && !$('mAboutSheet').classList.contains('hidden')) { $('mAboutSheet').classList.add('hidden'); return 'handled'; }
    if ($('mUpdateSheet') && !$('mUpdateSheet').classList.contains('hidden')) { $('mUpdateSheet').classList.add('hidden'); return 'handled'; }
    if (!$('mJumpSheet').classList.contains('hidden')) { $('mJumpSheet').classList.add('hidden'); return 'handled'; }
    if (drawerOpen) { setDrawerOpen(false); return 'handled'; }
    if (searchOpen) { setSearchOpen(false); return 'handled'; }
    return 'exit';
  };

  function bootstrap() {
    applyLanguage();
    resizeCanvas(false);
    wireEvents();
    // Play full smooth 1.6s animated splash while incoming PDF preloads silently behind it!
    setTimeout(() => {
      splashTimerFinished = true;
      maybeFinishSplash();
    }, 1600);
    if (root.FastPlanAndroid && typeof root.FastPlanAndroid.onReady === 'function') {
      try { root.FastPlanAndroid.onReady(); } catch (_) {}
    }
  }

  bootstrap();
})(typeof window !== 'undefined' ? window : this);
