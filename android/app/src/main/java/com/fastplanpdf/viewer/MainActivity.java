package com.fastplanpdf.viewer;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedDispatcher;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

public class MainActivity extends Activity {
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String APP_ORIGIN = "https://" + APP_HOST;
    private static final int REQ_PICK_PDF = 1042;
    private static final String PREFS_NAME = "fastplanpdf_recents";
    private static final String KEY_RECENTS = "recents_json";

    private WebView webView;
    private volatile boolean jsReady = false;
    private volatile boolean launchedWithPdf = false;
    private volatile boolean openedFromExternal = false;
    private final AtomicInteger pdfSeq = new AtomicInteger(1);
    private final ConcurrentHashMap<String, Uri> pdfUris = new ConcurrentHashMap<>();
    private final List<PendingPdf> pendingQueue = new ArrayList<>();

    // In-app update: only the APK found by the last update check may be downloaded
    private static final String UPDATE_URL_PREFIX = "https://github.com/Aurobindoji/FastPlanPDF/releases/download/";
    private volatile String updApkUrl = null;
    private volatile String updApkSha256 = null;   // lowercase hex from the release asset digest, if given
    private volatile long updApkSize = -1;
    private volatile boolean updBusy = false;
    private volatile boolean updWaitingPermission = false;

    private static class PendingPdf {
        final String id;
        final String name;
        final long size;
        PendingPdf(String id, String name, long size) {
            this.id = id;
            this.name = name;
            this.size = size;
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        // Change the launcher icon only while the app is in the background (festival icons).
        FestivalIcon.apply(getApplicationContext());
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        FestivalIcon.scheduleNext(getApplicationContext());
        clearOldUpdateFiles();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#121318"));

        // Safe-area insets for Android 15/16 edge-to-edge status bar, cutout & navigation bar
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets sys = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                );
                v.setPadding(sys.left, sys.top, sys.right, sys.bottom);
            } else {
                v.setPadding(
                        insets.getSystemWindowInsetLeft(),
                        insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(),
                        insets.getSystemWindowInsetBottom()
                );
            }
            return insets;
        });

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#121318"));
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setCacheMode(WebSettings.LOAD_NO_CACHE);

        webView.addJavascriptInterface(new AndroidBridge(), "FastPlanAndroid");

        // Android 13+: with targetSdk 36, Android 16+ never calls onBackPressed() (predictive back),
        // so Back must be handled through OnBackInvokedDispatcher or it simply closes the app.
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            // Only the app's own pages may load inside the WebView (it has the Android bridge); anything else is blocked.
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String u = request.getUrl() == null ? "" : request.getUrl().toString();
                return !(u.equals(APP_ORIGIN) || u.startsWith(APP_ORIGIN + "/"));
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null || !APP_HOST.equals(uri.getHost())) {
                    return super.shouldInterceptRequest(view, request);
                }
                String path = uri.getPath();
                if (path == null || "/".equals(path)) path = "/index.html";

                // 1. Stream user-picked or Intent-opened PDFs directly from Android ContentResolver
                if (path.startsWith("/pdf/")) {
                    String pdfId = path.substring("/pdf/".length());
                    Uri pdfUri = pdfUris.get(pdfId);
                    if (pdfUri == null) return notFound();
                    try {
                        InputStream is = getContentResolver().openInputStream(pdfUri);
                        if (is == null) return notFound();
                        WebResourceResponse resp = new WebResourceResponse("application/pdf", null, is);
                        Map<String, String> headers = new HashMap<>();
                        headers.put("Access-Control-Allow-Origin", APP_ORIGIN);
                        headers.put("Cache-Control", "no-store");
                        resp.setResponseHeaders(headers);
                        return resp;
                    } catch (Exception ex) {
                        return notFound();
                    }
                }

                // 2. Serve bundled offline app assets (HTML, CSS, JS, pdf.js worker)
                String rel = path.startsWith("/") ? path.substring(1) : path;
                if (rel.contains("..")) return notFound();
                try {
                    InputStream is = getAssets().open("www/" + rel);
                    String mime = guessMime(rel);
                    String enc = (mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json")) ? "UTF-8" : null;
                    WebResourceResponse resp = new WebResourceResponse(mime, enc, is);
                    Map<String, String> headers = new HashMap<>();
                    headers.put("Access-Control-Allow-Origin", APP_ORIGIN);
                    resp.setResponseHeaders(headers);
                    return resp;
                } catch (Exception ex) {
                    return notFound();
                }
            }
        });

        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));
        setContentView(root);

        handleIncomingIntent(getIntent(), true);
        webView.clearCache(true);
        webView.loadUrl(APP_ORIGIN + "/index.html?v=27");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent, false);
    }

    private void handleIncomingIntent(Intent intent, boolean isInitial) {
        if (intent == null) return;
        String action = intent.getAction();
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        }
        if (uri != null) {
            if (isInitial) launchedWithPdf = true;
            openedFromExternal = true;
            tryPersistPermission(uri, intent.getFlags());
            queuePdfUri(uri, true);
        }
    }

    private void tryPersistPermission(Uri uri, int intentFlags) {
        try {
            int takeFlags = intentFlags & Intent.FLAG_GRANT_READ_URI_PERMISSION;
            if (takeFlags == 0) takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION;
            getContentResolver().takePersistableUriPermission(uri, takeFlags);
        } catch (Exception ignored) {}
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_PICK_PDF || resultCode != RESULT_OK || data == null) return;
        int flags = data.getFlags();
        openedFromExternal = false;
        ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 0) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri u = clip.getItemAt(i).getUri();
                if (u != null) {
                    tryPersistPermission(u, flags);
                    queuePdfUri(u, true);
                }
            }
        } else if (data.getData() != null) {
            tryPersistPermission(data.getData(), flags);
            queuePdfUri(data.getData(), true);
        }
    }

    private void queuePdfUri(Uri uri, boolean saveRecent) {
        queuePdfUri(uri, saveRecent, null);
    }

    private void queuePdfUri(Uri uri, boolean saveRecent, String displayNameOverride) {
        String id = String.valueOf(pdfSeq.getAndIncrement());
        String name = (displayNameOverride != null && !displayNameOverride.trim().isEmpty())
                ? displayNameOverride.trim()
                : resolveDisplayName(uri);
        long size = resolveFileSize(uri);
        pdfUris.put(id, uri);
        if (saveRecent) {
            String localFile = makeStableLocalName(uri.toString(), name);
            saveRecentItem(uri.toString(), name, size, localFile);
            cacheRecentCopyAsync(uri, localFile);
        }
        synchronized (pendingQueue) {
            if (!jsReady) {
                pendingQueue.add(new PendingPdf(id, name, size));
                return;
            }
        }
        dispatchToJs(id, name);
    }

    private String makeStableLocalName(String uriStr, String name) {
        String safe = (name != null ? name : "Document.pdf").replaceAll("[^A-Za-z0-9._-]", "_");
        if (safe.length() > 64) safe = safe.substring(safe.length() - 64);
        String hash = Integer.toHexString((uriStr + "|" + name).hashCode());
        return hash + "_" + safe;
    }

    private void cacheRecentCopyAsync(Uri sourceUri, String localFileName) {
        if (sourceUri == null || localFileName == null) return;
        if ((getPackageName() + ".files").equals(sourceUri.getAuthority())) return;
        new Thread(() -> {
            try {
                File dir = new File(getFilesDir(), "recents");
                if (!dir.exists()) dir.mkdirs();
                File dst = new File(dir, localFileName);
                File tmp = new File(dir, localFileName + ".tmp");
                long maxBytes = 80L * 1024L * 1024L; // 80 MB cap per cached PDF
                long copied = 0;
                try (InputStream in = getContentResolver().openInputStream(sourceUri);
                     FileOutputStream out = new FileOutputStream(tmp)) {
                    if (in == null) return;
                    byte[] buf = new byte[32768];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        copied += n;
                        if (copied > maxBytes) {
                            tmp.delete();
                            return;
                        }
                        out.write(buf, 0, n);
                    }
                }
                if (copied > 0) {
                    if (dst.exists()) dst.delete();
                    tmp.renameTo(dst);
                    pruneRecentCache(dir, 15);
                } else {
                    tmp.delete();
                }
            } catch (Exception ignored) {}
        }).start();
    }

    private void pruneRecentCache(File dir, int maxKeep) {
        try {
            File[] files = dir.listFiles((d, nm) -> !nm.endsWith(".tmp"));
            if (files == null || files.length <= maxKeep) return;
            Arrays.sort(files, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
            for (int i = maxKeep; i < files.length; i++) {
                files[i].delete();
            }
        } catch (Exception ignored) {}
    }

    private void dispatchToJs(String id, String name) {
        String js = "window.__fpOpenAndroidPdf && window.__fpOpenAndroidPdf("
                + JSONObject.quote(id) + ", " + JSONObject.quote(name) + ");";
        runOnUiThread(() -> {
            if (webView != null) webView.evaluateJavascript(js, null);
        });
    }

    // Same entry: same URI, or the same file reached through a new URI (same name AND same size).
    // A different file that only shares the name (two "plan.pdf") keeps its own entry.
    private static boolean sameRecent(JSONObject it, String uriStr, String name, long size) {
        if (uriStr.equals(it.optString("uri"))) return true;
        long oldSize = it.optLong("size", -1);
        return name.equals(it.optString("name")) && size > 0 && oldSize == size;
    }

    private void saveRecentItem(String uriStr, String name, long size, String localFile) {
        try {
            SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            JSONArray oldArr = new JSONArray(sp.getString(KEY_RECENTS, "[]"));
            String preservedLocal = localFile;
            JSONArray nextArr = new JSONArray();
            JSONObject cur = new JSONObject();
            for (int i = 0; i < oldArr.length(); i++) {
                JSONObject it = oldArr.optJSONObject(i);
                if (it == null) continue;
                if (sameRecent(it, uriStr, name, size)) {
                    if (preservedLocal == null || preservedLocal.isEmpty()) {
                        preservedLocal = it.optString("localFile", "");
                    }
                }
            }
            cur.put("uri", uriStr);
            cur.put("name", name);
            cur.put("size", size);
            cur.put("ts", System.currentTimeMillis());
            if (preservedLocal != null && !preservedLocal.isEmpty()) {
                cur.put("localFile", preservedLocal);
            }
            nextArr.put(cur);
            for (int i = 0; i < oldArr.length() && nextArr.length() < 25; i++) {
                JSONObject it = oldArr.optJSONObject(i);
                if (it == null) continue;
                if (sameRecent(it, uriStr, name, size)) continue;
                nextArr.put(it);
            }
            sp.edit().putString(KEY_RECENTS, nextArr.toString()).apply();
        } catch (Exception ignored) {}
    }

    private String resolveDisplayName(Uri uri) {
        if (uri == null) return "Document.pdf";
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null && !n.trim().isEmpty()) return n.trim();
            }
        } catch (Exception ignored) {}
        String seg = uri.getLastPathSegment();
        if (seg != null && !seg.trim().isEmpty()) {
            int slash = seg.lastIndexOf('/');
            return slash >= 0 ? seg.substring(slash + 1) : seg;
        }
        return "Document.pdf";
    }

    private long resolveFileSize(Uri uri) {
        if (uri == null) return 0;
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) {
                return c.getLong(0);
            }
        } catch (Exception ignored) {}
        return 0;
    }

    private static String guessMime(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                null, new ByteArrayInputStream(new byte[0]));
    }

    @Override
    public void onBackPressed() {
        handleBack();
    }

    // Back: closes sheets / drawer / search first. When opened from another app (e.g. WhatsApp),
    // Back on the PDF closes the viewer and returns directly to that app; when opened from the
    // launcher, Back returns to Recent Files and only leaves the app from there.
    private void handleBack() {
        if (webView == null) {
            if (openedFromExternal) {
                openedFromExternal = false;
                finish();
            } else {
                moveTaskToBack(true);
            }
            return;
        }
        webView.evaluateJavascript(
                "(window.__fpHandleAndroidBack ? window.__fpHandleAndroidBack() : 'exit')",
                res -> {
                    if (res == null || !res.contains("handled")) {
                        runOnUiThread(() -> {
                            if (openedFromExternal) {
                                openedFromExternal = false;
                                finish();
                            } else {
                                moveTaskToBack(true);
                            }
                        });
                    }
                }
        );
    }

    // ---- In-app update (download -> verify -> system installer) ----

    private void clearOldUpdateFiles() {
        try {
            File dir = new File(getCacheDir(), UpdateApkProvider.DIR);
            File[] files = dir.listFiles();
            if (files != null) for (File f : files) f.delete();
        } catch (Exception ignored) {}
    }

    private void sendUpdateState(String phase, int pct, String error) {
        try {
            JSONObject o = new JSONObject();
            o.put("phase", phase);
            if (pct >= 0) o.put("pct", pct);
            if (error != null) o.put("error", error);
            final String payload = o.toString();
            runOnUiThread(() -> {
                if (webView != null) {
                    webView.evaluateJavascript("window.__fpOnUpdateProgress && window.__fpOnUpdateProgress(" + JSONObject.quote(payload) + ");", null);
                }
            });
        } catch (Exception ignored) {}
    }

    private long installedVersionCode() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception ex) {
            return 0;
        }
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format("%02x", x & 0xff));
        return sb.toString();
    }

    private void runUpdateDownload() {
        HttpURLConnection conn = null;
        File out = UpdateApkProvider.apkFile(this);
        try {
            String urlStr = updApkUrl;
            if (urlStr == null || !urlStr.startsWith(UPDATE_URL_PREFIX) || !urlStr.toLowerCase().endsWith(".apk")) {
                throw new Exception("No update file");
            }
            File dir = out.getParentFile();
            if (dir != null && !dir.exists()) dir.mkdirs();
            clearOldUpdateFiles();

            sendUpdateState("download", 0, null);
            final long t0 = SystemClock.elapsedRealtime();
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(true);
            // GitHub's download host has several addresses and one may not answer on some networks;
            // a short per-address wait lets the next address be tried after ~4 s instead of 15 s.
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(20000);
            conn.setRequestProperty("User-Agent", "FastPlanPDF-Android/" + installedVersionCode());
            int code = conn.getResponseCode();
            Log.i("FPUpdate", "response " + code + " from " + conn.getURL().getHost() + " after " + (SystemClock.elapsedRealtime() - t0) + " ms");
            if (code != 200) throw new Exception("HTTP " + code);
            if (!conn.getURL().getProtocol().equals("https")) throw new Exception("Insecure redirect");
            long total = conn.getContentLengthLong();
            if (total <= 0) total = updApkSize;

            MessageDigest md = MessageDigest.getInstance("SHA-256");
            long done = 0;
            int lastPct = -1;
            try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(out)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    fos.write(buf, 0, n);
                    md.update(buf, 0, n);
                    done += n;
                    if (done > 200L * 1024 * 1024) throw new Exception("File too large");
                    if (done == n) Log.i("FPUpdate", "first data after " + (SystemClock.elapsedRealtime() - t0) + " ms");
                    if (total > 0) {
                        int pct = (int) Math.min(100, (done * 100) / total);
                        if (pct != lastPct) { lastPct = pct; sendUpdateState("download", pct, null); }
                    }
                }
            }

            Log.i("FPUpdate", "downloaded " + done + " bytes in " + (SystemClock.elapsedRealtime() - t0) + " ms");
            sendUpdateState("verify", -1, null);
            if (updApkSize > 0 && done != updApkSize) throw new Exception("Size mismatch");
            String sha = updApkSha256;
            if (sha != null && !sha.isEmpty() && !sha.equalsIgnoreCase(hex(md.digest()))) {
                throw new Exception("Checksum mismatch");
            }
            PackageInfo pi = getPackageManager().getPackageArchiveInfo(out.getAbsolutePath(), 0);
            if (pi == null || !getPackageName().equals(pi.packageName)) throw new Exception("Not a FastPlanPDF APK");
            long newCode = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
            if (newCode <= installedVersionCode()) throw new Exception("Already up to date");

            runOnUiThread(this::installDownloadedUpdate);
        } catch (Exception ex) {
            try { out.delete(); } catch (Exception ignored) {}
            updBusy = false;
            sendUpdateState("error", -1, ex.getMessage() != null ? ex.getMessage() : "Download failed");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    // Runs on the UI thread
    private void installDownloadedUpdate() {
        File f = UpdateApkProvider.apkFile(this);
        if (!f.isFile()) {
            updBusy = false;
            sendUpdateState("error", -1, "Update file missing");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            // One-time Android permission: "Allow from this source"
            updWaitingPermission = true;
            sendUpdateState("permission", -1, null);
            try {
                Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                startActivity(s);
            } catch (Exception ex) {
                updWaitingPermission = false;
                updBusy = false;
                sendUpdateState("error", -1, "Cannot open permission screen");
            }
            return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(UpdateApkProvider.buildUri(this), "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            sendUpdateState("installer", -1, null);
            // Step aside: the installer dialog is translucent, and Android kills this app when the
            // update lands. If our screen stayed visible behind the dialog, Android would restart
            // it on its own before the user taps "Done" / "Open". Moving our task back avoids that.
            moveTaskToBack(true);
        } catch (Exception ex) {
            sendUpdateState("error", -1, "Cannot open installer");
        } finally {
            updBusy = false;
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (updWaitingPermission) {
            updWaitingPermission = false;
            if (Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls()) {
                installDownloadedUpdate();
            } else {
                updBusy = false;
                sendUpdateState("denied", -1, null);
            }
        }
    }

    private class AndroidBridge {
        @JavascriptInterface
        public boolean wasLaunchedWithPdf() {
            return launchedWithPdf;
        }

        @JavascriptInterface
        public boolean isOpenedFromExternal() {
            return openedFromExternal;
        }

        @JavascriptInterface
        public void pickPdf() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("application/pdf");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                startActivityForResult(i, REQ_PICK_PDF);
            });
        }

        @JavascriptInterface
        public String getRecentPdfs() {
            try {
                SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                return sp.getString(KEY_RECENTS, "[]");
            } catch (Exception ex) {
                return "[]";
            }
        }

        @JavascriptInterface
        public void openRecentPdf(String uriStr) {
            if (uriStr == null || uriStr.trim().isEmpty()) return;
            if (!uriStr.startsWith("content://")) return;   // never open file:// or other schemes from the page
            openedFromExternal = false;
            runOnUiThread(() -> {
                String savedLocal = "";
                String savedName = "";
                try {
                    SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                    JSONArray arr = new JSONArray(sp.getString(KEY_RECENTS, "[]"));
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject it = arr.optJSONObject(i);
                        if (it != null && uriStr.equals(it.optString("uri"))) {
                            savedLocal = it.optString("localFile", "");
                            savedName = it.optString("name", "");
                            break;
                        }
                    }
                } catch (Exception ignored) {}

                // 1. Try original URI first (if persistable permission is still granted)
                try {
                    Uri u = Uri.parse(uriStr);
                    try (InputStream test = getContentResolver().openInputStream(u)) {
                        if (test != null) {
                            queuePdfUri(u, true, savedName);
                            return;
                        }
                    }
                } catch (Exception ignored) {}

                // 2. Fallback to persistent private cached copy (survives app close / WhatsApp / File Manager expiry!)
                if (!savedLocal.isEmpty()) {
                    File cached = new File(new File(getFilesDir(), "recents"), savedLocal);
                    if (cached.exists() && cached.isFile() && cached.length() > 0) {
                        cached.setLastModified(System.currentTimeMillis());
                        Uri localUri = RecentFileProvider.buildUri(MainActivity.this, savedLocal);
                        queuePdfUri(localUri, false, savedName);
                        return;
                    }
                }

                if (webView != null) webView.evaluateJavascript("window.__fpCancelOpening && window.__fpCancelOpening();", null);
                Toast.makeText(MainActivity.this, "यह फ़ाइल हटाई या बदली जा चुकी है — कृपया दोबारा चुनें", Toast.LENGTH_SHORT).show();
                pickPdf();
            });
        }

        @JavascriptInterface
        public void sharePdf(String pdfId, String fileName) {
            Uri uri = pdfUris.get(pdfId);
            runOnUiThread(() -> {
                if (uri == null) {
                    Toast.makeText(MainActivity.this, "शेयर करने के लिए कोई PDF खुली नहीं है", Toast.LENGTH_SHORT).show();
                    return;
                }
                try {
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("application/pdf");
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    if (fileName != null && !fileName.isEmpty()) {
                        send.putExtra(Intent.EXTRA_SUBJECT, fileName);
                    }
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    send.setClipData(ClipData.newRawUri(fileName != null ? fileName : "PDF", uri));
                    startActivity(Intent.createChooser(send, "PDF शेयर करें"));
                } catch (Exception ex) {
                    Toast.makeText(MainActivity.this, "शेयर करने में त्रुटि: " + ex.getMessage(), Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public String getAppVersion() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception ex) {
                return "1.1.23";
            }
        }

        @JavascriptInterface
        public void openExternalUrl(String urlStr) {
            if (urlStr == null || !urlStr.startsWith("https://")) return;
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(urlStr));
                    startActivity(i);
                } catch (Exception ex) {
                    Toast.makeText(MainActivity.this, "लिंक खोलने में त्रुटि", Toast.LENGTH_SHORT).show();
                }
            });
        }

        /** A web link inside a PDF, after the user confirmed it: only http(s) and mailto. */
        @JavascriptInterface
        public void openPdfLink(String urlStr) {
            if (urlStr == null) return;
            final String u = urlStr.trim();
            String low = u.toLowerCase(java.util.Locale.ROOT);
            if (!(low.startsWith("https://") || low.startsWith("http://") || low.startsWith("mailto:")) || u.length() > 2048) return;
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(u));
                    i.addCategory(Intent.CATEGORY_BROWSABLE);
                    startActivity(i);
                } catch (Exception ex) {
                    Toast.makeText(MainActivity.this, "लिंक खोलने में त्रुटि / Could not open the link", Toast.LENGTH_SHORT).show();
                }
            });
        }

        /** Copies text the user picked in a PDF. */
        @JavascriptInterface
        public void copyText(String text) {
            if (text == null) return;
            final String t = text.length() > 200000 ? text.substring(0, 200000) : text;
            runOnUiThread(() -> {
                try {
                    android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                    if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("PDF text", t));
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void checkForUpdates() {
            new Thread(() -> {
                JSONObject res = new JSONObject();
                HttpURLConnection conn = null;
                try {
                    String curVer = getAppVersion();
                    res.put("currentVersion", curVer);
                    URL url = new URL("https://api.github.com/repos/Aurobindoji/FastPlanPDF/releases/latest");
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(9000);
                    conn.setReadTimeout(9000);
                    conn.setRequestProperty("Accept", "application/vnd.github+json");
                    conn.setRequestProperty("User-Agent", "FastPlanPDF-Android/" + curVer);
                    int code = conn.getResponseCode();
                    if (code != 200) throw new Exception("HTTP " + code);
                    BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                    br.close();

                    JSONObject rel = new JSONObject(sb.toString());
                    String tag = rel.optString("tag_name", "v" + curVer);
                    String htmlUrl = rel.optString("html_url", "https://github.com/Aurobindoji/FastPlanPDF/releases");
                    String apkUrl = htmlUrl;
                    String apkUpdated = "";
                    JSONArray assets = rel.optJSONArray("assets");
                    if (assets != null) {
                        for (int i = 0; i < assets.length(); i++) {
                            JSONObject a = assets.optJSONObject(i);
                            if (a == null) continue;
                            String nm = a.optString("name", "").toLowerCase();
                            if (nm.endsWith(".apk")) {
                                apkUrl = a.optString("browser_download_url", htmlUrl);
                                apkUpdated = a.optString("updated_at", "");
                                String dg = a.optString("digest", "");
                                updApkUrl = apkUrl;
                                updApkSha256 = dg.startsWith("sha256:") ? dg.substring(7).toLowerCase() : null;
                                updApkSize = a.optLong("size", -1);
                                break;
                            }
                        }
                    }
                    res.put("ok", true);
                    res.put("tag", tag);
                    res.put("downloadUrl", apkUrl);
                    res.put("releaseUrl", htmlUrl);
                    res.put("updatedAt", apkUpdated);
                    res.put("inApp", updApkUrl != null && updApkUrl.startsWith(UPDATE_URL_PREFIX));
                } catch (Exception ex) {
                    try {
                        res.put("ok", false);
                        res.put("error", ex.getMessage() != null ? ex.getMessage() : "Network error");
                    } catch (Exception ignored) {}
                } finally {
                    if (conn != null) conn.disconnect();
                }
                final String payload = res.toString();
                runOnUiThread(() -> {
                    if (webView != null) {
                        webView.evaluateJavascript("window.__fpOnUpdateResult && window.__fpOnUpdateResult(" + JSONObject.quote(payload) + ");", null);
                    }
                });
            }).start();
        }

        // "Share app": copy this app's own APK to cache/share/FastPlanPDF-<version>.apk and open the share sheet
        @JavascriptInterface
        public void shareAppApk() {
            new Thread(() -> {
                try {
                    String ver = getAppVersion();
                    File dir = new File(getCacheDir(), UpdateApkProvider.SHARE_DIR);
                    if (!dir.exists()) dir.mkdirs();
                    File[] old = dir.listFiles();
                    if (old != null) for (File f : old) f.delete();
                    File out = new File(dir, "FastPlanPDF-" + ver + ".apk");
                    try (InputStream in = new FileInputStream(getApplicationInfo().sourceDir);
                         FileOutputStream fos = new FileOutputStream(out)) {
                        byte[] buf = new byte[64 * 1024];
                        int n;
                        while ((n = in.read(buf)) > 0) fos.write(buf, 0, n);
                    }
                    final Uri uri = UpdateApkProvider.buildShareUri(MainActivity.this, out.getName());
                    final String label = "FastPlanPDF " + ver;
                    runOnUiThread(() -> {
                        try {
                            Intent send = new Intent(Intent.ACTION_SEND);
                            send.setType("application/vnd.android.package-archive");
                            send.putExtra(Intent.EXTRA_STREAM, uri);
                            send.putExtra(Intent.EXTRA_SUBJECT, label);
                            send.putExtra(Intent.EXTRA_TEXT, label + " (Android) — https://github.com/Aurobindoji/FastPlanPDF/releases/latest");
                            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            send.setClipData(ClipData.newRawUri(out.getName(), uri));
                            startActivity(Intent.createChooser(send, "ऐप शेयर करें / Share app"));
                        } catch (Exception ex) {
                            Toast.makeText(MainActivity.this, "शेयर करने में त्रुटि: " + ex.getMessage(), Toast.LENGTH_SHORT).show();
                        }
                    });
                } catch (Exception ex) {
                    final String msg = ex.getMessage();
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "ऐप शेयर नहीं हो सका: " + msg, Toast.LENGTH_SHORT).show());
                }
            }).start();
        }

        @JavascriptInterface
        public boolean downloadAndInstallUpdate() {
            if (updBusy || updApkUrl == null) return false;
            updBusy = true;
            new Thread(MainActivity.this::runUpdateDownload).start();
            return true;
        }

        @JavascriptInterface
        public void onReady() {
            List<PendingPdf> toFlush;
            synchronized (pendingQueue) {
                jsReady = true;
                toFlush = new ArrayList<>(pendingQueue);
                pendingQueue.clear();
            }
            for (PendingPdf p : toFlush) {
                dispatchToJs(p.id, p.name);
            }
        }
    }
}
