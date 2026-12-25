/**
 * FastPlanPDF v1.1 — Local Offline HD Raster PDF Engine (powered by bundled pdf.js + Giant-JPEG Tiled Engine)
 * Provides instant base-canvas 60 FPS pan/zoom + crisp HD viewport patch re-rendering
 * at high zoom + full text extraction for Ctrl+F search on scanned/complex/Hindi PDFs,
 * AND streaming tiled rendering for oversized scanned maps (e.g. 20,556 x 27,960 px / 574 MP)!
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FP = root.FP || {};
  root.FP.RasterEngine = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  function getGiantEngine() {
    return (root.FP && root.FP.GiantJpegEngine) || (typeof require === 'function' ? require('./pdf_giant_jpeg.js') : null);
  }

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

  function isDctOnlyFilter(filters) {
    if (!Array.isArray(filters) || filters.length !== 1) return false;
    const f = String(filters[0] || '').replace(/^\//, '');
    return f === 'DCTDecode' || f === 'DCT';
  }

  /**
   * Quick O(objects) check whether a parsed PdfCore document contains any giant image XObject.
   */
  function docHasGiantImage(vecDoc) {
    const Giant = getGiantEngine();
    if (!Giant || !vecDoc || !vecDoc.objects) return false;
    if (typeof vecDoc._hasGiantImage === 'boolean') return vecDoc._hasGiantImage;
    let found = false;
    vecDoc.objects.forEach((entry) => {
      if (found || !entry || !entry.val || entry.val.Subtype !== '/Image') return;
      const w = Number(vecDoc.resolve(entry.val.Width)) || 0;
      const h = Number(vecDoc.resolve(entry.val.Height)) || 0;
      if (Giant.isGiantDimensions(w, h)) found = true;
    });
    vecDoc._hasGiantImage = found;
    return found;
  }

  /**
   * Check whether a page contains giant baseline JPEG image(s) that should bypass pdf.js
   * and render directly via the low-RAM streaming tiled GiantJpegEngine.
   */
  function canHandleGiantPage(vecDoc, vecPage) {
    const Giant = getGiantEngine();
    if (!Giant || !vecDoc || !vecDoc.bytes || !vecPage || !Array.isArray(vecPage.images) || !vecPage.images.length) {
      return false;
    }
    let hasGiant = false;
    for (let i = 0; i < vecPage.images.length; i++) {
      const im = vecPage.images[i];
      if (!im || !im.entry || im.entry.streamStart < 0 || im.entry.streamEnd <= im.entry.streamStart) return false;
      if (im.hasSMask || !isDctOnlyFilter(im.filters)) return false;
      if (Giant.isGiantDimensions(im.width, im.height)) hasGiant = true;
    }
    if (!hasGiant) return false;
    // Verify JPEG headers parse cleanly (baseline/extended sequential SOF0/SOF1)
    for (let i = 0; i < vecPage.images.length; i++) {
      const im = vecPage.images[i];
      if (!im._parsedJpeg) {
        const slice = vecDoc.bytes.subarray(im.entry.streamStart, im.entry.streamEnd);
        im._parsedJpeg = Giant.parseJpeg(slice, { decode: im.decode });
      }
      if (!im._parsedJpeg || !im._parsedJpeg.ok) return false;
    }
    return true;
  }

  function makeTempCanvasFromRgba(rgba, w, h) {
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const tctx = tmp.getContext('2d');
    const imgData = (typeof ImageData !== 'undefined')
      ? new ImageData(rgba, w, h)
      : (() => { const d = tctx.createImageData(w, h); d.data.set(rgba); return d; })();
    tctx.putImageData(imgData, 0, 0);
    return tmp;
  }

  function drawOverlayVectors(ctx, vecPage, scale) {
    if (!vecPage) return;
    const hasFills = vecPage.fills && vecPage.fills.length > 0;
    const hasLines = vecPage.lines && vecPage.lines.length > 0;
    if (!hasFills && !hasLines) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (hasFills) {
      for (let i = 0; i < vecPage.fills.length; i++) {
        const fl = vecPage.fills[i];
        if (!fl || !fl.polys) continue;
        ctx.fillStyle = fl.rgbHex || '#000000';
        ctx.beginPath();
        for (let p = 0; p < fl.polys.length; p++) {
          const pts = fl.polys[p];
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
          ctx.closePath();
        }
        ctx.fill(fl.rule || 'nonzero');
      }
    }
    if (hasLines) {
      for (let i = 0; i < vecPage.lines.length; i++) {
        const ln = vecPage.lines[i];
        if (!ln || !ln.pts || ln.pts.length < 2) continue;
        ctx.strokeStyle = ln.rgbHex || '#000000';
        ctx.lineWidth = ln.lw === 0 ? (0.9 / scale) : Math.max(0.6 / scale, ln.lw);
        ctx.beginPath();
        ctx.moveTo(ln.pts[0].x, ln.pts[0].y);
        for (let k = 1; k < ln.pts.length; k++) ctx.lineTo(ln.pts[k].x, ln.pts[k].y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * Render a giant-JPEG page's base canvas via streaming DC-only preview (~18-35 MB RAM, zero pdf.js OOM!).
   */
  async function renderGiantBasePage(vecDoc, vecPage) {
    const Giant = getGiantEngine();
    const pageW = vecPage.pageW;
    const pageH = vecPage.pageH;
    const maxDim = Math.max(pageW, pageH);
    const baseScale = Math.min(3.0, Math.max(0.75, 2400 / Math.max(100, maxDim)));

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(pageW * baseScale));
    canvas.height = Math.max(1, Math.round(pageH * baseScale));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const giantImages = [];
    for (let i = 0; i < vecPage.images.length; i++) {
      const im = vecPage.images[i];
      const parsed = im._parsedJpeg || Giant.parseJpeg(vecDoc.bytes.subarray(im.entry.streamStart, im.entry.streamEnd), { decode: im.decode });
      if (!parsed || !parsed.ok) continue;
      im._parsedJpeg = parsed;

      const det = im.a * im.d - im.b * im.c;
      if (Math.abs(det) < 1e-9) continue;
      const invDet = 1 / det;
      // Inverse of [a, b, c, d, e, f] mapping upright page coords -> normalized image [0..1, 0..1]
      const ia = im.d * invDet;
      const ib = -im.b * invDet;
      const ic = -im.c * invDet;
      const id = im.a * invDet;
      const ie = (im.c * im.f - im.d * im.e) * invDet;
      const inf = (im.b * im.e - im.a * im.f) * invDet;
      const nativePxPerPt = Math.max(
        parsed.width / Math.max(1e-3, Math.hypot(im.a, im.b)),
        parsed.height / Math.max(1e-3, Math.hypot(im.c, im.d))
      );

      const preview = Giant.decodeBasePreview(parsed, { maxDim: 2400 });
      const tmp = makeTempCanvasFromRgba(preview.rgba, preview.width, preview.height);
      ctx.save();
      ctx.scale(baseScale, baseScale);
      ctx.transform(im.a / preview.width, im.b / preview.width, im.c / preview.height, im.d / preview.height, im.e, im.f);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(tmp, 0, 0);
      ctx.restore();
      tmp.width = 0;
      tmp.height = 0;

      giantImages.push({
        parsed,
        width: parsed.width,
        height: parsed.height,
        a: im.a, b: im.b, c: im.c, d: im.d, e: im.e, f: im.f,
        ia, ib, ic, id, ie, inf,
        nativePxPerPt
      });
    }

    // Draw any vector overlays present on the page
    if ((vecPage.fills && vecPage.fills.length) || (vecPage.lines && vecPage.lines.length)) {
      ctx.save();
      ctx.scale(baseScale, baseScale);
      drawOverlayVectors(ctx, vecPage, baseScale);
      ctx.restore();
    }

    return {
      page: { cleanup() {} },
      isGiantJpeg: true,
      giantImages,
      vecOverlay: ((vecPage.fills && vecPage.fills.length) || (vecPage.lines && vecPage.lines.length)) ? vecPage : null,
      pageIndex: vecPage.pageIndex || 0,
      pageW,
      pageH,
      baseScale,
      canvas,
      texts: vecPage.texts || [],
      links: vecPage.links || [],
      hdPatch: null,
      _activeRenderTask: null,
      _giantRenderSeq: 0
    };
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
   * Render a razor-sharp HD viewport patch for Giant-JPEG pages using O(1) row-seek tiled IDCT!
   */
  async function renderGiantHdViewportPatch(rasterPage, worldRect, viewZoom, dpr) {
    const Giant = getGiantEngine();
    if (!Giant || !rasterPage || !rasterPage.giantImages || !rasterPage.giantImages.length) return null;

    let maxNative = 8.5;
    for (let i = 0; i < rasterPage.giantImages.length; i++) {
      if (rasterPage.giantImages[i].nativePxPerPt > maxNative) maxNative = rasterPage.giantImages[i].nativePxPerPt;
    }
    const targetScale = Math.min(maxNative * 1.15, Math.min(240.0, viewZoom * Math.min(2, dpr || 1)));
    if (targetScale <= rasterPage.baseScale * 1.12) return null;

    const seq = (rasterPage._giantRenderSeq || 0) + 1;
    rasterPage._giantRenderSeq = seq;

    const x0 = Math.max(0, worldRect.minX);
    const y0 = Math.max(0, worldRect.minY);
    const x1 = Math.min(rasterPage.pageW, worldRect.maxX);
    const y1 = Math.min(rasterPage.pageH, worldRect.maxY);
    if (x1 - x0 < 0.5 || y1 - y0 < 0.5) return null;

    const rawW = (x1 - x0) * targetScale;
    const rawH = (y1 - y0) * targetScale;
    const capMul = Math.min(1.0, 2200 / Math.max(1, rawW, rawH));
    const effScale = targetScale * capMul;

    const pw = Math.max(2, Math.round((x1 - x0) * effScale));
    const ph = Math.max(2, Math.round((y1 - y0) * effScale));
    const canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pw, ph);

    const corners = [
      [x0, y0], [x1, y0], [x1, y1], [x0, y1]
    ];

    for (let i = 0; i < rasterPage.giantImages.length; i++) {
      if (rasterPage._giantRenderSeq !== seq) { canvas.width = 0; canvas.height = 0; return null; }
      const gim = rasterPage.giantImages[i];
      let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
      for (let k = 0; k < 4; k++) {
        const px = corners[k][0], py = corners[k][1];
        const u = gim.ia * px + gim.ic * py + gim.ie;
        const v = gim.ib * px + gim.id * py + gim.inf;
        if (u < uMin) uMin = u; if (u > uMax) uMax = u;
        if (v < vMin) vMin = v; if (v > vMax) vMax = v;
      }
      uMin = Math.max(0, uMin); uMax = Math.min(1, uMax);
      vMin = Math.max(0, vMin); vMax = Math.min(1, vMax);
      if (uMax <= uMin || vMax <= vMin) continue;

      const sx = uMin * gim.width;
      const sy = vMin * gim.height;
      const sw = (uMax - uMin) * gim.width;
      const sh = (vMax - vMin) * gim.height;
      const tW = Math.max(2, Math.round(Math.hypot(gim.a * (uMax - uMin), gim.b * (uMax - uMin)) * effScale));
      const tH = Math.max(2, Math.round(Math.hypot(gim.c * (vMax - vMin), gim.d * (vMax - vMin)) * effScale));

      const reg = Giant.decodeRegion(
        gim.parsed,
        { sx, sy, sw, sh, targetW: tW, targetH: tH },
        { shouldCancel: () => rasterPage._giantRenderSeq !== seq }
      );
      if (!reg || rasterPage._giantRenderSeq !== seq) { canvas.width = 0; canvas.height = 0; return null; }

      const u0 = reg.srcX0 / gim.width;
      const v0 = reg.srcY0 / gim.height;
      const du = (reg.srcX1 - reg.srcX0) / gim.width;
      const dv = (reg.srcY1 - reg.srcY0) / gim.height;
      const subE = gim.e + u0 * gim.a + v0 * gim.c;
      const subF = gim.f + u0 * gim.b + v0 * gim.d;

      const tmp = makeTempCanvasFromRgba(reg.rgba, reg.width, reg.height);
      ctx.save();
      ctx.scale(effScale, effScale);
      ctx.translate(-x0, -y0);
      ctx.transform(
        (gim.a * du) / reg.width, (gim.b * du) / reg.width,
        (gim.c * dv) / reg.height, (gim.d * dv) / reg.height,
        subE, subF
      );
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(tmp, 0, 0);
      ctx.restore();
      tmp.width = 0;
      tmp.height = 0;
    }

    if (rasterPage.vecOverlay) {
      ctx.save();
      ctx.scale(effScale, effScale);
      ctx.translate(-x0, -y0);
      drawOverlayVectors(ctx, rasterPage.vecOverlay, effScale);
      ctx.restore();
    }

    return { canvas, minX: x0, minY: y0, maxX: x1, maxY: y1, scale: effScale };
  }

  /**
   * Render a razor-sharp HD patch ONLY for the visible viewport rectangle when zoomed in!
   */
  async function renderHdViewportPatch(rasterPage, worldRect, screenW, screenH, viewZoom, dpr) {
    if (!rasterPage) return null;
    if (rasterPage.isGiantJpeg) {
      return await renderGiantHdViewportPatch(rasterPage, worldRect, viewZoom, dpr);
    }
    if (!rasterPage.page) return null;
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
    docHasGiantImage,
    canHandleGiantPage,
    renderGiantBasePage,
    renderBasePage,
    renderHdViewportPatch
  };
});
