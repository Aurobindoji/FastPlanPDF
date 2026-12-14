package com.fastplanpdf.viewer;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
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
    private final AtomicInteger pdfSeq = new AtomicInteger(1);
    private final ConcurrentHashMap<String, Uri> pdfUris = new ConcurrentHashMap<>();
    private final List<PendingPdf> pendingQueue = new ArrayList<>();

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
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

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
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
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
        webView.loadUrl(APP_ORIGIN + "/index.html?v=12");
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
                if (uriStr.equals(it.optString("uri")) || name.equals(it.optString("name"))) {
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
                if (uriStr.equals(it.optString("uri")) || name.equals(it.optString("name"))) continue;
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
        if (webView != null) {
            webView.evaluateJavascript(
                    "(window.__fpHandleAndroidBack ? window.__fpHandleAndroidBack() : 'exit')",
                    res -> {
                        if (res == null || !res.contains("handled")) {
                            runOnUiThread(MainActivity.super::onBackPressed);
                        }
                    }
            );
        } else {
            super.onBackPressed();
        }
    }

    private class AndroidBridge {
        @JavascriptInterface
        public boolean wasLaunchedWithPdf() {
            return launchedWithPdf;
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
                return "1.1.8";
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
                                break;
                            }
                        }
                    }
                    res.put("ok", true);
                    res.put("tag", tag);
                    res.put("downloadUrl", apkUrl);
                    res.put("releaseUrl", htmlUrl);
                    res.put("updatedAt", apkUpdated);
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
