package com.fastplanpdf.viewer;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Serves, read-only, only (1) the downloaded and verified update APK for the system installer
 * and (2) the copy of this app's own APK made for "Share app" (cache/share/<App>-<version>.apk).
 * Nothing else in the app's storage is reachable through it.
 */
public class UpdateApkProvider extends ContentProvider {

    static final String DIR = "updates";
    static final String SHARE_DIR = "share";
    static final String FILE = "FastPlanPDF-update.apk";

    public static File apkFile(Context ctx) {
        return new File(new File(ctx.getCacheDir(), DIR), FILE);
    }

    public static Uri buildUri(Context ctx) {
        return new Uri.Builder()
                .scheme("content")
                .authority(ctx.getPackageName() + ".update")
                .appendPath(FILE)
                .build();
    }

    public static Uri buildShareUri(Context ctx, String fileName) {
        return new Uri.Builder()
                .scheme("content")
                .authority(ctx.getPackageName() + ".update")
                .appendPath(SHARE_DIR)
                .appendPath(fileName)
                .build();
    }

    private File resolve(Uri uri) throws FileNotFoundException {
        Context ctx = getContext();
        if (ctx == null || uri == null) throw new FileNotFoundException("Invalid path");
        java.util.List<String> seg = uri.getPathSegments();
        if (seg.size() == 2 && SHARE_DIR.equals(seg.get(0))) {
            String n = seg.get(1);
            if (n == null || n.contains("/") || n.contains("\\") || n.contains("..") || !n.toLowerCase().endsWith(".apk")) {
                throw new FileNotFoundException("Invalid path");
            }
            File sf = new File(new File(ctx.getCacheDir(), SHARE_DIR), n);
            if (!sf.isFile()) throw new FileNotFoundException("Not found");
            return sf;
        }
        if (seg.size() != 1 || !FILE.equals(seg.get(0))) throw new FileNotFoundException("Invalid path");
        File f = apkFile(ctx);
        if (!f.isFile()) throw new FileNotFoundException("Not found");
        return f;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        try {
            File f = resolve(uri);
            String[] cols = (projection != null && projection.length > 0)
                    ? projection
                    : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            MatrixCursor mc = new MatrixCursor(cols, 1);
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
                else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
            }
            mc.addRow(row);
            return mc;
        } catch (Exception ex) {
            return null;
        }
    }

    @Override
    public String getType(Uri uri) {
        return "application/vnd.android.package-archive";
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(resolve(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) { return null; }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) { return 0; }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { return 0; }
}
