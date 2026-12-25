/**
 * FastPlanPDF v1.0 — 60 FPS Spatial-Indexed CAD Vector Engine
 * Built directly atop zero-dependency pdf_core.js (Flate, CMap ToUnicode, OCG, /VP Viewports).
 */
(function (root, factory) {
  const Core = (root.WL && root.WL.PdfCore) || (typeof require === 'function' ? require('./pdf_core.js') : null);
  const api = factory(Core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FP = root.FP || {};
  root.FP.VectorEngine = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (Core) {
  'use strict';

  async function inspectPdfBytes(bytes) {
    if (!Core || !bytes || !bytes.length) return { ok: false, error: 'Empty PDF bytes', pageCount: 0 };
    try {
      const doc = await Core.loadPdfDocument(bytes);
      return {
        ok: true,
        doc,
        pageCount: doc.pages.length,
        ocgCount: doc.ocgNames.size,
        pages: doc.pages.map((p, idx) => {
          const mb = p.mediaBox || [0, 0, 842, 595];
          return {
            index: idx,
            widthPt: Math.abs((mb[2] || 842) - (mb[0] || 0)),
            heightPt: Math.abs((mb[3] || 595) - (mb[1] || 0)),
            rotate: p.rotate || 0
          };
        })
      };
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err), pageCount: 0 };
    }
  }

  /**
   * Parse one PDF page into a 60 FPS Spatial-Indexed CAD Vector Scene
   */
  async function buildVectorPage(bytesOrDoc, pageIndex) {
    if (!Core) return { ok: false, error: 'PdfCore unavailable' };
    const t0 = Date.now();
    const {
      rgbToHex, bytesToLatin1, loadPdfDocument, buildFontDecoders,
      decodePdfStringBytes, mulMat, applyMat, tessellateCubic,
      extractViewports, tokenizeContentStream, tryExtractRibbonCenterline
    } = Core;

    let doc;
    try {
      doc = (bytesOrDoc && Array.isArray(bytesOrDoc.pages)) ? bytesOrDoc : await loadPdfDocument(bytesOrDoc);
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
    if (!doc.pages || !doc.pages.length) return { ok: false, error: 'No pages found in PDF' };

    const pIdx = Math.max(0, Math.min(doc.pages.length - 1, Number(pageIndex) || 0));
    const page = doc.pages[pIdx];
    const mb = page.mediaBox || [0, 0, 842, 595];
    const ox = Math.min(mb[0] || 0, mb[2] || 842);
    const oy = Math.min(mb[1] || 0, mb[3] || 595);
    const rawW = Math.max(10, Math.abs((mb[2] || 842) - (mb[0] || 0)));
    const rawH = Math.max(10, Math.abs((mb[3] || 595) - (mb[1] || 0)));
    const pageRot = (((Number(page.rotate) || 0) % 360) + 360) % 360;
    const pageW = (pageRot === 90 || pageRot === 270) ? rawH : rawW;
    const pageH = (pageRot === 90 || pageRot === 270) ? rawW : rawH;
    const rotRad = pageRot === 90 ? (Math.PI / 2) : (pageRot === 180 ? Math.PI : (pageRot === 270 ? (-Math.PI / 2) : 0));
    const viewports = extractViewports(doc, page.dict);

    // Transform raw PDF Y-up coords -> upright rotated Screen Y-down coords (exact match to pdf.js / Adobe / PDF24!)
    const toScreenPt = (px, py) => {
      const ux = px - ox;
      const uy = rawH - (py - oy);
      if (pageRot === 90) return { x: rawH - uy, y: ux };
      if (pageRot === 180) return { x: rawW - ux, y: rawH - uy };
      if (pageRot === 270) return { x: uy, y: rawW - ux };
      return { x: ux, y: uy };
    };

    const lines = [];
    const fills = [];
    const texts = [];
    const images = [];
    let imageCount = 0;
    let hasCustomFont = false;
    const layerMap = new Map();
    const layerOffMap = new Map();

    const ensureLayer = (name, rgbHex) => {
      const key = String(name || '0').trim() || '0';
      let ly = layerMap.get(key);
      if (!ly) {
        ly = { name: key, color: rgbHex || '#38bdf8', lineCount: 0, fillCount: 0, textCount: 0, visible: !layerOffMap.has(key) };
        layerMap.set(key, ly);
      }
      return ly;
    };

    const createState = () => ({
      ctm: [1, 0, 0, 1, 0, 0],
      strokeRgb: [0, 0, 0],
      fillRgb: [0, 0, 0],
      strokeCs: 'G', fillCs: 'G',   // colour-space kind: G gray, RGB, CMYK, T tint (Separation/DeviceN), P pattern
      lineWidth: 1.0,
      fontKey: '',
      fontSize: 10,
      textHorizScale: 100,
      textLeading: 0,
      textRenderMode: 0,
      ocStack: []
    });
    const cloneState = (s) => ({
      ctm: s.ctm.slice(),
      strokeRgb: s.strokeRgb.slice(),
      fillRgb: s.fillRgb.slice(),
      strokeCs: s.strokeCs, fillCs: s.fillCs,
      lineWidth: s.lineWidth,
      fontKey: s.fontKey,
      fontSize: s.fontSize,
      textHorizScale: s.textHorizScale,
      textLeading: s.textLeading,
      textRenderMode: s.textRenderMode,
      ocStack: s.ocStack.slice()
    });

    const pushLine = (rawPts, rgbHex, lw, layer) => {
      if (!rawPts || rawPts.length < 2) return;
      const pts = new Array(rawPts.length);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let k = 0; k < rawPts.length; k++) {
        const sp = toScreenPt(rawPts[k].x, rawPts[k].y);
        if (!Number.isFinite(sp.x) || !Number.isFinite(sp.y)) return;
        pts[k] = sp;
        if (sp.x < minX) minX = sp.x; if (sp.x > maxX) maxX = sp.x;
        if (sp.y < minY) minY = sp.y; if (sp.y > maxY) maxY = sp.y;
      }
      const ly = ensureLayer(layer, rgbHex);
      ly.lineCount++;
      lines.push({ pts, minX, maxX, minY, maxY, rgbHex, lw: Number.isFinite(lw) ? lw : 0, layer: ly.name });
    };

    const pushFill = (rawSubpaths, rgbHex, layer, fillRule, seamStroke) => {
      if (!rawSubpaths || !rawSubpaths.length) return;
      const polys = [];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let s = 0; s < rawSubpaths.length; s++) {
        const rPts = rawSubpaths[s].pts;
        if (!rPts || rPts.length < 3) continue;
        const pts = new Array(rPts.length);
        let ok = true;
        for (let k = 0; k < rPts.length; k++) {
          const sp = toScreenPt(rPts[k].x, rPts[k].y);
          if (!Number.isFinite(sp.x) || !Number.isFinite(sp.y)) { ok = false; break; }
          pts[k] = sp;
          if (sp.x < minX) minX = sp.x; if (sp.x > maxX) maxX = sp.x;
          if (sp.y < minY) minY = sp.y; if (sp.y > maxY) maxY = sp.y;
        }
        if (ok) polys.push(pts);
      }
      if (!polys.length) return;
      const ly = ensureLayer(layer, rgbHex);
      ly.fillCount++;
      fills.push({
        polys,
        minX,
        maxX,
        minY,
        maxY,
        rgbHex,
        layer: ly.name,
        rule: fillRule === 'evenodd' ? 'evenodd' : 'nonzero',
        seam: Boolean(seamStroke)
      });
    };

    const pushText = (str, gs, textMat, layer, fontMetaMap) => {
      const clean = String(str || '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim();
      if (!clean) return;
      const m = mulMat(gs.ctm, textMat);
      const sp = toScreenPt(m[4], m[5]);
      if (!Number.isFinite(sp.x) || !Number.isFinite(sp.y)) return;
      const scaleY = Math.hypot(m[2], m[3]) || 1;
      const scaleX = Math.hypot(m[0], m[1]) || 1;
      const rawFs = Math.abs(gs.fontSize || 10);
      const fSize = Math.max(0.15, Math.min(300, rawFs * scaleY));
      const scaleXRatio = (scaleX / Math.max(1e-6, scaleY)) * ((gs.textHorizScale || 100) / 100);
      let angleRad = -Math.atan2(m[1], m[0]) + rotRad;
      while (angleRad > Math.PI) angleRad -= Math.PI * 2;
      while (angleRad < -Math.PI) angleRad += Math.PI * 2;
      const rgb = gs.textRenderMode === 1 ? gs.strokeRgb : gs.fillRgb;
      const rgbHex = rgbToHex(rgb[0], rgb[1], rgb[2]);
      const fm = (fontMetaMap && fontMetaMap.get(gs.fontKey)) || null;
      if (fm && fm.custom && gs.textRenderMode !== 3) hasCustomFont = true;
      const ly = ensureLayer(layer, rgbHex);
      ly.textCount++;
      texts.push({
        text: clean,
        lc: clean.toLowerCase(),
        x: sp.x,
        y: sp.y,
        fontSize: fSize,
        scaleXRatio: (Number.isFinite(scaleXRatio) && Math.abs(scaleXRatio - 1) > 0.03) ? Math.max(0.25, Math.min(4, scaleXRatio)) : 1,
        fontWeight: fm ? fm.weight : '400',
        fontItalic: fm ? fm.italic : false,
        fontFamily: fm ? fm.family : 'sans',
        angleRad: Number.isFinite(angleRad) ? angleRad : 0,
        rgbHex,
        layer: ly.name,
        hidden: gs.textRenderMode === 3
      });
    };

    async function runStreamBlock(streamText, resources, gs, gsStack, depth) {
      if (depth > 6 || !streamText) return;
      const res = doc.resolve(resources) || {};
      const props = doc.resolve(res.Properties) || {};
      const xobjs = doc.resolve(res.XObject) || {};
      const fontDict = doc.resolve(res.Font) || {};
      const fontDecoders = await buildFontDecoders(doc, fontDict);
      const csDict = doc.resolve(res.ColorSpace) || {};
      // Kind of a colour space named by cs / CS (device names, or an entry of /ColorSpace)
      const csKind = (nameTok) => {
        const nm = String(nameTok || '');
        if (nm === '/DeviceGray' || nm === '/CalGray' || nm === '/G') return 'G';
        if (nm === '/DeviceRGB' || nm === '/CalRGB' || nm === '/RGB' || nm === '/Lab') return 'RGB';
        if (nm === '/DeviceCMYK' || nm === '/CMYK') return 'CMYK';
        if (nm === '/Pattern') return 'P';
        let cs = doc.resolve(csDict[nm.replace(/^\//, '')]);
        if (typeof cs === 'string') return csKind(cs);
        if (!Array.isArray(cs) || !cs.length) return 'G';
        const fam = String(cs[0]);
        if (fam === '/ICCBased') {
          const st = doc.resolve(cs[1]);
          const n = Number(st && (st.N || (st.dict && st.dict.N)));
          return n === 4 ? 'CMYK' : (n === 1 ? 'G' : 'RGB');
        }
        if (fam === '/Separation' || fam === '/DeviceN') return 'T';
        if (fam === '/Pattern') return 'P';
        if (fam === '/Indexed') return 'G';
        return csKind(fam);
      };
      // sc / scn values -> RGB by kind (a pattern name keeps the previous colour)
      const csColour = (kind, nums, prev) => {
        if (kind === 'P' || !nums.length) return prev;
        if (kind === 'CMYK' && nums.length >= 4) { const [c, m, y, k] = nums.slice(-4); return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]; }
        if (kind === 'RGB' && nums.length >= 3) return nums.slice(-3);
        if (kind === 'T') { const t = Math.max(0, Math.min(1, nums[nums.length - 1])); return [1 - t, 1 - t, 1 - t]; }
        const g = nums[nums.length - 1];
        return [g, g, g];
      };
      const fontMetaMap = new Map();
      const customIndicRe = /kruti|devlys|chanakya|mangal|kokila|aparajita|utsaah|nirmala|devanagari|hindi|shree|walkman|kundli|aps-dv|lohit|gargi|samyak|chandas|sakal|marathi|gujarati|bengali|tamil|telugu|kannada|malayalam|gurmukhi|punjabi|urdu|arabic|wingding|webding|marlett/i;
      const stdLatinCadRe = /(?:^|[+/\s_-])(arial|helvetica|times|courier|calibri|cambria|segoe|tahoma|verdana|georgia|trebuchet|garamond|roboto|inter|opensans|lato|consolas|technic|simplex|roman|iso|txt|swis|swiss|goth|monotxt|complex|blueprint|autocad|cad|sans|serif|mono)/i;
      Object.keys(fontDict).forEach((fk) => {
        const fd = doc.resolve(fontDict[fk]);
        const bf = String((fd && fd.BaseFont) || '');
        const cleanBf = bf.replace(/^\//, '').replace(/^[A-Z]{6}\+/, '');
        const weight = /bold|black|heavy|demi/i.test(cleanBf) ? '700' : '400';
        const italic = /italic|oblique/i.test(cleanBf);
        let family = 'sans';
        if (/calibri/i.test(cleanBf)) family = 'calibri';
        else if (/arial[\s_-]*narrow|narrow/i.test(cleanBf)) family = 'narrow';
        else if (/cambria/i.test(cleanBf)) family = 'cambria';
        else if (/times|roman/i.test(cleanBf)) family = 'times';
        else if (/georgia|garamond|serif/i.test(cleanBf)) family = 'serif';
        else if (/tahoma/i.test(cleanBf)) family = 'tahoma';
        else if (/verdana/i.test(cleanBf)) family = 'verdana';
        else if (/segoe/i.test(cleanBf)) family = 'segoe';
        else if (/courier|mono|consolas/i.test(cleanBf)) family = 'mono';
        const isSubset = /\+/.test(bf);
        const custom = customIndicRe.test(cleanBf) || (isSubset && cleanBf.length > 0 && !stdLatinCadRe.test(cleanBf));
        fontMetaMap.set(fk, { weight, italic, family, custom });
      });

      const tagToLayer = new Map();
      Object.keys(props).forEach((tag) => {
        const ref = props[tag];
        if (ref && ref.__ref && doc.ocgNames.has(ref.id)) {
          const nm = doc.ocgNames.get(ref.id);
          tagToLayer.set(tag, nm);
          if (doc.offOcgIds.has(ref.id)) layerOffMap.set(nm, true);
        } else {
          const obj = doc.resolve(ref);
          if (obj && obj.Type === '/OCG' && obj.Name) {
            const nm = obj.Name.__hex ? decodePdfStringBytes(obj.Name.raw) : decodePdfStringBytes(String(obj.Name));
            tagToLayer.set(tag, nm.trim());
          }
        }
      });

      const tokens = tokenizeContentStream(streamText);
      const args = [];
      let subpaths = [];
      let curSub = null;
      let curPt = null;
      let inText = false;
      let textMat = [1, 0, 0, 1, 0, 0];
      let textLineMat = [1, 0, 0, 1, 0, 0];
      const curLayer = () => (gs.ocStack.length > 0 ? gs.ocStack[gs.ocStack.length - 1] : '0');

      const flushPath = (doStroke, doFill, fillRule) => {
        if (!subpaths.length) return;
        const layer = curLayer();
        const strokeHex = rgbToHex(gs.strokeRgb[0], gs.strokeRgb[1], gs.strokeRgb[2]);
        const fillHex = rgbToHex(gs.fillRgb[0], gs.fillRgb[1], gs.fillRgb[2]);
        const ctmScale = Math.hypot(gs.ctm[0], gs.ctm[1]) || 1;
        const rawLw = Number.isFinite(gs.lineWidth) ? gs.lineWidth : 1.0;
        const lwPt = rawLw <= 0 ? 0 : Math.max(0.01, rawLw * ctmScale);

        let skipRedundantStroke = false;
        if (doFill) {
          const isSameHairlineStroke = Boolean(doStroke && fillHex === strokeHex && lwPt === 0);
          pushFill(subpaths, fillHex, layer, fillRule || 'nonzero', isSameHairlineStroke);
          if (isSameHairlineStroke) skipRedundantStroke = true;
        }
        if (doStroke && !skipRedundantStroke) {
          for (let i = 0; i < subpaths.length; i++) {
            const sp = subpaths[i];
            const pts = sp.pts;
            if (pts.length < 2) continue;
            if (sp.closed && pts.length >= 3) {
              const f = pts[0], l = pts[pts.length - 1];
              if (Math.hypot(f.x - l.x, f.y - l.y) > 1e-4) pts.push({ x: f.x, y: f.y });
            }
            pushLine(pts, strokeHex, lwPt, layer);
          }
        }
        subpaths = [];
        curSub = null;
        curPt = null;
      };

      const emitTextStr = (tokVal) => {
        const decFn = fontDecoders.get(gs.fontKey);
        const txt = decFn ? decFn(tokVal) : (tokVal && tokVal.__hex ? decodePdfStringBytes(tokVal.raw) : String(tokVal || ''));
        pushText(txt, gs, textMat, curLayer(), fontMetaMap);
      };

      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.t !== 'op') { args.push(tok.v); continue; }
        const op = tok.v;
        switch (op) {
          case 'q': gsStack.push(cloneState(gs)); break;
          case 'Q': if (gsStack.length) Object.assign(gs, gsStack.pop()); break;
          case 'cm': if (args.length >= 6) gs.ctm = mulMat(gs.ctm, args.slice(-6).map(Number)); break;
          case 'w': if (args.length >= 1) { const v = Number(args[args.length - 1]); if (Number.isFinite(v)) gs.lineWidth = v; } break;
          case 'RG': if (args.length >= 3) gs.strokeRgb = args.slice(-3).map(Number); break;
          case 'rg': if (args.length >= 3) gs.fillRgb = args.slice(-3).map(Number); break;
          case 'G': if (args.length >= 1) { const g = Number(args[args.length - 1]); gs.strokeRgb = [g, g, g]; } break;
          case 'g': if (args.length >= 1) { const g = Number(args[args.length - 1]); gs.fillRgb = [g, g, g]; } break;
          case 'CS': gs.strokeCs = csKind(args[args.length - 1]); gs.strokeRgb = [0, 0, 0]; break;
          case 'cs': gs.fillCs = csKind(args[args.length - 1]); gs.fillRgb = [0, 0, 0]; break;
          case 'SC': case 'SCN': {
            const nums = args.map(Number).filter((n) => Number.isFinite(n));
            gs.strokeRgb = csColour(gs.strokeCs, nums, gs.strokeRgb);
            break;
          }
          case 'sc': case 'scn': {
            const nums = args.map(Number).filter((n) => Number.isFinite(n));
            gs.fillRgb = csColour(gs.fillCs, nums, gs.fillRgb);
            break;
          }
          case 'K': if (args.length >= 4) { const [c, m, y, k] = args.slice(-4).map(Number); gs.strokeRgb = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]; } break;
          case 'k': if (args.length >= 4) { const [c, m, y, k] = args.slice(-4).map(Number); gs.fillRgb = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]; } break;
          case 'BDC': {
            const tag = args.length >= 2 ? String(args[args.length - 2]) : '';
            const prop = args.length >= 1 ? args[args.length - 1] : null;
            if (tag === '/OC') {
              let lName = curLayer();
              if (typeof prop === 'string' && prop.startsWith('/')) {
                const pKey = prop.slice(1);
                lName = tagToLayer.get(pKey) || pKey;
              } else if (prop && typeof prop === 'object' && prop.Name) {
                lName = String(prop.Name);
              }
              gs.ocStack.push(lName);
            } else {
              gs.ocStack.push(curLayer());
            }
            break;
          }
          case 'BMC': gs.ocStack.push(curLayer()); break;
          case 'EMC': if (gs.ocStack.length) gs.ocStack.pop(); break;
          case 'm':
            if (args.length >= 2) {
              const p = applyMat(gs.ctm, Number(args[args.length - 2]), Number(args[args.length - 1]));
              curPt = { x: p.x, y: p.y };
              curSub = { pts: [curPt], closed: false, hasCurve: false };
              subpaths.push(curSub);
            }
            break;
          case 'l':
            if (args.length >= 2 && curSub) {
              const p = applyMat(gs.ctm, Number(args[args.length - 2]), Number(args[args.length - 1]));
              curPt = { x: p.x, y: p.y };
              curSub.pts.push(curPt);
            }
            break;
          case 'c':
            if (args.length >= 6 && curSub && curPt) {
              const n = args.length;
              const seg = tessellateCubic(curPt, applyMat(gs.ctm, Number(args[n - 6]), Number(args[n - 5])), applyMat(gs.ctm, Number(args[n - 4]), Number(args[n - 3])), applyMat(gs.ctm, Number(args[n - 2]), Number(args[n - 1])), 4);
              for (let k = 0; k < seg.length; k++) curSub.pts.push(seg[k]);
              curPt = seg[seg.length - 1];
              curSub.hasCurve = true;
            }
            break;
          case 'v':
            if (args.length >= 4 && curSub && curPt) {
              const n = args.length;
              const seg = tessellateCubic(curPt, curPt, applyMat(gs.ctm, Number(args[n - 4]), Number(args[n - 3])), applyMat(gs.ctm, Number(args[n - 2]), Number(args[n - 1])), 4);
              for (let k = 0; k < seg.length; k++) curSub.pts.push(seg[k]);
              curPt = seg[seg.length - 1];
              curSub.hasCurve = true;
            }
            break;
          case 'y':
            if (args.length >= 4 && curSub && curPt) {
              const n = args.length;
              const p3 = applyMat(gs.ctm, Number(args[n - 2]), Number(args[n - 1]));
              const seg = tessellateCubic(curPt, applyMat(gs.ctm, Number(args[n - 4]), Number(args[n - 3])), p3, p3, 4);
              for (let k = 0; k < seg.length; k++) curSub.pts.push(seg[k]);
              curPt = seg[seg.length - 1];
              curSub.hasCurve = true;
            }
            break;
          case 're':
            if (args.length >= 4) {
              const n = args.length;
              const x = Number(args[n - 4]), y = Number(args[n - 3]), w = Number(args[n - 2]), h = Number(args[n - 1]);
              const p0 = applyMat(gs.ctm, x, y), p1 = applyMat(gs.ctm, x + w, y), p2 = applyMat(gs.ctm, x + w, y + h), p3 = applyMat(gs.ctm, x, y + h);
              curSub = { pts: [p0, p1, p2, p3], closed: true, hasCurve: false };
              curPt = p0;
              subpaths.push(curSub);
            }
            break;
          case 'h': if (curSub) curSub.closed = true; break;
          case 'S': flushPath(true, false); break;
          case 's': if (curSub) curSub.closed = true; flushPath(true, false); break;
          case 'f': case 'F': flushPath(false, true, 'nonzero'); break;
          case 'f*': flushPath(false, true, 'evenodd'); break;
          case 'B': flushPath(true, true, 'nonzero'); break;
          case 'B*': flushPath(true, true, 'evenodd'); break;
          case 'b': if (curSub) curSub.closed = true; flushPath(true, true, 'nonzero'); break;
          case 'b*': if (curSub) curSub.closed = true; flushPath(true, true, 'evenodd'); break;
          case 'n': subpaths = []; curSub = null; curPt = null; break;
          case 'BT': inText = true; textMat = [1, 0, 0, 1, 0, 0]; textLineMat = [1, 0, 0, 1, 0, 0]; break;
          case 'ET': inText = false; break;
          case 'Tf':
            if (args.length >= 2) {
              gs.fontKey = String(args[args.length - 2]).replace(/^\//, '');
              gs.fontSize = Number(args[args.length - 1]) || 10;
            }
            break;
          case 'Tz':
            if (args.length >= 1) {
              const tz = Number(args[args.length - 1]);
              if (Number.isFinite(tz) && tz > 0) gs.textHorizScale = tz;
            }
            break;
          case 'TL': if (args.length >= 1) gs.textLeading = Number(args[args.length - 1]) || 0; break;
          case 'Tr': if (args.length >= 1) gs.textRenderMode = Number(args[args.length - 1]) || 0; break;
          case 'Tm': if (args.length >= 6) { textMat = args.slice(-6).map(Number); textLineMat = textMat.slice(); } break;
          case 'Td':
            if (args.length >= 2) {
              textLineMat = mulMat(textLineMat, [1, 0, 0, 1, Number(args[args.length - 2]), Number(args[args.length - 1])]);
              textMat = textLineMat.slice();
            }
            break;
          case 'TD':
            if (args.length >= 2) {
              const ty = Number(args[args.length - 1]);
              gs.textLeading = -ty;
              textLineMat = mulMat(textLineMat, [1, 0, 0, 1, Number(args[args.length - 2]), ty]);
              textMat = textLineMat.slice();
            }
            break;
          case 'T*':
            textLineMat = mulMat(textLineMat, [1, 0, 0, 1, 0, -gs.textLeading]);
            textMat = textLineMat.slice();
            break;
          case 'Tj': if (inText && args.length >= 1) emitTextStr(args[args.length - 1]); break;
          case "'":
            if (inText && args.length >= 1) {
              textLineMat = mulMat(textLineMat, [1, 0, 0, 1, 0, -gs.textLeading]);
              textMat = textLineMat.slice();
              emitTextStr(args[args.length - 1]);
            }
            break;
          case '"':
            if (inText && args.length >= 3) {
              textLineMat = mulMat(textLineMat, [1, 0, 0, 1, 0, -gs.textLeading]);
              textMat = textLineMat.slice();
              emitTextStr(args[args.length - 1]);
            }
            break;
          case 'TJ':
            if (inText && args.length >= 1 && Array.isArray(args[args.length - 1])) {
              const arr = args[args.length - 1];
              const decFn = fontDecoders.get(gs.fontKey);
              let joined = '';
              for (let k = 0; k < arr.length; k++) {
                const it = arr[k];
                if (typeof it === 'number') { if (it < -180) joined += ' '; }
                else joined += decFn ? decFn(it) : (it && it.__hex ? decodePdfStringBytes(it.raw) : String(it || ''));
              }
              pushText(joined, gs, textMat, curLayer(), fontMetaMap);
            }
            break;
          case 'Do':
            if (args.length >= 1) {
              const xKey = String(args[args.length - 1]).replace(/^\//, '');
              const xRef = xobjs[xKey];
              const xEntry = doc.getEntry(xRef);
              const xVal = xEntry ? xEntry.val : doc.resolve(xRef);
              if (xVal && xVal.Subtype === '/Form' && xEntry) {
                const formBytes = await doc.getStreamBytes(xEntry);
                if (formBytes) {
                  const subGs = cloneState(gs);
                  const fm = doc.resolve(xVal.Matrix);
                  if (Array.isArray(fm) && fm.length === 6) subGs.ctm = mulMat(subGs.ctm, fm.map(Number));
                  await runStreamBlock(bytesToLatin1(formBytes, 0, formBytes.length), xVal.Resources || res, subGs, [], depth + 1);
                }
              } else if (xVal && xVal.Subtype === '/Image') {
                imageCount++;
                const iw = Number(doc.resolve(xVal.Width)) || 0;
                const ih = Number(doc.resolve(xVal.Height)) || 0;
                const rawFilter = doc.resolve(xVal.Filter);
                const filterList = Array.isArray(rawFilter)
                  ? rawFilter.map((f) => String(doc.resolve(f) || ''))
                  : (rawFilter ? [String(rawFilter)] : []);
                const decRaw = doc.resolve(xVal.Decode);
                const pTLraw = applyMat(gs.ctm, 0, 1);
                const pTRraw = applyMat(gs.ctm, 1, 1);
                const pBLraw = applyMat(gs.ctm, 0, 0);
                const pTL = toScreenPt(pTLraw.x, pTLraw.y);
                const pTR = toScreenPt(pTRraw.x, pTRraw.y);
                const pBL = toScreenPt(pBLraw.x, pBLraw.y);
                images.push({
                  objId: xEntry ? xEntry.id : (xRef && xRef.__ref ? xRef.id : -1),
                  entry: xEntry || null,
                  width: iw,
                  height: ih,
                  filters: filterList,
                  bpc: Number(doc.resolve(xVal.BitsPerComponent)) || 8,
                  decode: Array.isArray(decRaw) ? decRaw.map((v) => Number(doc.resolve(v))) : null,
                  hasSMask: Boolean(xVal.SMask || xVal.Mask),
                  // Affine transform mapping normalized image coords [0..1, 0..1] -> upright page coords
                  a: pTR.x - pTL.x,
                  b: pTR.y - pTL.y,
                  c: pBL.x - pTL.x,
                  d: pBL.y - pTL.y,
                  e: pTL.x,
                  f: pTL.y
                });
              }
            }
            break;
          default: break;
        }
        args.length = 0;
      }
    }

    // Collect all content streams for this page
    const cRef = page.dict.Contents;
    const cResolved = doc.resolve(cRef);
    const streamRefs = Array.isArray(cResolved) ? cResolved : (cRef ? [cRef] : []);
    const sharedGs = createState();
    const sharedStack = [];
    for (let s = 0; s < streamRefs.length; s++) {
      const ent = doc.getEntry(streamRefs[s]);
      if (!ent) continue;
      const sBytes = await doc.getStreamBytes(ent);
      if (sBytes && sBytes.length) {
        await runStreamBlock(bytesToLatin1(sBytes, 0, sBytes.length), page.resources || page.dict.Resources, sharedGs, sharedStack, 0);
      }
    }

    // Build O(1) Uniform Spatial Grid for silky 60 FPS pan/zoom!
    const gridCell = Math.max(12, Math.max(pageW, pageH) / 64);
    const lineGrid = new Map();
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      const gx0 = Math.floor(ln.minX / gridCell), gx1 = Math.floor(ln.maxX / gridCell);
      const gy0 = Math.floor(ln.minY / gridCell), gy1 = Math.floor(ln.maxY / gridCell);
      if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) > 48) {
        let big = lineGrid.get('__BIG__');
        if (!big) { big = []; lineGrid.set('__BIG__', big); }
        big.push(i);
        continue;
      }
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gy = gy0; gy <= gy1; gy++) {
          const k = `${gx},${gy}`;
          let arr = lineGrid.get(k);
          if (!arr) { arr = []; lineGrid.set(k, arr); }
          arr.push(i);
        }
      }
    }

    const fillGrid = new Map();
    for (let i = 0; i < fills.length; i++) {
      const fl = fills[i];
      const gx0 = Math.floor(fl.minX / gridCell), gx1 = Math.floor(fl.maxX / gridCell);
      const gy0 = Math.floor(fl.minY / gridCell), gy1 = Math.floor(fl.maxY / gridCell);
      if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) > 48) {
        let big = fillGrid.get('__BIG__');
        if (!big) { big = []; fillGrid.set('__BIG__', big); }
        big.push(i);
        continue;
      }
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gy = gy0; gy <= gy1; gy++) {
          const k = `${gx},${gy}`;
          let arr = fillGrid.get(k);
          if (!arr) { arr = []; fillGrid.set(k, arr); }
          arr.push(i);
        }
      }
    }

    const textGrid = new Map();
    for (let i = 0; i < texts.length; i++) {
      const tx = texts[i];
      const k = `${Math.floor(tx.x / gridCell)},${Math.floor(tx.y / gridCell)}`;
      let arr = textGrid.get(k);
      if (!arr) { arr = []; textGrid.set(k, arr); }
      arr.push(i);
    }

    let metersPerPt = null;
    if (viewports.length) {
      const bestVp = viewports.slice().sort((a, b) => b.area - a.area)[0];
      if (bestVp && Number.isFinite(bestVp.factor) && bestVp.factor > 0) metersPerPt = bestVp.factor;
    }

    // If PDF has no OCG layers (all in '0') but rich multi-color CAD lines/fills, create Virtual Color Layers!
    if (layerMap.size <= 1 && (lines.length + fills.length) >= 200) {
      const colMap = new Map();
      const colLabel = (hex) => {
        const s = String(hex || '#000000').toLowerCase();
        const nm = Core.rgbToColorName ? Core.rgbToColorName(
          parseInt(s.slice(1, 3), 16) / 255, parseInt(s.slice(3, 5), 16) / 255, parseInt(s.slice(5, 7), 16) / 255
        ) : s;
        return `${nm} (${s})`;
      };
      const ensureCol = (hex) => {
        const k = colLabel(hex);
        let ly = colMap.get(k);
        if (!ly) { ly = { name: k, color: hex || '#000000', lineCount: 0, fillCount: 0, textCount: 0, visible: true }; colMap.set(k, ly); }
        return ly;
      };
      for (let i = 0; i < lines.length; i++) {
        const ly = ensureCol(lines[i].rgbHex || '#000000');
        lines[i].layer = ly.name;
        ly.lineCount++;
      }
      for (let i = 0; i < fills.length; i++) {
        const ly = ensureCol(fills[i].rgbHex || '#000000');
        fills[i].layer = ly.name;
        ly.fillCount++;
      }
      for (let i = 0; i < texts.length; i++) {
        const ly = ensureCol(texts[i].rgbHex || '#000000');
        texts[i].layer = ly.name;
        ly.textCount++;
      }
      if (colMap.size > 1) {
        layerMap.clear();
        colMap.forEach((v, k) => layerMap.set(k, v));
      }
    }

    const layers = Array.from(layerMap.values()).sort((a, b) => (b.lineCount + (b.fillCount || 0) + b.textCount) - (a.lineCount + (a.fillCount || 0) + a.textCount));
    const isLargeSheet = Math.max(pageW, pageH) >= 950;
    const isRichVector = !hasCustomFont && imageCount === 0 && (
      lines.length >= 250 ||
      (isLargeSheet && (lines.length + fills.length) >= 120) ||
      (lines.length >= 80 && lines.length >= texts.length)
    );

    // Web links on the page (Link annotations with a URI action), in the same upright page coordinates
    const links = [];
    try {
      const annots = doc.resolve(page.dict.Annots);
      if (Array.isArray(annots)) {
        for (const aRef of annots.slice(0, 1000)) {
          const a = doc.resolve(aRef);
          if (!a || a.Subtype !== '/Link') continue;
          const act = doc.resolve(a.A);
          if (!act || act.S !== '/URI') continue;
          let uri = doc.resolve(act.URI);
          if (uri && uri.__hex) uri = uri.raw;
          uri = String(uri || '').trim();
          if (uri.length > 2048 || !/^(https?:\/\/|mailto:)/i.test(uri)) continue;
          const r = (doc.resolve(a.Rect) || []).map((v) => Number(doc.resolve(v)));
          if (r.length !== 4 || r.some((v) => !Number.isFinite(v))) continue;
          const p1 = toScreenPt(r[0], r[1]), p2 = toScreenPt(r[2], r[3]);
          links.push({ x0: Math.min(p1.x, p2.x), y0: Math.min(p1.y, p2.y), x1: Math.max(p1.x, p2.x), y1: Math.max(p1.y, p2.y), uri });
        }
      }
    } catch (_) {}

    return {
      ok: true,
      pageIndex: pIdx,
      pageCount: doc.pages.length,
      pageRotate: pageRot,
      links,
      pageW,
      pageH,
      lines,
      fills,
      texts,
      layers,
      gridCell,
      lineGrid,
      fillGrid,
      textGrid,
      metersPerPt,
      imageCount,
      images,
      hasCustomFont,
      isRichVector,
      parseMs: Date.now() - t0
    };
  }

  function searchTexts(texts, query, limit) {
    const q = String(query || '').trim().toLowerCase();
    if (!q || !Array.isArray(texts) || !texts.length) return [];
    const maxRes = limit || 150;
    const exact = [], prefix = [], substr = [];
    for (let i = 0; i < texts.length; i++) {
      const t = texts[i];
      const lc = t.lc || String(t.text || '').toLowerCase();
      if (lc === q) exact.push(t);
      else if (lc.startsWith(q)) prefix.push(t);
      else if (lc.includes(q)) substr.push(t);
      if (exact.length + prefix.length + substr.length >= maxRes * 3) break;
    }
    return exact.concat(prefix, substr).slice(0, maxRes);
  }

  return {
    inspectPdfBytes,
    buildVectorPage,
    searchTexts
  };
});
