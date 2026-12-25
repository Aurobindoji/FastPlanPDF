const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const wwwOut = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'www');

function rmrf(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}
function ensureCopy(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

// Sync local offline pdf.js UMD bundle into src/vendor/
const pdfJsBuild = path.join(root, 'node_modules', 'pdfjs-dist', 'build');
const vendorDir = path.join(root, 'src', 'vendor');
fs.mkdirSync(vendorDir, { recursive: true });
['pdf.min.js', 'pdf.worker.min.js'].forEach((fn) => {
  const s = path.join(pdfJsBuild, fn);
  if (fs.existsSync(s)) fs.copyFileSync(s, path.join(vendorDir, fn));
});

// Stage ONLY clean standalone Smartphone UI + shared 60 FPS PDF engines (ZERO desktop HTML/CSS/JS!)
rmrf(wwwOut);
fs.mkdirSync(wwwOut, { recursive: true });
ensureCopy(path.join(root, 'mobile.html'), path.join(wwwOut, 'index.html'));
ensureCopy(path.join(root, 'styles', 'mobile.css'), path.join(wwwOut, 'styles', 'mobile.css'));
['pdf_core.js', 'pdf_vector.js', 'pdf_giant_jpeg.js', 'pdf_raster.js', 'mobile_app.js'].forEach((fn) => {
  ensureCopy(path.join(root, 'src', fn), path.join(wwwOut, 'src', fn));
});
['pdf.min.js', 'pdf.worker.min.js'].forEach((fn) => {
  ensureCopy(path.join(vendorDir, fn), path.join(wwwOut, 'src', 'vendor', fn));
});
console.log('Staged standalone FastPlanPDF Mobile v1.1 (mobile.html + mobile.css + mobile_app.js + shared engines) into android/app/src/main/assets/www/');
