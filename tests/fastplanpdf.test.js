const fs = require('fs');
const path = require('path');
const assert = require('assert');
const VectorEngine = require('../src/pdf_vector.js');

/**
 * Minimal valid PDF 1.4 generator for deterministic, self-contained engine tests.
 */
function buildSyntheticPdf({ width = 1000, height = 800, rotate = 0, stream = '', includeImage = false, extraFont = null }) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const fSansId = addObj('<< /Type /Font /Subtype /TrueType /BaseFont /ArialMT /Encoding /WinAnsiEncoding >>');
  const fBoldId = addObj('<< /Type /Font /Subtype /TrueType /BaseFont /Arial-BoldMT /Encoding /WinAnsiEncoding >>');
  const fExtraId = extraFont
    ? addObj(`<< /Type /Font /Subtype /TrueType /BaseFont /${extraFont} /Encoding /WinAnsiEncoding >>`)
    : null;
  const imgId = includeImage
    ? addObj('<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 12 >>\nstream\n123456789012\nendstream')
    : null;
  const contentId = addObj(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  const xobjDict = includeImage ? `/XObject << /Im1 ${imgId} 0 R >>` : '';
  const extraFontEntry = fExtraId ? `/F3 ${fExtraId} 0 R` : '';
  const resDict = `<< /Font << /F1 ${fSansId} 0 R /F2 ${fBoldId} 0 R ${extraFontEntry} >> ${xobjDict} >>`;
  const pageId = addObj(`<< /Type /Page /Parent 0 0 R /MediaBox [0 0 ${width} ${height}] /Rotate ${rotate} /Resources ${resDict} /Contents ${contentId} 0 R >>`);
  const pagesId = addObj(`<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>`);
  objects[pageId - 1] = objects[pageId - 1].replace('/Parent 0 0 R', `/Parent ${pagesId} 0 R`);
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

(async () => {
  console.log('Running FastPlanPDF v1.0 Engine Tests...');

  // 1. Vector CAD PDF: 0-width hairlines, explicit stroke widths, solid b/f* fills, exact un-clamped CAD text & Tz scale
  const cadLines = [];
  for (let i = 0; i < 210; i++) {
    cadLines.push(`0 w 0 0.8 0 RG ${20 + i * 4} 100 m ${20 + i * 4} 650 l S`);
  }
  // Explicit thick stroke (2.5 pt)
  cadLines.push('2.5 w 0.5 0 1 RG 50 200 m 450 200 l S');
  // AutoCAD-style triangulated solid fill (b with matching fill/stroke & 0 w hairline)
  cadLines.push('0 w 0.93 0.12 0.14 rg 0.93 0.12 0.14 RG 100 300 m 160 300 l 130 350 l b');
  // Even-odd compound fill with hole (f*)
  cadLines.push('0.2 0.4 0.9 rg 200 300 m 280 300 l 280 380 l 200 380 l h 220 320 m 260 320 l 260 360 l 220 360 l h f*');
  // Un-clamped small CAD label (0.65 pt) + bold heading + Tz horizontal scale
  cadLines.push('BT /F1 0.65 Tf 1 0 0 1 120 420 Tm (STATION-A1) Tj ET');
  cadLines.push('BT /F2 14 Tf 80 Tz 1 0 0 1 50 740 Tm (MASTER PLAN LAYOUT) Tj ET');

  const cadBytes = buildSyntheticPdf({ width: 1000, height: 800, rotate: 0, stream: cadLines.join('\n') });
  const cadInfo = await VectorEngine.inspectPdfBytes(cadBytes);
  assert(cadInfo.ok && cadInfo.pageCount === 1, 'CAD PDF inspected cleanly');
  const vp = await VectorEngine.buildVectorPage(cadInfo.doc, 0);
  assert(vp.ok && vp.isRichVector, 'Vector CAD page classified as Rich Vector');
  assert(vp.lines.length >= 141, `Extracted ${vp.lines.length} stroked lines`);
  assert(vp.lines.filter((l) => l.lw === 0).length >= 140, 'Preserved exact 0-width PDF hairlines');
  assert(vp.lines.some((l) => Math.abs(l.lw - 2.5) < 0.05), 'Preserved explicit 2.5pt stroke width');
  assert(vp.fills.length === 2 && vp.fillGrid instanceof Map, `Extracted ${vp.fills.length} solid fills into fillGrid`);
  assert(vp.fills[0].seam === true && vp.fills[0].rule === 'nonzero', 'AutoCAD b-fill seam flag preserved');
  assert(vp.fills[1].rule === 'evenodd' && vp.fills[1].polys.length === 2, 'Compound evenodd f* fill with hole preserved');

  const smallHit = VectorEngine.searchTexts(vp.texts, 'station-a1', 5)[0];
  assert(smallHit && Math.abs(smallHit.fontSize - 0.65) < 0.02, `Exact un-clamped 0.65pt font preserved (got ${smallHit && smallHit.fontSize})`);
  assert(smallHit.fontWeight === '400', 'Regular font weight preserved');

  const boldHit = VectorEngine.searchTexts(vp.texts, 'MASTER PLAN', 5)[0];
  assert(boldHit && boldHit.fontWeight === '700' && Math.abs(boldHit.scaleXRatio - 0.8) < 0.02, 'Bold weight & Tz=80 horizontal scale preserved');
  const calibriBytes = buildSyntheticPdf({ width: 595, height: 842, stream: 'BT /F3 10 Tf 1 0 0 1 60 700 Tm (HDPE, PN-6) Tj ET', extraFont: 'BCDJEE+Calibri' });
  const calVp = await VectorEngine.buildVectorPage(calibriBytes, 0);
  assert(calVp.ok && calVp.texts[0] && calVp.texts[0].fontFamily === 'calibri' && !calVp.hasCustomFont, 'Calibri font matched accurately with fallback');
  assert(vp.lineGrid instanceof Map && vp.lineGrid.size > 5, 'O(1) spatial lineGrid built');
  assert(vp.layers.length >= 2, `Virtual color layers created (${vp.layers.length})`);
  console.log(`  [PASS] Synthetic CAD Vector PDF: ${vp.lines.length} lines, ${vp.fills.length} fills, ${vp.texts.length} texts, ${vp.layers.length} layers`);

  // 2. 180-degree Rotated Page -> must bake upright coords and text angle (~0 rad)
  const rotStream = 'BT /F2 18 Tf -1 0 0 -1 500 100 Tm (UPRIGHT TITLE) Tj ET\n0 w 0 0 0 RG 10 10 m 990 10 l S';
  const rotBytes = buildSyntheticPdf({ width: 1000, height: 800, rotate: 180, stream: rotStream });
  const rotVp = await VectorEngine.buildVectorPage(rotBytes, 0);
  assert(rotVp.ok && rotVp.pageRotate === 180, '180° rotation detected');
  const titleHit = VectorEngine.searchTexts(rotVp.texts, 'UPRIGHT TITLE', 5)[0];
  assert(titleHit && titleHit.y < 150 && Math.abs(titleHit.angleRad) < 0.05, `180° rotated title baked upright at top (y=${titleHit && titleHit.y.toFixed(1)}, ang=${titleHit && titleHit.angleRad.toFixed(3)})`);
  console.log(`  [PASS] 180° Rotated PDF Upright Baking: y=${titleHit.y.toFixed(1)}, angle=${(titleHit.angleRad * 180 / Math.PI).toFixed(1)}°`);

  // 3. Scanned Image PDF -> must auto-detect HD Raster mode (isRichVector === false, imageCount >= 1)
  const scanStream = 'q 800 0 0 600 0 0 cm /Im1 Do Q';
  const scanBytes = buildSyntheticPdf({ width: 800, height: 600, rotate: 0, stream: scanStream, includeImage: true });
  const scanVp = await VectorEngine.buildVectorPage(scanBytes, 0);
  assert(scanVp.ok && scanVp.imageCount === 1 && !scanVp.isRichVector, 'Scanned PDF auto-classified as HD Raster');
  console.log('  [PASS] Scanned Image PDF Auto-Detection: imageCount=1 -> HD Raster');

  // 4. A4 Word/Office Document with Table Fills (0 CAD lines) + Custom/Indic Embedded Font -> must auto-detect HD Raster!
  const wordOps = [];
  for (let i = 0; i < 200; i++) {
    wordOps.push(`0 0 0 rg 40 ${100 + i * 3} 500 0.5 re f`);
  }
  wordOps.push('BT /F3 12 Tf 1 0 0 1 60 720 Tm (dk;kZy; fVIi.kh) Tj ET');
  const wordBytes = buildSyntheticPdf({ width: 595, height: 842, rotate: 0, stream: wordOps.join('\n'), extraFont: 'ABCDEE+KrutiDev010' });
  const wordVp = await VectorEngine.buildVectorPage(wordBytes, 0);
  assert(wordVp.ok && wordVp.hasCustomFont === true && !wordVp.isRichVector, 'Word/Indic-font A4 PDF auto-classified as HD Raster');
  console.log(`  [PASS] Word/Custom-Font A4 Guard: lines=${wordVp.lines.length}, fills=${wordVp.fills.length}, customFont=${wordVp.hasCustomFont} -> HD Raster`);

  // 4. Optional local benchmark PDF via env var FASTPLAN_BENCH_PDF
  const benchPath = process.env.FASTPLAN_BENCH_PDF;
  if (benchPath && fs.existsSync(benchPath)) {
    const bBytes = new Uint8Array(fs.readFileSync(benchPath));
    const bVp = await VectorEngine.buildVectorPage(bBytes, 0);
    assert(bVp.ok, 'Benchmark PDF parsed cleanly');
    console.log(`  [PASS] Local Benchmark PDF: ${bVp.lines.length} lines, ${bVp.fills.length} fills, ${bVp.texts.length} texts in ${bVp.parseMs} ms`);
  }

  // 6. ToUnicode bfrange: array form, ligature range, plain range
  const Core = require('../src/pdf_core.js');
  const cm = Core.parseToUnicodeCMap([
    '1 begincodespacerange <0000> <FFFF> endcodespacerange',
    '3 beginbfrange',
    '<0010> <0012> [<0041> <0042> <0043>]',
    '<0020> <0021> <00660069>',
    '<0030> <0032> <0915>',
    'endbfrange'
  ].join('\n'));
  assert.strictEqual(cm.map.get(0x10), 'A');
  assert.strictEqual(cm.map.get(0x12), 'C');
  assert.strictEqual(cm.map.get(0x20), 'fi', 'ligature range keeps its first letter');
  assert.strictEqual(cm.map.get(0x21), 'fj');
  assert.strictEqual(cm.map.get(0x32), 'ग');
  assert.ok(!cm.map.has(0x41), 'array contents are not read as another range');
  console.log('  [PASS] ToUnicode bfrange (array / ligature / range)');

  // 7. A page tree that points back at itself must not hang or overflow
  const loopPdf = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >> endobj',
    'trailer << /Root 1 0 R >>',
    '%%EOF'
  ].join('\n');
  const loopDoc = await Core.loadPdfDocument(new Uint8Array(Buffer.from(loopPdf, 'latin1')));
  assert.strictEqual(loopDoc.pages.length, 1, 'cyclic /Kids: the page is found once');
  console.log('  [PASS] Cyclic page tree guard');

  // 8. Colour set through cs / sc / scn (device colour spaces)
  const csBytes = buildSyntheticPdf({ stream: [
    '2 w /DeviceRGB CS 0 0 1 SC 10 10 m 200 10 l S',
    '/DeviceCMYK cs 0 1 1 0 scn 10 20 m 60 20 l 60 60 l h f',
    '/DeviceGray CS 0.5 SC 10 80 m 200 80 l S'
  ].join('\n') });
  const csInfo = await VectorEngine.inspectPdfBytes(csBytes);
  const csVp = await VectorEngine.buildVectorPage(csInfo.doc, 0);
  const cols = new Set(csVp.lines.map((l) => l.rgbHex).concat(csVp.fills.map((f) => f.rgbHex)));
  assert.ok(cols.has('#0000ff'), `blue stroke via /DeviceRGB CS + SC, got ${[...cols]}`);
  assert.ok(cols.has('#ff0000'), `red fill via /DeviceCMYK cs + scn, got ${[...cols]}`);
  console.log('  [PASS] cs / sc / scn colours');

  // 9. Binary PdfCore scanner: indirect /Length ref + strings containing "stream"/"endobj"
  const trickyPdf = [
    '%PDF-1.6',
    '1 0 obj << /Type /Catalog /Pages 2 0 R /Title (demo stream endobj string) >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 4 0 R >> endobj',
    '4 0 obj << /Length 5 0 R >>\nstream\n0 w 0 0 0 RG 10 10 m 200 200 l S\nendstream\nendobj',
    '5 0 obj 33 endobj',
    'trailer << /Root 1 0 R >>',
    '%%EOF'
  ].join('\n');
  const trickyInfo = await VectorEngine.inspectPdfBytes(new Uint8Array(Buffer.from(trickyPdf, 'latin1')));
  assert.strictEqual(trickyInfo.ok, true, 'Tricky PDF with indirect /Length parsed cleanly');
  assert.strictEqual(trickyInfo.pageCount, 1);
  const trickyVp = await VectorEngine.buildVectorPage(trickyInfo.doc, 0);
  assert.strictEqual(trickyVp.lines.length, 1, 'Indirect /Length content stream decoded');
  console.log('  [PASS] Binary PdfCore scanner (indirect /Length + embedded keywords)');

  // 10. Giant JPEG streaming engine: threshold check, header parse, base DC preview & tiled IDCT decode
  const GiantJpeg = require('../src/pdf_giant_jpeg.js');
  const RasterEngine = require('../src/pdf_raster.js');
  assert.strictEqual(GiantJpeg.isGiantDimensions(20556, 27960), true, '20556x27960 detected as giant');
  assert.strictEqual(GiantJpeg.isGiantDimensions(1600, 1200), false, '1600x1200 stays normal raster');

  // Minimal valid 16x16 baseline grayscale JPEG (SOF0, 1 comp, all-1 quant, trivial 1-bit DC/AC Huffman)
  // DC symbol 0 -> code '0' (diff=0 -> mid-gray 128), AC symbol 0x00 (EOB) -> code '0'
  // 4 blocks (2x2 of 8x8) -> 8 bits of 0x00 = 1 byte of entropy data!
  const tinyGrayJpeg = new Uint8Array([
    0xFF, 0xD8, // SOI
    0xFF, 0xDB, 0x00, 0x43, 0x00, // DQT id=0, 8-bit
    ...new Array(64).fill(1),
    0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x00, 0x10, 0x00, 0x10, 0x01, 0x01, 0x11, 0x00, // SOF0 16x16 1-comp
    0xFF, 0xC4, 0x00, 0x14, 0x00, // DHT DC id=0: 1 code of len 1 -> sym 0
    1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x00,
    0xFF, 0xC4, 0x00, 0x14, 0x10, // DHT AC id=0: 1 code of len 1 -> sym 0 (EOB)
    1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x00,
    0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00, // SOS
    0x00, // 8 zero bits = 4 blocks of (DC=0, EOB)
    0xFF, 0xD9 // EOI
  ]);
  const parsedTiny = GiantJpeg.parseJpeg(tinyGrayJpeg);
  assert.strictEqual(parsedTiny.ok, true, 'Baseline JPEG header parsed');
  assert.strictEqual(parsedTiny.width, 16);
  assert.strictEqual(parsedTiny.height, 16);
  const basePrev = GiantJpeg.decodeBasePreview(parsedTiny, { maxDim: 2400 });
  assert.strictEqual(basePrev.width, 2);
  assert.strictEqual(basePrev.height, 2);
  assert.strictEqual(basePrev.rgba[0], 128, 'DC-only midpoint decodes to 128');
  assert.ok(Array.isArray(parsedTiny.checkpoints) && parsedTiny.checkpoints.length >= 1, 'Non-DRI row checkpoints recorded');
  const reg1 = GiantJpeg.decodeRegion(parsedTiny, { sx: 4, sy: 4, sw: 8, sh: 8, targetW: 8, targetH: 8 });
  assert.strictEqual(reg1.scaleDiv, 1, '1:1 IDCT selected for zoomed region');
  assert.strictEqual(reg1.width, 8);
  assert.strictEqual(reg1.height, 8);
  assert.strictEqual(reg1.rgba[0], 128, '1:1 IDCT pixel matches exact midpoint 128');

  // Verify RasterEngine.docHasGiantImage & canHandleGiantPage on a PDF declaring a 20556x27960 DCTDecode XObject
  const giantPdfParts = [
    Buffer.from('%PDF-1.6\n', 'latin1'),
    Buffer.from(`1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n`, 'latin1'),
    Buffer.from(`2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n`, 'latin1'),
    Buffer.from(`3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 2466.72 3355.2] /Resources << /XObject << /I6 5 0 R >> >> /Contents 4 0 R >> endobj\n`, 'latin1'),
    Buffer.from(`4 0 obj << /Length 48 >>\nstream\nq 2466.72 0 0 3355.2 0 0 cm /I6 Do Q\nendstream\nendobj\n`, 'latin1'),
    Buffer.from(`5 0 obj << /Type /XObject /Subtype /Image /Width 20556 /Height 27960 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /DCTDecode /Length ${tinyGrayJpeg.length} >>\nstream\n`, 'latin1'),
    Buffer.from(tinyGrayJpeg),
    Buffer.from('\nendstream\nendobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1')
  ];
  const giantPdfBytes = new Uint8Array(Buffer.concat(giantPdfParts));
  const giantInfo = await VectorEngine.inspectPdfBytes(giantPdfBytes);
  assert.strictEqual(RasterEngine.docHasGiantImage(giantInfo.doc), true, 'docHasGiantImage detects giant image XObject');
  const giantVp = await VectorEngine.buildVectorPage(giantInfo.doc, 0);
  assert.strictEqual(giantVp.images.length, 1, 'VectorEngine captures image placement metadata');
  assert.strictEqual(RasterEngine.canHandleGiantPage(giantInfo.doc, giantVp), true, 'canHandleGiantPage routes giant DCTDecode page to GiantJpegEngine');
  console.log('  [PASS] Giant JPEG Streaming Engine & Raster Routing');

  // 5. Verify offline pdf.js vendor files when staged
  const vDir = path.join(__dirname, '..', 'src', 'vendor');
  if (fs.existsSync(vDir)) {
    assert(fs.existsSync(path.join(vDir, 'pdf.min.js')) && fs.existsSync(path.join(vDir, 'pdf.worker.min.js')), 'Bundled offline pdf.js & worker present');
    console.log('  [PASS] Offline pdf.js UMD + Worker bundle verified');
  }

  console.log('\nAll FastPlanPDF v1.0 Tests PASSED!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
