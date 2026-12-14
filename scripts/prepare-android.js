const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const wwwOut = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'www');

function rmrf(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

// Ensure offline pdf.js UMD bundle is synced into src/vendor/
const pdfJsBuild = path.join(root, 'node_modules', 'pdfjs-dist', 'build');
const vendorDir = path.join(root, 'src', 'vendor');
fs.mkdirSync(vendorDir, { recursive: true });
['pdf.min.js', 'pdf.worker.min.js'].forEach((fn) => {
  const s = path.join(pdfJsBuild, fn);
  if (fs.existsSync(s)) fs.copyFileSync(s, path.join(vendorDir, fn));
});

rmrf(wwwOut);
fs.mkdirSync(wwwOut, { recursive: true });
fs.copyFileSync(path.join(root, 'index.html'), path.join(wwwOut, 'index.html'));
copyDir(path.join(root, 'src'), path.join(wwwOut, 'src'));
if (fs.existsSync(path.join(root, 'styles'))) copyDir(path.join(root, 'styles'), path.join(wwwOut, 'styles'));
console.log('Staged FastPlanPDF v1.0 web assets into android/app/src/main/assets/www/');
