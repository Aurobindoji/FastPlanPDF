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
      shareApp: 'ऐप शेयर करें',
      shareTitle: 'शेयर करें',
      shareDoc: 'यह PDF शेयर करें',
      shareAppApk: 'FastPlanPDF ऐप (APK) शेयर करें',
      aboutDesc: 'बड़े इंजीनियरिंग प्लान (A0/A1 AutoCAD, GIS) और सैकड़ों पेजों की PDF के लिए 60 FPS वेक्टर व HD रास्टर व्यूअर।',
      aboutTrust: '100% ऑफ़लाइन • शून्य ट्रैकिंग • शून्य विज्ञापन',
      otherAppsHdr: 'अन्य ऐप्स भी देखें — पूर्ण ऑफ़लाइन, शून्य ट्रैकिंग, शून्य विज्ञापन',
      checkUpdate: 'अपडेट जाँचें',
      checkingUpdate: 'अपडेट जाँचा जा रहा है…',
      updateTitle: 'ऐप अपडेट',
      updateClose: 'बंद करें',
      updateDownload: 'अपडेट करें',
      updDownloading: 'अपडेट डाउनलोड हो रहा है…',
      updVerifying: 'फ़ाइल की जाँच हो रही है…',
      updInstaller: 'इंस्टॉल स्क्रीन खुल गई है — वहाँ "इंस्टॉल" दबाएँ।',
      updPermission: 'एक बार की अनुमति: खुली स्क्रीन में "Always allow" चुनें (पुराने Android पर "इस स्रोत से अनुमति दें" चालू करें), फिर Back दबाकर लौटें।',
      updDenied: 'अनुमति नहीं मिली, इसलिए अपडेट इंस्टॉल नहीं हुआ। "फिर कोशिश करें" दबाकर "Always allow" चुनें।',
      updFailed: 'अपडेट नहीं हो सका: ',
      updRetry: 'फिर कोशिश करें',
      updateFound: 'नया अपडेट उपलब्ध है:',
      updateUpToDate: 'आपका ऐप नवीनतम वर्ज़न पर है ✅',
      updateErr: 'अपडेट जाँच नहीं हो सकी (इंटरनेट चेक करें): ',
      loading: 'फ़ाइल खुल रही है…',
      pageLbl: 'पेज',
      invalidPdf: 'यह PDF एन्क्रिप्टेड या अमान्य है।',
      shareOnlyAndroid: 'शेयर शीट केवल Android ऐप में उपलब्ध है',
      openErr: 'PDF खोलने में त्रुटि: ',
      errPrefix: 'त्रुटि: ',
      locale: 'hi-IN',
      textCopy: 'Copy',
      textCopied: 'Copy हो गया',
      textCopyPage: 'पूरे पेज का text',
      selectAll: 'पूरा पेज चुनें',
      textNone: 'यहाँ कोई text नहीं मिला (यह चित्र या scan हो सकता है)',
      close: 'बंद करें',
      linkTitle: 'Link खोलें?',
      linkOpen: 'खोलें',
      linkNote: 'यह link PDF के अंदर है और आपके browser में खुलेगा। अनजान link न खोलें।'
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
      shareApp: 'Share App',
      shareTitle: 'Share',
      shareDoc: 'Share this PDF',
      shareAppApk: 'Share FastPlanPDF app (APK)',
      aboutDesc: 'Ultra-fast 60 FPS CAD vector & HD raster PDF viewer for large engineering plans and multi-page documents.',
      aboutTrust: 'Full Offline • Zero Telemetry Tracking • Zero Ads',
      otherAppsHdr: 'Check out other apps — Full Offline, Zero Telemetry Tracking, Zero Ads',
      checkUpdate: 'Check for Updates',
      checkingUpdate: 'Checking for updates…',
      updateTitle: 'App Update',
      updateClose: 'Close',
      updateDownload: 'Update now',
      updDownloading: 'Downloading update…',
      updVerifying: 'Checking the file…',
      updInstaller: 'Install screen opened — tap "Install" there.',
      updPermission: 'One-time permission: choose "Always allow" on the opened screen (older Android: turn on "Allow from this source"), then press Back.',
      updDenied: 'Permission not given, so the update was not installed. Tap "Try again" and choose "Always allow".',
      updFailed: 'Update failed: ',
      updRetry: 'Try again',
      updateFound: 'New update available:',
      updateUpToDate: 'You are already on the latest version ✅',
      updateErr: 'Update check failed (check internet): ',
      loading: 'Opening file…',
      pageLbl: 'Page',
      invalidPdf: 'This PDF is encrypted or invalid.',
      shareOnlyAndroid: 'Share sheet is available in the Android app',
      openErr: 'Failed to open PDF: ',
      errPrefix: 'Error: ',
      locale: 'en-IN',
      textCopy: 'Copy',
      textCopied: 'Copied',
      textCopyPage: 'Whole page text',
      selectAll: 'Select whole page',
      textNone: 'No text here (it may be a picture or a scan)',
      close: 'Close',
      linkTitle: 'Open link?',
      linkOpen: 'Open',
      linkNote: 'This link is inside the PDF and opens in your browser. Do not open links you do not trust.'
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
    if ($('mShareAppLbl')) $('mShareAppLbl').textContent = tr('shareApp');
    if ($('mShareTitle')) $('mShareTitle').textContent = tr('shareTitle');
    if ($('mShareDocLbl')) $('mShareDocLbl').textContent = tr('shareDoc');
    if ($('mShareAppSheetLbl')) $('mShareAppSheetLbl').textContent = tr('shareAppApk');
    if ($('mShareCancel')) $('mShareCancel').textContent = tr('cancel');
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

  // --- Continuous Multi-Page Layout (all pages stacked top-to-bottom in one world space, like a normal PDF reader) ---
  const KEEP_RADIUS = 3;      // keep loaded pages within ±3 of the current page, free the rest
  const MAX_LOAD_AHEAD = 6;   // never load more than 6 pages for one view (zoomed far out)
  let scrubDraggingNow = false; // right-edge scrub bar is being dragged (thumb follows the finger, not the view)
  let gestureZooming = false;   // pinch or animated zoom running: draw from cached bitmaps, parse no pages
  let flingSpeed = 0;           // current fling speed (px/ms); fast flings skip page parsing to stay smooth
  let zoomAnimId = 0, flingId = 0;
  let closedToHome = false;     // Back closed a PDF: show Recent Files even if the app was opened via Open With

  // Page pill text: "12 / 40", or "पेज 12 / 40" while the scrollbar is being dragged
  function pillText(i) {
    const n = docState ? docState.pageCount : 1;
    return scrubDraggingNow ? `${tr('pageLbl')} ${i + 1} / ${n}` : `${i + 1} / ${n}`;
  }

  // Fast swipe lights up the scrollbar thumb; it fades shortly after the glide slows down
  let flingGlowTimer = 0, flingGlowOn = false;
  function setFlingGlow(on) {
    const thumb = $('mScrollThumb');
    if (!thumb) return;
    if (on) {
      clearTimeout(flingGlowTimer); flingGlowTimer = 0;
      if (!flingGlowOn) { thumb.classList.add('flinging'); flingGlowOn = true; }
    } else if (flingGlowOn && !flingGlowTimer) {
      flingGlowTimer = setTimeout(() => {
        flingGlowTimer = 0; flingGlowOn = false;
        thumb.classList.remove('flinging');
      }, 700);
    }
  }

  // Zoom-out limit: multi-page PDFs stop when 2 pages fill the screen height,
  // a single-page PDF stops at half of "whole page fits the screen"
  function clampZoom(z) {
    let lo = MIN_ZOOM;
    if (docState && docState.pages) {
      const p = curPage();
      const fitZ = Math.min((effW() - 24) / Math.max(10, p.w), (viewH - 88) / Math.max(10, p.h));
      if (docState.pageCount > 1) {
        const twoZ = (viewH - 60) / (2 * p.h + docState.gap);
        lo = Math.max(MIN_ZOOM, Math.min(fitZ, twoZ));
      } else {
        lo = Math.max(MIN_ZOOM * 0.1, fitZ * 0.5);
      }
    }
    return Math.max(lo, Math.min(MAX_ZOOM, z));
  }

  function layoutPages(d) {
    let maxW = 10;
    for (let i = 0; i < d.pages.length; i++) maxW = Math.max(maxW, d.pages[i].w);
    const gap = Math.max(6, maxW * 0.02);
    let y = 0;
    for (let i = 0; i < d.pages.length; i++) {
      const p = d.pages[i];
      p.x = (maxW - p.w) * 0.5;
      p.y = y;
      y += p.h + gap;
    }
    d.maxW = maxW;
    d.gap = gap;
    d.totalH = Math.max(10, y - gap);
  }

  function curPage() {
    return docState && docState.pages ? docState.pages[docState.pageIndex] : null;
  }

  function pageDims() {
    const p = curPage();
    return p ? { w: p.w, h: p.h } : { w: 595, h: 842 };
  }

  function effW() {
    return (docState && docState.pageCount > 1) ? Math.max(120, viewW - 18) : viewW;
  }

  // Index of the first page whose bottom is below world-Y (binary search)
  function pageIndexAtY(wy) {
    const pg = docState.pages;
    let lo = 0, hi = pg.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pg[mid].y + pg[mid].h < wy) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  function visiblePageRange() {
    const v = docState.view;
    const top = (0 - v.y) / v.zoom;
    const bot = (viewH - v.y) / v.zoom;
    const pg = docState.pages;
    const i0 = pageIndexAtY(top);
    let i1 = i0;
    while (i1 + 1 < pg.length && pg[i1 + 1].y < bot) i1++;
    return [i0, i1];
  }

  // The page under the screen centre is the "current" page (page pill, scrollbar, search)
  function centerPageIndex() {
    const v = docState.view;
    const cy = (viewH * 0.5 - v.y) / v.zoom;
    const i = pageIndexAtY(cy);
    const p = docState.pages[i];
    // Centre fell in the gap above page i -> the previous page is closer
    if (i > 0 && cy < p.y) {
      const prev = docState.pages[i - 1];
      if (cy - (prev.y + prev.h) < p.y - cy) return i - 1;
    }
    return i;
  }

  // Keep the pages on screen: no floating "image" drifting off into empty space
  function clampView() {
    if (!docState) return;
    const v = docState.view;
    const z = v.zoom;
    const ew = effW();
    const ch = docState.totalH * z;
    const padTop = 60, padBot = 24, sideM = 12;
    // Horizontal: follow the page under the screen centre (mixed portrait/landscape PDFs).
    // All pages share one centre line, so a page that fits the width is always centred and never drifts;
    // a wider (zoomed) page can be panned only within its own edges.
    const p = (docState.pages && docState.pages.length) ? docState.pages[centerPageIndex()] : null;
    const left = p ? p.x * z : 0;
    const pw = p ? p.w * z : docState.maxW * z;
    if (pw <= ew - sideM * 2) v.x = (ew - pw) * 0.5 - left;
    else v.x = Math.min(sideM - left, Math.max(ew - sideM - left - pw, v.x));
    if (ch <= viewH - padTop - padBot) v.y = padTop + (viewH - padTop - padBot - ch) * 0.5;
    else v.y = Math.min(padTop, Math.max(viewH - padBot - ch, v.y));
  }

  function fitPage(idx) {
    if (!docState) return;
    const i = Number.isInteger(idx) ? idx : docState.pageIndex;
    const p = docState.pages[i];
    if (!p) return;
    const ew = effW();
    const padX = 12, padTop = 64, padBot = 24;
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min((ew - padX * 2) / Math.max(10, p.w), (viewH - padTop - padBot) / Math.max(10, p.h))));
    docState.view.zoom = z;
    docState.view.x = (ew - p.w * z) * 0.5 - p.x * z;
    docState.view.y = padTop + Math.max(0, (viewH - padTop - padBot - p.h * z) * 0.5) - p.y * z;
    clampView();
    afterViewChange();
  }

  // Jump to a page keeping the current zoom: page top just under the top bar
  function goToPage(idx) {
    if (!docState) return;
    const i = Math.max(0, Math.min(docState.pageCount - 1, Number(idx) || 0));
    const p = docState.pages[i];
    const z = docState.view.zoom;
    if (p.h * z <= viewH - 88) docState.view.y = 56 + (viewH - 72 - p.h * z) * 0.5 - p.y * z;
    else docState.view.y = 60 - p.y * z;
    clampView();
    afterViewChange();
  }

  function zoomAt(sx, sy, factor) {
    if (!docState) return;
    const oldZ = docState.view.zoom || 1;
    const newZ = clampZoom(oldZ * factor);
    if (Math.abs(newZ - oldZ) < 1e-9) return;
    const wx = (sx - docState.view.x) / oldZ;
    const wy = (sy - docState.view.y) / oldZ;
    docState.view.zoom = newZ;
    docState.view.x = sx - wx * newZ;
    docState.view.y = sy - wy * newZ;
    clampView();
    afterViewChange();
  }

  // Called after every pan / zoom / jump: redraw, refresh page pill, load pages coming into view
  function afterViewChange() {
    scheduleRender();
    scheduleHdPatch();
    schedulePageLoads();
  }

  // Smooth animated zoom (double-tap): applyFn sets the target view; we glide there in ~240 ms.
  // Zoom moves geometrically around the transform's fixed point, so the content does not swim sideways.
  function animateViewTo(applyFn) {
    if (!docState) return;
    const v = docState.view;
    if (zoomAnimId) { cancelAnimationFrame(zoomAnimId); zoomAnimId = 0; }
    const from = { x: v.x, y: v.y, zoom: v.zoom };
    gestureZooming = true;
    applyFn();
    const to = { x: v.x, y: v.y, zoom: v.zoom };
    v.x = from.x; v.y = from.y; v.zoom = from.zoom;
    const dz = from.zoom - to.zoom;
    const fixed = Math.abs(dz) > 1e-6
      ? { wx: (to.x - from.x) / dz, wy: (to.y - from.y) / dz }
      : null;
    const dur = 240;
    let t0 = 0;
    const step = (ts) => {
      if (!docState || docState.view !== v) { zoomAnimId = 0; gestureZooming = false; return; }
      if (!t0) t0 = ts;
      const k = Math.min(1, (ts - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3); // ease-out cubic
      if (k >= 1) {
        v.x = to.x; v.y = to.y; v.zoom = to.zoom;
        zoomAnimId = 0;
        gestureZooming = false;
        afterViewChange();
        return;
      }
      const z = from.zoom * Math.pow(to.zoom / from.zoom, e);
      if (fixed) {
        // screen = fixedScreen + (world - fixedWorld) * z, with the fixed point of from -> to
        const fsx = from.x + fixed.wx * from.zoom, fsy = from.y + fixed.wy * from.zoom;
        v.x = fsx - fixed.wx * z;
        v.y = fsy - fixed.wy * z;
      } else {
        v.x = from.x + (to.x - from.x) * e;
        v.y = from.y + (to.y - from.y) * e;
      }
      v.zoom = z;
      renderNow();
      zoomAnimId = requestAnimationFrame(step);
    };
    zoomAnimId = requestAnimationFrame(step);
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

  function rebuildVectorCache(pg) {
    if (!pg || !pg.vec) return;
    const vp = pg.vec;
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

    pg.cache = cv;
    pg.cacheScale = sc;
  }

  // Draw one vector page; v = page-local view {x, y, zoom} (screen = local * zoom + x/y)
  function drawVectorPage(pg, v) {
    const vp = pg.vec;
    if (!pg.cache) rebuildVectorCache(pg);
    const visMinX = (0 - v.x) / v.zoom;
    const visMaxX = (viewW - v.x) / v.zoom;
    const visMinY = (0 - v.y) / v.zoom;
    const visMaxY = (viewH - v.y) / v.zoom;
    const cell = vp.gridCell || 20;
    const gx0 = Math.floor(visMinX / cell), gx1 = Math.floor(visMaxX / cell);
    const gy0 = Math.floor(visMinY / cell), gy1 = Math.floor(visMaxY / cell);
    const cellSpan = (gx1 - gx0 + 1) * (gy1 - gy0 + 1);

    const useFastCache = Boolean(pg.cache && (gestureZooming || (vp.lines.length > 20000 && v.zoom * dpr <= (pg.cacheScale || 0.7) * 1.15)));
    if (useFastCache) {
      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.scale(v.zoom, v.zoom);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(pg.cache, 0, 0, vp.pageW, vp.pageH);
      ctx.restore();
      return;
    }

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
    // Clip to the page so nothing spills into the gap or the neighbouring page
    ctx.beginPath();
    ctx.rect(0, 0, vp.pageW, vp.pageH);
    ctx.clip();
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

  function renderNow() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#1e2026';
    ctx.fillRect(0, 0, viewW, viewH);
    if (!docState || !docState.pages) return;

    const v = docState.view;
    const [i0, i1] = visiblePageRange();

    // Crisp White Sheets + flat drop shadow (no shadowBlur: it is very slow on phones at high zoom)
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    for (let i = i0; i <= i1; i++) {
      const p = docState.pages[i];
      ctx.fillRect(v.x + p.x * v.zoom + 2, v.y + p.y * v.zoom + 3, p.w * v.zoom, p.h * v.zoom);
    }
    ctx.fillStyle = '#ffffff';
    for (let i = i0; i <= i1; i++) {
      const p = docState.pages[i];
      ctx.fillRect(v.x + p.x * v.zoom, v.y + p.y * v.zoom, p.w * v.zoom, p.h * v.zoom);
    }

    for (let i = i0; i <= i1; i++) {
      const p = docState.pages[i];
      const lv = { x: v.x + p.x * v.zoom, y: v.y + p.y * v.zoom, zoom: v.zoom };
      if (p.ras) {
        const rp = p.ras;
        ctx.save();
        ctx.translate(lv.x, lv.y);
        ctx.scale(v.zoom, v.zoom);
        ctx.imageSmoothingEnabled = true;
        if (rp.canvas) ctx.drawImage(rp.canvas, 0, 0, p.w, p.h);
        if (rp.hdPatch && rp.hdPatch.canvas) {
          const hp = rp.hdPatch;
          ctx.drawImage(hp.canvas, hp.minX, hp.minY, hp.maxX - hp.minX, hp.maxY - hp.minY);
        }
        ctx.restore();
      } else if (p.vec) {
        drawVectorPage(p, lv);
      } else {
        // Not loaded yet: quiet page number in the middle of the blank sheet
        const fs = Math.max(11, Math.min(22, p.w * v.zoom * 0.05));
        ctx.save();
        ctx.fillStyle = '#94a3b8';
        ctx.font = `600 ${fs.toFixed(0)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const cy = Math.max(lv.y + fs, Math.min(lv.y + p.h * v.zoom - fs, viewH * 0.5));
        ctx.fillText(`${tr('pageLbl')} ${i + 1}`, lv.x + p.w * v.zoom * 0.5, cy);
        ctx.restore();
      }
    }

    drawSelection(v);

    // Search Highlight & Pulsing Pinpoint Ring (Works in BOTH Vector & Raster!)
    if (docState.searchMatches && docState.searchMatches.length) {
      const pulse = (Date.now() % 1100) / 1100;
      const mp = docState.pages[docState.searchPage] || docState.pages[0];
      const ox = v.x + mp.x * v.zoom, oy = v.y + mp.y * v.zoom;
      ctx.save();
      for (let i = 0; i < docState.searchMatches.length; i++) {
        const m = docState.searchMatches[i];
        const sx = m.x * v.zoom + ox;
        const sy = m.y * v.zoom + oy;
        if (sx < -80 || sx > viewW + 80 || sy < -80 || sy > viewH + 80) continue;
        const isCur = i === docState.searchIdx;
        const bw = Math.max(26, (m.text.length * (m.fontSize || 8) * 0.62) * v.zoom + 10);
        const bh = Math.max(16, (m.fontSize || 8) * v.zoom + 8);
        // The box follows the text direction (rotated pages / vertical labels)
        ctx.save();
        ctx.translate(sx, sy);
        if (m.angleRad) ctx.rotate(m.angleRad);
        ctx.fillStyle = isCur ? 'rgba(250, 204, 21, 0.38)' : 'rgba(59, 130, 246, 0.22)';
        ctx.strokeStyle = isCur ? '#f59e0b' : '#3b82f6';
        ctx.lineWidth = isCur ? 2.4 : 1.3;
        ctx.fillRect(-4, -bh + 4, bw, bh);
        ctx.strokeRect(-4, -bh + 4, bw, bh);
        if (isCur) {
          ctx.beginPath(); ctx.arc(bw * 0.45, -bh * 0.45, 14 + pulse * 30, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(245, 158, 11, ${(1 - pulse) * 0.9})`;
          ctx.lineWidth = 2.6; ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();
    }

    // Current page follows the scroll: update page pill + scrollbar thumb
    const ci = centerPageIndex();
    if (ci !== docState.pageIndex) {
      docState.pageIndex = ci;
      if (!$('mPagePill').classList.contains('hidden')) $('mPagePill').textContent = pillText(ci);
    }
    if (!scrubDraggingNow) updateScrollbar();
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
    if (!docState || !docState.pages || !RasterEngine) return;
    const snap = docState;
    hdTimer = setTimeout(async () => {
      if (docState !== snap || gestureZooming || flingId) return;
      const [i0, i1] = visiblePageRange();
      for (let i = i0; i <= i1; i++) {
        const p = snap.pages[i];
        if (!p || !p.ras) continue;
        const rp = p.ras;
        const v = snap.view;
        const lx = v.x + p.x * v.zoom, ly = v.y + p.y * v.zoom;
        const rect = {
          minX: (0 - lx) / v.zoom,
          maxX: (viewW - lx) / v.zoom,
          minY: (0 - ly) / v.zoom,
          maxY: (viewH - ly) / v.zoom
        };
        const patch = await RasterEngine.renderHdViewportPatch(rp, rect, viewW, viewH, v.zoom, dpr);
        if (docState !== snap) return;
        if (patch && p.ras === rp) {
          // Free the old patch bitmap at once: on phones many big canvases left for GC exhaust GPU memory
          if (rp.hdPatch && rp.hdPatch.canvas && rp.hdPatch.canvas !== patch.canvas) { rp.hdPatch.canvas.width = 0; rp.hdPatch.canvas.height = 0; }
          rp.hdPatch = patch;
          scheduleRender();
        }
      }
    }, 150);
  }

  // --- Lazy Page Loading (only pages on / near the screen are parsed; far pages are freed) ---
  let loadTimer = 0, pumping = false;

  // A page's real size can differ from the first guess: re-stack pages without moving what is on screen
  function setPageSize(d, i, w, h) {
    const p = d.pages[i];
    if (!p || (Math.abs(p.w - w) < 0.5 && Math.abs(p.h - h) < 0.5)) return;
    const a = d.pages[d.pageIndex] || p;
    const z = d.view.zoom;
    const ax = d.view.x + a.x * z, ay = d.view.y + a.y * z;
    p.w = w; p.h = h;
    layoutPages(d);
    d.view.x = ax - a.x * z;
    d.view.y = ay - a.y * z;
  }

  async function loadPageData(d, i) {
    const p = d.pages[i];
    if (!p || p.vec || p.ras || p.loading || p.failed) return;
    p.loading = true;
    try {
      let vec = null;
      const auto = !d.modeDecided;
      const hasGiantDoc = Boolean(d.vecDoc && RasterEngine && RasterEngine.docHasGiantImage && RasterEngine.docHasGiantImage(d.vecDoc));
      if ((auto || d.mode === 'vector' || hasGiantDoc) && d.vecDoc && VectorEngine) {
        const vp = await VectorEngine.buildVectorPage(d.vecDoc, i);
        if (docState !== d) return;
        if (vp && vp.ok) vec = vp;
      }
      if (auto) {
        d.mode = (vec && vec.isRichVector && vec.imageCount === 0) ? 'vector' : 'raster';
        d.modeDecided = true;
      }
      // Mixed PDFs: in a vector document a scanned / picture page (or one without real CAD
      // geometry) is drawn by the raster engine, otherwise it would stay blank
      const pageIsVector = Boolean(vec && vec.isRichVector && vec.imageCount === 0);
      if (d.mode === 'vector' && vec && pageIsVector) {
        p.vec = vec;
        setPageSize(d, i, vec.pageW, vec.pageH);
        rebuildVectorCache(p);
      } else if (d.vecDoc && vec && RasterEngine && RasterEngine.canHandleGiantPage && RasterEngine.canHandleGiantPage(d.vecDoc, vec)) {
        const rp = await RasterEngine.renderGiantBasePage(d.vecDoc, vec);
        if (docState !== d) return;
        p.ras = rp;
        if (vec) p.vecTexts = vec.texts;
        setPageSize(d, i, rp.pageW, rp.pageH);
      } else {
        if (!d.rasDoc && RasterEngine) {
          let opened = null;
          try { opened = await RasterEngine.openDocument(d.bytes); } catch (_) {}
          if (docState !== d) { if (opened) { try { opened.destroy(); } catch (_) {} } return; }
          if (!d.rasDoc) d.rasDoc = opened;
          else if (opened && opened !== d.rasDoc) { try { opened.destroy(); } catch (_) {} }
        }
        if (d.rasDoc && i < (d.rasDoc.numPages || 0)) {
          const rp = await RasterEngine.renderBasePage(d.rasDoc, i);
          if (docState !== d) { try { rp.page.cleanup(); } catch (_) {} return; }
          p.ras = rp;
          if (vec) p.vecTexts = vec.texts;
          setPageSize(d, i, rp.pageW, rp.pageH);
        } else if (vec) {
          p.vec = vec;
          setPageSize(d, i, vec.pageW, vec.pageH);
          rebuildVectorCache(p);
        } else {
          p.failed = true;
        }
      }
      if (p.vec || p.ras) d.loaded.add(i);
    } catch (_) {
      p.failed = true;
    } finally {
      p.loading = false;
    }
  }

  function freePage(p) {
    if (p.ras) {
      try { if (p.ras._activeRenderTask) p.ras._activeRenderTask.cancel(); } catch (_) {}
      try { p.ras.page.cleanup(); } catch (_) {}
      if (p.ras.hdPatch && p.ras.hdPatch.canvas) { p.ras.hdPatch.canvas.width = 0; p.ras.hdPatch.canvas.height = 0; }
    }
    p.vec = null; p.ras = null; p.cache = null; p.vecTexts = null;
  }

  // Free a whole document: page bitmaps and the pdf.js document with its worker-side data
  function releaseDoc(d) {
    if (!d) return;
    if (d.pages) d.pages.forEach(freePage);
    const ras = d.rasDoc;
    d.rasDoc = null;
    if (ras) { try { ras.destroy(); } catch (_) {} }
  }

  function evictFarPages(d) {
    const [i0, i1] = visiblePageRange();
    const lo = Math.min(i0, d.pageIndex - KEEP_RADIUS);
    const hi = Math.max(i1, d.pageIndex + KEEP_RADIUS);
    d.loaded.forEach((i) => {
      if (i < lo || i > hi) {
        if (i === d.searchPage && d.searchMatches && d.searchMatches.length) return;
        freePage(d.pages[i]);
        d.loaded.delete(i);
      }
    });
  }

  // Throttled (not debounced): pages keep loading while the finger is still scrolling
  function schedulePageLoads() {
    if (loadTimer || gestureZooming || flingSpeed > 1.2) return;
    loadTimer = setTimeout(() => { loadTimer = 0; pumpPageLoads(); }, 60);
  }

  async function pumpPageLoads() {
    if (pumping || !docState || !docState.pages) return;
    pumping = true;
    const d = docState;
    try {
      for (;;) {
        if (docState !== d) break;
        // A pinch / zoom animation / fast fling started: stop parsing, the gesture end restarts loading
        if (gestureZooming || flingSpeed > 1.2) break;
        const n = d.pages.length;
        const [i0, i1] = visiblePageRange();
        const c = centerPageIndex();
        const want = [];
        for (let i = i0; i <= i1; i++) want.push(i);
        if (i0 > 0) want.push(i0 - 1);
        if (i1 < n - 1) want.push(i1 + 1);
        want.sort((a, b) => Math.abs(a - c) - Math.abs(b - c));
        const next = want.slice(0, MAX_LOAD_AHEAD).find((i) => {
          const p = d.pages[i];
          return !p.vec && !p.ras && !p.loading && !p.failed;
        });
        if (next === undefined) break;
        await loadPageData(d, next);
        if (docState !== d) break;
        clampView();
        scheduleRender();
        // Give touch events a turn between heavy page parses
        await new Promise((r) => setTimeout(r, 0));
      }
      if (docState === d) {
        evictFarPages(d);
        scheduleHdPatch();
      }
    } finally {
      pumping = false;
    }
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

  // ---- Text selection (word on long-press, two handles down to single letters) + PDF web links ----
  function pageHitAt(sx, sy) {
    const d = docState;
    if (!d || !d.pages) return null;
    const v = d.view, z = v.zoom || 1;
    const wx = (sx - v.x) / z, wy = (sy - v.y) / z;
    for (let i = 0; i < d.pages.length; i++) {
      const p = d.pages[i];
      if (!p || !(p.w > 0)) continue;
      if (wx >= p.x && wx <= p.x + p.w && wy >= p.y && wy <= p.y + p.h) return { i, p, x: wx - p.x, y: wy - p.y, z };
    }
    return null;
  }

  function pageTextPool(p) {
    return (p && ((p.vec && p.vec.texts) || (p.ras && p.ras.texts) || p.vecTexts)) || [];
  }

  const measureCtx = document.createElement('canvas').getContext('2d');
  const graphemer = (root.Intl && Intl.Segmenter) ? new Intl.Segmenter('hi', { granularity: 'grapheme' }) : null;

  /** Letter boundaries of a text item (grapheme clusters, so Hindi conjuncts stay whole) and their
   *  offsets along the baseline in page units, measured with the same font the page is drawn with. */
  function itemLetters(t) {
    if (t._letters) return t._letters;
    const s = String(t.text || '');
    const idx = [0];
    if (graphemer) { for (const g of graphemer.segment(s)) if (g.index > 0) idx.push(g.index); }
    else for (let i = 1; i < s.length; i++) idx.push(i);
    idx.push(s.length);
    const fSize = t.fontSize || 1;
    const off = new Array(idx.length).fill(0);
    if (t.fontFamily !== undefined) {          // vector text: same font as drawVectorText
      const up = fSize < 12 ? (12 / Math.max(0.15, fSize)) : 1;
      const fam = VECTOR_FONT_STACKS[t.fontFamily] || VECTOR_FONT_STACKS.sans;
      measureCtx.font = `${t.fontItalic ? 'italic ' : ''}${t.fontWeight || '400'} ${(fSize * up).toFixed(2)}px ${fam}`;
      const sxr = (t.scaleXRatio && Math.abs(t.scaleXRatio - 1) > 0.03) ? t.scaleXRatio : 1;
      for (let k = 1; k < idx.length; k++) off[k] = measureCtx.measureText(s.slice(0, idx[k])).width * sxr / up;
    } else {                                    // pdf.js text: shares scaled to the item's real width
      measureCtx.font = `${(fSize * 4).toFixed(1)}px sans-serif`;
      for (let k = 1; k < idx.length; k++) off[k] = measureCtx.measureText(s.slice(0, idx[k])).width / 4;
      const total = off[off.length - 1] || 1, w = t.w > 0 ? t.w : total;
      for (let k = 1; k < off.length; k++) off[k] *= w / total;
    }
    t._letters = { idx, off };
    return t._letters;
  }

  /** Reading-order letters of a page: lines (same baseline + angle), items left→right, letters. */
  function pageLetters(p) {
    const pool = pageTextPool(p);
    if (p._tl && p._tl.pool === pool) return p._tl;
    const items = pool.filter((t) => t && !t.hidden && t.text);
    const geo = items.map((t) => {
      const a = t.angleRad || 0, ca = Math.cos(a), sa = Math.sin(a);
      return { t, a, ca, sa, fs: t.fontSize || 10, u: t.x * ca + t.y * sa, n: -t.x * sa + t.y * ca };
    });
    geo.sort((m, q) => (Math.abs(m.a - q.a) > 0.06 ? m.a - q.a : (Math.abs(m.n - q.n) > Math.min(m.fs, q.fs) * 0.5 ? m.n - q.n : m.u - q.u)));
    const lines = [];
    for (const g of geo) {
      const L = lines[lines.length - 1];
      if (L && Math.abs(L.a - g.a) <= 0.06 && Math.abs(L.n - g.n) <= Math.min(L.fs, g.fs) * 0.5) L.items.push(g);
      else lines.push({ a: g.a, ca: g.ca, sa: g.sa, n: g.n, fs: g.fs, items: [g] });
    }
    const units = [];
    lines.forEach((L, li) => {
      L.items.sort((m, q) => m.u - q.u);
      L.fs = Math.max(...L.items.map((g) => g.fs));
      let lastEnd = null;
      for (const g of L.items) {
        const { idx, off } = itemLetters(g.t);
        const sep = lastEnd === null ? (li > 0 ? '\n' : '') : (g.u - lastEnd > g.fs * 0.2 ? ' ' : '');
        for (let k = 0; k + 1 < idx.length; k++) {
          units.push({ li, g, u0: g.u + off[k], u1: g.u + off[k + 1], ch: g.t.text.slice(idx[k], idx[k + 1]), pre: k === 0 ? sep : '' });
        }
        lastEnd = g.u + off[off.length - 1];
      }
      L.first = units.length ? units.findIndex((x) => x.li === li) : 0;
      L.last = units.length - 1;
    });
    p._tl = { pool, lines, units };
    return p._tl;
  }

  /** Nearest letter to a page point (closest line first, then along it). */
  function letterAt(tl, px, py) {
    if (!tl.units.length) return -1;
    let best = null, bestD = Infinity;
    for (const L of tl.lines) {
      const n = -px * L.sa + py * L.ca;
      const d = n < L.n - L.fs ? (L.n - L.fs - n) : (n > L.n + L.fs * 0.3 ? n - L.n - L.fs * 0.3 : 0);
      const u = px * L.ca + py * L.sa;
      const lu0 = tl.units[L.first].u0, lu1 = tl.units[L.last].u1;
      const du = u < lu0 ? lu0 - u : (u > lu1 ? u - lu1 : 0);
      const score = d * 3 + du;
      if (score < bestD) { bestD = score; best = { L, u }; }
    }
    if (!best) return -1;
    let k = best.L.first;
    for (let i = best.L.first; i <= best.L.last; i++) {
      const un = tl.units[i];
      if (best.u >= un.u0) k = i;
      if (best.u < (un.u0 + un.u1) * 0.5) { k = i; break; }
    }
    return k;
  }

  const WORD_STOP = /[\s,.;:!?()[\]{}"'“”‘’|/\\<>=+*&^%$#@~`।]/;
  function wordAround(tl, k) {
    let a = k, b = k;
    if (WORD_STOP.test(tl.units[k].ch)) return [k, k];
    while (a > 0 && !tl.units[a].pre && tl.units[a - 1].li === tl.units[k].li && !WORD_STOP.test(tl.units[a - 1].ch)) a--;
    while (b + 1 < tl.units.length && !tl.units[b + 1].pre && tl.units[b + 1].li === tl.units[k].li && !WORD_STOP.test(tl.units[b + 1].ch)) b++;
    return [a, b];
  }

  // sel = { pi: page index, a, b } (letter indices in pageLetters order, a <= b)
  let sel = null;
  function selText() {
    if (!sel) return '';
    const tl = pageLetters(docState.pages[sel.pi]);
    let out = '';
    for (let k = sel.a; k <= sel.b; k++) out += (k > sel.a ? tl.units[k].pre : '') + tl.units[k].ch;
    return out.trim();
  }
  function copyToClipboard(text) {
    const br = root.FastPlanAndroid;
    if (br && typeof br.copyText === 'function') br.copyText(text);
    else if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
    showToast(tr('textCopied'), 1400);
  }
  function clearSelection() {
    if (!sel) return;
    sel = null;
    $('mSelBar').classList.add('hidden');
    $('mSelA').classList.add('hidden');
    $('mSelB').classList.add('hidden');
    scheduleRender();
  }
  function setSelection(pi, a, b) {
    sel = { pi, a: Math.min(a, b), b: Math.max(a, b) };
    $('mSelCopy').textContent = tr('textCopy');
    $('mSelAll').textContent = tr('selectAll');
    $('mSelBar').classList.remove('hidden');
    scheduleRender();
  }
  function startSelectionAt(sx, sy) {
    const hit = pageHitAt(sx, sy);
    if (!hit) return false;
    const tl = pageLetters(hit.p);
    const k = letterAt(tl, hit.x, hit.y);
    if (k < 0) { showToast(tr('textNone'), 1800); return false; }
    const [a, b] = wordAround(tl, k);
    setSelection(hit.i, a, b);
    try { if (navigator.vibrate) navigator.vibrate(18); } catch (_) {}
    return true;
  }

  // Page point of a letter edge (u along the line, w across: negative = above the baseline)
  function letterPt(L, u, w) {
    return { x: u * L.ca - (L.n + w) * L.sa, y: u * L.sa + (L.n + w) * L.ca };
  }

  /** Called at the end of every render: paints the selection and moves the two handles. */
  function drawSelection(v) {
    const ha = $('mSelA'), hb = $('mSelB');
    if (!sel || !docState || !docState.pages[sel.pi]) { ha.classList.add('hidden'); hb.classList.add('hidden'); return; }
    const p = docState.pages[sel.pi];
    const tl = pageLetters(p);
    if (!tl.units.length || sel.b >= tl.units.length) { clearSelection(); return; }
    const ox = v.x + p.x * v.zoom, oy = v.y + p.y * v.zoom, z = v.zoom;
    const S = (pt) => ({ x: ox + pt.x * z, y: oy + pt.y * z });
    ctx.save();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
    let k = sel.a;
    while (k <= sel.b) {
      const L = tl.lines[tl.units[k].li];
      let e = k;
      while (e + 1 <= sel.b && tl.units[e + 1].li === tl.units[k].li) e++;
      const u0 = tl.units[k].u0, u1 = tl.units[e].u1;
      const c = [letterPt(L, u0, -L.fs * 0.95), letterPt(L, u1, -L.fs * 0.95), letterPt(L, u1, L.fs * 0.25), letterPt(L, u0, L.fs * 0.25)].map(S);
      ctx.beginPath(); ctx.moveTo(c[0].x, c[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(c[i].x, c[i].y);
      ctx.closePath(); ctx.fill();
      k = e + 1;
    }
    ctx.restore();
    const ua = tl.units[sel.a], ub = tl.units[sel.b];
    const pa = S(letterPt(tl.lines[ua.li], ua.u0, tl.lines[ua.li].fs * 0.25));
    const pb = S(letterPt(tl.lines[ub.li], ub.u1, tl.lines[ub.li].fs * 0.25));
    const place = (el, pt) => {
      const on = pt.x > -30 && pt.x < viewW + 30 && pt.y > -30 && pt.y < viewH + 30;
      el.classList.toggle('hidden', !on);
      if (on) { el.style.left = pt.x + 'px'; el.style.top = pt.y + 'px'; }
    };
    place(ha, pa);
    place(hb, pb);
  }

  // Drag a handle: the letter under (a bit above) the finger becomes that end of the selection
  function wireSelHandles() {
    let dragging = '';
    const move = (e) => {
      if (!dragging || !sel) return;
      e.preventDefault();
      const t = e.touches[0];
      const v = docState.view, p = docState.pages[sel.pi];
      const px = (t.clientX - v.x) / v.zoom - p.x, py = (t.clientY - 26 - v.y) / v.zoom - p.y;
      const k = letterAt(pageLetters(p), px, py);
      if (k < 0) return;
      let a = sel.a, b = sel.b;
      if (dragging === 'a') a = k; else b = k;
      if (a > b) { const tmp = a; a = b; b = tmp; dragging = dragging === 'a' ? 'b' : 'a'; }
      sel.a = a; sel.b = b;
      scheduleRender();
    };
    for (const [id, which] of [['mSelA', 'a'], ['mSelB', 'b']]) {
      const el = $(id);
      el.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); dragging = which; }, { passive: false });
      el.addEventListener('touchmove', move, { passive: false });
      el.addEventListener('touchend', () => { dragging = ''; }, { passive: true });
      el.addEventListener('touchcancel', () => { dragging = ''; }, { passive: true });
    }
    $('mSelCopy').addEventListener('click', () => { const tx = selText(); if (tx) copyToClipboard(tx); clearSelection(); });
    $('mSelAll').addEventListener('click', () => {
      if (!sel) return;
      const tl = pageLetters(docState.pages[sel.pi]);
      if (tl.units.length) setSelection(sel.pi, 0, tl.units.length - 1);
    });
    $('mSelClose').addEventListener('click', clearSelection);
  }

  let linkPending = '';
  function linkAt(sx, sy) {
    const hit = pageHitAt(sx, sy);
    if (!hit) return '';
    const links = (hit.p.vec && hit.p.vec.links) || (hit.p.ras && hit.p.ras.links) || [];
    const pad = 6 / hit.z;   // a little touch tolerance
    const l = links.find((k) => hit.x >= k.x0 - pad && hit.x <= k.x1 + pad && hit.y >= k.y0 - pad && hit.y <= k.y1 + pad);
    return l ? l.uri : '';
  }
  function openLinkSheet(uri) {
    linkPending = uri;
    $('mLinkTitle').textContent = tr('linkTitle');
    $('mLinkUrl').textContent = uri;
    $('mLinkNote').textContent = tr('linkNote');
    $('mLinkOpen').textContent = tr('linkOpen');
    $('mLinkCancel').textContent = tr('cancel');
    $('mLinkCopy').textContent = tr('textCopy');
    $('mLinkSheet').classList.remove('hidden');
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

  // overrideIdx: page being scrubbed to; otherwise the thumb follows the continuous scroll position
  function updateScrollbar(overrideIdx) {
    const bar = $('mScrollbar'), track = $('mScrollTrack'), thumb = $('mScrollThumb');
    if (!docState || !docState.pages || (docState.pageCount || 1) <= 1) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const n = docState.pageCount;
    const trackH = Math.max(80, track.clientHeight || (viewH - 90));
    const thumbH = Math.max(34, Math.min(84, Math.round(trackH / Math.max(1, n * 0.14))));
    let frac;
    if (overrideIdx !== undefined) {
      frac = Math.max(0, Math.min(n - 1, overrideIdx)) / Math.max(1, n - 1);
    } else {
      const v = docState.view;
      const visH = viewH / v.zoom;
      const range = Math.max(1, docState.totalH - visH);
      frac = Math.max(0, Math.min(1, ((0 - v.y) / v.zoom) / range));
    }
    const topPx = Math.round(frac * Math.max(0, trackH - thumbH));
    thumb.style.height = `${thumbH}px`;
    thumb.style.top = `${topPx}px`;
  }

  function syncUi() {
    const hasDoc = Boolean(docState);
    const launchedWithPdf = Boolean(root.FastPlanAndroid && typeof root.FastPlanAndroid.wasLaunchedWithPdf === 'function' && root.FastPlanAndroid.wasLaunchedWithPdf());
    // Never show #mHome while splash is active or while an incoming PDF is opening!
    const showHome = !hasDoc && splashDone && !incomingPdfPromise && (!launchedWithPdf || closedToHome);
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

  // --- PDF Open (all pages laid out at once; content loads lazily as you scroll) ---
  async function openPdfBytes(name, uint8Bytes, androidPdfId) {
    clearSelection();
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
        modeDecided: false,
        vecDoc: null,
        rasDoc: null,
        pages: [],
        loaded: new Set(),
        maxW: 595,
        totalH: 842,
        gap: 12,
        view: { x: 0, y: 0, zoom: 1.0 },
        searchMatches: [],
        searchIdx: 0,
        searchPage: 0
      };
      let sizes = [];
      const vInfo = VectorEngine ? await VectorEngine.inspectPdfBytes(uint8Bytes) : { ok: false };
      if (vInfo.ok && vInfo.pageCount > 0) {
        next.vecDoc = vInfo.doc;
        next.pageCount = vInfo.pageCount;
        sizes = vInfo.pages.map((p) => {
          const swap = p.rotate === 90 || p.rotate === 270;
          const w = Math.max(10, p.widthPt || 595), h = Math.max(10, p.heightPt || 842);
          return swap ? { w: h, h: w } : { w, h };
        });
      } else if (RasterEngine) {
        try {
          next.rasDoc = await RasterEngine.openDocument(uint8Bytes);
          if (next.rasDoc && next.rasDoc.numPages) {
            next.pageCount = next.rasDoc.numPages;
            // First guess for every page = page 1's size; real sizes are fixed as pages load
            const p1 = await next.rasDoc.getPage(1);
            const vp1 = p1.getViewport({ scale: 1.0 });
            sizes = new Array(next.pageCount).fill(0).map(() => ({ w: vp1.width, h: vp1.height }));
          }
        } catch (_) {}
      }
      if ((!next.vecDoc && !next.rasDoc) || !sizes.length) {
        setBusy(false);
        syncUi();
        showToast(tr('invalidPdf'));
        return;
      }
      next.pages = sizes.map((s) => ({
        w: s.w, h: s.h, x: 0, y: 0,
        vec: null, ras: null, cache: null, cacheScale: 0, vecTexts: null,
        loading: false, failed: false
      }));
      layoutPages(next);
      releaseDoc(docState);
      docState = next;
      immersive = false;
      setSearchOpen(false);
      setDrawerOpen(false);
      resizeCanvas(false);
      await loadPageData(next, 0);
      if (docState !== next) return;
      fitPage(0);
      syncUi();
      setBusy(false);
      if (next.pages[0] && next.pages[0].failed) {
        showToast(tr('openErr') + 'Page render failed');
      }
    } catch (err) {
      setBusy(false);
      syncUi();
      showToast(`${tr('errPrefix')}${err && err.message ? err.message : err}`);
    }
  }

  // --- Full Vector & Raster Search (current page) ---
  function runSearch(q) {
    if (!docState || !docState.pages || !q.trim()) {
      if (docState) { docState.searchMatches = []; docState.searchIdx = 0; }
      $('mSearchCount').textContent = '';
      scheduleRender(); ensurePulseLoop();
      return;
    }
    const p = curPage();
    const pool = (docState.mode === 'vector' && p.vec && p.vec.texts.length)
      ? p.vec.texts
      : ((p.ras && p.ras.texts) || p.vecTexts || (p.vec && p.vec.texts) || []);
    docState.searchPage = docState.pageIndex;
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
    panToMatch(docState.searchPage, m);
    ensurePulseLoop();
  }

  // Search never changes the zoom (the user zooms by hand): the match is only brought into view at
  // the current zoom, smoothly, and marked by the animated highlight. If it is already on screen
  // nothing moves.
  function panToMatch(pageIdx, m) {
    if (!docState) return;
    const p = docState.pages[pageIdx] || curPage();
    const v = docState.view;
    const fs = m.fontSize || 8;
    const a = m.angleRad || 0, ca = Math.cos(a), sa = Math.sin(a);
    const half = (String(m.text || '').length * fs * 0.62) * 0.5;
    // middle of the text, a little above the baseline, in page coordinates
    const cx = m.x + ca * half + sa * fs * 0.35;
    const cy = m.y + sa * half - ca * fs * 0.35;
    const sx = v.x + (p.x + cx) * v.zoom, sy = v.y + (p.y + cy) * v.zoom;
    const top = 70, bottom = viewH - 90, left = 30, right = effW() - 30;
    if (sx >= left && sx <= right && sy >= top && sy <= bottom) { scheduleRender(); return; }
    animateViewTo(() => {
      v.x = effW() * 0.5 - (p.x + cx) * v.zoom;
      v.y = viewH * 0.45 - (p.y + cy) * v.zoom;
      clampView();
    });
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
    // The keyboard opening / closing changes the view height: the sharp patch must cover the new area too
    if (doRender) { if (docState && docState.pages) clampView(); updateScrollbar(); scheduleRender(); scheduleHdPatch(); }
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
    if ($('mHomeMenu')) $('mHomeMenu').addEventListener('click', () => setDrawerOpen(true));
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
        ? ('v' + root.FastPlanAndroid.getAppVersion()) : 'v1.1.23';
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
    let updInApp = false;
    const updUi = (pct, text, isErr) => {
      $('mUpdProg').classList.remove('hidden');
      const bar = $('mUpdBarFill').parentElement;
      bar.classList.toggle('indeterminate', pct < 0);
      if (pct >= 0) $('mUpdBarFill').style.width = `${pct}%`;
      $('mUpdStatus').textContent = text;
      $('mUpdStatus').classList.toggle('err', Boolean(isErr));
    };
    const updReady = (label) => {
      $('mUpdDownload').disabled = false;
      $('mUpdDownload').textContent = label || tr('updateDownload');
    };
    // Native side reports: download (pct) -> verify -> permission? -> installer, or error / denied
    root.__fpOnUpdateProgress = function (jsonStr) {
      let st;
      try { st = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr; } catch (_) { return; }
      if (!st) return;
      $('mUpdateSheet').classList.remove('hidden');
      if (st.phase === 'download') updUi(st.pct >= 0 ? st.pct : -1, `${tr('updDownloading')} ${st.pct >= 0 ? st.pct + '%' : ''}`);
      else if (st.phase === 'verify') updUi(100, tr('updVerifying'));
      else if (st.phase === 'permission') updUi(100, tr('updPermission'));
      else if (st.phase === 'installer') { updUi(100, tr('updInstaller')); updReady(); }
      else if (st.phase === 'denied') { updUi(100, tr('updDenied'), true); updReady(tr('updRetry')); }
      else if (st.phase === 'error') { updUi(0, `${tr('updFailed')}${st.error || ''}`, true); updReady(tr('updRetry')); }
    };
    if ($('mUpdDownload')) $('mUpdDownload').addEventListener('click', () => {
      if (updInApp && root.FastPlanAndroid && typeof root.FastPlanAndroid.downloadAndInstallUpdate === 'function') {
        if (root.FastPlanAndroid.downloadAndInstallUpdate()) {
          $('mUpdDownload').disabled = true;
          updUi(0, tr('updDownloading'));
        }
        return;
      }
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
        const curVer = String(res.currentVersion || '1.1.23').replace(/^v/i, '');
        const latestTag = String(res.tag || ('v' + curVer));
        const hasNewer = compareSemver(latestTag, curVer) > 0;
        pendingUpdateUrl = res.downloadUrl || res.releaseUrl || 'https://github.com/Aurobindoji/FastPlanPDF/releases';
        updInApp = Boolean(res.inApp);
        $('mUpdProg').classList.add('hidden');
        updReady();
        const dt = res.updatedAt ? new Date(res.updatedAt).toLocaleDateString(tr('locale'), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
        const instLbl = lang === 'hi' ? 'वर्तमान वर्ज़न' : 'Installed';
        if (hasNewer) {
          $('mUpdBody').innerHTML = `${tr('updateFound')}<br/><br/><b>${String(latestTag).replace(/[&<>"']/g, (ch) => '&#' + ch.charCodeAt(0) + ';')}</b>${dt ? ' &nbsp;•&nbsp; ' + dt : ''}<br/><span style="font-size:11.5px;color:#94a3b8">${instLbl}: v${curVer}</span>`;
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
            root.__fpOnUpdateResult({ ok: true, currentVersion: '1.1.23', tag: rel.tag_name, downloadUrl: (apk && apk.browser_download_url) || rel.html_url, updatedAt: apk && apk.updated_at });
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
    // Share button: choose "this PDF" or "the app itself (APK)"
    const shareAppApk = () => {
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.shareAppApk === 'function') root.FastPlanAndroid.shareAppApk();
      else showToast(tr('shareOnlyAndroid'));
    };
    const closeShare = () => $('mShareSheet').classList.add('hidden');
    $('mBtnShare').addEventListener('click', () => {
      $('mShareDoc').classList.toggle('hidden', !docState);
      $('mShareSheet').classList.remove('hidden');
    });
    $('mShareDoc').addEventListener('click', () => {
      closeShare();
      if (!docState) return;
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.sharePdf === 'function' && docState.androidPdfId) {
        root.FastPlanAndroid.sharePdf(String(docState.androidPdfId), docState.name);
      } else {
        showToast(tr('shareOnlyAndroid'));
      }
    });
    $('mShareApp').addEventListener('click', () => { closeShare(); shareAppApk(); });
    $('mShareCancel').addEventListener('click', closeShare);
    $('mShareSheet').addEventListener('click', (e) => { if (e.target === $('mShareSheet')) closeShare(); });
    $('mBtnShareApp').addEventListener('click', () => { setDrawerOpen(false); shareAppApk(); });

    // Text selection bar + handles, link sheet
    wireSelHandles();
    $('mLinkOpen').addEventListener('click', () => {
      const u = linkPending;
      $('mLinkSheet').classList.add('hidden');
      if (!u) return;
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.openPdfLink === 'function') root.FastPlanAndroid.openPdfLink(u);
      else root.open(u, '_blank', 'noopener');
    });
    $('mLinkCopy').addEventListener('click', () => { if (linkPending) copyToClipboard(linkPending); $('mLinkSheet').classList.add('hidden'); });
    $('mLinkCancel').addEventListener('click', () => $('mLinkSheet').classList.add('hidden'));
    $('mLinkSheet').addEventListener('click', (e) => { if (e.target === $('mLinkSheet')) $('mLinkSheet').classList.add('hidden'); });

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
        if (idx !== docState.pageIndex) goToPage(idx);
      }
    };
    $('mJumpCancel').addEventListener('click', closeJump);
    $('mJumpGo').addEventListener('click', goJump);
    $('mJumpInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); goJump(); } });
    $('mJumpSheet').addEventListener('click', (e) => { if (e.target === $('mJumpSheet')) closeJump(); });

    // 60 FPS Touch Gestures (Pinch-to-Zoom, 1-Finger Scroll with fling, Double-Tap Zoom/Fit, Single-Tap Immersive)
    let panning = false, pinching = false;
    let sx0 = 0, sy0 = 0, lastX = 0, lastY = 0;
    let pDist0 = 0, pZoom0 = 1, pWx = 0, pWy = 0;
    let lastTapTs = 0, lastTapX = 0, lastTapY = 0;
    let longPressTimer = 0, longPressed = false;
    let samples = [];
    let panAxis = '';
    let curVx = 0, curVy = 0, stopTs = 0;
    const MAX_FLING = 30; // px/ms
    // Fast swipes get a boost and less friction (strong flick ≈ 20+ pages at fit zoom);
    // slow swipes stay unchanged so reading-speed scrolling stays easy to control.
    const flingBoost = (v) => (v <= 2 ? v : v * (1 + (v - 2) / 6));
    const flingFriction = (sp) => 0.0019 - 0.0012 * Math.min(1, Math.max(0, (sp - 1) / 4)); // per ms

    const stopFling = () => {
      if (flingId) {
        cancelAnimationFrame(flingId); flingId = 0;
        stopTs = Date.now();   // remember the speed: a new swipe in the same direction adds to it
      } else {
        curVx = 0; curVy = 0;
      }
      flingSpeed = 0;
      setFlingGlow(false);
    };
    const startFling = (vx, vy) => {
      const sp0 = Math.hypot(vx, vy);
      if (sp0 > 0) { const b = flingBoost(sp0) / sp0; vx *= b; vy *= b; }
      if (Date.now() - stopTs < 350 && (vx * curVx + vy * curVy) > 0) { vx += curVx; vy += curVy; }
      const sp = Math.hypot(vx, vy);
      if (sp > MAX_FLING) { vx *= MAX_FLING / sp; vy *= MAX_FLING / sp; }
      if (flingId) cancelAnimationFrame(flingId);
      let last = 0;
      const step = (ts) => {
        if (!docState) { flingId = 0; return; }
        const dt = last ? Math.min(40, ts - last) : 16;
        last = ts;
        const v = docState.view;
        const wantX = v.x + vx * dt, wantY = v.y + vy * dt;
        v.x = wantX; v.y = wantY;
        clampView();
        if (Math.abs(v.x - wantX) > 0.5) vx = 0;   // hit a side edge
        if (Math.abs(v.y - wantY) > 0.5) vy = 0;   // hit the first / last page
        const decay = Math.exp(-flingFriction(Math.hypot(vx, vy)) * dt);
        vx *= decay; vy *= decay;
        curVx = vx; curVy = vy;
        flingSpeed = Math.hypot(vx, vy);
        setFlingGlow(flingSpeed > 1.5);
        renderNow();
        schedulePageLoads();
        if (flingSpeed < 0.03) {
          flingId = 0; flingSpeed = 0; curVx = 0; curVy = 0;
          setFlingGlow(false);
          schedulePageLoads(); scheduleHdPatch();
          return;
        }
        flingId = requestAnimationFrame(step);
      };
      flingId = requestAnimationFrame(step);
    };

    canvas.addEventListener('touchstart', (e) => {
      if (!docState) return;
      stopFling();
      if (zoomAnimId) { cancelAnimationFrame(zoomAnimId); zoomAnimId = 0; gestureZooming = false; }
      if (e.touches.length === 1) {
        e.preventDefault();
        const t = e.touches[0];
        const now = Date.now();
        if (now - lastTapTs < 300 && Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY) < 28) {
          clearTimeout(singleTapTimer);
          lastTapTs = 0;
          panning = false;
          const d = pageDims();
          const fitZ = Math.min((effW() - 24) / Math.max(10, d.w), (viewH - 88) / Math.max(10, d.h));
          const tx = t.clientX, ty = t.clientY;
          if (docState.view.zoom > fitZ * 1.45) animateViewTo(() => fitPage());
          else animateViewTo(() => zoomAt(tx, ty, (fitZ * 2.6) / Math.max(0.05, docState.view.zoom)));
          return;
        }
        lastTapTs = now; lastTapX = t.clientX; lastTapY = t.clientY;
        pinching = false; panning = true;
        panAxis = '';
        sx0 = t.clientX; sy0 = t.clientY;
        lastX = t.clientX; lastY = t.clientY;
        samples = [{ t: now, x: t.clientX, y: t.clientY }];
        // Hold still on text for a moment: pick that line of text
        longPressed = false;
        clearTimeout(longPressTimer);
        longPressTimer = setTimeout(() => {
          if (!panning || pinching || Math.hypot(lastX - sx0, lastY - sy0) > 10) return;
          longPressed = true;
          panning = false;
          clearTimeout(singleTapTimer);
          startSelectionAt(sx0, sy0);
        }, 550);
      } else if (e.touches.length >= 2) {
        clearTimeout(longPressTimer);
        e.preventDefault();
        panning = false; pinching = true;
        gestureZooming = true;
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
        const newZ = clampZoom(pZoom0 * (dist / pDist0));
        docState.view.zoom = newZ;
        docState.view.x = mx - pWx * newZ;
        docState.view.y = my - pWy * newZ;
        clampView();
        scheduleRender();
      } else if (panning && e.touches.length === 1) {
        e.preventDefault();
        const t = e.touches[0];
        // Lock the direction after the first 12 px: a mostly vertical swipe scrolls straight up/down
        // (no sideways wobble), a mostly sideways one pans sideways, a diagonal one moves freely
        if (!panAxis) {
          const tdx = t.clientX - sx0, tdy = t.clientY - sy0;
          if (Math.hypot(tdx, tdy) > 12) {
            panAxis = Math.abs(tdy) > Math.abs(tdx) * 1.3 ? 'v' : (Math.abs(tdx) > Math.abs(tdy) * 1.3 ? 'h' : 'f');
          }
        }
        if (Math.hypot(t.clientX - sx0, t.clientY - sy0) > 10) clearTimeout(longPressTimer);
        // Incremental move + clamp: reversing direction at an edge responds at once
        if (panAxis !== 'v') docState.view.x += t.clientX - lastX;
        if (panAxis !== 'h') docState.view.y += t.clientY - lastY;
        lastX = t.clientX; lastY = t.clientY;
        clampView();
        const now = Date.now();
        samples.push({ t: now, x: t.clientX, y: t.clientY });
        while (samples.length > 2 && now - samples[0].t > 100) samples.shift();
        scheduleRender();
        schedulePageLoads();
      }
    }, { passive: false });

    const endTouch = (e) => {
      clearTimeout(longPressTimer);
      if (longPressed) { longPressed = false; return; }
      let flung = false;
      if (panning && !pinching && e && e.changedTouches && e.changedTouches.length === 1) {
        const ct = e.changedTouches[0];
        if (Math.hypot(ct.clientX - sx0, ct.clientY - sy0) < 9) {
          clearTimeout(singleTapTimer);
          const tapX = ct.clientX, tapY = ct.clientY;
          singleTapTimer = setTimeout(() => {
            if (!searchOpen && !drawerOpen && docState) {
              const uri = linkAt(tapX, tapY);
              if (uri) { openLinkSheet(uri); return; }
              if (sel) { clearSelection(); return; }   // a plain tap ends the text selection
              immersive = !immersive;
              syncUi();
            }
          }, 270);
        } else if (samples.length >= 2) {
          const now = Date.now();
          const s0 = samples[0], s1 = samples[samples.length - 1];
          const dt = Math.max(1, s1.t - s0.t);
          if (now - s1.t < 80) {
            let vx = (s1.x - s0.x) / dt, vy = (s1.y - s0.y) / dt;
            if (panAxis === 'v') vx = 0;
            else if (panAxis === 'h') vy = 0;
            if (Math.hypot(vx, vy) > 0.25) { startFling(vx, vy); flung = true; }
          }
        }
      }
      if (panning || pinching) {
        panning = false; pinching = false;
        gestureZooming = false;
        if (docState) clampView();
        scheduleRender();
        schedulePageLoads();
        if (!flung) scheduleHdPatch();
      }
    };
    canvas.addEventListener('touchend', endTouch, { passive: true });
    canvas.addEventListener('touchcancel', endTouch, { passive: true });

    // Right-Edge Multi-Page Touch Scrub Bar
    const track = $('mScrollTrack'), thumb = $('mScrollThumb'), tip = $('mScrollTip');
    let scrubIdx = 0;
    const idxFromY = (cy) => {
      const r = track.getBoundingClientRect();
      const th = thumb.offsetHeight || 40;
      const frac = Math.max(0, Math.min(1, (cy - r.top - th * 0.5) / Math.max(1, r.height - th)));
      return Math.round(frac * Math.max(0, (docState.pageCount || 1) - 1));
    };
    const pill = $('mPagePill');
    const scrubTo = (cy) => {
      scrubIdx = idxFromY(cy);
      goToPage(scrubIdx);
      updateScrollbar(scrubIdx);
      pill.textContent = pillText(scrubIdx);
    };
    track.addEventListener('touchstart', (e) => {
      if (!docState || docState.pageCount <= 1 || !e.touches.length) return;
      e.preventDefault();
      stopFling();
      scrubDraggingNow = true;
      thumb.classList.add('dragging');
      pill.classList.add('scrubbing');
      scrubTo(e.touches[0].clientY);
    }, { passive: false });
    track.addEventListener('touchmove', (e) => {
      if (!scrubDraggingNow || !docState || !e.touches.length) return;
      e.preventDefault();
      scrubTo(e.touches[0].clientY);
    }, { passive: false });
    const endScrub = () => {
      if (!scrubDraggingNow) return;
      scrubDraggingNow = false;
      thumb.classList.remove('dragging');
      pill.classList.remove('scrubbing');
      tip.classList.add('hidden');
      pill.textContent = pillText(docState ? docState.pageIndex : 0);
      updateScrollbar();
    };
    track.addEventListener('touchend', endScrub, { passive: true });
    track.addEventListener('touchcancel', endScrub, { passive: true });
  }

  // --- Android Native Bridge Callbacks ---
  root.__fpCancelOpening = function () {
    setBusy(false);
    syncUi();
  };

  root.__fpOpenAndroidPdf = async function (pdfId, fileName) {
    if (root.FastPlanAndroid && typeof root.FastPlanAndroid.isOpenedFromExternal === 'function' && root.FastPlanAndroid.isOpenedFromExternal()) {
      closedToHome = false;
    }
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
    if (sel) { clearSelection(); return 'handled'; }
    if ($('mLinkSheet') && !$('mLinkSheet').classList.contains('hidden')) { $('mLinkSheet').classList.add('hidden'); return 'handled'; }
    if ($('mShareSheet') && !$('mShareSheet').classList.contains('hidden')) { $('mShareSheet').classList.add('hidden'); return 'handled'; }
    if (!$('mJumpSheet').classList.contains('hidden')) { $('mJumpSheet').classList.add('hidden'); return 'handled'; }
    if (drawerOpen) { setDrawerOpen(false); return 'handled'; }
    if (searchOpen) { setSearchOpen(false); return 'handled'; }
    if (docState) {
      const fromExternal = Boolean(
        root.FastPlanAndroid && (
          (typeof root.FastPlanAndroid.isOpenedFromExternal === 'function' && root.FastPlanAndroid.isOpenedFromExternal()) ||
          (typeof root.FastPlanAndroid.isOpenedFromExternal !== 'function' && typeof root.FastPlanAndroid.wasLaunchedWithPdf === 'function' && root.FastPlanAndroid.wasLaunchedWithPdf() && !closedToHome)
        )
      );
      if (fromExternal) {
        clearSelection();
        $('mLinkSheet').classList.add('hidden');
        if (flingId) { cancelAnimationFrame(flingId); flingId = 0; }
        if (zoomAnimId) { cancelAnimationFrame(zoomAnimId); zoomAnimId = 0; }
        gestureZooming = false; flingSpeed = 0;
        releaseDoc(docState);
        docState = null;
        return 'exit';
      }
      closeDocumentToHome();
      return 'handled';
    }
    return 'exit';
  };

  // Back with a PDF open: close it and show the Recent Files screen (also when the PDF came via Open With)
  function closeDocumentToHome() {
    clearSelection();
    $('mLinkSheet').classList.add('hidden');
    if (!docState) return;
    if (flingId) { cancelAnimationFrame(flingId); flingId = 0; }
    if (zoomAnimId) { cancelAnimationFrame(zoomAnimId); zoomAnimId = 0; }
    gestureZooming = false; flingSpeed = 0;
    releaseDoc(docState);
    docState = null;
    closedToHome = true;
    immersive = false;
    setSearchOpen(false);
    setBusy(false);
    syncUi();
    scheduleRender();
  }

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
