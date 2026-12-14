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
 * Serves exactly one file — the downloaded, verified update APK — read-only to the
 * system package installer. Nothing else in the app's storage is reachable through it.
 */
public class UpdateApkProvider extends ContentProvider {

    static final String DIR = "updates";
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

    private File resolve(Uri uri) throws FileNotFoundException {
        Context ctx = getContext();
        if (ctx == null || uri == null || !FILE.equals(uri.getLastPathSegment())) {
            throw new FileNotFoundException("Invalid path");
        }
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
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = FILE;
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
