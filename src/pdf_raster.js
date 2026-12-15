/**
 * FastPlanPDF v1.0 — Local Offline HD Raster PDF Engine (powered by bundled pdf.js)
 * Provides instant base-canvas 60 FPS pan/zoom + crisp HD viewport patch re-rendering
 * at high zoom + full text extraction for Ctrl+F search on scanned/complex/Hindi PDFs!
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FP = root.FP || {};
  root.FP.RasterEngine = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  function initWorker() {
    if (root.pdfjsLib && root.pdfjsLib.GlobalWorkerOptions) {
      root.pdfjsLib.GlobalWorkerOptions.workerSrc = 'src/vendor/pdf.worker.min.js';
    }
  }

  async function openDocument(uint8Bytes) {
    if (!root.pdfjsLib) return null;
    initWorker();
    // Pass a clean copy because pdf.js transfers the ArrayBuffer to its worker!
    const copy = new Uint8Array(uint8Bytes.length);
    copy.set(uint8Bytes);
    const task = root.pdfjsLib.getDocument({ data: copy, verbosity: 0, isEvalSupported: false });
    return await task.promise;
  }

  /**
   * Render a fast full-page base canvas (~2400px max side) + extract searchable text items
   */
  async function renderBasePage(pdfDoc, pageIndex) {
    const page = await pdfDoc.getPage((pageIndex || 0) + 1);
    const vp1 = page.getViewport({ scale: 1.0 });
    const pageW = vp1.width;
    const pageH = vp1.height;
    const maxDim = Math.max(pageW, pageH);
    const baseScale = Math.min(3.0, Math.max(0.75, 2400 / Math.max(100, maxDim)));
    const vp = page.getViewport({ scale: baseScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: vp }).promise;

    // Extract searchable text items in page-point coordinates (Y-down matching vector engine!)
    const texts = [];
    try {
      const tc = await page.getTextContent();
      for (let i = 0; i < (tc.items || []).length; i++) {
        const it = tc.items[i];
        const str = String(it.str || '').trim();
        if (!str || !Array.isArray(it.transform) || it.transform.length < 6) continue;
        // Text position through the page viewport (handles /Rotate and MediaBox offsets)
        const m = root.pdfjsLib.Util.transform(vp1.transform, it.transform);
        const x = m[4];
        const y = m[5];
        const fontSize = Math.max(3, Math.hypot(m[2], m[3]) || it.height || 10);
        const angleRad = Math.atan2(m[1], m[0]);
        texts.push({ text: str, lc: str.toLowerCase(), x, y, fontSize, angleRad, w: Math.abs(it.width || 0), layer: 'PDF' });
      }
    } catch (_) {}

    // Web links (Link annotations with a URL), in the same page coordinates
    const links = [];
    try {
      const anns = await page.getAnnotations({ intent: 'display' });
      for (const a of anns || []) {
        const uri = String((a && a.subtype === 'Link' && (a.url || a.unsafeUrl)) || '').trim();
        if (!uri || uri.length > 2048 || !/^(https?:\/\/|mailto:)/i.test(uri) || !Array.isArray(a.rect)) continue;
        const r = vp1.convertToViewportRectangle(a.rect);
        links.push({ x0: Math.min(r[0], r[2]), y0: Math.min(r[1], r[3]), x1: Math.max(r[0], r[2]), y1: Math.max(r[1], r[3]), uri });
      }
    } catch (_) {}

    return { page, pageIndex: pageIndex || 0, pageW, pageH, baseScale, canvas, texts, links, hdPatch: null, _activeRenderTask: null };
  }

  /**
   * Render a razor-sharp HD patch ONLY for the visible viewport rectangle when zoomed in!
   */
  async function renderHdViewportPatch(rasterPage, worldRect, screenW, screenH, viewZoom, dpr) {
    if (!rasterPage || !rasterPage.page) return null;
    const targetScale = Math.min(240.0, viewZoom * Math.min(2, dpr || 1));
    if (targetScale <= rasterPage.baseScale * 1.18) return null; // Base canvas is already sharper!

    // Cancel any previous in-flight HD render so rapid zoom/pan stays instant
    if (rasterPage._activeRenderTask) {
      try { rasterPage._activeRenderTask.cancel(); } catch (_) {}
      rasterPage._activeRenderTask = null;
    }

    const x0 = Math.max(0, worldRect.minX);
    const y0 = Math.max(0, worldRect.minY);
    const x1 = Math.min(rasterPage.pageW, worldRect.maxX);
    const y1 = Math.min(rasterPage.pageH, worldRect.maxY);
    if (x1 - x0 < 0.5 || y1 - y0 < 0.5) return null;

    const rawW = (x1 - x0) * targetScale;
    const rawH = (y1 - y0) * targetScale;
    const capMul = Math.min(1.0, 2600 / Math.max(1, rawW, rawH));
    const effScale = targetScale * capMul;

    const pw = Math.max(2, Math.round((x1 - x0) * effScale));
    const ph = Math.max(2, Math.round((y1 - y0) * effScale));
    const canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pw, ph);

    const vp = rasterPage.page.getViewport({
      scale: effScale,
      offsetX: -x0 * effScale,
      offsetY: -y0 * effScale
    });

    const task = rasterPage.page.render({ canvasContext: ctx, viewport: vp });
    rasterPage._activeRenderTask = task;
    try {
      await task.promise;
      if (rasterPage._activeRenderTask === task) rasterPage._activeRenderTask = null;
      return { canvas, minX: x0, minY: y0, maxX: x1, maxY: y1, scale: effScale };
    } catch (err) {
      return null;
    }
  }

  return {
    openDocument,
    renderBasePage,
    renderHdViewportPatch
  };
});
