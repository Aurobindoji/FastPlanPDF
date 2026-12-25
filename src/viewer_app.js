/**
 * FastPlanPDF v1.1 — PDF24-Style 60 FPS CAD Engineering PDF Reader
 *  - Exact PDF /Rotate (0/90/180/270) baked cleanly into upright sheet coordinates
 *  - Hybrid 120 FPS Full-Sheet Backing Cache + 60 FPS Spatial-Grid Live Vectors (handles 200k+ lines smoothly!)
 *  - Bundled Offline pdf.js HD Raster mode + Progressive HD Zoom Patches
 *  - PDF24-Style Left Rail & Collapsible Sidebar (Thumbnails, Layers, Info, Settings + Placeholders)
 *  - ResizeObserver pixel-exact canvas sync (zero cut-off on maximize or sidebar toggle!)
 */
(function (root) {
  'use strict';

  // Text that comes from a PDF (layer names, search hits, file names) or from the network must never
  // be read as HTML: a crafted PDF could otherwise run script inside the app.
  const escHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeCssColor = (c) => (/^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(String(c || '')) ? c : '#888888');

  const VectorEngine = root.FP && root.FP.VectorEngine;
  const RasterEngine = root.FP && root.FP.RasterEngine;

  const MIN_ZOOM = 0.03;
  const MAX_ZOOM = 120.0;

  const state = {
    tabs: [],
    activeTabId: null,
    paperTheme: 'white', // 'white' (PDF24 crisp white paper) | 'cad-dark' (AutoCAD dark sheet)
    lang: 'hi',
    sidebarOpen: (typeof window !== 'undefined' ? window.innerWidth >= 820 : true),
    activePanel: 'thumbs', // 'thumbs' | 'layers' | 'bookmarks' | 'attach' | 'info' | 'annotate' | 'sign' | 'settings'
    showMinimap: (typeof window !== 'undefined' ? window.innerWidth >= 680 : true),
    measureActive: false,
    textTool: false,
    pageLocked: false,
    rafId: 0,
    hdTimer: 0,
    animId: 0
  };

  const $ = (id) => document.getElementById(id);
  const canvas = $('mainCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const mmCanvas = $('minimapCanvas');
  const mmCtx = mmCanvas.getContext('2d', { alpha: false });
  const stageWrap = $('stageWrap');

  let viewW = 900, viewH = 600, dpr = 1;
  let dragging = false, dragStart = null, dragViewStart = null;
  let clickStart = null;   // mouse-down point of a possible plain click (links)
  let mmDragging = false;
  let sbDragging = false, sbDragPageIdx = 0, sbDragTimer = 0;
  let thumbScrollTimer = 0, suppressThumbScrollUntil = 0;
  let thumbListMeta = { tabId: null, pageCount: 0, cards: [] };
  let mouseWorld = null;
  let toastTimer = 0;

  const isAndroidMode = Boolean(
    (typeof document !== 'undefined' && document.documentElement && document.documentElement.classList.contains('is-android')) ||
    (typeof window !== 'undefined' && window.FastPlanAndroid) ||
    (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '')) ||
    (typeof location !== 'undefined' && /[?&]android=1\b/.test(location.search))
  );
  if (isAndroidMode && typeof document !== 'undefined') {
    if (document.documentElement) document.documentElement.classList.add('is-android');
    if (document.body) document.body.classList.add('is-android');
  }

  let mImmersive = false;
  let mSearchOpen = false;
  let mSingleTapTimer = 0;

  function formatBytesShort(sz) {
    if (!sz || sz <= 0) return 'PDF';
    if (sz >= 1048576) return `${(sz / 1048576).toFixed(1)} MB`;
    if (sz >= 1024) return `${Math.round(sz / 1024)} KB`;
    return `${sz} B`;
  }

  function renderAndroidRecents() {
    if (!isAndroidMode) return;
    const wrap = $('mRecentList');
    if (!wrap) return;
    let items = [];
    try {
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.getRecentPdfs === 'function') {
        items = JSON.parse(root.FastPlanAndroid.getRecentPdfs() || '[]');
      } else if (root.__demoRecents) {
        items = root.__demoRecents;
      }
    } catch (_) {}
    if (!Array.isArray(items) || !items.length) {
      wrap.innerHTML = `
        <div class="m-empty-home">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
            <line x1="8" y1="13" x2="16" y2="13"/>
            <line x1="8" y1="17" x2="13" y2="17"/>
          </svg>
          <b>अभी कोई हाल की PDF नहीं है</b>
          <span>नीचे <b>+</b> बटन दबाकर अपने फ़ोन से कोई भी PDF खोलें</span>
        </div>`;
      return;
    }
    wrap.innerHTML = '';
    items.forEach((it) => {
      const card = document.createElement('div');
      card.className = 'm-recent-item';
      const dtStr = it.ts ? new Date(it.ts).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short' }) : '';
      card.innerHTML = `
        <div class="m-recent-ic">PDF</div>
        <div class="m-recent-info">
          <div class="m-recent-name"></div>
          <div class="m-recent-meta">${formatBytesShort(it.size)}${dtStr ? ' • ' + dtStr : ''}</div>
        </div>
        <span class="m-recent-chev">›</span>`;
      card.querySelector('.m-recent-name').textContent = it.name || 'Document.pdf';
      card.addEventListener('click', () => {
        if (root.FastPlanAndroid && typeof root.FastPlanAndroid.openRecentPdf === 'function') {
          root.FastPlanAndroid.openRecentPdf(it.uri || '');
        }
      });
      wrap.appendChild(card);
    });
  }

  function syncAndroidChrome() {
    if (!isAndroidMode) return;
    const tab = activeTab();
    const home = $('mHome');
    const bar = $('mReaderBar');
    const pill = $('mPagePill');
    if (!tab) {
      if (home) home.classList.remove('hidden');
      if (bar) bar.classList.add('hidden');
      if (pill) pill.classList.add('hidden');
      renderAndroidRecents();
      return;
    }
    if (home) home.classList.add('hidden');
    if (bar) {
      bar.classList.remove('hidden');
      bar.classList.toggle('immersive-hide', mImmersive && !mSearchOpen);
    }
    const titleEl = $('mDocTitle');
    if (titleEl) titleEl.textContent = tab.name || 'Document.pdf';
    if (pill) {
      pill.classList.toggle('hidden', (tab.pageCount || 1) <= 1);
      pill.classList.toggle('immersive-hide', mImmersive && !mSearchOpen);
      pill.textContent = `${(tab.pageIndex || 0) + 1} / ${tab.pageCount || 1}`;
    }
  }

  function setAndroidSearchOpen(on) {
    mSearchOpen = Boolean(on);
    const nRow = $('mNormalRow'), sRow = $('mSearchRow');
    if (nRow) nRow.classList.toggle('hidden', mSearchOpen);
    if (sRow) sRow.classList.toggle('hidden', !mSearchOpen);
    if (mSearchOpen) {
      mImmersive = false;
      syncAndroidChrome();
      setTimeout(() => { const inp = $('mSearchInput'); if (inp) { inp.focus(); inp.select(); } }, 40);
    } else {
      const inp = $('mSearchInput');
      if (inp) inp.value = '';
      if ($('mSearchCount')) $('mSearchCount').textContent = '';
      runSearch('');
    }
  }

  function activeTab() {
    return state.tabs.find((t) => t.id === state.activeTabId) || null;
  }

  function showToast(msg, ms = 3000) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function setBusy(on, text) {
    const el = $('busyPill');
    if (!el) return;
    if (text) $('busyText').textContent = text;
    el.classList.toggle('hidden', !on);
  }

  function getTauriInvoke() {
    return (root.__TAURI__ && root.__TAURI__.core && root.__TAURI__.core.invoke) || null;
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // --- Coordinate & Rotation Helpers (user extra rotation on top of already-upright page!) ---
  function pageDims(tab) {
    const p = tab && (tab.mode === 'vector' ? tab.vecPage : tab.rasPage);
    if (!p) return { w: 842, h: 595, rawW: 842, rawH: 595 };
    const rot = (((tab.userRot || 0) % 360) + 360) % 360;
    return (rot === 90 || rot === 270)
      ? { w: p.pageH, h: p.pageW, rawW: p.pageW, rawH: p.pageH }
      : { w: p.pageW, h: p.pageH, rawW: p.pageW, rawH: p.pageH };
  }

  function rawToRot(rx, ry, tab) {
    const d = pageDims(tab);
    const rot = (((tab.userRot || 0) % 360) + 360) % 360;
    if (rot === 90) return { x: d.rawH - ry, y: rx };
    if (rot === 180) return { x: d.rawW - rx, y: d.rawH - ry };
    if (rot === 270) return { x: ry, y: d.rawW - rx };
    return { x: rx, y: ry };
  }

  function rotToRaw(rx, ry, tab) {
    const d = pageDims(tab);
    const rot = (((tab.userRot || 0) % 360) + 360) % 360;
    if (rot === 90) return { x: ry, y: d.rawH - rx };
    if (rot === 180) return { x: d.rawW - rx, y: d.rawH - ry };
    if (rot === 270) return { x: d.rawW - ry, y: rx };
    return { x: rx, y: ry };
  }

  function applyRotCanvas(c, tab, scale) {
    const d = pageDims(tab);
    const rot = (((tab.userRot || 0) % 360) + 360) % 360;
    c.scale(scale, scale);
    if (rot === 90) { c.translate(d.rawH, 0); c.rotate(Math.PI / 2); }
    else if (rot === 180) { c.translate(d.rawW, d.rawH); c.rotate(Math.PI); }
    else if (rot === 270) { c.translate(0, d.rawW); c.rotate(-Math.PI / 2); }
  }

  function worldToScreen(wx, wy, tab) {
    const v = tab.view;
    return { x: wx * v.zoom + v.x, y: wy * v.zoom + v.y };
  }

  function screenToWorld(sx, sy, tab) {
    const v = tab.view;
    const z = Math.max(MIN_ZOOM, v.zoom || 1);
    return { x: (sx - v.x) / z, y: (sy - v.y) / z };
  }

  function effStageW(tab) {
    return (tab && tab.pageCount > 1) ? Math.max(100, viewW - 15) : viewW;
  }

  function fitPage(tab) {
    if (!tab) return;
    const d = pageDims(tab);
    const ew = effStageW(tab);
    const pad = 22;
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min((ew - pad * 2) / Math.max(10, d.w), (viewH - pad * 2) / Math.max(10, d.h))));
    tab.view.zoom = z;
    tab.view.x = (ew - d.w * z) * 0.5;
    tab.view.y = (viewH - d.h * z) * 0.5;
    updateZoomReadout();
    scheduleRender();
    scheduleHdPatch();
  }

  function centerLockPage(tab, preserveZoom) {
    if (!tab) return;
    if (!preserveZoom || !Number.isFinite(tab.view.zoom) || tab.view.zoom <= 0) {
      fitPage(tab);
      return;
    }
    const d = pageDims(tab);
    const ew = effStageW(tab);
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, tab.view.zoom));
    tab.view.zoom = z;
    tab.view.x = (ew - d.w * z) * 0.5;
    tab.view.y = (d.h * z <= viewH - 24) ? (viewH - d.h * z) * 0.5 : 14;
    updateZoomReadout();
    scheduleRender();
    scheduleHdPatch();
  }

  function fitWidth(tab) {
    if (!tab) return;
    const d = pageDims(tab);
    const ew = effStageW(tab);
    const pad = 24;
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, (ew - pad * 2) / Math.max(10, d.w)));
    tab.view.zoom = z;
    tab.view.x = (ew - d.w * z) * 0.5;
    tab.view.y = 16;
    updateZoomReadout();
    scheduleRender();
    scheduleHdPatch();
  }

  function zoomAt(sx, sy, factor) {
    const tab = activeTab();
    if (!tab) return;
    const oldZ = tab.view.zoom || 1;
    const newZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, oldZ * factor));
    if (Math.abs(newZ - oldZ) < 1e-9) return;
    if (state.pageLocked) {
      const d = pageDims(tab);
      const ew = effStageW(tab);
      const wy = (sy - tab.view.y) / oldZ;
      tab.view.zoom = newZ;
      tab.view.x = (ew - d.w * newZ) * 0.5;
      tab.view.y = (d.h * newZ <= viewH - 24) ? (viewH - d.h * newZ) * 0.5 : (sy - wy * newZ);
    } else {
      const wx = (sx - tab.view.x) / oldZ;
      const wy = (sy - tab.view.y) / oldZ;
      tab.view.zoom = newZ;
      tab.view.x = sx - wx * newZ;
      tab.view.y = sy - wy * newZ;
    }
    updateZoomReadout();
    clampEnds(tab);
    maybeSwitchPage(tab);
    scheduleRender();
    scheduleHdPatch();
  }

  function zoomToRawPoint(rx, ry, targetFontPx, tab) {
    const t = tab || activeTab();
    if (!t) return;
    const pt = rawToRot(rx, ry, t);
    const d = pageDims(t);
    const fitZ = Math.min(viewW / Math.max(10, d.w), viewH / Math.max(10, d.h));
    const idealZ = targetFontPx ? Math.max(fitZ * 3.5, Math.min(40, 22 / Math.max(1.5, targetFontPx))) : Math.max(fitZ * 6, 4.0);
    t.view.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, idealZ));
    t.view.x = viewW * 0.5 - pt.x * t.view.zoom;
    t.view.y = viewH * 0.5 - pt.y * t.view.zoom;
    updateZoomReadout();
    scheduleRender();
    scheduleHdPatch();
  }

  function isNearBlack(hex) {
    const s = String(hex || '').replace('#', '');
    if (s.length !== 6) return false;
    return (parseInt(s.slice(0, 2), 16) + parseInt(s.slice(2, 4), 16) + parseInt(s.slice(4, 6), 16)) < 110;
  }

  function isNearWhite(hex) {
    const s = String(hex || '').replace('#', '');
    if (s.length !== 6) return false;
    return parseInt(s.slice(0, 2), 16) > 230 && parseInt(s.slice(2, 4), 16) > 230 && parseInt(s.slice(4, 6), 16) > 230;
  }

  function mapFillForCadDark(hex) {
    const s = String(hex || '').replace('#', '');
    if (s.length !== 6) return hex || '#e2e8f0';
    const r = parseInt(s.slice(0, 2), 16);
    const g = parseInt(s.slice(2, 4), 16);
    const b = parseInt(s.slice(4, 6), 16);
    if (r > 235 && g > 235 && b > 235) return '#161b22';
    if (r + g + b < 110) return '#e2e8f0';
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    // Light gray / pastel shaded table headers (e.g. #d9d9d9, #dce6f1, #fff2cc) -> deep dark slate preserving subtle tint so white text stays razor-sharp!
    if (lum > 165 && sat < 75) {
      const base = 24 + Math.round((255 - lum) * 0.72);
      const clamp = (v) => Math.max(22, Math.min(96, Math.round(v)));
      const nr = clamp(base + (r - lum) * 0.55);
      const ng = clamp(base + (g - lum) * 0.55);
      const nb = clamp(base + (b - lum) * 0.55);
      return '#' + ((1 << 24) | (nr << 16) | (ng << 8) | nb).toString(16).slice(1);
    }
    return hex;
  }

  const RASTER_DARK_FILTER = 'invert(0.91) hue-rotate(180deg) contrast(1.06)';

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

  function drawVectorText(c, tx, col) {
    const fSize = tx.fontSize || 1;
    // Avoid Chromium/Skia sub-1px font hinting distortion by rendering at >= 12px and inverse-scaling!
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

  // --- Full-Sheet Offscreen Vector Backing Cache (~2200px) -> 120 FPS Zoomed-Out Panning even on 200k+ lines! ---
  function rebuildVectorSheetCache(tab) {
    if (!tab || !tab.vecPage) return;
    const r = buildSheetCanvas(tab.vecPage, tab.hiddenLayers);
    tab._vecCache = r.cv;
    tab._vecCacheScale = r.sc;
    tab._vecCacheTheme = state.paperTheme;
  }

  // Renders a whole vector page into an offscreen canvas (used for the active page and the pages above/below it)
  function buildSheetCanvas(vp, hiddenSet) {
    const isCadDark = state.paperTheme === 'cad-dark';
    const maxDim = Math.max(vp.pageW, vp.pageH);
    const sc = Math.min(2.0, Math.max(0.45, 2200 / Math.max(100, maxDim)));
    const cw = Math.max(10, Math.round(vp.pageW * sc));
    const ch = Math.max(10, Math.round(vp.pageH * sc));
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const c = cv.getContext('2d', { alpha: false });
    c.fillStyle = isCadDark ? '#161b22' : '#ffffff';
    c.fillRect(0, 0, cw, ch);

    const hidden = hiddenSet || new Set();
    c.save();
    c.scale(sc, sc);
    c.lineCap = 'round';
    c.lineJoin = 'round';

    // 1. Solid Fills (batched by color + fillRule + seam)
    if (vp.fills && vp.fills.length) {
      const fBatches = new Map();
      for (let i = 0; i < vp.fills.length; i++) {
        const fl = vp.fills[i];
        if (!fl || hidden.has(fl.layer)) continue;
        let col = fl.rgbHex || '#000000';
        if (isCadDark) col = mapFillForCadDark(col);
        const bk = `${col}|${fl.rule}|${fl.seam ? 1 : 0}`;
        let b = fBatches.get(bk);
        if (!b) { b = { col, rule: fl.rule, seam: fl.seam, list: [] }; fBatches.set(bk, b); }
        b.list.push(fl.polys);
      }
      fBatches.forEach((b) => {
        c.fillStyle = b.col;
        if (b.seam) {
          c.strokeStyle = b.col;
          c.lineWidth = 0.65 / sc;
        }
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

    // 2. Strokes (exact PDF hairlines w=0 vs physical lineWidth)
    const batches = new Map();
    for (let i = 0; i < vp.lines.length; i++) {
      const ln = vp.lines[i];
      if (hidden.has(ln.layer)) continue;
      let col = ln.rgbHex || '#000000';
      if (isCadDark && isNearBlack(col)) col = '#e2e8f0';
      else if (!isCadDark && isNearWhite(col)) col = '#334155';
      const lwPx = ln.lw === 0 ? 0.85 : Math.max(0.65, Math.min(20, ln.lw * sc));
      const bk = `${col}|${lwPx.toFixed(1)}`;
      let b = batches.get(bk);
      if (!b) { b = { col, lw: lwPx / sc, list: [] }; batches.set(bk, b); }
      b.list.push(ln.pts);
    }
    batches.forEach((b) => {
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

    // 3. Draw legible heading/title/zone texts onto backing cache too!
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    for (let i = 0; i < vp.texts.length; i++) {
      const tx = vp.texts[i];
      if (!tx || tx.hidden || hidden.has(tx.layer)) continue;
      if (tx.fontSize * sc < 3.6) continue;
      let col = tx.rgbHex || '#000000';
      if (isCadDark && isNearBlack(col)) col = '#f1f5f9';
      else if (!isCadDark && isNearWhite(col)) col = '#1e293b';
      drawVectorText(c, tx, col);
    }
    c.restore();
    return { cv, sc };
  }

  function rebuildMinimapCache(tab) {
    if (!tab) return;
    const mw = 212, mh = 142;
    const cv = document.createElement('canvas');
    cv.width = mw; cv.height = mh;
    const c = cv.getContext('2d', { alpha: false });
    c.fillStyle = '#1b1c1f';
    c.fillRect(0, 0, mw, mh);

    const d = pageDims(tab);
    const pad = 6;
    const sc = Math.min((mw - pad * 2) / Math.max(10, d.w), (mh - pad * 2) / Math.max(10, d.h));
    const ox = (mw - d.w * sc) * 0.5;
    const oy = (mh - d.h * sc) * 0.5;
    tab._mmTransform = { sc, ox, oy, w: d.w, h: d.h };

    const srcCanvas = (tab.mode === 'raster' && tab.rasPage && tab.rasPage.canvas)
      ? tab.rasPage.canvas
      : (tab._vecCache || null);
    if (srcCanvas) {
      c.save();
      c.translate(ox, oy);
      applyRotCanvas(c, tab, sc);
      if (tab.mode === 'raster' && state.paperTheme === 'cad-dark') c.filter = RASTER_DARK_FILTER;
      c.drawImage(srcCanvas, 0, 0, d.rawW, d.rawH);
      c.restore();
    } else {
      c.fillStyle = state.paperTheme === 'cad-dark' ? '#161b22' : '#ffffff';
      c.fillRect(ox, oy, d.w * sc, d.h * sc);
    }
    tab._mmCache = cv;
    tab._mmTheme = state.paperTheme;
    tab._mmMode = tab.mode;
    tab._mmRot = tab.userRot || 0;
  }

  // --- Continuous multi-page scrolling ---
  // The active page keeps every live feature (sharp vectors, layers, measure, minimap, search, HD patches).
  // Pages above / below are drawn from bitmaps; when one reaches the screen centre it becomes the active page
  // (view shifted by its offset, so nothing jumps). Mouse wheel scrolls multi-page PDFs; Ctrl + wheel zooms.
  const NB_KEEP = 3;           // keep neighbour pages within ±3 of the active page
  const NB_MAX_SIDE = 8;       // never lay out more than 8 pages above / below
  let nbTimer = 0, nbPumping = false;

  function rotNorm(tab) { return (((tab.userRot || 0) % 360) + 360) % 360; }
  function dimsOf(rawW, rawH, tab) {
    const r = rotNorm(tab);
    return (r === 90 || r === 270) ? { w: rawH, h: rawW } : { w: rawW, h: rawH };
  }
  function applyRotDims(c, rawW, rawH, rot, scale) {
    c.scale(scale, scale);
    if (rot === 90) { c.translate(rawH, 0); c.rotate(Math.PI / 2); }
    else if (rot === 180) { c.translate(rawW, rawH); c.rotate(Math.PI); }
    else if (rot === 270) { c.translate(0, rawW); c.rotate(-Math.PI / 2); }
  }
  function hasActivePage(tab) { return Boolean(tab && (tab.vecPage || tab.rasPage)); }
  function isMultiPage(tab) { return Boolean(tab && (tab.pageCount || 1) > 1); }
  function nbGap(tab) { const d = pageDims(tab); return Math.max(8, Math.max(d.w, d.h) * 0.02); }
  function nbDims(tab, idx) {
    const e = tab.nb && tab.nb.get(idx);
    if (e) return dimsOf(e.pageW, e.pageH, tab);
    const d = pageDims(tab);
    return { w: d.w, h: d.h };
  }

  // Pages next to the active one that touch the screen (world coords relative to the active page).
  // withNext adds the first off-screen page on each side (to preload it).
  function neighborLayout(tab, withNext) {
    const out = [];
    if (!isMultiPage(tab) || !hasActivePage(tab)) return out;
    const v = tab.view, d = pageDims(tab), gap = nbGap(tab);
    const topW = (0 - v.y) / v.zoom, botW = (viewH - v.y) / v.zoom;
    let y = 0;
    for (let i = tab.pageIndex - 1, n = 0; i >= 0 && n < NB_MAX_SIDE; i--, n++) {
      const dd = nbDims(tab, i);
      y -= gap + dd.h;
      const vis = y + dd.h >= topW;
      if (vis || withNext) out.push({ idx: i, x: (d.w - dd.w) * 0.5, y, w: dd.w, h: dd.h, visible: vis });
      if (!vis) break;
    }
    y = d.h;
    for (let i = tab.pageIndex + 1, n = 0; i < tab.pageCount && n < NB_MAX_SIDE; i++, n++) {
      const dd = nbDims(tab, i);
      y += gap;
      const vis = y <= botW;
      if (vis || withNext) out.push({ idx: i, x: (d.w - dd.w) * 0.5, y, w: dd.w, h: dd.h, visible: vis });
      if (!vis) break;
      y += dd.h;
    }
    return out;
  }

  function drawNeighborPage(tab, L, isCadDark) {
    const v = tab.view;
    const sx = v.x + L.x * v.zoom, sy = v.y + L.y * v.zoom, sw = L.w * v.zoom, sh = L.h * v.zoom;
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.fillRect(sx + 3, sy + 4, sw, sh);
    ctx.fillStyle = isCadDark ? '#161b22' : '#ffffff';
    ctx.fillRect(sx, sy, sw, sh);
    const e = tab.nb && tab.nb.get(L.idx);
    let src = null, isRas = false;
    if (e) {
      if (tab.mode === 'raster' && e.rasPage && e.rasPage.canvas) { src = e.rasPage.canvas; isRas = true; }
      else if (e.vecPage) {
        if (!e.cache || e.theme !== state.paperTheme) {
          const r = buildSheetCanvas(e.vecPage, e.hidden);
          e.cache = r.cv; e.cacheScale = r.sc; e.theme = state.paperTheme;
        }
        src = e.cache;
      } else if (e.rasPage && e.rasPage.canvas) { src = e.rasPage.canvas; isRas = true; }
    }
    if (src) {
      ctx.save();
      ctx.translate(sx, sy);
      applyRotDims(ctx, e.pageW, e.pageH, rotNorm(tab), v.zoom);
      ctx.imageSmoothingEnabled = true;
      if (isRas && isCadDark) ctx.filter = RASTER_DARK_FILTER;
      ctx.drawImage(src, 0, 0, e.pageW, e.pageH);
      ctx.restore();
    } else {
      const fs = Math.max(11, Math.min(24, sw * 0.04));
      ctx.save();
      ctx.fillStyle = isCadDark ? '#64748b' : '#94a3b8';
      ctx.font = `600 ${fs.toFixed(0)}px Segoe UI, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const cy = Math.max(sy + fs, Math.min(sy + sh - fs, viewH * 0.5));
      ctx.fillText(`${state.lang === 'hi' ? 'पेज' : 'Page'} ${L.idx + 1}`, sx + sw * 0.5, cy);
      ctx.restore();
    }
  }

  function freeNeighbor(e) {
    if (e && e.rasPage && e.rasPage !== (activeTab() || {}).rasPage) {
      try { if (e.rasPage._activeRenderTask) e.rasPage._activeRenderTask.cancel(); } catch (_) {}
      try { e.rasPage.page.cleanup(); } catch (_) {}
    }
  }

  function clearNeighbors(tab) {
    if (!tab) return;
    if (tab.nb) tab.nb.forEach(freeNeighbor);
    tab.nb = new Map();
    tab.nbFailed = new Set();
    tab.nbGen = (tab.nbGen || 0) + 1;
  }

  async function loadNeighbor(tab, idx) {
    if (!tab.nb) clearNeighbors(tab);
    if (!tab.nbLoading) tab.nbLoading = new Set();
    tab.nbLoading.add(idx);
    const gen = tab.nbGen, mode = tab.mode, perPage = autoPerPage(tab);
    const e = { idx, pageW: 0, pageH: 0, vecPage: null, rasPage: null, cache: null, cacheScale: 0, theme: null, hidden: null };
    try {
      let vp = null;
      const hasGiantDoc = Boolean(tab.vecDoc && RasterEngine && RasterEngine.docHasGiantImage && RasterEngine.docHasGiantImage(tab.vecDoc));
      if ((mode === 'vector' || perPage || hasGiantDoc) && tab.vecDoc && VectorEngine) {
        vp = await VectorEngine.buildVectorPage(tab.vecDoc, idx);
        if (vp && vp.ok && (!perPage || isVectorPage(vp)) && (mode === 'vector' || perPage)) {
          e.vecPage = vp; e.pageW = vp.pageW; e.pageH = vp.pageH;
          e.hidden = new Set();
          (vp.layers || []).forEach((ly) => { if (!ly.visible) e.hidden.add(ly.name); });
        }
      }
      if (!e.vecPage && (mode === 'raster' || perPage) && RasterEngine) {
        if (tab.vecDoc && vp && RasterEngine.canHandleGiantPage && RasterEngine.canHandleGiantPage(tab.vecDoc, vp)) {
          const rp = await RasterEngine.renderGiantBasePage(tab.vecDoc, vp);
          if (rp) { e.rasPage = rp; e.pageW = rp.pageW; e.pageH = rp.pageH; }
        } else {
          if (!tab.rasDoc) await ensureRasDoc(tab);
          if (tab.rasDoc && idx < (tab.rasDoc.numPages || 0)) {
            const rp = await RasterEngine.renderBasePage(tab.rasDoc, idx);
            if (rp) { e.rasPage = rp; e.pageW = rp.pageW; e.pageH = rp.pageH; }
          }
        }
      }
    } catch (_) {}
    tab.nbLoading.delete(idx);
    if (tab.nbGen !== gen || (!perPage && tab.mode !== mode) || perPage !== autoPerPage(tab) || !state.tabs.includes(tab)) { freeNeighbor(e); return; }
    if (e.vecPage || e.rasPage) tab.nb.set(idx, e);
    else tab.nbFailed.add(idx);
  }

  function evictNeighbors(tab) {
    if (!tab || !tab.nb) return;
    const lay = neighborLayout(tab, false).map((L) => L.idx);
    tab.nb.forEach((e, idx) => {
      if (Math.abs(idx - tab.pageIndex) > NB_KEEP && !lay.includes(idx)) { freeNeighbor(e); tab.nb.delete(idx); }
    });
  }

  function scheduleNeighborLoads() {
    if (nbTimer) return;
    nbTimer = setTimeout(() => { nbTimer = 0; pumpNeighbors(); }, 80);
  }

  async function pumpNeighbors() {
    const tab = activeTab();
    if (nbPumping || !isMultiPage(tab) || !hasActivePage(tab)) return;
    nbPumping = true;
    try {
      for (let guard = 0; guard < 16; guard++) {
        if (activeTab() !== tab || dragging) break;
        if (!tab.nb) clearNeighbors(tab);
        const want = neighborLayout(tab, true).map((L) => L.idx);
        if (tab.pageIndex > 0) want.push(tab.pageIndex - 1);
        if (tab.pageIndex < tab.pageCount - 1) want.push(tab.pageIndex + 1);
        want.sort((a, b) => Math.abs(a - tab.pageIndex) - Math.abs(b - tab.pageIndex));
        const next = want.find((i) => i !== tab.pageIndex && !tab.nb.has(i) &&
          !(tab.nbLoading && tab.nbLoading.has(i)) && !tab.nbFailed.has(i));
        if (next === undefined) break;
        await loadNeighbor(tab, next);
        if (activeTab() === tab) { maybeSwitchPage(tab); scheduleRender(); }
        await new Promise((r) => setTimeout(r, 0));
      }
      if (activeTab() === tab) evictNeighbors(tab);
    } finally {
      nbPumping = false;
    }
  }

  // A vector document picks the engine page by page (scanned pages in a CAD set are raster),
  // until the user chooses a mode with the toolbar buttons
  function autoPerPage(tab) { return Boolean(tab && !tab.userMode && tab.docMode === 'vector'); }
  function isVectorPage(vp) { return Boolean(vp && vp.ok && vp.isRichVector && vp.imageCount === 0); }

  // Make a loaded neighbour the active page without moving anything on screen
  function activatePage(tab, L) {
    const e = tab.nb && tab.nb.get(L.idx);
    if (!e) return false;
    const curRef = tab.vecPage || tab.rasPage;
    if (curRef) {
      tab.nb.set(tab.pageIndex, {
        idx: tab.pageIndex, pageW: curRef.pageW, pageH: curRef.pageH,
        vecPage: tab.vecPage, rasPage: tab.rasPage,
        cache: tab._vecCache, cacheScale: tab._vecCacheScale, theme: tab._vecCacheTheme,
        hidden: tab.hiddenLayers
      });
    }
    tab.nb.delete(L.idx);
    tab.vecPage = e.vecPage;
    tab.rasPage = e.rasPage;
    if (autoPerPage(tab)) tab.mode = e.vecPage ? 'vector' : 'raster';
    tab.hiddenLayers = e.hidden || new Set();
    const cacheOk = Boolean(e.cache && e.theme === state.paperTheme);
    tab._vecCache = cacheOk ? e.cache : null;
    tab._vecCacheScale = cacheOk ? e.cacheScale : 0;
    tab._vecCacheTheme = cacheOk ? e.theme : null;
    const v = tab.view;
    const dx = L.x * v.zoom, dy = L.y * v.zoom;
    v.x += dx; v.y += dy;
    if (dragging && dragViewStart) { dragViewStart.x += dx; dragViewStart.y += dy; }
    tab.pageIndex = L.idx;
    tab.searchMatches = [];
    tab.searchIdx = 0;
    tab.measurePts = [];
    tab._mmCache = null;
    $('pageInput').value = L.idx + 1;
    updateStageScrollbar(tab);
    cacheCurrentThumb(tab);
    if (state.activePanel === 'thumbs' && state.sidebarOpen && thumbListMeta.tabId === tab.id && thumbListMeta.pageCount === tab.pageCount) {
      syncActiveThumbCard(tab, true);
    } else if (state.sidebarOpen) {
      renderSidebar(false);
    }
    updateToolbarState();
    ensurePulseLoop();
    return true;
  }

  // If another page is now under the screen centre, make it active (loads it first if needed)
  function maybeSwitchPage(tab) {
    if (!isMultiPage(tab) || !hasActivePage(tab)) return false;
    const v = tab.view, d = pageDims(tab), gap = nbGap(tab);
    const cy = (viewH * 0.5 - v.y) / v.zoom;
    if (cy >= -gap * 0.5 && cy <= d.h + gap * 0.5) return false;
    const lay = neighborLayout(tab, true);
    if (!lay.length) return false;
    let target = lay.find((L) => cy >= L.y - gap * 0.5 && cy <= L.y + L.h + gap * 0.5);
    if (!target) {
      target = lay.reduce((best, L) => {
        const dist = Math.abs(cy - (L.y + L.h * 0.5));
        return (!best || dist < best.dist) ? { L, dist } : best;
      }, null).L;
    }
    if (tab.nb && tab.nb.has(target.idx)) {
      const ok = activatePage(tab, target);
      if (ok) clampEnds(tab);
      return ok;
    }
    if (tab.nbFailed && tab.nbFailed.has(target.idx) && !dragging) {
      // Page could not be prepared in the background: load it the normal way
      loadTabPage(tab, target.idx, false, { preserveZoom: true, quietBusy: true });
      return true;
    }
    scheduleNeighborLoads();
    return false;
  }

  // Stop at the first / last page instead of scrolling into empty space
  function clampEnds(tab) {
    if (!isMultiPage(tab) || !hasActivePage(tab)) return;
    const v = tab.view, d = pageDims(tab), h = d.h * v.zoom;
    if (tab.pageIndex === 0) {
      const lim = Math.max(20, (viewH - h) * 0.5);
      if (v.y > lim) v.y = lim;
    }
    if (tab.pageIndex === tab.pageCount - 1) {
      const lim = Math.min(viewH - 20, (viewH + h) * 0.5);
      if (v.y + h < lim) v.y = lim - h;
    }
  }

  function afterScroll(tab, withHd) {
    clampEnds(tab);
    maybeSwitchPage(tab);
    scheduleRender();
    scheduleNeighborLoads();
    if (withHd) scheduleHdPatch();
  }

  // --- Main 60-120 FPS Renderer ---
  // --- Text selection (letter by letter) and web links on the active page ---
  const selMeasureCtx = document.createElement('canvas').getContext('2d');
  const selGraphemer = (root.Intl && Intl.Segmenter) ? new Intl.Segmenter('hi', { granularity: 'grapheme' }) : null;
  let tsel = null;            // { tabId, pageIndex, a, b } letter indices, a <= b
  let tselDrag = null;        // { anchor } while the mouse button is held in the text tool
  let linkPending = '';

  function pageTextPool(tab) {
    if (!tab) return [];
    if (tab.mode === 'vector' && tab.vecPage && tab.vecPage.texts) return tab.vecPage.texts;
    return (tab.rasPage && tab.rasPage.texts) || (tab.vecPage && tab.vecPage.texts) || [];
  }

  function itemLetters(t) {
    if (t._letters) return t._letters;
    const str = String(t.text || '');
    const idx = [0];
    if (selGraphemer) { for (const g of selGraphemer.segment(str)) if (g.index > 0) idx.push(g.index); }
    else for (let i = 1; i < str.length; i++) idx.push(i);
    idx.push(str.length);
    const fSize = t.fontSize || 1;
    const off = new Array(idx.length).fill(0);
    if (t.fontFamily !== undefined) {
      const up = fSize < 12 ? (12 / Math.max(0.15, fSize)) : 1;
      const fam = VECTOR_FONT_STACKS[t.fontFamily] || VECTOR_FONT_STACKS.sans;
      selMeasureCtx.font = `${t.fontItalic ? 'italic ' : ''}${t.fontWeight || '400'} ${(fSize * up).toFixed(2)}px ${fam}`;
      const sxr = (t.scaleXRatio && Math.abs(t.scaleXRatio - 1) > 0.03) ? t.scaleXRatio : 1;
      for (let k = 1; k < idx.length; k++) off[k] = selMeasureCtx.measureText(str.slice(0, idx[k])).width * sxr / up;
    } else {
      selMeasureCtx.font = `${(fSize * 4).toFixed(1)}px sans-serif`;
      for (let k = 1; k < idx.length; k++) off[k] = selMeasureCtx.measureText(str.slice(0, idx[k])).width / 4;
      const total = off[off.length - 1] || 1, w = t.w > 0 ? t.w : total;
      for (let k = 1; k < off.length; k++) off[k] *= w / total;
    }
    t._letters = { idx, off };
    return t._letters;
  }

  /** Reading-order letters: lines (same baseline + angle), items left to right, letters. */
  function pageLetters(tab) {
    const pool = pageTextPool(tab);
    if (tab._tl && tab._tl.pool === pool) return tab._tl;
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
          units.push({ li, u0: g.u + off[k], u1: g.u + off[k + 1], ch: g.t.text.slice(idx[k], idx[k + 1]), pre: k === 0 ? sep : '' });
        }
        lastEnd = g.u + off[off.length - 1];
      }
      L.first = units.findIndex((x) => x.li === li);
      L.last = units.length - 1;
    });
    tab._tl = { pool, lines, units };
    return tab._tl;
  }

  function letterAt(tl, px, py) {
    if (!tl.units.length) return -1;
    let best = null, bestD = Infinity;
    for (const L of tl.lines) {
      if (L.first < 0) continue;
      const n = -px * L.sa + py * L.ca;
      const d = n < L.n - L.fs ? (L.n - L.fs - n) : (n > L.n + L.fs * 0.3 ? n - L.n - L.fs * 0.3 : 0);
      const u = px * L.ca + py * L.sa;
      const lu0 = tl.units[L.first].u0, lu1 = tl.units[L.last].u1;
      const du = u < lu0 ? lu0 - u : (u > lu1 ? u - lu1 : 0);
      const score = d * 3 + du;
      if (score < bestD) { bestD = score; best = { L, u, score }; }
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

  function rawPointAt(tab, sx, sy) {
    const w = screenToWorld(sx, sy, tab);
    const d = pageDims(tab);
    if (w.x < -20 || w.y < -20 || w.x > d.w + 20 || w.y > d.h + 20) return null;
    return rotToRaw(w.x, w.y, tab);
  }

  function selValid(tab) {
    return Boolean(tsel && tab && tsel.tabId === tab.id && tsel.pageIndex === tab.pageIndex);
  }

  function selText() {
    const tab = activeTab();
    if (!selValid(tab)) return '';
    const tl = pageLetters(tab);
    let out = '';
    for (let k = tsel.a; k <= tsel.b && k < tl.units.length; k++) out += (k > tsel.a ? tl.units[k].pre : '') + tl.units[k].ch;
    return out.trim();
  }

  function setTextSelection(tab, a, b) {
    tsel = { tabId: tab.id, pageIndex: tab.pageIndex, a: Math.min(a, b), b: Math.max(a, b) };
    const en = state.lang === 'en';
    $('selCopy').textContent = en ? '📋 Copy' : '📋 कॉपी';
    $('selAll').textContent = en ? 'Select page' : 'पूरा पेज';
    $('selBar').classList.remove('hidden');
    scheduleRender();
  }

  function clearTextSelection() {
    if (!tsel) return;
    tsel = null;
    $('selBar').classList.add('hidden');
    scheduleRender();
  }

  function copySelection() {
    const tx = selText();
    if (!tx) return false;
    const done = () => showToast(state.lang === 'en' ? 'Text copied' : 'टेक्स्ट कॉपी हो गया', 1400);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(tx).then(done, () => fallbackCopy(tx, done));
    else fallbackCopy(tx, done);
    return true;
  }

  function fallbackCopy(tx, done) {
    const ta = document.createElement('textarea');
    ta.value = tx; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (_) {}
    ta.remove();
  }

  function selectWholePage(tab) {
    const tl = pageLetters(tab);
    if (tl.units.length) setTextSelection(tab, 0, tl.units.length - 1);
    else showToast(state.lang === 'en' ? 'No text on this page' : 'इस पेज में टेक्स्ट नहीं है', 1800);
  }

  function drawTextSelection(tab) {
    if (!selValid(tab)) { if (tsel && tab && tsel.tabId === tab.id) clearTextSelection(); return; }
    const tl = pageLetters(tab);
    if (!tl.units.length || tsel.b >= tl.units.length) { clearTextSelection(); return; }
    const v = tab.view;
    ctx.save();
    ctx.translate(v.x, v.y);
    applyRotCanvas(ctx, tab, v.zoom);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
    let k = tsel.a;
    while (k <= tsel.b) {
      const L = tl.lines[tl.units[k].li];
      let e = k;
      while (e + 1 <= tsel.b && tl.units[e + 1].li === tl.units[k].li) e++;
      const u0 = tl.units[k].u0, u1 = tl.units[e].u1;
      const P = (u, w) => ({ x: u * L.ca - (L.n + w) * L.sa, y: u * L.sa + (L.n + w) * L.ca });
      const c = [P(u0, -L.fs * 0.95), P(u1, -L.fs * 0.95), P(u1, L.fs * 0.25), P(u0, L.fs * 0.25)];
      ctx.beginPath(); ctx.moveTo(c[0].x, c[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(c[i].x, c[i].y);
      ctx.closePath(); ctx.fill();
      k = e + 1;
    }
    ctx.restore();
  }

  function linkAt(tab, sx, sy) {
    const pt = rawPointAt(tab, sx, sy);
    if (!pt) return '';
    const page = tab.mode === 'vector' ? (tab.vecPage || tab.rasPage) : (tab.rasPage || tab.vecPage);
    const links = (page && page.links) || (tab.vecPage && tab.vecPage.links) || [];
    const pad = 3 / Math.max(MIN_ZOOM, tab.view.zoom || 1);
    const l = links.find((k) => pt.x >= k.x0 - pad && pt.x <= k.x1 + pad && pt.y >= k.y0 - pad && pt.y <= k.y1 + pad);
    return l ? l.uri : '';
  }

  function openLinkDialog(uri) {
    linkPending = uri;
    const en = state.lang === 'en';
    $('linkTitle').textContent = en ? 'Open this link?' : 'यह लिंक खोलें?';
    $('linkUrl').textContent = uri;
    $('linkNote').textContent = en ? 'It opens in your web browser. Open only links you trust.' : 'यह आपके वेब ब्राउज़र में खुलेगा। सिर्फ़ भरोसेमंद लिंक खोलें।';
    $('linkOpen').textContent = en ? 'Open' : 'खोलें';
    $('linkCopy').textContent = en ? 'Copy' : 'कॉपी';
    $('linkCancel').textContent = en ? 'Cancel' : 'रद्द करें';
    $('linkDlg').classList.remove('hidden');
  }

  async function openLinkPending() {
    const uri = linkPending;
    $('linkDlg').classList.add('hidden');
    linkPending = '';
    if (!/^(https?:\/\/|mailto:)/i.test(uri)) return;
    const invoke = getTauriInvoke();
    try {
      if (invoke) await invoke('open_web_link', { url: uri });
      else root.open(uri, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast(`${state.lang === 'en' ? 'Could not open the link: ' : 'लिंक नहीं खुला: '}${err && err.message ? err.message : err}`);
    }
  }

  function renderNow() {
    const tab = activeTab();
    const isCadDark = state.paperTheme === 'cad-dark';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = isCadDark ? '#12161f' : '#2e3036';
    ctx.fillRect(0, 0, viewW, viewH);

    if (!tab) return;
    const d = pageDims(tab);
    const v = tab.view;

    // Pages above / below the active page (continuous scrolling)
    if (isMultiPage(tab) && hasActivePage(tab)) {
      const nbs = neighborLayout(tab, false);
      for (let i = 0; i < nbs.length; i++) drawNeighborPage(tab, nbs[i], isCadDark);
    }

    // Sheet drop shadow + crisp background
    const s0 = worldToScreen(0, 0, tab);
    const sw = d.w * v.zoom, sh = d.h * v.zoom;
    ctx.save();
    ctx.fillStyle = isCadDark ? '#161b22' : '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 16;
    ctx.fillRect(s0.x, s0.y, sw, sh);
    ctx.restore();

    if (tab.mode === 'raster' && tab.rasPage) {
      const rp = tab.rasPage;
      ctx.save();
      ctx.translate(v.x, v.y);
      applyRotCanvas(ctx, tab, v.zoom);
      ctx.imageSmoothingEnabled = true;
      if (isCadDark) ctx.filter = RASTER_DARK_FILTER;
      if (rp.canvas) ctx.drawImage(rp.canvas, 0, 0, rp.pageW, rp.pageH);
      if (rp.hdPatch && rp.hdPatch.canvas) {
        const hp = rp.hdPatch;
        ctx.drawImage(hp.canvas, hp.minX, hp.minY, hp.maxX - hp.minX, hp.maxY - hp.minY);
      }
      ctx.restore();
    } else if (tab.vecPage) {
      const vp = tab.vecPage;
      if (!tab._vecCache || tab._vecCacheTheme !== state.paperTheme) {
        rebuildVectorSheetCache(tab);
      }
      const c0 = screenToWorld(0, 0, tab);
      const c1 = screenToWorld(viewW, viewH, tab);
      const rawCs = [rotToRaw(c0.x, c0.y, tab), rotToRaw(c1.x, c0.y, tab), rotToRaw(c1.x, c1.y, tab), rotToRaw(c0.x, c1.y, tab)];
      const visMinX = Math.min(rawCs[0].x, rawCs[1].x, rawCs[2].x, rawCs[3].x);
      const visMaxX = Math.max(rawCs[0].x, rawCs[1].x, rawCs[2].x, rawCs[3].x);
      const visMinY = Math.min(rawCs[0].y, rawCs[1].y, rawCs[2].y, rawCs[3].y);
      const visMaxY = Math.max(rawCs[0].y, rawCs[1].y, rawCs[2].y, rawCs[3].y);

      const cell = vp.gridCell || 20;
      const gx0 = Math.floor(visMinX / cell), gx1 = Math.floor(visMaxX / cell);
      const gy0 = Math.floor(visMinY / cell), gy1 = Math.floor(visMaxY / cell);
      const cellSpan = (gx1 - gx0 + 1) * (gy1 - gy0 + 1);

      // LOD: If zoomed out on huge 40k+ line sheets (or cache is already >= screen resolution), blit cached canvas at 120 FPS!
      const useFastCache = Boolean(
        tab._vecCache && (
          (vp.lines.length > 25000 && v.zoom * dpr <= (tab._vecCacheScale || 0.7) * 1.15) ||
          (vp.lines.length > 50000 && dragging && cellSpan > 1200)
        )
      );

      if (useFastCache) {
        ctx.save();
        ctx.translate(v.x, v.y);
        applyRotCanvas(ctx, tab, v.zoom);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(tab._vecCache, 0, 0, vp.pageW, vp.pageH);
        ctx.restore();
      } else {
        // Live razor-sharp spatial-grid fills + vectors + crisp texts at ANY zoom up to 12,000%!
        const hidden = tab.hiddenLayers || new Set();
        const fillBatches = new Map();
        if (vp.fills && vp.fills.length && vp.fillGrid) {
          const seenFill = new Uint8Array(vp.fills.length);
          const addFillIdx = (idx) => {
            if (seenFill[idx]) return;
            seenFill[idx] = 1;
            const fl = vp.fills[idx];
            if (!fl || hidden.has(fl.layer)) return;
            if (fl.maxX < visMinX || fl.minX > visMaxX || fl.maxY < visMinY || fl.minY > visMaxY) return;
            let col = fl.rgbHex || '#000000';
            if (isCadDark) col = mapFillForCadDark(col);
            const bk = `${col}|${fl.rule}|${fl.seam ? 1 : 0}`;
            let b = fillBatches.get(bk);
            if (!b) { b = { col, rule: fl.rule, seam: fl.seam, list: [] }; fillBatches.set(bk, b); }
            b.list.push(fl.polys);
          };
          const bigF = vp.fillGrid.get('__BIG__');
          if (bigF) for (let i = 0; i < bigF.length; i++) addFillIdx(bigF[i]);
          if (cellSpan > 4500) {
            for (let i = 0; i < vp.fills.length; i++) addFillIdx(i);
          } else {
            for (let gx = gx0; gx <= gx1; gx++) {
              for (let gy = gy0; gy <= gy1; gy++) {
                const fb = vp.fillGrid.get(`${gx},${gy}`);
                if (!fb) continue;
                for (let i = 0; i < fb.length; i++) addFillIdx(fb[i]);
              }
            }
          }
        }

        const seenLine = new Uint8Array(vp.lines.length);
        const batches = new Map();
        const addIdx = (idx) => {
          if (seenLine[idx]) return;
          seenLine[idx] = 1;
          const ln = vp.lines[idx];
          if (!ln || hidden.has(ln.layer)) return;
          if (ln.maxX < visMinX || ln.minX > visMaxX || ln.maxY < visMinY || ln.minY > visMaxY) return;
          let col = ln.rgbHex || '#000000';
          if (isCadDark && isNearBlack(col)) col = '#e2e8f0';
          else if (!isCadDark && isNearWhite(col)) col = '#334155';
          const lwPx = ln.lw === 0 ? 0.95 : Math.max(0.75, Math.min(60, ln.lw * v.zoom));
          const bk = `${col}|${lwPx.toFixed(1)}`;
          let b = batches.get(bk);
          if (!b) { b = { col, lw: lwPx / v.zoom, list: [] }; batches.set(bk, b); }
          b.list.push(ln.pts);
        };

        const bigB = vp.lineGrid.get('__BIG__');
        if (bigB) for (let i = 0; i < bigB.length; i++) addIdx(bigB[i]);
        if (cellSpan > 4500) {
          for (let i = 0; i < vp.lines.length; i++) addIdx(i);
        } else {
          for (let gx = gx0; gx <= gx1; gx++) {
            for (let gy = gy0; gy <= gy1; gy++) {
              const b = vp.lineGrid.get(`${gx},${gy}`);
              if (!b) continue;
              for (let i = 0; i < b.length; i++) addIdx(b[i]);
            }
          }
        }

        ctx.save();
        ctx.translate(v.x, v.y);
        applyRotCanvas(ctx, tab, v.zoom);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Pass 1: Solid filled polygons (exact per-op PDF winding rule + hairline seam-seal on AutoCAD b-triangles)
        fillBatches.forEach((b) => {
          ctx.fillStyle = b.col;
          if (b.seam) {
            ctx.strokeStyle = b.col;
            ctx.lineWidth = 0.6 / v.zoom;
          }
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

        // Pass 2: Crisp CAD strokes
        batches.forEach((b) => {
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

        // Pass 3: Exact-size crisp texts (Skia-safe scale-normalized rendering)
        if (vp.texts.length) {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          let drawnTxt = 0;
          const maxTxt = 4000;
          const drawT = (tx) => {
            if (drawnTxt >= maxTxt || !tx || tx.hidden || hidden.has(tx.layer)) return;
            if (tx.x < visMinX - 80 || tx.x > visMaxX + 80 || tx.y < visMinY - 80 || tx.y > visMaxY + 80) return;
            if (tx.fontSize * v.zoom < 3.6) return;
            let col = tx.rgbHex || '#000000';
            if (isCadDark && isNearBlack(col)) col = '#f1f5f9';
            else if (!isCadDark && isNearWhite(col)) col = '#1e293b';
            drawVectorText(ctx, tx, col);
            drawnTxt++;
          };
          if (cellSpan > 4500) {
            for (let i = 0; i < vp.texts.length && drawnTxt < maxTxt; i++) drawT(vp.texts[i]);
          } else {
            for (let gx = gx0 - 1; gx <= gx1 + 1 && drawnTxt < maxTxt; gx++) {
              for (let gy = gy0 - 1; gy <= gy1 + 1 && drawnTxt < maxTxt; gy++) {
                const tb = vp.textGrid.get(`${gx},${gy}`);
                if (!tb) continue;
                for (let i = 0; i < tb.length && drawnTxt < maxTxt; i++) drawT(vp.texts[tb[i]]);
              }
            }
          }
        }
        ctx.restore();
      }
    }

    // --- Search Pinpoint Animated Highlight ---
    if (tab.searchMatches && tab.searchMatches.length) {
      const pulse = (Date.now() % 1100) / 1100;
      ctx.save();
      for (let i = 0; i < tab.searchMatches.length; i++) {
        const m = tab.searchMatches[i];
        const pt = rawToRot(m.x, m.y, tab);
        const sp = worldToScreen(pt.x, pt.y, tab);
        if (sp.x < -80 || sp.x > viewW + 80 || sp.y < -80 || sp.y > viewH + 80) continue;
        const isCur = i === tab.searchIdx;
        const bw = Math.max(26, (m.text.length * (m.fontSize || 8) * 0.62) * v.zoom + 10);
        const bh = Math.max(16, (m.fontSize || 8) * v.zoom + 8);
        // The box follows the text direction (page /Rotate, vertical labels and the user's rotation)
        const ang = (m.angleRad || 0) + ((tab.userRot || 0) * Math.PI / 180);
        ctx.save();
        ctx.translate(sp.x, sp.y);
        if (ang) ctx.rotate(ang);
        ctx.fillStyle = isCur ? 'rgba(250, 204, 21, 0.36)' : 'rgba(59, 130, 246, 0.22)';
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

    drawTextSelection(tab);

    // --- 2-Point Distance Measure ---
    if (state.measureActive && tab.measurePts && tab.measurePts.length) {
      const pA = worldToScreen(tab.measurePts[0].x, tab.measurePts[0].y, tab);
      const pB = tab.measurePts.length >= 2
        ? worldToScreen(tab.measurePts[1].x, tab.measurePts[1].y, tab)
        : (mouseWorld ? worldToScreen(mouseWorld.x, mouseWorld.y, tab) : null);
      ctx.save();
      ctx.fillStyle = '#3b82f6'; ctx.beginPath(); ctx.arc(pA.x, pA.y, 5, 0, Math.PI * 2); ctx.fill();
      if (pB) {
        ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 2.4; ctx.setLineDash([7, 4]);
        ctx.beginPath(); ctx.moveTo(pA.x, pA.y); ctx.lineTo(pB.x, pB.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(pB.x, pB.y, 5, 0, Math.PI * 2); ctx.fill();
        const wB = tab.measurePts.length >= 2 ? tab.measurePts[1] : mouseWorld;
        const distPt = Math.hypot(wB.x - tab.measurePts[0].x, wB.y - tab.measurePts[0].y);
        const lbl = formatDistance(distPt, tab);
        $('measureVal').textContent = lbl;
        const mx = (pA.x + pB.x) * 0.5, my = (pA.y + pB.y) * 0.5 - 14;
        ctx.font = 'bold 12px Consolas, monospace';
        const tw = ctx.measureText(lbl).width + 14;
        ctx.fillStyle = 'rgba(17, 24, 39, 0.92)'; ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 1.5;
        ctx.fillRect(mx - tw * 0.5, my - 11, tw, 22); ctx.strokeRect(mx - tw * 0.5, my - 11, tw, 22);
        ctx.fillStyle = '#fef08a'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(lbl, mx, my);
      }
      ctx.restore();
    }

    renderMinimap(tab);
    if (isMultiPage(tab)) scheduleNeighborLoads();
  }

  function formatDistance(distPt, tab) {
    const mPerPt = tab.customMetersPerPt || (tab.vecPage && tab.vecPage.metersPerPt) || null;
    if (mPerPt) {
      const m = distPt * mPerPt;
      return m >= 1000 ? `${(m / 1000).toFixed(3)} km (${m.toFixed(1)} m)` : `${m.toFixed(2)} m`;
    }
    return `${(distPt * 0.352778).toFixed(1)} mm (sheet)`;
  }

  function renderMinimap(tab) {
    const box = $('minimapBox');
    if (!tab || !state.showMinimap) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    if (!tab._mmCache || tab._mmTheme !== state.paperTheme || tab._mmMode !== tab.mode || tab._mmRot !== (tab.userRot || 0)) {
      rebuildMinimapCache(tab);
    }
    mmCtx.drawImage(tab._mmCache, 0, 0);
    const mt = tab._mmTransform;
    if (!mt) return;
    const tl = screenToWorld(0, 0, tab);
    const br = screenToWorld(viewW, viewH, tab);
    const x0 = mt.ox + Math.max(0, tl.x) * mt.sc;
    const y0 = mt.oy + Math.max(0, tl.y) * mt.sc;
    const x1 = mt.ox + Math.min(mt.w, br.x) * mt.sc;
    const y1 = mt.oy + Math.min(mt.h, br.y) * mt.sc;
    mmCtx.fillStyle = 'rgba(59, 130, 246, 0.22)';
    mmCtx.strokeStyle = '#ef4444';
    mmCtx.lineWidth = 2;
    mmCtx.fillRect(x0, y0, Math.max(6, x1 - x0), Math.max(6, y1 - y0));
    mmCtx.strokeRect(x0, y0, Math.max(6, x1 - x0), Math.max(6, y1 - y0));
  }

  function scheduleRender() {
    if (state.rafId) return;
    state.rafId = requestAnimationFrame(() => { state.rafId = 0; renderNow(); });
  }

  function ensurePulseLoop() {
    const tab = activeTab();
    if (!tab || !tab.searchMatches || !tab.searchMatches.length) {
      if (state.animId) { cancelAnimationFrame(state.animId); state.animId = 0; }
      return;
    }
    if (state.animId) return;
    let last = 0;
    const tick = (ts) => {
      const t = activeTab();
      if (!t || !t.searchMatches || !t.searchMatches.length) { state.animId = 0; return; }
      if (ts - last >= 45) { last = ts; renderNow(); }
      state.animId = requestAnimationFrame(tick);
    };
    state.animId = requestAnimationFrame(tick);
  }

  function scheduleHdPatch() {
    clearTimeout(state.hdTimer);
    const tab = activeTab();
    if (!tab || tab.mode !== 'raster' || !tab.rasPage || !RasterEngine) return;
    state.hdTimer = setTimeout(async () => {
      const t = activeTab();
      if (!t || t.id !== tab.id || t.mode !== 'raster' || !t.rasPage) return;
      const c0 = screenToWorld(0, 0, t), c1 = screenToWorld(viewW, viewH, t);
      const rawCs = [rotToRaw(c0.x, c0.y, t), rotToRaw(c1.x, c0.y, t), rotToRaw(c1.x, c1.y, t), rotToRaw(c0.x, c1.y, t)];
      const rect = {
        minX: Math.min(rawCs[0].x, rawCs[1].x, rawCs[2].x, rawCs[3].x),
        maxX: Math.max(rawCs[0].x, rawCs[1].x, rawCs[2].x, rawCs[3].x),
        minY: Math.min(rawCs[0].y, rawCs[1].y, rawCs[2].y, rawCs[3].y),
        maxY: Math.max(rawCs[0].y, rawCs[1].y, rawCs[2].y, rawCs[3].y)
      };
      const patch = await RasterEngine.renderHdViewportPatch(t.rasPage, rect, viewW, viewH, t.view.zoom, dpr);
      if (patch && activeTab() && activeTab().id === t.id && t.rasPage) {
        if (t.rasPage.hdPatch && t.rasPage.hdPatch.canvas && t.rasPage.hdPatch.canvas !== patch.canvas) {
          t.rasPage.hdPatch.canvas.width = 0;
          t.rasPage.hdPatch.canvas.height = 0;
        }
        t.rasPage.hdPatch = patch;
        scheduleRender();
      }
    }, 150);
  }

  // --- PDF Open & Page Loading ---
  async function openPdfBytes(name, uint8Bytes, androidPdfId) {
    setBusy(true, state.lang === 'hi' ? `"${name}" लोड हो रही है…` : `Loading "${name}"…`);
    try {
      if (isAndroidMode) {
        // Smartphone single-document clean flow (replaces open doc cleanly so memory stays super low on phones!)
        state.tabs = [];
        mImmersive = false;
        setAndroidSearchOpen(false);
      }
      const tab = {
        id: `T_${Date.now()}_${Math.floor(Math.random() * 999)}`,
        androidPdfId: androidPdfId || null,
        name,
        bytes: uint8Bytes,
        pageIndex: 0,
        pageCount: 1,
        userRot: 0,
        mode: 'vector',
        vecDoc: null,
        vecPage: null,
        rasDoc: null,
        rasPage: null,
        hiddenLayers: new Set(),
        view: { x: 0, y: 0, zoom: 1.0 },
        searchQuery: '',
        searchMatches: [],
        searchIdx: 0,
        measurePts: [],
        customMetersPerPt: null
      };

      const vInfo = VectorEngine ? await VectorEngine.inspectPdfBytes(uint8Bytes) : { ok: false };
      if (vInfo.ok) { tab.vecDoc = vInfo.doc; tab.pageCount = vInfo.pageCount; }
      else if (RasterEngine) {
        // Fallback immediately to pdf.js only if vector parser could not open the PDF
        try {
          tab.rasDoc = await RasterEngine.openDocument(uint8Bytes);
          if (tab.rasDoc && tab.rasDoc.numPages) tab.pageCount = Math.max(tab.pageCount, tab.rasDoc.numPages);
        } catch (_) {}
      }
      if (!tab.vecDoc && !tab.rasDoc) {
        setBusy(false);
        showToast('यह PDF एन्क्रिप्टेड या अमान्य है।');
        return;
      }

      state.tabs.push(tab);
      state.activeTabId = tab.id;
      await loadTabPage(tab, 0, true);
      renderTabs();
      updateToolbarState();
      $('emptyDrop').classList.add('hidden');
      syncAndroidChrome();
      setBusy(false);
    } catch (err) {
      setBusy(false);
      showToast(`Error: ${err && err.message ? err.message : err}`);
    }
  }

  async function loadTabPage(tab, pageIdx, autoPickMode, opts) {
    if (!tab) return;
    const o = opts || {};
    const pIdx = Math.max(0, Math.min((tab.pageCount || 1) - 1, Number(pageIdx) || 0));
    const mySeq = (tab._loadSeq || 0) + 1;
    tab._loadSeq = mySeq;
    tab.pageIndex = pIdx;
    tab.searchMatches = [];
    tab.searchIdx = 0;
    tab.measurePts = [];
    // Clear stale page objects so Vector <-> Raster switch can NEVER display an older page!
    tab.vecPage = null;
    tab.rasPage = null;
    tab._vecCache = null;
    tab._mmCache = null;

    if (!o.quietBusy) setBusy(true, `पेज ${pIdx + 1}/${tab.pageCount} तैयार हो रहा है…`);
    updateStageScrollbar(tab, pIdx);
    $('pageInput').value = pIdx + 1;

    let vecOk = false;
    const perPage = autoPerPage(tab);
    const hasGiantDoc = Boolean(tab.vecDoc && RasterEngine && RasterEngine.docHasGiantImage && RasterEngine.docHasGiantImage(tab.vecDoc));
    const needVector = Boolean(autoPickMode || perPage || tab.mode === 'vector' || hasGiantDoc);
    if (needVector && tab.vecDoc && VectorEngine) {
      const vp = await VectorEngine.buildVectorPage(tab.vecDoc, pIdx);
      if (tab._loadSeq !== mySeq) return;
      if (vp && vp.ok) {
        tab.vecPage = vp;
        tab.hiddenLayers = new Set();
        vp.layers.forEach((ly) => { if (!ly.visible) tab.hiddenLayers.add(ly.name); });
        vecOk = true;
      }
    }

    if (autoPickMode || perPage) {
      const vp = tab.vecPage;
      const preferVector = Boolean(vecOk && isVectorPage(vp));
      tab.mode = preferVector ? 'vector' : 'raster';
      if (autoPickMode) tab.docMode = tab.mode;
    }

    if (tab.mode === 'raster' && RasterEngine) {
      if (tab.vecDoc && tab.vecPage && RasterEngine.canHandleGiantPage && RasterEngine.canHandleGiantPage(tab.vecDoc, tab.vecPage)) {
        const rp = await RasterEngine.renderGiantBasePage(tab.vecDoc, tab.vecPage);
        if (tab._loadSeq !== mySeq) return;
        tab.rasPage = rp;
      } else {
        if (!tab.rasDoc) {
          await ensureRasDoc(tab);
          if (tab._loadSeq !== mySeq) return;
        }
        if (tab.rasDoc) {
          if (tab.rasDoc.numPages) tab.pageCount = Math.max(tab.pageCount, tab.rasDoc.numPages);
          const rp = await RasterEngine.renderBasePage(tab.rasDoc, pIdx);
          if (tab._loadSeq !== mySeq) return;
          tab.rasPage = rp;
        } else if (tab.vecPage) {
          tab.mode = 'vector';
          rebuildVectorSheetCache(tab);
        }
      }
    } else if (tab.mode === 'vector' && tab.vecPage) {
      rebuildVectorSheetCache(tab);
    }

    if (tab._loadSeq !== mySeq) return;
    cacheCurrentThumb(tab);
    resizeCanvas(false);
    if (o.preserveZoom) centerLockPage(tab, true);
    else fitPage(tab);

    if (state.activePanel === 'thumbs' && state.sidebarOpen && thumbListMeta.tabId === tab.id && thumbListMeta.pageCount === tab.pageCount) {
      syncActiveThumbCard(tab, !o.fromThumbScroll);
    } else {
      renderSidebar(!o.fromThumbScroll);
    }
    updateToolbarState();
    setBusy(false);

    if (autoPickMode) {
      const vp = tab.vecPage;
      if (tab.mode === 'vector' && vp) {
        showToast(`⚡ Vector CAD (60 FPS): ${vp.lines.length.toLocaleString()} लाइनें, ${vp.texts.length.toLocaleString()} टेक्स्ट (${vp.parseMs} ms)`);
      } else {
        showToast(`🖼️ HD Raster मोड (पेज ${pIdx + 1}/${tab.pageCount})`);
      }
      if (tab.pageCount > 1) {
        setTimeout(() => showToast(state.lang === 'hi'
          ? '🖱️ माउस व्हील = पेज स्क्रॉल • Ctrl + व्हील = ज़ूम'
          : '🖱️ Mouse wheel = scroll pages • Ctrl + wheel = zoom', 3200), 3100);
      }
    }
  }

  async function switchMode(newMode) {
    const tab = activeTab();
    if (!tab) return;
    tab.userMode = newMode;   // the user's choice now holds for every page
    if (tab.mode === newMode) return;
    const pIdx = tab.pageIndex || 0;
    const mySeq = (tab._loadSeq || 0) + 1;
    tab._loadSeq = mySeq;

    if (newMode === 'vector' && (!tab.vecPage || tab.vecPage.pageIndex !== pIdx) && tab.vecDoc) {
      setBusy(true, `Vector CAD (पेज ${pIdx + 1}) लोड हो रहा है…`);
      const vp = await VectorEngine.buildVectorPage(tab.vecDoc, pIdx);
      if (tab._loadSeq !== mySeq) return;
      tab.vecPage = vp;
      tab._vecCache = null;
      if (vp && vp.ok) {
        tab.hiddenLayers = new Set();
        vp.layers.forEach((ly) => { if (!ly.visible) tab.hiddenLayers.add(ly.name); });
      }
      setBusy(false);
    }
    if (newMode === 'raster' && (!tab.rasPage || tab.rasPage.pageIndex !== pIdx) && RasterEngine) {
      setBusy(true, `HD Raster (पेज ${pIdx + 1}) रेंडर हो रहा है…`);
      let vpForGiant = (tab.vecPage && tab.vecPage.pageIndex === pIdx) ? tab.vecPage : null;
      if (!vpForGiant && tab.vecDoc && VectorEngine && RasterEngine.docHasGiantImage && RasterEngine.docHasGiantImage(tab.vecDoc)) {
        vpForGiant = await VectorEngine.buildVectorPage(tab.vecDoc, pIdx);
        if (tab._loadSeq !== mySeq) return;
      }
      if (tab.vecDoc && vpForGiant && RasterEngine.canHandleGiantPage && RasterEngine.canHandleGiantPage(tab.vecDoc, vpForGiant)) {
        const rp = await RasterEngine.renderGiantBasePage(tab.vecDoc, vpForGiant);
        if (tab._loadSeq !== mySeq) return;
        tab.rasPage = rp;
      } else {
        if (!tab.rasDoc) {
          await ensureRasDoc(tab);
          if (tab._loadSeq !== mySeq) return;
        }
        if (tab.rasDoc) {
          const rp = await RasterEngine.renderBasePage(tab.rasDoc, pIdx);
          if (tab._loadSeq !== mySeq) return;
          tab.rasPage = rp;
        }
      }
      setBusy(false);
    }
    if (tab._loadSeq !== mySeq) return;
    if (newMode === 'vector' && (!tab.vecPage || !tab.vecPage.ok)) { showToast('इस पेज में वेक्टर डेटा उपलब्ध नहीं है'); return; }
    if (newMode === 'raster' && !tab.rasPage) { showToast('HD Raster इंजन उपलब्ध नहीं है'); return; }

    tab.mode = newMode;
    tab._mmCache = null;
    clearNeighbors(tab);
    if (newMode === 'vector' && tab.vecPage && (!tab._vecCache || tab._vecCacheTheme !== state.paperTheme)) {
      rebuildVectorSheetCache(tab);
    }
    cacheCurrentThumb(tab);
    updateToolbarState();
    renderTabs();
    if (state.activePanel === 'thumbs' && state.sidebarOpen && thumbListMeta.tabId === tab.id && thumbListMeta.pageCount === tab.pageCount) {
      syncActiveThumbCard(tab, false);
    } else {
      renderSidebar(false);
    }
    centerLockPage(tab, true);
  }

  function cacheCurrentThumb(tab) {
    if (!tab) return;
    const src = (tab.mode === 'raster' && tab.rasPage && tab.rasPage.canvas)
      ? tab.rasPage.canvas
      : ((tab.mode === 'vector' && tab._vecCache) ? tab._vecCache : null);
    if (!src) return;
    if (!tab._thumbBitmaps) tab._thumbBitmaps = new Map();
    const cv = document.createElement('canvas');
    cv.width = 132;
    cv.height = 156;
    const c = cv.getContext('2d');
    c.fillStyle = state.paperTheme === 'cad-dark' ? '#161b22' : '#ffffff';
    c.fillRect(0, 0, cv.width, cv.height);
    const sc = Math.min(128 / Math.max(1, src.width), 152 / Math.max(1, src.height));
    const dw = src.width * sc, dh = src.height * sc;
    const ox = (cv.width - dw) * 0.5, oy = (cv.height - dh) * 0.5;
    c.save();
    if (tab.mode === 'raster' && state.paperTheme === 'cad-dark') c.filter = RASTER_DARK_FILTER;
    c.drawImage(src, ox, oy, dw, dh);
    c.restore();
    tab._thumbBitmaps.set(tab.pageIndex, { canvas: cv, theme: state.paperTheme, mode: tab.mode });
    if (tab._thumbBitmaps.size > 60) {
      const oldest = tab._thumbBitmaps.keys().next().value;
      tab._thumbBitmaps.delete(oldest);
    }
  }

  function drawThumbCardCanvas(card, idx, tab) {
    if (!card) return;
    const cv = card.querySelector('canvas');
    if (!cv) return;
    const c = cv.getContext('2d');
    const cached = tab && tab._thumbBitmaps && tab._thumbBitmaps.get(idx);
    if (cached && cached.canvas && cached.theme === state.paperTheme) {
      c.clearRect(0, 0, cv.width, cv.height);
      c.drawImage(cached.canvas, 0, 0, cv.width, cv.height);
    } else {
      c.fillStyle = state.paperTheme === 'cad-dark' ? '#1e2430' : '#e5e7eb';
      c.fillRect(0, 0, cv.width, cv.height);
      c.fillStyle = state.paperTheme === 'cad-dark' ? '#94a3b8' : '#64748b';
      c.font = 'bold 14px Segoe UI';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(`Page ${idx + 1}`, cv.width * 0.5, cv.height * 0.5);
    }
  }

  function syncActiveThumbCard(tab, scrollIntoCenter) {
    if (!tab || thumbListMeta.tabId !== tab.id || !thumbListMeta.cards.length) return;
    const cards = thumbListMeta.cards;
    for (let i = 0; i < cards.length; i++) {
      const isAct = i === tab.pageIndex;
      cards[i].classList.toggle('active', isAct);
    }
    const activeCard = cards[tab.pageIndex];
    if (activeCard) {
      drawThumbCardCanvas(activeCard, tab.pageIndex, tab);
      if (scrollIntoCenter) {
        const sbBody = $('sbBody');
        if (sbBody) {
          suppressThumbScrollUntil = Date.now() + 80;
          const targetTop = activeCard.offsetTop - (sbBody.clientHeight - activeCard.offsetHeight) * 0.5;
          sbBody.scrollTop = Math.max(0, targetTop);
        }
      }
    }
  }

  function updateStageScrollbar(tab, overrideIdx) {
    const bar = $('stageScrollbar');
    const track = $('stageScrollTrack');
    const thumb = $('stageScrollThumb');
    if (!bar || !track || !thumb) return;
    if (!tab || (tab.pageCount || 1) <= 1) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const n = tab.pageCount;
    const idx = Math.max(0, Math.min(n - 1, overrideIdx !== undefined ? overrideIdx : (tab.pageIndex || 0)));
    const trackH = Math.max(60, track.clientHeight || (viewH - 8));
    const thumbH = Math.max(28, Math.min(90, Math.round(trackH / Math.max(1, n * 0.12))));
    const ratio = n > 1 ? (idx / (n - 1)) : 0;
    const topPx = Math.round(ratio * Math.max(0, trackH - thumbH));
    thumb.style.height = `${thumbH}px`;
    thumb.style.top = `${topPx}px`;
  }

  // --- Left Sidebar (PDF24 Style: Thumbnails / Layers / Info / Settings + Placeholders) ---
  function renderSidebar(scrollThumbToActive = true) {
    const sb = $('leftSidebar');
    sb.classList.toggle('hidden', !state.sidebarOpen);
    document.querySelectorAll('.rail-btn').forEach((b) => b.classList.toggle('active', state.sidebarOpen && b.dataset.panel === state.activePanel));
    $('btnToggleSidebar').classList.toggle('active', state.sidebarOpen);
    if (!state.sidebarOpen) return;

    const titleEl = $('sbTitle'), toolsEl = $('sbTools'), bodyEl = $('sbBody');
    const tab = activeTab();

    if (state.activePanel === 'thumbs') {
      titleEl.textContent = state.lang === 'hi' ? 'पेज थंबनेल (Pages)' : 'Page Thumbnails';
      toolsEl.innerHTML = `<button class="sb-mini-btn" data-ph="Add Page" title="Add Page (Placeholder)">＋</button><button class="sb-mini-btn" data-ph="Delete Page" title="Delete Page (Placeholder)">🗑</button>`;
      if (!tab) {
        thumbListMeta = { tabId: null, pageCount: 0, cards: [] };
        bodyEl.innerHTML = `<div class="sb-placeholder">कोई PDF खुली नहीं है</div>`;
        return;
      }
      if (tab.mode === 'vector' && tab.vecPage && (!tab._vecCache || tab._vecCacheTheme !== state.paperTheme)) {
        rebuildVectorSheetCache(tab);
      }
      cacheCurrentThumb(tab);

      // Build ALL page cards (926+, 5000+ pages!) cleanly using a fast DocumentFragment
      const frag = document.createDocumentFragment();
      const cards = new Array(tab.pageCount);
      for (let i = 0; i < tab.pageCount; i++) {
        const card = document.createElement('div');
        card.className = `thumb-card${i === tab.pageIndex ? ' active' : ''}`;
        card.dataset.page = String(i);
        const cv = document.createElement('canvas');
        cv.width = 132;
        cv.height = 156;
        const lbl = document.createElement('div');
        lbl.className = 'thumb-lbl';
        lbl.textContent = `[${i + 1}] ${tab.pageCount === 1 ? 'Model' : `Page ${i + 1}`}`;
        card.appendChild(cv);
        card.appendChild(lbl);
        drawThumbCardCanvas(card, i, tab);
        card.addEventListener('click', () => {
          if (i !== tab.pageIndex) loadTabPage(tab, i, false, { preserveZoom: true });
        });
        cards[i] = card;
        frag.appendChild(card);
      }
      bodyEl.innerHTML = '';
      bodyEl.appendChild(frag);
      thumbListMeta = { tabId: tab.id, pageCount: tab.pageCount, cards };
      if (scrollThumbToActive) syncActiveThumbCard(tab, true);
      return;
    }

    thumbListMeta = { tabId: null, pageCount: 0, cards: [] };
    toolsEl.innerHTML = '';
    bodyEl.innerHTML = '';

    if (state.activePanel === 'layers') {
      titleEl.textContent = state.lang === 'hi' ? 'लेयर्स (OCG / Color)' : 'Layers (OCG / Color)';
      toolsEl.innerHTML = `<button id="sbLayAll" class="sb-mini-btn">सब ON</button><button id="sbLayNone" class="sb-mini-btn">OFF</button>`;
      if (!tab || !tab.vecPage || !tab.vecPage.layers.length) {
        bodyEl.innerHTML = `<div class="sb-placeholder">वेक्टर लेयर डेटा इस पेज में उपलब्ध नहीं है।</div>`;
        return;
      }
      const inp = document.createElement('input');
      inp.className = 'lp-search';
      inp.placeholder = 'लेयर खोजें...';
      bodyEl.appendChild(inp);
      const listWrap = document.createElement('div');
      bodyEl.appendChild(listWrap);
      const drawList = () => {
        const q = inp.value.trim().toLowerCase();
        listWrap.innerHTML = '';
        tab.vecPage.layers.forEach((ly) => {
          if (q && !ly.name.toLowerCase().includes(q)) return;
          const on = !tab.hiddenLayers.has(ly.name);
          const row = document.createElement('label');
          row.className = 'lp-row';
          row.innerHTML = `<input type="checkbox" ${on ? 'checked' : ''} /><span class="lp-swatch" style="background:${safeCssColor(ly.color)}"></span><span class="lp-name" title="${escHtml(ly.name)}">${escHtml(ly.name)}</span><span class="lp-cnt">${ly.lineCount + (ly.fillCount || 0) + ly.textCount}</span>`;
          row.querySelector('input').addEventListener('change', (e) => {
            if (e.target.checked) tab.hiddenLayers.delete(ly.name); else tab.hiddenLayers.add(ly.name);
            tab._vecCache = null; tab._mmCache = null;
            scheduleRender();
          });
          listWrap.appendChild(row);
        });
      };
      inp.addEventListener('input', drawList);
      drawList();
      $('sbLayAll').addEventListener('click', () => { tab.hiddenLayers.clear(); tab._vecCache = null; tab._mmCache = null; drawList(); scheduleRender(); });
      $('sbLayNone').addEventListener('click', () => { tab.vecPage.layers.forEach((ly) => tab.hiddenLayers.add(ly.name)); tab._vecCache = null; tab._mmCache = null; drawList(); scheduleRender(); });
    } else if (state.activePanel === 'info') {
      titleEl.textContent = 'Document Properties';
      if (!tab) { bodyEl.innerHTML = `<div class="sb-placeholder">कोई PDF खुली नहीं है</div>`; return; }
      const d = pageDims(tab), vp = tab.vecPage;
      const rows = [
        ['File', tab.name],
        ['Size', `${(tab.bytes.length / 1048576).toFixed(2)} MB`],
        ['Pages', `${tab.pageCount}`],
        ['Sheet Size', `${Math.round(d.rawW * 0.352778)} × ${Math.round(d.rawH * 0.352778)} mm`],
        ['PDF Rotate', `${vp ? vp.pageRotate : 0}°`],
        ['Mode', tab.mode === 'vector' ? '⚡ Vector CAD' : '🖼️ HD Raster'],
        ['Vector Lines', vp ? vp.lines.length.toLocaleString() : '—'],
        ['Vector Fills', vp && vp.fills ? vp.fills.length.toLocaleString() : '—'],
        ['Vector Texts', vp ? vp.texts.length.toLocaleString() : '—'],
        ['Layers', vp ? `${vp.layers.length}` : '—'],
        ['Parse Time', vp ? `${vp.parseMs} ms` : '—']
      ];
      bodyEl.innerHTML = rows.map(([k, v]) => `<div class="info-kv"><span>${escHtml(k)}</span><b>${escHtml(v)}</b></div>`).join('');
    } else if (state.activePanel === 'settings') {
      titleEl.textContent = 'Settings (सेटिंग्स)';
      bodyEl.innerHTML = `
        <div class="set-row"><span>पेपर थीम</span><button id="setPaperBtn" class="tb-btn" style="border-color:#454852">${state.paperTheme === 'white' ? '📄 सफ़ेद पेपर' : '🌙 Dark CAD'}</button></div>
        <div class="set-row"><span>कॉर्नर मिनिमैप</span><input id="setMmChk" type="checkbox" ${state.showMinimap ? 'checked' : ''} /></div>
        <div class="set-row"><span>भाषा (Language)</span><button id="setLangBtn" class="tb-btn" style="border-color:#454852">${state.lang === 'hi' ? 'हिन्दी' : 'English'}</button></div>
        <div class="set-row"><span>ऐप अपडेट <b id="setVer" style="color:#93c5fd"></b></span><button id="setUpdBtn" class="tb-btn" style="border-color:#454852">🔄 अपडेट जाँचें</button></div>
      `;
      getAppVersion().then((v) => { if ($('setVer')) $('setVer').textContent = v ? `v${v}` : ''; });
      $('setUpdBtn').addEventListener('click', checkDesktopUpdate);
      $('setPaperBtn').addEventListener('click', () => { togglePaperTheme(); renderSidebar(); });
      $('setMmChk').addEventListener('change', (e) => { state.showMinimap = e.target.checked; updateToolbarState(); scheduleRender(); });
      $('setLangBtn').addEventListener('click', () => { state.lang = state.lang === 'hi' ? 'en' : 'hi'; renderSidebar(); updateToolbarState(); });
    } else {
      const names = { bookmarks: 'Bookmarks / Outline', attach: 'Attachments', annotate: 'Annotate & Markup', sign: 'Sign & Stamp' };
      titleEl.textContent = names[state.activePanel] || 'Tool';
      bodyEl.innerHTML = `<div class="sb-placeholder">🔧 <b>${titleEl.textContent}</b><br/><br/>यह टूल अभी प्लेसहोल्डर के रूप में जुड़ा है—अगले चरण में सक्रिय किया जाएगा।</div>`;
    }
  }

  // --- App update (Windows desktop, Tauri) ---
  // Manual only (no background network use). Installed build: download Setup in the app, verify
  // SHA-256 + size against the GitHub release asset, run it, app closes. Portable EXE: open releases page.
  let updPending = null;
  async function getAppVersion() {
    const invoke = getTauriInvoke();
    if (invoke) { try { return String(await invoke('app_version')); } catch (_) {} }
    return '';
  }
  function compareSemver(a, b) {
    const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    return 0;
  }
  function updDialog(body, opts) {
    const o = opts || {};
    $('updDlg').classList.remove('hidden');
    if (body !== null) $('updBody').innerHTML = body;
    $('updProg').classList.toggle('hidden', !o.busy);
    $('updStatus').textContent = o.status || '';
    $('updStatus').classList.toggle('err', Boolean(o.err));
    const go = $('updGo');
    go.classList.toggle('hidden', !o.goLabel);
    go.textContent = o.goLabel || '';
    go.disabled = Boolean(o.busy);
  }
  async function checkDesktopUpdate() {
    const invoke = getTauriInvoke();
    const cur = await getAppVersion();
    updPending = null;
    updDialog('अपडेट जाँचा जा रहा है…', { busy: true });
    try {
      const r = await fetch('https://api.github.com/repos/Aurobindoji/FastPlanPDF/releases/latest', { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rel = await r.json();
      const tag = String(rel.tag_name || '');
      const setup = (rel.assets || []).find((a) => /-setup-.*\.exe$/i.test(String(a.name || '')));
      if (!cur || compareSemver(tag, cur) <= 0) {
        updDialog(`<span style="color:#4ade80;font-weight:700">आपका ऐप नवीनतम वर्ज़न पर है ✅</span><br/>वर्तमान वर्ज़न: <b>v${cur || '?'}</b>`, {});
        return;
      }
      const installed = invoke ? Boolean(await invoke('is_installed_build').catch(() => false)) : false;
      const dg = setup && String(setup.digest || '').startsWith('sha256:') ? String(setup.digest).slice(7) : '';
      updPending = { tag, installed, url: setup ? setup.browser_download_url : '', sha256: dg, size: setup ? Number(setup.size) || 0 : 0 };
      const canInApp = installed && setup && dg;
      updDialog(`नया अपडेट उपलब्ध है: <b>${escHtml(tag)}</b><br/><span style="color:#94a3b8">वर्तमान वर्ज़न: v${cur}</span>`
        + (canInApp ? '' : '<br/><span style="color:#94a3b8">यह Portable ऐप है — डाउनलोड पेज ब्राउज़र में खुलेगा।</span>'),
        { goLabel: canInApp ? 'अपडेट करें' : 'डाउनलोड पेज खोलें' });
      updPending.inApp = Boolean(canInApp);
    } catch (err) {
      updDialog(null, { status: `अपडेट जाँच नहीं हो सकी (इंटरनेट चेक करें): ${escHtml(err && err.message ? err.message : err)}`, err: true });
    }
  }
  async function runDesktopUpdate() {
    const invoke = getTauriInvoke();
    if (!updPending || !invoke) return;
    if (!updPending.inApp) {
      try { await invoke('open_releases_page'); $('updDlg').classList.add('hidden'); }
      catch (err) { updDialog(null, { status: `पेज नहीं खुल सका: ${err}`, err: true, goLabel: 'डाउनलोड पेज खोलें' }); }
      return;
    }
    updDialog(null, { busy: true, status: 'अपडेट डाउनलोड हो रहा है… (जाँच के बाद यह ऐप बंद होगी, नया वर्ज़न अपने-आप इंस्टॉल होकर फिर खुलेगा)', goLabel: 'अपडेट करें' });
    try {
      await invoke('download_and_run_update', { url: updPending.url, sha256: updPending.sha256, size: updPending.size });
      updDialog(null, { status: 'अपडेट इंस्टॉल हो रहा है — ऐप अभी बंद होकर नए वर्ज़न में फिर खुलेगी…' });
    } catch (err) {
      updDialog(null, { status: `अपडेट नहीं हो सका: ${err}`, err: true, goLabel: 'फिर कोशिश करें' });
    }
  }

  function renderTabs() {
    const wrap = $('tabsList');
    wrap.innerHTML = '';
    state.tabs.forEach((t) => {
      const div = document.createElement('div');
      div.className = `pdf-tab${t.id === state.activeTabId ? ' active' : ''}`;
      div.innerHTML = `<span>${t.mode === 'vector' ? '⚡' : '🖼️'}</span><span class="tab-title" title="${escHtml(t.name)}">${escHtml(t.name)}</span><button class="tab-x" title="Close">✕</button>`;
      div.addEventListener('click', (e) => {
        if (e.target.classList.contains('tab-x')) { closeTab(t.id); return; }
        state.activeTabId = t.id;
        renderTabs(); renderSidebar(); updateToolbarState(); scheduleRender(); scheduleHdPatch(); ensurePulseLoop();
      });
      wrap.appendChild(div);
    });
  }

  // Open the pdf.js document once per tab (parallel callers share it); a tab closed meanwhile frees it
  async function ensureRasDoc(tab) {
    if (tab.rasDoc || !RasterEngine) return tab.rasDoc;
    if (!tab._rasOpening) {
      tab._rasOpening = RasterEngine.openDocument(tab.bytes).catch(() => null).then((doc) => {
        tab._rasOpening = null;
        if (doc && !state.tabs.includes(tab)) { try { doc.destroy(); } catch (_) {} return null; }
        if (doc && !tab.rasDoc) tab.rasDoc = doc;
        return tab.rasDoc;
      });
    }
    return tab._rasOpening;
  }

  // Free a closed tab: page bitmaps, neighbours and the pdf.js document (worker memory)
  function releaseTab(tab) {
    if (!tab) return;
    try { clearNeighbors(tab); } catch (_) {}
    const rp = tab.rasPage;
    if (rp) {
      try { if (rp._activeRenderTask) rp._activeRenderTask.cancel(); } catch (_) {}
      try { rp.page.cleanup(); } catch (_) {}
    }
    tab.rasPage = null; tab.vecPage = null; tab._vecCache = null; tab._mmCache = null;
    const ras = tab.rasDoc;
    tab.rasDoc = null;
    if (ras) { try { ras.destroy(); } catch (_) {} }
  }

  function closeTab(id) {
    const idx = state.tabs.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const closed = state.tabs[idx];
    state.tabs.splice(idx, 1);
    releaseTab(closed);
    if (state.activeTabId === id) state.activeTabId = state.tabs.length ? state.tabs[Math.max(0, idx - 1)].id : null;
    if (!state.activeTabId) { $('emptyDrop').classList.remove('hidden'); $('minimapBox').classList.add('hidden'); $('stageScrollbar').classList.add('hidden'); }
    renderTabs(); renderSidebar(); updateToolbarState(); scheduleRender(); ensurePulseLoop();
  }

  function updateZoomReadout() {
    const tab = activeTab();
    const zVal = tab ? (tab.view.zoom || 1) : 1;
    const pct = `${Math.round(zVal * 100)}%`;
    const lbl = $('zoomBtnText');
    if (lbl) lbl.textContent = pct;
    const menu = $('zoomMenu');
    if (menu) {
      menu.querySelectorAll('.zoom-opt').forEach((btn) => {
        const dz = parseFloat(btn.dataset.zoom);
        btn.classList.toggle('active', Number.isFinite(dz) && Math.abs(dz - zVal) < 0.006);
      });
    }
  }

  function closeZoomMenu() {
    const menu = $('zoomMenu');
    const btn = $('zoomBtn');
    if (menu) menu.classList.add('hidden');
    if (btn) { btn.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); }
  }

  function toggleZoomMenu() {
    const menu = $('zoomMenu');
    const btn = $('zoomBtn');
    if (!menu || !btn) return;
    const willOpen = menu.classList.contains('hidden');
    if (!willOpen) { closeZoomMenu(); return; }
    const rect = btn.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.round(rect.left))}px`;
    menu.style.top = `${Math.round(rect.bottom + 4)}px`;
    menu.classList.remove('hidden');
    btn.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
  }

  function updateToolbarState() {
    const tab = activeTab();
    $('pageInput').value = tab ? (tab.pageIndex + 1) : 1;
    $('pageTotal').textContent = `/ ${tab ? tab.pageCount : 0}`;
    $('btnPrevPage').disabled = !tab || tab.pageIndex <= 0;
    $('btnNextPage').disabled = !tab || tab.pageIndex >= tab.pageCount - 1;
    $('btnModeVector').classList.toggle('active', Boolean(tab && tab.mode === 'vector'));
    $('btnModeRaster').classList.toggle('active', Boolean(tab && tab.mode === 'raster'));
    $('btnMinimap').classList.toggle('active', state.showMinimap);
    $('btnMeasure').classList.toggle('active', state.measureActive);
    $('btnPanTool').classList.toggle('active', !state.measureActive && !state.pageLocked && !state.textTool);
    $('btnTextTool').classList.toggle('active', state.textTool);
    const lockBtn = $('btnLockPage');
    if (lockBtn) {
      lockBtn.classList.toggle('locked', state.pageLocked);
      lockBtn.textContent = state.pageLocked ? '🔒 Locked' : '🔓 Lock Page';
    }
    canvas.classList.toggle('locked', state.pageLocked && !state.measureActive);
    $('btnPaperTheme').classList.toggle('active', state.paperTheme === 'cad-dark');
    $('measureBar').classList.toggle('hidden', !state.measureActive);
    updateZoomReadout();
    updateStageScrollbar(tab);

    if (!tab) {
      $('statusLeft').textContent = 'तैयार — कोई भी बड़ी AutoCAD या स्कैन PDF खोलें (Ctrl+O)';
      $('statusMode').textContent = '—';
      $('statusMetrics').textContent = '';
      return;
    }
    const d = pageDims(tab), vp = tab.vecPage;
    $('statusLeft').innerHTML = `<b>${escHtml(tab.name)}</b> &nbsp;•&nbsp; Page ${tab.pageIndex + 1}/${tab.pageCount} &nbsp;•&nbsp; ${Math.round(d.rawW * 0.352778)} × ${Math.round(d.rawH * 0.352778)} mm`;
    $('statusMode').textContent = tab.mode === 'vector' ? '⚡ Vector CAD (60 FPS)' : '🖼️ HD Raster';
    $('statusMetrics').textContent = (tab.mode === 'vector' && vp)
      ? `${vp.lines.length.toLocaleString()} lines • ${(vp.fills ? vp.fills.length : 0).toLocaleString()} fills • ${vp.texts.length.toLocaleString()} texts • ${vp.layers.length} layers`
      : (tab.rasPage ? `${tab.rasPage.texts.length.toLocaleString()} searchable texts` : '');
    syncAndroidChrome();
  }

  function togglePaperTheme() {
    state.paperTheme = state.paperTheme === 'white' ? 'cad-dark' : 'white';
    document.body.setAttribute('data-paper', state.paperTheme);
    const t = activeTab();
    if (t) { t._vecCache = null; t._mmCache = null; }
    updateToolbarState();
    renderSidebar();
    scheduleRender();
  }

  // --- Inline Search ---
  function runSearch(q) {
    const tab = activeTab();
    const pop = $('searchPop');
    pop.innerHTML = '';
    if (!tab || !q.trim()) {
      if (tab) { tab.searchMatches = []; tab.searchIdx = 0; }
      $('searchCount').textContent = '';
      pop.classList.add('hidden');
      scheduleRender(); ensurePulseLoop();
      return;
    }
    const pool = (tab.mode === 'vector' && tab.vecPage && tab.vecPage.texts.length)
      ? tab.vecPage.texts
      : ((tab.rasPage && tab.rasPage.texts) || (tab.vecPage && tab.vecPage.texts) || []);
    tab.searchMatches = VectorEngine.searchTexts(pool, q, 120);
    tab.searchIdx = 0;
    $('searchCount').textContent = tab.searchMatches.length ? `1/${tab.searchMatches.length}` : '0/0';
    if ($('mSearchCount')) $('mSearchCount').textContent = tab.searchMatches.length ? `1/${tab.searchMatches.length}` : '0/0';
    if (!tab.searchMatches.length) { pop.classList.add('hidden'); scheduleRender(); ensurePulseLoop(); return; }

    tab.searchMatches.slice(0, 35).forEach((m, idx) => {
      const row = document.createElement('div');
      row.className = `sr-item${idx === 0 ? ' active' : ''}`;
      row.innerHTML = `<span class="sr-txt">${escHtml(m.text)}</span><span class="sr-meta">${escHtml(m.layer || '')}</span>`;
      row.addEventListener('click', () => jumpToMatch(idx));
      pop.appendChild(row);
    });
    pop.classList.remove('hidden');
    jumpToMatch(0);
  }

  function jumpToMatch(idx) {
    const tab = activeTab();
    if (!tab || !tab.searchMatches.length) return;
    const n = tab.searchMatches.length;
    tab.searchIdx = ((idx % n) + n) % n;
    $('searchCount').textContent = `${tab.searchIdx + 1}/${n}`;
    if ($('mSearchCount')) $('mSearchCount').textContent = `${tab.searchIdx + 1}/${n}`;
    $('searchPop').querySelectorAll('.sr-item').forEach((r, i) => r.classList.toggle('active', i === tab.searchIdx));
    const m = tab.searchMatches[tab.searchIdx];
    zoomToRawPoint(m.x, m.y, m.fontSize, tab);
    ensurePulseLoop();
  }

  function resizeCanvas(doRender = true) {
    dpr = Math.min(2, root.devicePixelRatio || 1);
    const rect = stageWrap.getBoundingClientRect();
    const nw = Math.max(100, Math.round(rect.width || stageWrap.clientWidth || 900));
    const nh = Math.max(100, Math.round(rect.height || stageWrap.clientHeight || 600));
    if (nw !== viewW || nh !== viewH || canvas.width !== Math.round(nw * dpr)) {
      viewW = nw; viewH = nh;
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
      canvas.style.width = viewW + 'px';
      canvas.style.height = viewH + 'px';
    }
    if (doRender) { updateStageScrollbar(activeTab()); scheduleRender(); }
  }

  function handleFileList(files) {
    Array.from(files || []).forEach((f) => {
      if (!f || !/\.pdf$/i.test(f.name)) return;
      const r = new FileReader();
      r.onload = () => openPdfBytes(f.name, new Uint8Array(r.result));
      r.readAsArrayBuffer(f);
    });
  }

  function wireEvents() {
    if ($('updClose')) $('updClose').addEventListener('click', () => $('updDlg').classList.add('hidden'));
    if ($('updGo')) $('updGo').addEventListener('click', runDesktopUpdate);
    root.addEventListener('resize', () => resizeCanvas(true));
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => resizeCanvas(true)).observe(stageWrap);
    }

    const triggerOpen = () => {
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.pickPdf === 'function') {
        root.FastPlanAndroid.pickPdf();
        return;
      }
      if ($('fileInput')) $('fileInput').click();
    };
    if ($('btnOpen')) $('btnOpen').addEventListener('click', triggerOpen);
    if ($('btnAddTab')) $('btnAddTab').addEventListener('click', triggerOpen);
    if ($('btnHeroOpen')) $('btnHeroOpen').addEventListener('click', triggerOpen);
    if ($('fileInput')) $('fileInput').addEventListener('change', (e) => { handleFileList(e.target.files); e.target.value = ''; });

    // Placeholders toast handler
    document.addEventListener('click', (e) => {
      const ph = e.target.closest && e.target.closest('[data-ph]');
      if (ph) showToast(`🔧 ${ph.getAttribute('data-ph')} — प्लेसहोल्डर (अगले वर्ज़न में सक्रिय होगा)`);
    });

    // Left Rail & Sidebar Toggle
    $('btnToggleSidebar').addEventListener('click', () => {
      state.sidebarOpen = !state.sidebarOpen;
      renderSidebar();
      setTimeout(() => resizeCanvas(true), 20);
    });
    document.querySelectorAll('.rail-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.panel;
        if (state.sidebarOpen && state.activePanel === p) {
          state.sidebarOpen = false;
        } else {
          state.activePanel = p;
          state.sidebarOpen = true;
        }
        renderSidebar();
        setTimeout(() => resizeCanvas(true), 20);
      });
    });

    // Drag & Drop PDF
    stageWrap.addEventListener('dragover', (e) => { e.preventDefault(); $('dragOverlay').classList.remove('hidden'); });
    stageWrap.addEventListener('dragleave', (e) => { if (e.target === stageWrap) $('dragOverlay').classList.add('hidden'); });
    stageWrap.addEventListener('drop', (e) => { e.preventDefault(); $('dragOverlay').classList.add('hidden'); handleFileList(e.dataTransfer && e.dataTransfer.files); });

    // Page & Zoom
    const jumpFromPageInput = () => {
      const t = activeTab();
      if (!t) return;
      const raw = String($('pageInput').value || '').replace(/[^\d]/g, '');
      const num = parseInt(raw, 10);
      if (!Number.isFinite(num)) { $('pageInput').value = t.pageIndex + 1; return; }
      const targetIdx = Math.max(0, Math.min((t.pageCount || 1) - 1, num - 1));
      $('pageInput').value = targetIdx + 1;
      if (targetIdx !== t.pageIndex) {
        loadTabPage(t, targetIdx, false, { preserveZoom: true });
      }
    };
    $('btnPrevPage').addEventListener('click', () => { const t = activeTab(); if (t && t.pageIndex > 0) loadTabPage(t, t.pageIndex - 1, false, { preserveZoom: true }); });
    $('btnNextPage').addEventListener('click', () => { const t = activeTab(); if (t && t.pageIndex < t.pageCount - 1) loadTabPage(t, t.pageIndex + 1, false, { preserveZoom: true }); });
    $('pageInput').addEventListener('focus', (e) => { e.target.select(); });
    $('pageInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); jumpFromPageInput(); e.target.blur(); }
      else if (e.key === 'Escape') { const t = activeTab(); $('pageInput').value = t ? (t.pageIndex + 1) : 1; e.target.blur(); }
    });
    $('pageInput').addEventListener('change', jumpFromPageInput);

    // Left Thumbnail Panel Scroll -> Auto Center-Lock Sync to Main Stage!
    $('sbBody').addEventListener('scroll', () => {
      if (state.activePanel !== 'thumbs' || Date.now() < suppressThumbScrollUntil) return;
      const t = activeTab();
      if (!t || t.pageCount <= 1 || thumbListMeta.tabId !== t.id || !thumbListMeta.cards.length) return;
      const sbBody = $('sbBody');
      const midY = sbBody.scrollTop + sbBody.clientHeight * 0.5;
      const cards = thumbListMeta.cards;
      // Fast O(1) estimate using uniform card step (~192px) refined by exact card bounds
      const step = cards.length > 1 ? Math.max(100, (cards[cards.length - 1].offsetTop - cards[0].offsetTop) / (cards.length - 1)) : 192;
      let idx = Math.max(0, Math.min(cards.length - 1, Math.round((midY - cards[0].offsetTop - 92) / step)));
      while (idx > 0 && cards[idx].offsetTop > midY) idx--;
      while (idx < cards.length - 1 && (cards[idx].offsetTop + cards[idx].offsetHeight) < midY) idx++;

      // Immediate live visual feedback in thumbnail panel + top input + right scrollbar
      for (let i = Math.max(0, idx - 8); i <= Math.min(cards.length - 1, idx + 8); i++) {
        cards[i].classList.toggle('active', i === idx);
      }
      if (t.pageIndex !== idx && cards[t.pageIndex]) cards[t.pageIndex].classList.remove('active');
      $('pageInput').value = idx + 1;
      updateStageScrollbar(t, idx);

      clearTimeout(thumbScrollTimer);
      thumbScrollTimer = setTimeout(() => {
        const cur = activeTab();
        if (!cur || cur.id !== t.id || cur.pageIndex === idx) return;
        loadTabPage(cur, idx, false, { preserveZoom: true, fromThumbScroll: true, quietBusy: true });
      }, 130);
    }, { passive: true });

    // Right-Side Main Page Scrollbar (Drag Thumb + Click Track + Wheel Step)
    const sbTrack = $('stageScrollTrack');
    const sbThumb = $('stageScrollThumb');
    const sbTip = $('stageScrollTip');
    const pageIdxFromScrollClientY = (clientY, tab) => {
      const rect = sbTrack.getBoundingClientRect();
      const thumbH = sbThumb.offsetHeight || 36;
      const span = Math.max(1, rect.height - thumbH);
      const frac = Math.max(0, Math.min(1, (clientY - rect.top - thumbH * 0.5) / span));
      return Math.round(frac * Math.max(0, (tab.pageCount || 1) - 1));
    };
    const showScrollTip = (tab, idx) => {
      if (!sbTip || !tab) return;
      sbTip.textContent = `Page ${idx + 1} / ${tab.pageCount}`;
      const topPx = parseFloat(sbThumb.style.top) || 0;
      sbTip.style.top = `${Math.max(4, Math.min((sbTrack.clientHeight || 300) - 28, topPx))}px`;
      sbTip.classList.remove('hidden');
    };
    sbTrack.addEventListener('mousedown', (e) => {
      const t = activeTab();
      if (!t || t.pageCount <= 1) return;
      e.preventDefault();
      sbDragging = true;
      sbThumb.classList.add('dragging');
      sbDragPageIdx = pageIdxFromScrollClientY(e.clientY, t);
      updateStageScrollbar(t, sbDragPageIdx);
      showScrollTip(t, sbDragPageIdx);
      $('pageInput').value = sbDragPageIdx + 1;
      if (thumbListMeta.tabId === t.id && thumbListMeta.cards[sbDragPageIdx]) {
        const sbBody = $('sbBody');
        const c = thumbListMeta.cards[sbDragPageIdx];
        suppressThumbScrollUntil = Date.now() + 80;
        sbBody.scrollTop = Math.max(0, c.offsetTop - (sbBody.clientHeight - c.offsetHeight) * 0.5);
      }
    });
    $('stageScrollbar').addEventListener('wheel', (e) => {
      const t = activeTab();
      if (!t || t.pageCount <= 1) return;
      e.preventDefault();
      const next = Math.max(0, Math.min(t.pageCount - 1, t.pageIndex + (e.deltaY > 0 ? 1 : -1)));
      if (next !== t.pageIndex) loadTabPage(t, next, false, { preserveZoom: true, quietBusy: true });
    }, { passive: false });
    $('btnZoomIn').addEventListener('click', () => zoomAt(viewW * 0.5, viewH * 0.5, 1.35));
    $('btnZoomOut').addEventListener('click', () => zoomAt(viewW * 0.5, viewH * 0.5, 1 / 1.35));
    $('btnFitPage').addEventListener('click', () => fitPage(activeTab()));
    $('btnFitWidth').addEventListener('click', () => fitWidth(activeTab()));
    $('zoomBtn').addEventListener('click', (e) => { e.stopPropagation(); toggleZoomMenu(); });
    $('zoomMenu').addEventListener('click', (e) => {
      const opt = e.target.closest && e.target.closest('.zoom-opt');
      if (!opt) return;
      const val = opt.dataset.zoom;
      closeZoomMenu();
      const t = activeTab(); if (!t) return;
      if (val === 'fit') fitPage(t);
      else if (val === 'width') fitWidth(t);
      else {
        const z = parseFloat(val);
        if (Number.isFinite(z)) zoomAt(viewW * 0.5, viewH * 0.5, z / (t.view.zoom || 1));
      }
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest || (!e.target.closest('#zoomDd') && !e.target.closest('#zoomMenu'))) closeZoomMenu();
    });
    $('btnRotCW').addEventListener('click', () => { const t = activeTab(); if (!t) return; t.userRot = ((t.userRot || 0) + 90) % 360; t._mmCache = null; fitPage(t); });
    $('btnRotCCW').addEventListener('click', () => { const t = activeTab(); if (!t) return; t.userRot = ((t.userRot || 0) + 270) % 360; t._mmCache = null; fitPage(t); });
    $('btnPanTool').addEventListener('click', () => { state.measureActive = false; state.pageLocked = false; state.textTool = false; canvas.classList.remove('measuring', 'text-tool'); updateToolbarState(); scheduleRender(); });
    $('btnLockPage').addEventListener('click', () => {
      state.pageLocked = !state.pageLocked;
      if (state.pageLocked) {
        state.measureActive = false;
        canvas.classList.remove('measuring');
        const t = activeTab();
        if (t) centerLockPage(t, true);
        showToast('🔒 पेज लॉक — फ़्री मूव बंद, ज़ूम चालू');
      } else {
        showToast('🔓 पेज अनलॉक — फ़्री मूव चालू');
      }
      updateToolbarState();
      scheduleRender();
    });
    $('btnModeVector').addEventListener('click', () => switchMode('vector'));
    $('btnModeRaster').addEventListener('click', () => switchMode('raster'));
    $('btnPaperTheme').addEventListener('click', togglePaperTheme);
    $('btnMinimap').addEventListener('click', () => { state.showMinimap = !state.showMinimap; updateToolbarState(); scheduleRender(); });
    $('btnHideMinimap').addEventListener('click', () => { state.showMinimap = false; updateToolbarState(); scheduleRender(); });

    // Inline Search
    $('searchInput').addEventListener('input', (e) => runSearch(e.target.value));
    $('searchInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const t = activeTab(); if (t) jumpToMatch(t.searchIdx + (e.shiftKey ? -1 : 1)); }
      else if (e.key === 'Escape') { $('searchInput').value = ''; runSearch(''); $('searchInput').blur(); }
    });
    $('btnSearchNext').addEventListener('click', () => { const t = activeTab(); if (t) jumpToMatch(t.searchIdx + 1); });
    $('btnSearchPrev').addEventListener('click', () => { const t = activeTab(); if (t) jumpToMatch(t.searchIdx - 1); });
    $('btnSearchClear').addEventListener('click', () => { $('searchInput').value = ''; runSearch(''); });

    // Measure
    $('btnMeasure').addEventListener('click', () => {
      state.measureActive = !state.measureActive;
      if (state.measureActive) { state.textTool = false; canvas.classList.remove('text-tool'); }
      const t = activeTab(); if (t) t.measurePts = [];
      canvas.classList.toggle('measuring', state.measureActive);
      $('measureVal').textContent = '';
      $('measureHint').textContent = '📏 बिंदु #1 पर क्लिक करें';
      updateToolbarState(); scheduleRender();
    });
    $('btnMeasureClear').addEventListener('click', () => {
      state.measureActive = false; canvas.classList.remove('measuring');
      const t = activeTab(); if (t) t.measurePts = [];
      updateToolbarState(); scheduleRender();
    });
    $('btnCalibrate').addEventListener('click', () => {
      const t = activeTab();
      if (!t || !t.measurePts || t.measurePts.length < 2) { showToast('पहले 2 बिंदुओं को नापें, फिर वास्तविक दूरी (m) डालें'); return; }
      const dPt = Math.hypot(t.measurePts[1].x - t.measurePts[0].x, t.measurePts[1].y - t.measurePts[0].y);
      if (dPt < 0.5) return;
      const m = parseFloat(prompt('इन दोनों बिंदुओं की वास्तविक दूरी (मीटर में) लिखें:', '100'));
      if (Number.isFinite(m) && m > 0) { t.customMetersPerPt = m / dPt; $('measureVal').textContent = formatDistance(dPt, t); scheduleRender(); showToast(`✅ स्केल सेट (${m} m)`); }
    });

    // 60 FPS Canvas Mouse & Wheel
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const tab = activeTab();
      if (!tab) return;
      if (e.ctrlKey || !isMultiPage(tab)) {
        zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.24 : (1 / 1.24));
        return;
      }
      // Multi-page PDF: wheel scrolls through the pages (Shift + wheel = sideways)
      const unit = e.deltaMode === 1 ? 32 : (e.deltaMode === 2 ? viewH * 0.9 : 1);
      let dx = (e.deltaX || 0) * unit, dy = (e.deltaY || 0) * unit;
      if (e.shiftKey && !dx) { dx = dy; dy = 0; }
      tab.view.x -= dx;
      tab.view.y -= dy;
      afterScroll(tab, true);
    }, { passive: false });

    canvas.addEventListener('mousedown', (e) => {
      const tab = activeTab(); if (!tab) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      if (state.measureActive && e.button === 0) {
        const w = screenToWorld(sx, sy, tab);
        if (!tab.measurePts || tab.measurePts.length >= 2) {
          tab.measurePts = [w]; $('measureHint').textContent = '📏 बिंदु #2 पर क्लिक करें'; $('measureVal').textContent = '';
        } else {
          tab.measurePts.push(w);
          const dPt = Math.hypot(tab.measurePts[1].x - tab.measurePts[0].x, tab.measurePts[1].y - tab.measurePts[0].y);
          $('measureHint').textContent = '📏 दूरी:'; $('measureVal').textContent = formatDistance(dPt, tab);
        }
        scheduleRender(); return;
      }
      if (state.textTool && e.button === 0) {
        const pt = rawPointAt(tab, sx, sy);
        const tl = pageLetters(tab);
        const k = pt ? letterAt(tl, pt.x, pt.y) : -1;
        if (k < 0) { clearTextSelection(); return; }
        if (e.detail >= 2) { const [a, b] = wordAround(tl, k); setTextSelection(tab, a, b); tselDrag = null; return; }
        if (e.shiftKey && selValid(tab)) { setTextSelection(tab, tsel.a <= k ? tsel.a : tsel.b, k); tselDrag = { anchor: tsel.a <= k ? tsel.a : tsel.b }; return; }
        tselDrag = { anchor: k };
        setTextSelection(tab, k, k);
        return;
      }
      if (e.button === 0) clickStart = { x: e.clientX, y: e.clientY, sx, sy };
      if ((e.button === 0 || e.button === 1) && !state.pageLocked) {
        dragging = true;
        dragStart = { x: e.clientX, y: e.clientY };
        dragViewStart = { x: tab.view.x, y: tab.view.y };
        canvas.classList.add('dragging');
      }
    });

    root.addEventListener('mousemove', (e) => {
      const tab = activeTab(); if (!tab) return;
      if (sbDragging) {
        sbDragPageIdx = pageIdxFromScrollClientY(e.clientY, tab);
        updateStageScrollbar(tab, sbDragPageIdx);
        showScrollTip(tab, sbDragPageIdx);
        $('pageInput').value = sbDragPageIdx + 1;
        if (thumbListMeta.tabId === tab.id && thumbListMeta.cards[sbDragPageIdx]) {
          const sbBody = $('sbBody');
          const c = thumbListMeta.cards[sbDragPageIdx];
          suppressThumbScrollUntil = Date.now() + 80;
          sbBody.scrollTop = Math.max(0, c.offsetTop - (sbBody.clientHeight - c.offsetHeight) * 0.5);
        }
        clearTimeout(sbDragTimer);
        sbDragTimer = setTimeout(() => {
          const cur = activeTab();
          if (cur && cur.id === tab.id && cur.pageIndex !== sbDragPageIdx) {
            loadTabPage(cur, sbDragPageIdx, false, { preserveZoom: true, quietBusy: true });
          }
        }, 120);
        return;
      }
      if (tselDrag) {
        const rect = canvas.getBoundingClientRect();
        const pt = rawPointAt(tab, e.clientX - rect.left, e.clientY - rect.top);
        if (pt) {
          const k = letterAt(pageLetters(tab), pt.x, pt.y);
          if (k >= 0) setTextSelection(tab, tselDrag.anchor, k);
        }
        return;
      }
      if (!dragging && !state.measureActive && !state.textTool && e.target === canvas) {
        const rect = canvas.getBoundingClientRect();
        canvas.classList.toggle('over-link', Boolean(linkAt(tab, e.clientX - rect.left, e.clientY - rect.top)));
      }
      if (dragging && dragStart && dragViewStart) {
        tab.view.x = dragViewStart.x + (e.clientX - dragStart.x);
        tab.view.y = dragViewStart.y + (e.clientY - dragStart.y);
        if (isMultiPage(tab)) {
          const before = tab.view.y;
          clampEnds(tab);
          if (tab.view.y !== before) dragViewStart.y += tab.view.y - before;
          maybeSwitchPage(tab);
        }
        scheduleRender(); return;
      }
      if (mmDragging) { jumpFromMinimap(e); return; }
      if (state.measureActive && tab.measurePts && tab.measurePts.length === 1) {
        const rect = canvas.getBoundingClientRect();
        mouseWorld = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, tab);
        scheduleRender();
      }
    });

    root.addEventListener('mouseup', (e) => {
      if (tselDrag) { tselDrag = null; return; }
      // A plain click (no drag) on a web link asks before opening it in the browser
      const cs = clickStart;
      clickStart = null;
      if (cs && e && e.button === 0 && Math.hypot(e.clientX - cs.x, e.clientY - cs.y) < 4) {
        const t = activeTab();
        const uri = t ? linkAt(t, cs.sx, cs.sy) : '';
        if (uri) openLinkDialog(uri);
        else if (tsel) clearTextSelection();
      }
      if (sbDragging) {
        sbDragging = false;
        clearTimeout(sbDragTimer);
        sbThumb.classList.remove('dragging');
        sbTip.classList.add('hidden');
        const t = activeTab();
        if (t && t.pageIndex !== sbDragPageIdx) {
          loadTabPage(t, sbDragPageIdx, false, { preserveZoom: true });
        }
      }
      if (dragging) { dragging = false; canvas.classList.remove('dragging'); scheduleRender(); scheduleHdPatch(); }
      if (mmDragging) { mmDragging = false; scheduleHdPatch(); }
    });
    canvas.addEventListener('dblclick', () => { if (!state.measureActive && !state.textTool) fitPage(activeTab()); });

    // Text tool (T): drag over text to select it letter by letter; double-click selects a word
    const setTextTool = (on) => {
      state.textTool = Boolean(on);
      if (state.textTool) { state.measureActive = false; canvas.classList.remove('measuring'); }
      canvas.classList.toggle('text-tool', state.textTool);
      if (!state.textTool) tselDrag = null;
      updateToolbarState(); scheduleRender();
    };
    $('btnTextTool').addEventListener('click', () => setTextTool(!state.textTool));
    $('selCopy').addEventListener('click', () => { copySelection(); clearTextSelection(); });
    $('selAll').addEventListener('click', () => { const t = activeTab(); if (t) selectWholePage(t); });
    $('selClose').addEventListener('click', clearTextSelection);
    $('linkOpen').addEventListener('click', openLinkPending);
    $('linkCopy').addEventListener('click', () => {
      const u = linkPending;
      $('linkDlg').classList.add('hidden');
      if (u && navigator.clipboard) navigator.clipboard.writeText(u).then(() => showToast(state.lang === 'en' ? 'Link copied' : 'लिंक कॉपी हो गया', 1400), () => {});
    });
    $('linkCancel').addEventListener('click', () => { linkPending = ''; $('linkDlg').classList.add('hidden'); });
    root.__fpSetTextTool = setTextTool;

    const jumpFromMinimap = (e) => {
      const tab = activeTab(); if (!tab || !tab._mmTransform) return;
      const rect = mmCanvas.getBoundingClientRect();
      const mt = tab._mmTransform;
      const wx = (e.clientX - rect.left - mt.ox) / mt.sc;
      const wy = (e.clientY - rect.top - mt.oy) / mt.sc;
      tab.view.x = viewW * 0.5 - wx * tab.view.zoom;
      tab.view.y = viewH * 0.5 - wy * tab.view.zoom;
      scheduleRender();
    };
    mmCanvas.addEventListener('mousedown', (e) => { mmDragging = true; jumpFromMinimap(e); });

    // --- 60 FPS Mobile Touch Gestures (Pinch-to-Zoom, 1-Finger Pan, Double-Tap Fit, Touch Scrollbar & Minimap) ---
    let touchPanning = false, touchPinching = false;
    let tStartX = 0, tStartY = 0, tViewStartX = 0, tViewStartY = 0;
    let pinchStartDist = 0, pinchStartZoom = 1, pinchWorldX = 0, pinchWorldY = 0;
    let lastTapTime = 0, lastTapX = 0, lastTapY = 0;

    canvas.addEventListener('touchstart', (e) => {
      const tab = activeTab(); if (!tab) return;
      if (e.touches.length === 1) {
        e.preventDefault();
        const t0 = e.touches[0];
        const rect = canvas.getBoundingClientRect();
        const sx = t0.clientX - rect.left, sy = t0.clientY - rect.top;
        if (state.measureActive) {
          const w = screenToWorld(sx, sy, tab);
          if (!tab.measurePts || tab.measurePts.length >= 2) {
            tab.measurePts = [w]; $('measureHint').textContent = '📏 बिंदु #2 पर टैप करें'; $('measureVal').textContent = '';
          } else {
            tab.measurePts.push(w);
            const dPt = Math.hypot(tab.measurePts[1].x - tab.measurePts[0].x, tab.measurePts[1].y - tab.measurePts[0].y);
            $('measureHint').textContent = '📏 दूरी:'; $('measureVal').textContent = formatDistance(dPt, tab);
          }
          scheduleRender(); return;
        }
        const now = Date.now();
        if (now - lastTapTime < 300 && Math.hypot(t0.clientX - lastTapX, t0.clientY - lastTapY) < 28) {
          clearTimeout(mSingleTapTimer);
          lastTapTime = 0;
          if (isAndroidMode) {
            const d = pageDims(tab);
            const fitZ = Math.min((effStageW(tab) - 24) / Math.max(10, d.w), (viewH - 24) / Math.max(10, d.h));
            if (tab.view.zoom > fitZ * 1.45) fitPage(tab);
            else zoomAt(sx, sy, (fitZ * 2.5) / Math.max(0.05, tab.view.zoom));
          } else {
            fitPage(tab);
          }
          return;
        }
        lastTapTime = now; lastTapX = t0.clientX; lastTapY = t0.clientY;
        touchPinching = false;
        if (!state.pageLocked) {
          touchPanning = true;
          tStartX = t0.clientX; tStartY = t0.clientY;
          tViewStartX = tab.view.x; tViewStartY = tab.view.y;
        }
      } else if (e.touches.length >= 2) {
        e.preventDefault();
        touchPanning = false;
        touchPinching = true;
        const a = e.touches[0], b = e.touches[1];
        const rect = canvas.getBoundingClientRect();
        const mx = (a.clientX + b.clientX) * 0.5 - rect.left;
        const my = (a.clientY + b.clientY) * 0.5 - rect.top;
        pinchStartDist = Math.max(10, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY));
        pinchStartZoom = tab.view.zoom || 1;
        pinchWorldX = (mx - tab.view.x) / pinchStartZoom;
        pinchWorldY = (my - tab.view.y) / pinchStartZoom;
      }
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
      const tab = activeTab(); if (!tab) return;
      if (touchPinching && e.touches.length >= 2) {
        e.preventDefault();
        const a = e.touches[0], b = e.touches[1];
        const rect = canvas.getBoundingClientRect();
        const mx = (a.clientX + b.clientX) * 0.5 - rect.left;
        const my = (a.clientY + b.clientY) * 0.5 - rect.top;
        const dist = Math.max(10, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY));
        const newZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, pinchStartZoom * (dist / pinchStartDist)));
        tab.view.zoom = newZ;
        if (state.pageLocked) {
          const d = pageDims(tab);
          tab.view.x = (effStageW(tab) - d.w * newZ) * 0.5;
          tab.view.y = (d.h * newZ <= viewH - 24) ? (viewH - d.h * newZ) * 0.5 : (my - pinchWorldY * newZ);
        } else {
          tab.view.x = mx - pinchWorldX * newZ;
          tab.view.y = my - pinchWorldY * newZ;
        }
        updateZoomReadout();
        scheduleRender();
      } else if (touchPanning && e.touches.length === 1 && !state.pageLocked) {
        e.preventDefault();
        const t0 = e.touches[0];
        tab.view.x = tViewStartX + (t0.clientX - tStartX);
        tab.view.y = tViewStartY + (t0.clientY - tStartY);
        scheduleRender();
      }
    }, { passive: false });

    const endTouch = (e) => {
      if (isAndroidMode && touchPanning && !touchPinching && e && e.changedTouches && e.changedTouches.length === 1) {
        const ct = e.changedTouches[0];
        if (Math.hypot(ct.clientX - tStartX, ct.clientY - tStartY) < 8) {
          clearTimeout(mSingleTapTimer);
          mSingleTapTimer = setTimeout(() => {
            if (!mSearchOpen && activeTab()) {
              mImmersive = !mImmersive;
              syncAndroidChrome();
            }
          }, 270);
        }
      }
      if (touchPanning || touchPinching) {
        touchPanning = false; touchPinching = false;
        scheduleRender(); scheduleHdPatch();
      }
    };
    canvas.addEventListener('touchend', endTouch, { passive: true });
    canvas.addEventListener('touchcancel', endTouch, { passive: true });

    // Touch scrubbing on Right-Side Page Scrollbar
    sbTrack.addEventListener('touchstart', (e) => {
      const t = activeTab(); if (!t || t.pageCount <= 1 || !e.touches.length) return;
      e.preventDefault();
      sbDragging = true;
      sbThumb.classList.add('dragging');
      sbDragPageIdx = pageIdxFromScrollClientY(e.touches[0].clientY, t);
      updateStageScrollbar(t, sbDragPageIdx);
      showScrollTip(t, sbDragPageIdx);
      $('pageInput').value = sbDragPageIdx + 1;
    }, { passive: false });
    sbTrack.addEventListener('touchmove', (e) => {
      const t = activeTab(); if (!sbDragging || !t || !e.touches.length) return;
      e.preventDefault();
      sbDragPageIdx = pageIdxFromScrollClientY(e.touches[0].clientY, t);
      updateStageScrollbar(t, sbDragPageIdx);
      showScrollTip(t, sbDragPageIdx);
      $('pageInput').value = sbDragPageIdx + 1;
      clearTimeout(sbDragTimer);
      sbDragTimer = setTimeout(() => {
        const cur = activeTab();
        if (cur && cur.id === t.id && cur.pageIndex !== sbDragPageIdx) {
          loadTabPage(cur, sbDragPageIdx, false, { preserveZoom: true, quietBusy: true });
        }
      }, 130);
    }, { passive: false });
    sbTrack.addEventListener('touchend', () => {
      if (!sbDragging) return;
      sbDragging = false; clearTimeout(sbDragTimer);
      sbThumb.classList.remove('dragging'); sbTip.classList.add('hidden');
      const t = activeTab();
      if (t && t.pageIndex !== sbDragPageIdx) loadTabPage(t, sbDragPageIdx, false, { preserveZoom: true });
    }, { passive: true });

    // Touch support on Minimap
    mmCanvas.addEventListener('touchstart', (e) => {
      if (!e.touches.length) return;
      e.preventDefault();
      jumpFromMinimap(e.touches[0]);
    }, { passive: false });
    mmCanvas.addEventListener('touchmove', (e) => {
      if (!e.touches.length) return;
      e.preventDefault();
      jumpFromMinimap(e.touches[0]);
    }, { passive: false });

    // Dedicated Android Smartphone Controls (Home FAB, Back, Magnifying-Glass Search, Network-Topology Share, Page Jump)
    if ($('mFabOpen')) $('mFabOpen').addEventListener('click', triggerOpen);
    if ($('mBtnBack')) $('mBtnBack').addEventListener('click', () => {
      const t = activeTab();
      if (t) closeTab(t.id);
      mImmersive = false;
      setAndroidSearchOpen(false);
      syncAndroidChrome();
    });
    if ($('mBtnSearch')) $('mBtnSearch').addEventListener('click', () => setAndroidSearchOpen(true));
    if ($('mBtnSearchClose')) $('mBtnSearchClose').addEventListener('click', () => setAndroidSearchOpen(false));
    if ($('mSearchInput')) {
      $('mSearchInput').addEventListener('input', (e) => runSearch(e.target.value));
      $('mSearchInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); const t = activeTab(); if (t) jumpToMatch(t.searchIdx + 1); }
        else if (e.key === 'Escape') setAndroidSearchOpen(false);
      });
    }
    if ($('mBtnSearchPrev')) $('mBtnSearchPrev').addEventListener('click', () => { const t = activeTab(); if (t) jumpToMatch(t.searchIdx - 1); });
    if ($('mBtnSearchNext')) $('mBtnSearchNext').addEventListener('click', () => { const t = activeTab(); if (t) jumpToMatch(t.searchIdx + 1); });
    if ($('mBtnSearchClear')) $('mBtnSearchClear').addEventListener('click', () => {
      if ($('mSearchInput')) $('mSearchInput').value = '';
      if ($('mSearchCount')) $('mSearchCount').textContent = '';
      runSearch('');
    });
    if ($('mBtnShare')) $('mBtnShare').addEventListener('click', () => {
      const t = activeTab();
      if (!t) return;
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.sharePdf === 'function' && t.androidPdfId) {
        root.FastPlanAndroid.sharePdf(String(t.androidPdfId), t.name || 'Document.pdf');
      } else {
        showToast('शेयर शीट केवल Android ऐप में उपलब्ध है');
      }
    });
    if ($('mPagePill')) $('mPagePill').addEventListener('click', () => {
      const t = activeTab();
      if (!t || (t.pageCount || 1) <= 1) return;
      $('mJumpInput').value = String((t.pageIndex || 0) + 1);
      $('mJumpMax').textContent = `/ ${t.pageCount}`;
      $('mJumpSheet').classList.remove('hidden');
      setTimeout(() => { $('mJumpInput').focus(); $('mJumpInput').select(); }, 30);
    });
    const closeJumpSheet = () => { if ($('mJumpSheet')) $('mJumpSheet').classList.add('hidden'); };
    const execJumpSheet = () => {
      const t = activeTab();
      if (!t) { closeJumpSheet(); return; }
      const num = parseInt(String($('mJumpInput').value || '').replace(/[^\d]/g, ''), 10);
      closeJumpSheet();
      if (Number.isFinite(num)) {
        const idx = Math.max(0, Math.min(t.pageCount - 1, num - 1));
        if (idx !== t.pageIndex) loadTabPage(t, idx, false, { preserveZoom: true });
      }
    };
    if ($('mJumpCancel')) $('mJumpCancel').addEventListener('click', closeJumpSheet);
    if ($('mJumpGo')) $('mJumpGo').addEventListener('click', execJumpSheet);
    if ($('mJumpInput')) $('mJumpInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); execJumpSheet(); } });
    if ($('mJumpSheet')) $('mJumpSheet').addEventListener('click', (e) => { if (e.target === $('mJumpSheet')) closeJumpSheet(); });

    // Keyboard shortcuts
    root.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('searchInput').focus(); $('searchInput').select(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); triggerOpen(); return; }
      if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'SELECT')) return;
      const t = activeTab();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selValid(t)) { e.preventDefault(); copySelection(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && t && (state.textTool || selValid(t))) { e.preventDefault(); selectWholePage(t); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape' && !$('linkDlg').classList.contains('hidden')) { $('linkCancel').click(); return; }
      if (e.key === 'Escape' && tsel) { clearTextSelection(); return; }
      if (e.key.toLowerCase() === 't' && root.__fpSetTextTool) { root.__fpSetTextTool(!state.textTool); return; }
      if (e.key === '+' || e.key === '=') zoomAt(viewW * 0.5, viewH * 0.5, 1.3);
      else if (e.key === '-') zoomAt(viewW * 0.5, viewH * 0.5, 1 / 1.3);
      else if (e.key === '0') fitPage(t);
      else if (e.key.toLowerCase() === 'm') { state.showMinimap = !state.showMinimap; updateToolbarState(); scheduleRender(); }
      else if (e.key.toLowerCase() === 'l') { state.activePanel = 'layers'; state.sidebarOpen = true; renderSidebar(); setTimeout(() => resizeCanvas(true), 20); }
      else if (e.key.toLowerCase() === 'r' && t) { t.userRot = ((t.userRot || 0) + 90) % 360; t._mmCache = null; fitPage(t); }
      else if (e.key === 'PageDown' && t && t.pageIndex < t.pageCount - 1) loadTabPage(t, t.pageIndex + 1, false, { preserveZoom: true });
      else if (e.key === 'PageUp' && t && t.pageIndex > 0) loadTabPage(t, t.pageIndex - 1, false, { preserveZoom: true });
      else if (e.key === 'Escape') {
        const zm = $('zoomMenu');
        if (zm && !zm.classList.contains('hidden')) { closeZoomMenu(); return; }
        if (state.measureActive) $('btnMeasureClear').click();
        else { $('searchInput').value = ''; runSearch(''); }
      }
    });
  }

  // Android Native Streaming Bridge (serves PDFs directly via https://appassets.androidplatform.net/pdf/<id>)
  root.__fpOpenAndroidPdf = async function (pdfId, fileName) {
    try {
      const sp = $('mSplash');
      if (sp) sp.classList.add('fade-out');
      setBusy(true, `"${fileName || 'Document.pdf'}" लोड हो रही है…`);
      const resp = await fetch(`/pdf/${encodeURIComponent(String(pdfId))}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = new Uint8Array(await resp.arrayBuffer());
      await openPdfBytes(fileName || 'Document.pdf', buf, String(pdfId));
    } catch (err) {
      setBusy(false);
      showToast(`PDF खोलने में त्रुटि: ${err && err.message ? err.message : err}`);
    }
  };

  root.__fpHandleAndroidBack = function () {
    const js = $('mJumpSheet');
    if (js && !js.classList.contains('hidden')) { js.classList.add('hidden'); return 'handled'; }
    if (mSearchOpen) { setAndroidSearchOpen(false); return 'handled'; }
    const t = activeTab();
    if (t) {
      closeTab(t.id);
      mImmersive = false;
      syncAndroidChrome();
      return 'handled';
    }
    return 'exit';
  };

  async function bootstrap() {
    if (isAndroidMode) {
      const sp = $('mSplash');
      if (sp) {
        const hideSplash = () => sp.classList.add('fade-out');
        sp.addEventListener('click', hideSplash, { once: true });
        const launchedWithPdf = Boolean(root.FastPlanAndroid && typeof root.FastPlanAndroid.wasLaunchedWithPdf === 'function' && root.FastPlanAndroid.wasLaunchedWithPdf());
        if (launchedWithPdf) hideSplash();
        else setTimeout(hideSplash, 1650);
      }
    }
    try {
      renderSidebar();
      resizeCanvas(false);
      wireEvents();
    } catch (err) {
      showToast(`Init warning: ${err && err.message ? err.message : err}`);
    }
    if (isAndroidMode) {
      syncAndroidChrome();
      if (root.FastPlanAndroid && typeof root.FastPlanAndroid.onReady === 'function') {
        try { root.FastPlanAndroid.onReady(); } catch (_) {}
      }
    }
    const invoke = getTauriInvoke();
    if (invoke) {
      try { await invoke('show_main_window'); } catch (_) {}
      setTimeout(() => resizeCanvas(true), 120);
      try {
        const openPaths = async (paths) => {
          if (!Array.isArray(paths)) return;
          for (let i = 0; i < paths.length; i++) {
            const p = String(paths[i] || '');
            const fname = p.split(/[\\/]/).pop() || 'document.pdf';
            try {
              const raw = await invoke('read_local_pdf_bytes', { path: p });
              if (raw && (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw))) {
                const u8 = raw instanceof Uint8Array ? raw : (raw instanceof ArrayBuffer ? new Uint8Array(raw) : new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
                if (u8.length > 0) { await openPdfBytes(fname, u8); continue; }
              }
            } catch (_) {}
            const resp = await invoke('read_local_pdf', { path: p });
            if (resp && resp.ok && resp.base64Data) {
              await openPdfBytes(resp.name, base64ToUint8(resp.base64Data));
            }
          }
        };
        // Single window: a PDF opened while the app is already running (double-click / Open With)
        // arrives here and opens as a new tab instead of a second window.
        const ev = root.__TAURI__ && root.__TAURI__.event;
        if (ev && typeof ev.listen === 'function') {
          ev.listen('open-files', (e) => { openPaths(e && e.payload); });
        }
        await openPaths(await invoke('get_launch_files'));
      } catch (_) {}
    }
  }

  bootstrap();
})(typeof window !== 'undefined' ? window : this);
