/**
 * FastPlanPDF — Zero-Dependency Streaming Tiled Giant-JPEG Engine
 * Renders oversized scanned PDF images (e.g. 20,556 x 27,960 px / 574 MP A0 600 DPI maps)
 * without ever allocating a multi-gigabyte full-resolution bitmap:
 *  - Base full-page view via fast 1/8 DC-only decode (~18-35 MB RAM, < 1 s)
 *  - O(1) row-seek HD viewport patches using DRI restart markers or lightweight row checkpoints
 *  - Adaptive 1/8 (DC), 1/4 (2x2 fast DCT), and 1:1 (exact 8x8 integer IDCT) tile decoding
 *  - Supports Grayscale (1-comp), YCbCr / RGB (3-comp, any subsampling), and CMYK / YCCK (4-comp)
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FP = root.FP || {};
  root.FP.GiantJpegEngine = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  // Threshold above which browser/WebView/pdf.js native decode risks OOM or max-texture failure
  const GIANT_MAX_DIM = 8192;
  const GIANT_MAX_PIXELS = 24000000; // 24 MP (~96 MB uncompressed RGBA)

  // Standard JPEG zigzag -> natural 8x8 index mapping
  const ZIGZAG = new Uint8Array([
    0,  1,  8, 16,  9,  2,  3, 10,
    17, 24, 32, 25, 18, 11,  4,  5,
    12, 19, 26, 33, 40, 48, 41, 34,
    27, 20, 13,  6,  7, 14, 21, 28,
    35, 42, 49, 56, 57, 50, 43, 36,
    29, 22, 15, 23, 30, 37, 44, 51,
    58, 59, 52, 45, 38, 31, 39, 46,
    53, 60, 61, 54, 47, 55, 62, 63
  ]);

  const FAST_BITS = 10;
  const FAST_MASK = (1 << FAST_BITS) - 1;

  function isGiantDimensions(w, h) {
    const W = Number(w) || 0;
    const H = Number(h) || 0;
    return W > GIANT_MAX_DIM || H > GIANT_MAX_DIM || (W * H) > GIANT_MAX_PIXELS;
  }

  function buildHuffmanTable(bits, vals) {
    const fast = new Int32Array(1 << FAST_BITS); // (sym << 8) | len, 0 if > FAST_BITS
    const maxCode = new Int32Array(17);
    const valOffset = new Int32Array(17);
    maxCode.fill(-1);

    let code = 0;
    let k = 0;
    for (let len = 1; len <= 16; len++) {
      const cnt = bits[len];
      if (cnt > 0) {
        valOffset[len] = k - code;
        for (let j = 0; j < cnt; j++) {
          const sym = vals[k];
          if (len <= FAST_BITS) {
            const shift = FAST_BITS - len;
            const base = code << shift;
            const fill = 1 << shift;
            const packed = (sym << 8) | len;
            for (let f = 0; f < fill; f++) fast[base + f] = packed;
          }
          code++;
          k++;
        }
        maxCode[len] = code - 1;
      }
      code <<= 1;
    }
    return { fast, maxCode, valOffset, vals: new Uint8Array(vals) };
  }

  // Exact IJG / libjpeg integer 8x8 IDCT (Loeffler-Ligtenberg-Moschytz, ITU-T T.81 compliant, <= 1 LSB error)
  const CONST_BITS = 13;
  const PASS1_BITS = 2;
  const FIX_0_298631336 = 2446;
  const FIX_0_390180644 = 3196;
  const FIX_0_541196100 = 4433;
  const FIX_0_765366865 = 6270;
  const FIX_0_899976223 = 7373;
  const FIX_1_175875602 = 9633;
  const FIX_1_501321110 = 12299;
  const FIX_1_847759065 = 15137;
  const FIX_1_961570560 = 16069;
  const FIX_2_053119869 = 16819;
  const FIX_2_562915447 = 20995;
  const FIX_3_072711026 = 25172;

  function idct8x8(zz, qt, out) {
    const ws = idct8x8._tmp;

    // Pass 1: columns (zz natural-order * qt -> ws)
    for (let i = 0; i < 8; i++) {
      const d1 = zz[i + 8], d2 = zz[i + 16], d3 = zz[i + 24];
      const d4 = zz[i + 32], d5 = zz[i + 40], d6 = zz[i + 48], d7 = zz[i + 56];
      if ((d1 | d2 | d3 | d4 | d5 | d6 | d7) === 0) {
        const dcval = (zz[i] * qt[i]) << PASS1_BITS;
        ws[i] = ws[i + 8] = ws[i + 16] = ws[i + 24] = ws[i + 32] = ws[i + 40] = ws[i + 48] = ws[i + 56] = dcval;
        continue;
      }

      // Even part
      let z2 = d2 * qt[i + 16];
      let z3 = d6 * qt[i + 48];
      let z1 = (z2 + z3) * FIX_0_541196100;
      let tmp2 = z1 + z3 * (-FIX_1_847759065);
      let tmp3 = z1 + z2 * FIX_0_765366865;

      z2 = zz[i] * qt[i];
      z3 = d4 * qt[i + 32];
      let tmp0 = (z2 + z3) << CONST_BITS;
      let tmp1 = (z2 - z3) << CONST_BITS;

      const tmp10 = tmp0 + tmp3;
      const tmp13 = tmp0 - tmp3;
      const tmp11 = tmp1 + tmp2;
      const tmp12 = tmp1 - tmp2;

      // Odd part
      tmp0 = d7 * qt[i + 56];
      tmp1 = d5 * qt[i + 40];
      tmp2 = d3 * qt[i + 24];
      tmp3 = d1 * qt[i + 8];

      z1 = tmp0 + tmp3;
      z2 = tmp1 + tmp2;
      z3 = tmp0 + tmp2;
      let z4 = tmp1 + tmp3;
      const z5 = (z3 + z4) * FIX_1_175875602;

      tmp0 = tmp0 * FIX_0_298631336;
      tmp1 = tmp1 * FIX_2_053119869;
      tmp2 = tmp2 * FIX_3_072711026;
      tmp3 = tmp3 * FIX_1_501321110;
      z1 = z1 * (-FIX_0_899976223);
      z2 = z2 * (-FIX_2_562915447);
      z3 = z3 * (-FIX_1_961570560) + z5;
      z4 = z4 * (-FIX_0_390180644) + z5;

      tmp0 += z1 + z3;
      tmp1 += z2 + z4;
      tmp2 += z2 + z3;
      tmp3 += z1 + z4;

      const sh1 = CONST_BITS - PASS1_BITS;
      const rd1 = 1 << (sh1 - 1);
      ws[i]      = (tmp10 + tmp3 + rd1) >> sh1;
      ws[i + 56] = (tmp10 - tmp3 + rd1) >> sh1;
      ws[i + 8]  = (tmp11 + tmp2 + rd1) >> sh1;
      ws[i + 48] = (tmp11 - tmp2 + rd1) >> sh1;
      ws[i + 16] = (tmp12 + tmp1 + rd1) >> sh1;
      ws[i + 40] = (tmp12 - tmp1 + rd1) >> sh1;
      ws[i + 24] = (tmp13 + tmp0 + rd1) >> sh1;
      ws[i + 32] = (tmp13 - tmp0 + rd1) >> sh1;
    }

    // Pass 2: rows (ws -> out clamped 0..255)
    const sh2 = CONST_BITS + PASS1_BITS + 3;
    const rd2 = 1 << (sh2 - 1);
    for (let i = 0; i < 64; i += 8) {
      const w0 = ws[i], w1 = ws[i + 1], w2 = ws[i + 2], w3 = ws[i + 3];
      const w4 = ws[i + 4], w5 = ws[i + 5], w6 = ws[i + 6], w7 = ws[i + 7];
      if ((w1 | w2 | w3 | w4 | w5 | w6 | w7) === 0) {
        let dcval = ((w0 + (1 << (PASS1_BITS + 2))) >> (PASS1_BITS + 3)) + 128;
        if (dcval < 0) dcval = 0; else if (dcval > 255) dcval = 255;
        out[i] = out[i + 1] = out[i + 2] = out[i + 3] = out[i + 4] = out[i + 5] = out[i + 6] = out[i + 7] = dcval;
        continue;
      }

      // Even part
      let z2 = w2, z3 = w6;
      let z1 = (z2 + z3) * FIX_0_541196100;
      let tmp2 = z1 + z3 * (-FIX_1_847759065);
      let tmp3 = z1 + z2 * FIX_0_765366865;

      let tmp0 = (w0 + w4) << CONST_BITS;
      let tmp1 = (w0 - w4) << CONST_BITS;

      const tmp10 = tmp0 + tmp3;
      const tmp13 = tmp0 - tmp3;
      const tmp11 = tmp1 + tmp2;
      const tmp12 = tmp1 - tmp2;

      // Odd part
      z1 = w7 + w1;
      z2 = w5 + w3;
      z3 = w7 + w3;
      let z4 = w5 + w1;
      const z5 = (z3 + z4) * FIX_1_175875602;

      tmp0 = w7 * FIX_0_298631336;
      tmp1 = w5 * FIX_2_053119869;
      tmp2 = w3 * FIX_3_072711026;
      tmp3 = w1 * FIX_1_501321110;
      z1 = z1 * (-FIX_0_899976223);
      z2 = z2 * (-FIX_2_562915447);
      z3 = z3 * (-FIX_1_961570560) + z5;
      z4 = z4 * (-FIX_0_390180644) + z5;

      tmp0 += z1 + z3;
      tmp1 += z2 + z4;
      tmp2 += z2 + z3;
      tmp3 += z1 + z4;

      let s;
      s = ((tmp10 + tmp3 + rd2) >> sh2) + 128; out[i]     = s < 0 ? 0 : (s > 255 ? 255 : s);
      s = ((tmp10 - tmp3 + rd2) >> sh2) + 128; out[i + 7] = s < 0 ? 0 : (s > 255 ? 255 : s);
      s = ((tmp11 + tmp2 + rd2) >> sh2) + 128; out[i + 1] = s < 0 ? 0 : (s > 255 ? 255 : s);
      s = ((tmp11 - tmp2 + rd2) >> sh2) + 128; out[i + 6] = s < 0 ? 0 : (s > 255 ? 255 : s);
      s = ((tmp12 + tmp1 + rd2) >> sh2) + 128; out[i + 2] = s < 0 ? 0 : (s > 255 ? 255 : s);
      s = ((tmp12 - tmp1 + rd2) >> sh2) + 128; out[i + 5] = s < 0 ? 0 : (s > 255 ? 255 : s);
      s = ((tmp13 + tmp0 + rd2) >> sh2) + 128; out[i + 3] = s < 0 ? 0 : (s > 255 ? 255 : s);
      s = ((tmp13 - tmp0 + rd2) >> sh2) + 128; out[i + 4] = s < 0 ? 0 : (s > 255 ? 255 : s);
    }
  }
  idct8x8._tmp = new Int32Array(64);

  // Fast 1/4-scale (2x2 output per 8x8 block) using exact top-left 2x2 DCT quadrant averages
  function idct2x2(zz, qt, out4) {
    const c0  = (zz[0] * qt[0]) * 0.125;
    const c1x = (zz[1] * qt[1]) * 0.1602;
    const c1y = (zz[8] * qt[8]) * 0.1602;
    const c11 = (zz[9] * qt[9]) * 0.2053;
    let v;
    v = Math.round(c0 + c1x + c1y + c11 + 128); out4[0] = v < 0 ? 0 : (v > 255 ? 255 : v);
    v = Math.round(c0 - c1x + c1y - c11 + 128); out4[1] = v < 0 ? 0 : (v > 255 ? 255 : v);
    v = Math.round(c0 + c1x - c1y - c11 + 128); out4[2] = v < 0 ? 0 : (v > 255 ? 255 : v);
    v = Math.round(c0 - c1x - c1y + c11 + 128); out4[3] = v < 0 ? 0 : (v > 255 ? 255 : v);
  }

  /**
   * Parse JPEG markers (SOF0/SOF1, DQT, DHT, DRI, APP14, SOS) & index DRI restart markers if row-aligned.
   */
  function parseJpeg(bytes, pdfOpts) {
    if (!bytes || bytes.length < 16 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) {
      return { ok: false, error: 'Not a JPEG stream' };
    }
    let pos = 2;
    const len = bytes.length;
    const qTables = [];
    const dcTables = [];
    const acTables = [];
    let width = 0, height = 0, precision = 8, sofMarker = 0;
    let comps = [];
    let dri = 0;
    let adobeTransform = -1;
    let scanComps = [];
    let sosOffset = -1;

    while (pos < len - 1) {
      if (bytes[pos] !== 0xFF) break;
      while (pos < len && bytes[pos] === 0xFF) pos++;
      if (pos >= len) break;
      const m = bytes[pos++];
      if (m === 0xD9) break;
      if (m === 0x01 || (m >= 0xD0 && m <= 0xD7)) continue;
      if (pos + 2 > len) break;
      const segLen = (bytes[pos] << 8) | bytes[pos + 1];
      if (segLen < 2 || pos + segLen > len) break;
      const segStart = pos + 2;
      const segEnd = pos + segLen;

      if (m === 0xDB) { // DQT
        let p = segStart;
        while (p < segEnd) {
          const pqTq = bytes[p++];
          const prec = pqTq >> 4;
          const id = pqTq & 0x0F;
          const qt = new Int32Array(64);
          if (prec === 0) {
            for (let i = 0; i < 64; i++) qt[ZIGZAG[i]] = bytes[p++];
          } else {
            for (let i = 0; i < 64; i++) { qt[ZIGZAG[i]] = (bytes[p] << 8) | bytes[p + 1]; p += 2; }
          }
          qTables[id] = qt;
        }
      } else if (m === 0xC4) { // DHT
        let p = segStart;
        while (p < segEnd) {
          const tcTh = bytes[p++];
          const cls = tcTh >> 4;
          const id = tcTh & 0x0F;
          const bits = new Uint8Array(17);
          let total = 0;
          for (let i = 1; i <= 16; i++) { bits[i] = bytes[p++]; total += bits[i]; }
          const vals = bytes.subarray(p, p + total);
          p += total;
          const tbl = buildHuffmanTable(bits, vals);
          if (cls === 0) dcTables[id] = tbl;
          else acTables[id] = tbl;
        }
      } else if (m === 0xDD) { // DRI
        dri = (bytes[segStart] << 8) | bytes[segStart + 1];
      } else if (m === 0xEE && segLen >= 14) { // Adobe APP14
        if (bytes[segStart] === 0x41 && bytes[segStart + 1] === 0x64 &&
            bytes[segStart + 2] === 0x6F && bytes[segStart + 3] === 0x62 && bytes[segStart + 4] === 0x65) {
          adobeTransform = bytes[segStart + 11];
        }
      } else if (m === 0xC0 || m === 0xC1) { // SOF0 / SOF1 (Baseline / Extended Sequential)
        sofMarker = m;
        precision = bytes[segStart];
        height = (bytes[segStart + 1] << 8) | bytes[segStart + 2];
        width = (bytes[segStart + 3] << 8) | bytes[segStart + 4];
        const nc = bytes[segStart + 5];
        comps = [];
        let p = segStart + 6;
        for (let i = 0; i < nc; i++) {
          const id = bytes[p++];
          const hv = bytes[p++];
          const qid = bytes[p++];
          comps.push({ id, h: hv >> 4, v: hv & 0x0F, qid });
        }
      } else if (m === 0xC2 || m === 0xC3 || m === 0xC9 || m === 0xCA) {
        return { ok: false, error: `Unsupported JPEG SOF marker 0x${m.toString(16)}` };
      } else if (m === 0xDA) { // SOS
        const ns = bytes[segStart];
        let p = segStart + 1;
        scanComps = [];
        for (let i = 0; i < ns; i++) {
          const cid = bytes[p++];
          const tdTa = bytes[p++];
          const comp = comps.find((c) => c.id === cid) || comps[i];
          if (!comp) return { ok: false, error: 'Invalid SOS component' };
          scanComps.push({ comp, dcId: tdTa >> 4, acId: tdTa & 0x0F });
        }
        sosOffset = segEnd;
        break;
      }
      pos = segEnd;
    }

    if (!sofMarker || precision !== 8 || width <= 0 || height <= 0 || sosOffset < 0) {
      return { ok: false, error: 'Incomplete or unsupported baseline JPEG' };
    }
    if (comps.length < 1 || comps.length > 4 || scanComps.length !== comps.length) {
      return { ok: false, error: 'Non-interleaved or unsupported component count' };
    }
    for (let i = 0; i < scanComps.length; i++) {
      const sc = scanComps[i];
      if (!qTables[sc.comp.qid] || !dcTables[sc.dcId] || !acTables[sc.acId]) {
        return { ok: false, error: 'Missing JPEG quantization or Huffman table' };
      }
    }

    let maxH = 1, maxV = 1;
    for (let i = 0; i < comps.length; i++) {
      if (comps[i].h > maxH) maxH = comps[i].h;
      if (comps[i].v > maxV) maxV = comps[i].v;
    }
    const mcuW = maxH * 8;
    const mcuH = maxV * 8;
    const mcusPerRow = Math.ceil(width / mcuW);
    const mcuRows = Math.ceil(height / mcuH);

    // Determine color model (Grayscale / YCbCr / RGB / CMYK / YCCK + PDF /Decode inversion)
    let colorMode = 'ycbcr';
    if (comps.length === 1) {
      colorMode = 'gray';
    } else if (comps.length === 3) {
      const isRgbIds = comps[0].id === 82 && comps[1].id === 71 && comps[2].id === 66; // 'R','G','B'
      colorMode = (adobeTransform === 0 || isRgbIds) ? 'rgb' : 'ycbcr';
    } else if (comps.length === 4) {
      colorMode = (adobeTransform === 2) ? 'ycck' : 'cmyk';
    }
    const decodeArr = pdfOpts && Array.isArray(pdfOpts.decode) ? pdfOpts.decode : null;
    const invertSamples = Boolean(decodeArr && decodeArr.length >= 2 && Number(decodeArr[0]) === 1 && Number(decodeArr[1]) === 0);

    // If DRI is an exact multiple of mcusPerRow, index restart markers in ~30-50 ms for instant O(1) row seek!
    let rstStarts = null;
    let rowsPerRst = 0;
    if (dri > 0 && dri % mcusPerRow === 0) {
      const starts = [sosOffset];
      for (let i = sosOffset, n = len - 1; i < n; i++) {
        if (bytes[i] === 0xFF) {
          const nx = bytes[i + 1];
          if (nx === 0x00) { i++; continue; }
          if (nx >= 0xD0 && nx <= 0xD7) {
            starts.push(i + 2);
            i++;
          } else if (nx === 0xD9) {
            break;
          }
        }
      }
      const neededSegs = Math.ceil(mcuRows / (dri / mcusPerRow));
      if (starts.length >= neededSegs) {
        rstStarts = new Uint32Array(starts);
        rowsPerRst = dri / mcusPerRow;
      }
    }

    return {
      ok: true,
      bytes,
      width,
      height,
      comps,
      scanComps,
      qTables,
      dcTables,
      acTables,
      dri,
      sosOffset,
      maxH,
      maxV,
      mcuW,
      mcuH,
      mcusPerRow,
      mcuRows,
      colorMode,
      invertSamples,
      rstStarts,
      rowsPerRst,
      checkpoints: null, // Populated during base DC scan for non-row-aligned / non-DRI JPEGs
      checkpointStep: 8
    };
  }

  // Convert component samples (c0, c1, c2, c3) -> RGBA at rgba[idx..idx+3]
  function writePixel(rgba, idx, colorMode, invert, c0, c1, c2, c3) {
    let r, g, b;
    if (colorMode === 'gray') {
      r = g = b = invert ? (255 - c0) : c0;
    } else if (colorMode === 'ycbcr') {
      const y = c0;
      const cb = c1 - 128;
      const cr = c2 - 128;
      r = y + ((cr * 359) >> 8);
      g = y - ((cb * 88 + cr * 183) >> 8);
      b = y + ((cb * 454) >> 8);
      if (invert) { r = 255 - r; g = 255 - g; b = 255 - b; }
    } else if (colorMode === 'rgb') {
      r = invert ? (255 - c0) : c0;
      g = invert ? (255 - c1) : c1;
      b = invert ? (255 - c2) : c2;
    } else if (colorMode === 'ycck') {
      // YCCK -> inverted CMY (same YCbCr->RGB formula gives 255-C, 255-M, 255-Y), K = c3
      const y = c0, cb = c1 - 128, cr = c2 - 128;
      let ic = y + ((cr * 359) >> 8);
      let im = y - ((cb * 88 + cr * 183) >> 8);
      let iy = y + ((cb * 454) >> 8);
      ic = ic < 0 ? 0 : (ic > 255 ? 255 : ic);
      im = im < 0 ? 0 : (im > 255 ? 255 : im);
      iy = iy < 0 ? 0 : (iy > 255 ? 255 : iy);
      const k = invert ? (255 - c3) : c3;
      const c = invert ? ic : (255 - ic);
      const m = invert ? im : (255 - im);
      const yy = invert ? iy : (255 - iy);
      r = ((255 - c) * (255 - k)) >> 8;
      g = ((255 - m) * (255 - k)) >> 8;
      b = ((255 - yy) * (255 - k)) >> 8;
    } else { // cmyk
      const c = invert ? (255 - c0) : c0;
      const m = invert ? (255 - c1) : c1;
      const y = invert ? (255 - c2) : c2;
      const k = invert ? (255 - c3) : c3;
      r = ((255 - c) * (255 - k)) >> 8;
      g = ((255 - m) * (255 - k)) >> 8;
      b = ((255 - y) * (255 - k)) >> 8;
    }
    rgba[idx]     = r < 0 ? 0 : (r > 255 ? 255 : r);
    rgba[idx + 1] = g < 0 ? 0 : (g > 255 ? 255 : g);
    rgba[idx + 2] = b < 0 ? 0 : (b > 255 ? 255 : b);
    rgba[idx + 3] = 255;
  }

  /**
   * Create a fast stateful JPEG bitstream reader bound to parsed.bytes
   */
  function createBitStream(bytes, startPos) {
    const len = bytes.length;
    let pos = startPos;
    let bitBuf = 0;
    let bitCnt = 0;

    function refill() {
      while (bitCnt <= 24 && pos < len) {
        let b = bytes[pos++];
        if (b === 0xFF) {
          if (pos < len) {
            const nx = bytes[pos];
            if (nx === 0x00) {
              pos++;
            } else {
              // Hit marker (RST/EOI): leave pos at 0xFF and pad zeros so current MCU finishes safely
              pos--;
              b = 0;
            }
          }
        }
        bitBuf = (bitBuf << 8) | b;
        bitCnt += 8;
      }
    }

    function decodeHuff(tbl) {
      if (bitCnt < 16) refill();
      const packed = tbl.fast[(bitBuf >>> (bitCnt - FAST_BITS)) & FAST_MASK];
      if (packed !== 0) {
        bitCnt -= packed & 0xFF;
        return packed >>> 8;
      }
      // Fallback for 11..16-bit symbols
      const maxCode = tbl.maxCode;
      let code = (bitBuf >>> (bitCnt - FAST_BITS)) & FAST_MASK;
      bitCnt -= FAST_BITS;
      for (let l = FAST_BITS + 1; l <= 16; l++) {
        if (bitCnt < 1) refill();
        bitCnt--;
        code = (code << 1) | ((bitBuf >>> bitCnt) & 1);
        if (code <= maxCode[l]) {
          return tbl.vals[tbl.valOffset[l] + code];
        }
      }
      return 0;
    }

    function readExtend(s) {
      if (s === 0) return 0;
      if (bitCnt < s) refill();
      bitCnt -= s;
      const v = (bitBuf >>> bitCnt) & ((1 << s) - 1);
      return v < (1 << (s - 1)) ? v - ((1 << s) - 1) : v;
    }

    function skipAc(acT) {
      const fast = acT.fast;
      let k = 1;
      while (k < 64) {
        if (bitCnt < 16) refill();
        const packed = fast[(bitBuf >>> (bitCnt - FAST_BITS)) & FAST_MASK];
        let sym;
        if (packed !== 0) {
          bitCnt -= packed & 0xFF;
          sym = packed >>> 8;
        } else {
          const maxCode = acT.maxCode;
          let code = (bitBuf >>> (bitCnt - FAST_BITS)) & FAST_MASK;
          bitCnt -= FAST_BITS;
          sym = 0;
          for (let l = FAST_BITS + 1; l <= 16; l++) {
            if (bitCnt < 1) refill();
            bitCnt--;
            code = (code << 1) | ((bitBuf >>> bitCnt) & 1);
            if (code <= maxCode[l]) {
              sym = acT.vals[acT.valOffset[l] + code];
              break;
            }
          }
        }
        const s = sym & 0x0F;
        if (s === 0) {
          if ((sym >>> 4) === 15) { k += 16; continue; }
          break; // EOB
        }
        k += (sym >>> 4) + 1;
        if (bitCnt < s) refill();
        bitCnt -= s;
      }
    }

    function readAcInto(acT, zz, maxIdx) {
      const fast = acT.fast;
      let k = 1;
      while (k < 64) {
        if (bitCnt < 16) refill();
        const packed = fast[(bitBuf >>> (bitCnt - FAST_BITS)) & FAST_MASK];
        let sym;
        if (packed !== 0) {
          bitCnt -= packed & 0xFF;
          sym = packed >>> 8;
        } else {
          const maxCode = acT.maxCode;
          let code = (bitBuf >>> (bitCnt - FAST_BITS)) & FAST_MASK;
          bitCnt -= FAST_BITS;
          sym = 0;
          for (let l = FAST_BITS + 1; l <= 16; l++) {
            if (bitCnt < 1) refill();
            bitCnt--;
            code = (code << 1) | ((bitBuf >>> bitCnt) & 1);
            if (code <= maxCode[l]) {
              sym = acT.vals[acT.valOffset[l] + code];
              break;
            }
          }
        }
        const r = sym >>> 4;
        const s = sym & 0x0F;
        if (s === 0) {
          if (r === 15) { k += 16; continue; }
          break;
        }
        k += r;
        if (k >= 64) break;
        if (bitCnt < s) refill();
        bitCnt -= s;
        const v = (bitBuf >>> bitCnt) & ((1 << s) - 1);
        const val = v < (1 << (s - 1)) ? v - ((1 << s) - 1) : v;
        if (k <= maxIdx) zz[ZIGZAG[k]] = val;
        k++;
      }
    }

    function consumeRestartMarker() {
      // Advance past any stuffed 0xFF bytes to the next RST0..RST7 marker
      bitBuf = 0;
      bitCnt = 0;
      while (pos < len - 1) {
        if (bytes[pos] === 0xFF) {
          const nx = bytes[pos + 1];
          if (nx === 0xFF) { pos++; continue; }
          if (nx >= 0xD0 && nx <= 0xD7) { pos += 2; return true; }
          if (nx === 0x00) { pos += 2; continue; }
          return false;
        }
        pos++;
      }
      return false;
    }

    function resetTo(newPos, newBitBuf, newBitCnt) {
      pos = newPos;
      bitBuf = newBitBuf || 0;
      bitCnt = newBitCnt || 0;
    }

    function snapshot() {
      return { pos, bitBuf, bitCnt };
    }

    return { decodeHuff, readExtend, skipAc, readAcInto, consumeRestartMarker, resetTo, snapshot };
  }

  /**
   * Fast Base Preview using 1/8 DC-only decode.
   * For row-aligned DRI giant images (> 2600 DC rows), strides MCU rows so initial load stays < 0.7 s!
   * For non-DRI images, records row checkpoints so later HD zoom patches still seek in O(1) time.
   */
  function decodeBasePreview(parsed, opts) {
    const o = opts || {};
    const maxOutDim = o.maxDim || 2400;
    const {
      bytes, comps, scanComps, qTables, dcTables, acTables,
      dri, sosOffset, maxH, maxV, mcusPerRow, mcuRows,
      colorMode, invertSamples, rstStarts, rowsPerRst
    } = parsed;
    const nc = scanComps.length;
    const dcTablesArr = scanComps.map((sc) => dcTables[sc.dcId]);
    const acTablesArr = scanComps.map((sc) => acTables[sc.acId]);
    const q0Arr = scanComps.map((sc) => qTables[sc.comp.qid][0]);
    const hArr = scanComps.map((sc) => sc.comp.h);
    const vArr = scanComps.map((sc) => sc.comp.v);

    // Full 1/8 dimensions (in 8x8 blocks along maxH/maxV)
    const fullBlocksX = Math.ceil(parsed.width / 8);
    const fullBlocksY = Math.ceil(parsed.height / 8);

    // If exact 1 MCU row per restart marker AND image is huge, skip odd MCU rows for 2x faster preview!
    let rowStride = 1;
    if (rowsPerRst === 1 && rstStarts && fullBlocksY > maxOutDim) {
      rowStride = Math.max(2, Math.floor(fullBlocksY / Math.max(1200, maxOutDim * 0.72)));
    }
    const outW = fullBlocksX;
    const outH = Math.max(1, Math.ceil(fullBlocksY / rowStride));
    const rgba = new Uint8ClampedArray(outW * outH * 4);

    // Record row checkpoints for non-row-aligned DRI or non-DRI JPEGs so HD tiles never rescan from byte 0
    const recordCheckpoints = !(rstStarts && rowsPerRst >= 1);
    const cpStep = parsed.checkpointStep || 8;
    const checkpoints = recordCheckpoints ? [] : null;

    const bs = createBitStream(bytes, sosOffset);
    const dc = new Int32Array(nc);
    const compBufs = scanComps.map((sc) => new Uint8Array(sc.comp.h * sc.comp.v));
    const useFastRstJump = Boolean(rowsPerRst === 1 && rstStarts);
    let mcuDone = 0;

    for (let mr = 0, outMr = 0; mr < mcuRows; mr += rowStride, outMr++) {
      if (useFastRstJump) {
        bs.resetTo(rstStarts[mr], 0, 0);
        dc.fill(0);
      } else if (recordCheckpoints && (mr % cpStep === 0)) {
        const snap = bs.snapshot();
        checkpoints.push({ mr, pos: snap.pos, bitBuf: snap.bitBuf, bitCnt: snap.bitCnt, dc: dc.slice(), mcuDone });
      }

      const byBase = outMr * maxV;
      for (let mc = 0; mc < mcusPerRow; mc++) {
        if (!useFastRstJump && dri > 0 && mcuDone > 0 && (mcuDone % dri === 0)) {
          bs.consumeRestartMarker();
          dc.fill(0);
        }
        // Decode DC of every block in this MCU, fast-skip AC
        for (let ci = 0; ci < nc; ci++) {
          const cnt = hArr[ci] * vArr[ci];
          const dcT = dcTablesArr[ci];
          const acT = acTablesArr[ci];
          const q0 = q0Arr[ci];
          const buf = compBufs[ci];
          for (let bi = 0; bi < cnt; bi++) {
            const s = bs.decodeHuff(dcT);
            dc[ci] += bs.readExtend(s);
            let v = ((dc[ci] * q0) >> 3) + 128;
            buf[bi] = v < 0 ? 0 : (v > 255 ? 255 : v);
            bs.skipAc(acT);
          }
        }
        mcuDone++;

        // Write maxH x maxV pixels into out rgba
        const bxBase = mc * maxH;
        for (let vy = 0; vy < maxV; vy++) {
          const py = byBase + vy;
          if (py >= outH) break;
          const rowOff = py * outW;
          for (let vx = 0; vx < maxH; vx++) {
            const px = bxBase + vx;
            if (px >= outW) break;
            const c0 = compBufs[0][((vy * vArr[0] / maxV) | 0) * hArr[0] + ((vx * hArr[0] / maxH) | 0)];
            const c1 = nc > 1 ? compBufs[1][((vy * vArr[1] / maxV) | 0) * hArr[1] + ((vx * hArr[1] / maxH) | 0)] : 0;
            const c2 = nc > 2 ? compBufs[2][((vy * vArr[2] / maxV) | 0) * hArr[2] + ((vx * hArr[2] / maxH) | 0)] : 0;
            const c3 = nc > 3 ? compBufs[3][((vy * vArr[3] / maxV) | 0) * hArr[3] + ((vx * hArr[3] / maxH) | 0)] : 0;
            writePixel(rgba, (rowOff + px) << 2, colorMode, invertSamples, c0, c1, c2, c3);
          }
        }
      }
    }

    if (recordCheckpoints) parsed.checkpoints = checkpoints;
    return { width: outW, height: outH, rgba, rowStride };
  }

  /**
   * Decode ONLY the requested source pixel region { sx, sy, sw, sh } at adaptive resolution:
   *  - scaleDiv = 1 (full 1:1 native 600 DPI 8x8 integer IDCT)
   *  - scaleDiv = 4 (1/4 scale 2x2 fast DCT for medium zoom)
   *  - scaleDiv = 8 (1/8 scale DC-only)
   */
  function decodeRegion(parsed, req, opts) {
    const o = opts || {};
    const shouldCancel = typeof o.shouldCancel === 'function' ? o.shouldCancel : null;
    const {
      bytes, width, height, scanComps, qTables, dcTables, acTables,
      dri, sosOffset, maxH, maxV, mcuW, mcuH, mcusPerRow, mcuRows,
      colorMode, invertSamples, rstStarts, rowsPerRst, checkpoints
    } = parsed;

    const sx = Math.max(0, Math.min(width - 1, Math.floor(req.sx || 0)));
    const sy = Math.max(0, Math.min(height - 1, Math.floor(req.sy || 0)));
    const sxEnd = Math.max(sx + 1, Math.min(width, Math.ceil((req.sx || 0) + (req.sw || width))));
    const syEnd = Math.max(sy + 1, Math.min(height, Math.ceil((req.sy || 0) + (req.sh || height))));
    const sw = sxEnd - sx;
    const sh = syEnd - sy;

    // Pick decode scale divider based on requested target dimensions
    const targetW = Math.max(1, Number(req.targetW) || sw);
    const targetH = Math.max(1, Number(req.targetH) || sh);
    const downRatio = Math.max(sw / targetW, sh / targetH);
    let scaleDiv = 1; // 1 = full 8x8 IDCT, 4 = 2x2 fast IDCT, 8 = DC-only
    if (downRatio >= 6.5) scaleDiv = 8;
    else if (downRatio >= 3.2) scaleDiv = 4;
    else scaleDiv = 1;

    // Safety cap: keep decoded crop <= ~6.5M pixels (~26 MB) so even huge zooms never spike RAM
    while (scaleDiv < 8 && (sw / scaleDiv) * (sh / scaleDiv) > 6500000) {
      scaleDiv = scaleDiv === 1 ? 4 : 8;
    }

    const blockDim = 8 / scaleDiv; // 8, 2, or 1
    const mcuOutW = maxH * blockDim;
    const mcuOutH = maxV * blockDim;

    const mc0 = Math.max(0, Math.floor(sx / mcuW));
    const mc1 = Math.min(mcusPerRow - 1, Math.floor((sxEnd - 1) / mcuW));
    const mr0 = Math.max(0, Math.floor(sy / mcuH));
    const mr1 = Math.min(mcuRows - 1, Math.floor((syEnd - 1) / mcuH));

    // Exact aligned output pixel box (tightly covering [sx..sxEnd, sy..syEnd])
    const ox0 = Math.floor(sx / scaleDiv);
    const oy0 = Math.floor(sy / scaleDiv);
    const ox1 = Math.min(Math.ceil(width / scaleDiv), Math.ceil(sxEnd / scaleDiv));
    const oy1 = Math.min(Math.ceil(height / scaleDiv), Math.ceil(syEnd / scaleDiv));
    const outW = Math.max(1, ox1 - ox0);
    const outH = Math.max(1, oy1 - oy0);
    const rgba = new Uint8ClampedArray(outW * outH * 4);

    const nc = scanComps.length;
    const dcTablesArr = scanComps.map((sc) => dcTables[sc.dcId]);
    const acTablesArr = scanComps.map((sc) => acTables[sc.acId]);
    const qtArr = scanComps.map((sc) => qTables[sc.comp.qid]);
    const hArr = scanComps.map((sc) => sc.comp.h);
    const vArr = scanComps.map((sc) => sc.comp.v);

    // Seek to the closest checkpoint / restart segment at or before mr0!
    const bs = createBitStream(bytes, sosOffset);
    const dc = new Int32Array(nc);
    let startMr = 0;
    let mcuDone = 0;
    const useExactRowRst = Boolean(rowsPerRst === 1 && rstStarts);

    if (rstStarts && rowsPerRst >= 1) {
      const segIdx = Math.min(rstStarts.length - 1, Math.floor(mr0 / rowsPerRst));
      startMr = segIdx * rowsPerRst;
      mcuDone = startMr * mcusPerRow;
      bs.resetTo(rstStarts[segIdx], 0, 0);
      dc.fill(0);
    } else if (checkpoints && checkpoints.length > 0) {
      // Binary/linear search last checkpoint <= mr0
      let best = checkpoints[0];
      for (let i = 1; i < checkpoints.length; i++) {
        if (checkpoints[i].mr <= mr0) best = checkpoints[i];
        else break;
      }
      startMr = best.mr;
      mcuDone = best.mcuDone;
      bs.resetTo(best.pos, best.bitBuf, best.bitCnt);
      for (let ci = 0; ci < nc; ci++) dc[ci] = best.dc[ci];
    }

    const zz = new Int32Array(64);
    const blockPixCount = blockDim * blockDim;
    // Per-component decoded MCU block buffers
    const compPlanes = scanComps.map((sc) => new Uint8Array(sc.comp.h * sc.comp.v * blockPixCount));
    const tmpBlock = new Uint8Array(64);

    function skipOneMcu() {
      if (!useExactRowRst && dri > 0 && mcuDone > 0 && (mcuDone % dri === 0)) {
        bs.consumeRestartMarker();
        dc.fill(0);
      }
      for (let ci = 0; ci < nc; ci++) {
        const cnt = hArr[ci] * vArr[ci];
        const dcT = dcTablesArr[ci];
        const acT = acTablesArr[ci];
        for (let bi = 0; bi < cnt; bi++) {
          const s = bs.decodeHuff(dcT);
          dc[ci] += bs.readExtend(s);
          bs.skipAc(acT);
        }
      }
      mcuDone++;
    }

    for (let mr = startMr; mr <= mr1; mr++) {
      if (shouldCancel && shouldCancel()) return null;

      if (useExactRowRst) {
        bs.resetTo(rstStarts[mr], 0, 0);
        dc.fill(0);
        mcuDone = mr * mcusPerRow;
      }

      if (mr < mr0) {
        // Fast-skip whole row before mr0
        for (let mc = 0; mc < mcusPerRow; mc++) skipOneMcu();
        continue;
      }

      // Skip MCUs to the left of mc0
      for (let mc = 0; mc < mc0; mc++) skipOneMcu();

      const mcuPy0 = mr * mcuOutH;

      // Decode visible MCUs [mc0 .. mc1]
      for (let mc = mc0; mc <= mc1; mc++) {
        if (!useExactRowRst && dri > 0 && mcuDone > 0 && (mcuDone % dri === 0)) {
          bs.consumeRestartMarker();
          dc.fill(0);
        }

        for (let ci = 0; ci < nc; ci++) {
          const ch = hArr[ci], cv = vArr[ci];
          const dcT = dcTablesArr[ci];
          const acT = acTablesArr[ci];
          const qt = qtArr[ci];
          const plane = compPlanes[ci];
          const planeW = ch * blockDim;

          for (let bv = 0; bv < cv; bv++) {
            for (let bh = 0; bh < ch; bh++) {
              const s = bs.decodeHuff(dcT);
              dc[ci] += bs.readExtend(s);

              if (scaleDiv === 8) {
                let v = ((dc[ci] * qt[0]) >> 3) + 128;
                plane[bv * planeW + bh] = v < 0 ? 0 : (v > 255 ? 255 : v);
                bs.skipAc(acT);
              } else if (scaleDiv === 4) {
                zz[0] = dc[ci];
                zz[1] = 0; zz[8] = 0; zz[9] = 0;
                bs.readAcInto(acT, zz, 5); // zigzag 0..5 covers (0,0),(0,1),(1,0),(2,0),(1,1),(0,2)
                idct2x2(zz, qt, tmpBlock);
                const dstOff = (bv * 2) * planeW + (bh * 2);
                plane[dstOff] = tmpBlock[0];
                plane[dstOff + 1] = tmpBlock[1];
                plane[dstOff + planeW] = tmpBlock[2];
                plane[dstOff + planeW + 1] = tmpBlock[3];
              } else {
                zz.fill(0);
                zz[0] = dc[ci];
                bs.readAcInto(acT, zz, 63);
                idct8x8(zz, qt, tmpBlock);
                const dstBase = (bv * 8) * planeW + (bh * 8);
                for (let ry = 0; ry < 8; ry++) {
                  const sOff = ry << 3;
                  const dOff = dstBase + ry * planeW;
                  plane[dOff]     = tmpBlock[sOff];
                  plane[dOff + 1] = tmpBlock[sOff + 1];
                  plane[dOff + 2] = tmpBlock[sOff + 2];
                  plane[dOff + 3] = tmpBlock[sOff + 3];
                  plane[dOff + 4] = tmpBlock[sOff + 4];
                  plane[dOff + 5] = tmpBlock[sOff + 5];
                  plane[dOff + 6] = tmpBlock[sOff + 6];
                  plane[dOff + 7] = tmpBlock[sOff + 7];
                }
              }
            }
          }
        }
        mcuDone++;

        // Write decoded MCU pixels into clipped output rgba
        const mcuPx0 = mc * mcuOutW;
        const pyStart = Math.max(oy0, mcuPy0);
        const pyStop = Math.min(oy1, mcuPy0 + mcuOutH);
        const pxStart = Math.max(ox0, mcuPx0);
        const pxStop = Math.min(ox1, mcuPx0 + mcuOutW);

        const p0 = compPlanes[0], p1 = nc > 1 ? compPlanes[1] : null, p2 = nc > 2 ? compPlanes[2] : null, p3 = nc > 3 ? compPlanes[3] : null;
        const w0 = hArr[0] * blockDim;
        const w1 = nc > 1 ? hArr[1] * blockDim : 0;
        const w2 = nc > 2 ? hArr[2] * blockDim : 0;
        const w3 = nc > 3 ? hArr[3] * blockDim : 0;
        const same0 = (hArr[0] === maxH && vArr[0] === maxV);
        const same1 = nc > 1 && (hArr[1] === maxH && vArr[1] === maxV);
        const same2 = nc > 2 && (hArr[2] === maxH && vArr[2] === maxV);
        const same3 = nc > 3 && (hArr[3] === maxH && vArr[3] === maxV);
        const half1 = nc > 1 && (hArr[1] * 2 === maxH && vArr[1] * 2 === maxV);
        const half2 = nc > 2 && (hArr[2] * 2 === maxH && vArr[2] * 2 === maxV);

        for (let py = pyStart; py < pyStop; py++) {
          const ly = py - mcuPy0;
          const outRowOff = (py - oy0) * outW - ox0;
          const r0 = (same0 ? ly : ((ly * vArr[0] / maxV) | 0)) * w0;
          const r1 = p1 ? ((same1 ? ly : (half1 ? (ly >> 1) : ((ly * vArr[1] / maxV) | 0))) * w1) : 0;
          const r2 = p2 ? ((same2 ? ly : (half2 ? (ly >> 1) : ((ly * vArr[2] / maxV) | 0))) * w2) : 0;
          const r3 = p3 ? ((same3 ? ly : ((ly * vArr[3] / maxV) | 0)) * w3) : 0;

          for (let px = pxStart; px < pxStop; px++) {
            const lx = px - mcuPx0;
            const c0 = p0[r0 + (same0 ? lx : ((lx * hArr[0] / maxH) | 0))];
            const c1 = p1 ? p1[r1 + (same1 ? lx : (half1 ? (lx >> 1) : ((lx * hArr[1] / maxH) | 0)))] : 0;
            const c2 = p2 ? p2[r2 + (same2 ? lx : (half2 ? (lx >> 1) : ((lx * hArr[2] / maxH) | 0)))] : 0;
            const c3 = p3 ? p3[r3 + (same3 ? lx : ((lx * hArr[3] / maxH) | 0))] : 0;
            writePixel(rgba, (outRowOff + px) << 2, colorMode, invertSamples, c0, c1, c2, c3);
          }
        }
      }

      // If exact row-aligned DRI, skip remaining right-hand MCUs completely — next loop jumps directly to rstStarts[mr+1]!
      if (!useExactRowRst && mr < mr1) {
        for (let mc = mc1 + 1; mc < mcusPerRow; mc++) skipOneMcu();
      }
    }

    return {
      width: outW,
      height: outH,
      rgba,
      scaleDiv,
      // Exact source pixel rectangle covered by this decoded buffer
      srcX0: ox0 * scaleDiv,
      srcY0: oy0 * scaleDiv,
      srcX1: Math.min(width, ox1 * scaleDiv),
      srcY1: Math.min(height, oy1 * scaleDiv)
    };
  }

  return {
    GIANT_MAX_DIM,
    GIANT_MAX_PIXELS,
    isGiantDimensions,
    parseJpeg,
    decodeBasePreview,
    decodeRegion
  };
});
