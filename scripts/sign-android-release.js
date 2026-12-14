// Signs the release APK with signing-key rotation (APK Signature Scheme v3 lineage):
//   - old key  -> v1/v2 signatures (older Android) + first entry of the lineage
//   - new key  -> v3 signature on Android 9+ (API 28+), proven by the lineage
// so phones that have the old-key app installed can still update in place.
//
// Usage: node scripts/sign-android-release.js <out.apk> [in.apk]
// Needs ANDROID_HOME (build-tools 36.0.0) and android/keystore.properties (git-ignored):
//   storeFile, storePassword, keyAlias, keyPassword                 (old key)
//   newStoreFile, newStorePassword, newKeyAlias, newKeyPassword     (new key)
//   lineageFile                                                     (from `apksigner rotate`)
// Passwords are handed to apksigner through environment variables, never on the command line.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const androidDir = path.join(root, 'android');
const propsFile = path.join(androidDir, 'keystore.properties');
const outApk = process.argv[2];
const inApk = process.argv[3] || path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');

function fail(msg) { console.error(`sign-android-release: ${msg}`); process.exit(1); }
if (!outApk) fail('usage: node scripts/sign-android-release.js <out.apk> [in.apk]');
if (!fs.existsSync(inApk)) fail(`input APK not found: ${inApk}`);
if (!fs.existsSync(propsFile)) fail('android/keystore.properties not found');

const props = {};
fs.readFileSync(propsFile, 'utf8').split(/\r?\n/).forEach((l) => {
  if (!l || l.startsWith('#') || !l.includes('=')) return;
  const i = l.indexOf('=');
  props[l.slice(0, i).trim()] = l.slice(i + 1).trim();
});
['storeFile', 'storePassword', 'keyAlias', 'keyPassword',
  'newStoreFile', 'newStorePassword', 'newKeyAlias', 'newKeyPassword', 'lineageFile'].forEach((k) => {
  if (!props[k]) fail(`missing "${k}" in keystore.properties`);
});
const p = (f) => path.resolve(androidDir, f);

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) fail('set ANDROID_HOME');
const isWin = process.platform === 'win32';
const apksigner = path.join(sdk, 'build-tools', '36.0.0', isWin ? 'apksigner.bat' : 'apksigner');
if (!fs.existsSync(apksigner)) fail(`apksigner not found: ${apksigner}`);

function run(args) {
  const env = Object.assign({}, process.env, {
    FP_OLD_KS_PASS: props.storePassword,
    FP_OLD_KEY_PASS: props.keyPassword,
    FP_NEW_KS_PASS: props.newStorePassword,
    FP_NEW_KEY_PASS: props.newKeyPassword
  });
  const r = isWin
    ? spawnSync('cmd', ['/c', apksigner].concat(args), { env, encoding: 'utf8' })
    : spawnSync(apksigner, args, { env, encoding: 'utf8' });
  const out = `${r.stdout || ''}${r.stderr || ''}`.split(/\r?\n/).filter((l) => l && !l.startsWith('WARNING')).join('\n');
  return { code: r.status, out };
}

const signed = run([
  'sign',
  '--ks', p(props.storeFile), '--ks-key-alias', props.keyAlias,
  '--ks-pass', 'env:FP_OLD_KS_PASS', '--key-pass', 'env:FP_OLD_KEY_PASS',
  '--next-signer',
  '--ks', p(props.newStoreFile), '--ks-key-alias', props.newKeyAlias,
  '--ks-pass', 'env:FP_NEW_KS_PASS', '--key-pass', 'env:FP_NEW_KEY_PASS',
  '--lineage', p(props.lineageFile),
  '--rotation-min-sdk-version', '28',
  '--out', path.resolve(outApk),
  inApk
]);
if (signed.code !== 0) fail(`apksigner sign failed:\n${signed.out}`);

const v = run(['verify', '-v', '--print-certs', path.resolve(outApk)]);
if (v.code !== 0) fail(`verify failed:\n${v.out}`);
console.log(v.out.split('\n').filter((l) => /Verified using|Number of signers|SHA-256|lineage/i.test(l)).join('\n'));
console.log(`Signed with key rotation -> ${path.resolve(outApk)}`);
