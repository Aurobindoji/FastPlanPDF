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

public class RecentFileProvider extends ContentProvider {

    public static Uri buildUri(Context ctx, String localFileName) {
        return new Uri.Builder()
                .scheme("content")
                .authority(ctx.getPackageName() + ".files")
                .appendPath("recents")
                .appendPath(localFileName)
                .build();
    }

    private File resolveSafeFile(Uri uri) throws FileNotFoundException {
        Context ctx = getContext();
        if (ctx == null || uri == null) throw new FileNotFoundException("No context");
        String seg = uri.getLastPathSegment();
        if (seg == null || seg.isEmpty() || seg.contains("..") || seg.contains("/") || seg.contains("\\")) {
            throw new FileNotFoundException("Invalid path");
        }
        File dir = new File(ctx.getFilesDir(), "recents");
        File f = new File(dir, seg);
        if (!f.exists() || !f.isFile()) throw new FileNotFoundException("Not found");
        return f;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        try {
            File f = resolveSafeFile(uri);
            String[] cols = (projection != null && projection.length > 0)
                    ? projection
                    : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            MatrixCursor mc = new MatrixCursor(cols, 1);
            Object[] row = new Object[cols.length];
            String raw = f.getName();
            int sep = raw.indexOf('_');
            String cleanName = (sep > 0 && sep + 1 < raw.length()) ? raw.substring(sep + 1) : raw;
            for (int i = 0; i < cols.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = cleanName;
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
        return "application/pdf";
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File f = resolveSafeFile(uri);
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) { return null; }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) { return 0; }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { return 0; }
}
