package com.fastplanpdf.viewer;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Re-checks the festival icon after boot, after an app update and once a day after midnight. */
public class FestivalReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String action = intent != null ? intent.getAction() : null;
        if (FestivalIcon.ACTION_TEST.equals(action) && FestivalIcon.isDebug(ctx)) {
            String f = intent.getStringExtra("festival");   // holi / diwali / eid / christmas / newyear / none / auto
            ctx.getSharedPreferences(FestivalIcon.PREFS, Context.MODE_PRIVATE).edit()
                    .putString(FestivalIcon.KEY_TEST, "auto".equals(f) ? null : f).apply();
        }
        FestivalIcon.apply(ctx);
        FestivalIcon.scheduleNext(ctx);
    }
}
