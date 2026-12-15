package com.fastplanpdf.viewer;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;

import java.util.Calendar;
import java.util.Locale;

/**
 * Festival launcher icons. The icons are already inside the APK as activity-aliases; on the day
 * before a festival and on the festival day the matching alias is switched on (no download, works
 * offline). Holi, Diwali and Eid follow the table below; Christmas and New Year are fixed dates.
 */
public final class FestivalIcon {
    private FestivalIcon() {}

    static final String[] ALIASES = {"LauncherDefault", "LauncherHoli", "LauncherDiwali", "LauncherEid", "LauncherChristmas", "LauncherNewYear"};
    static final String[] FESTIVALS = {"", "holi", "diwali", "eid", "christmas", "newyear"};

    // Festival day (yyyy-MM-dd); the icon also shows the day before. Eid can move by a day with the moon.
    private static final String[] HOLI = {"2027-03-22", "2028-03-11", "2029-03-01", "2030-03-20", "2031-03-09"};
    private static final String[] DIWALI = {"2027-10-29", "2028-10-17", "2029-11-05", "2030-10-26", "2031-11-14"};
    private static final String[] EID = {"2027-03-10", "2028-02-27", "2029-02-15", "2030-02-05", "2031-01-25"};

    // Class names keep the source package also in debug builds (applicationId gets ".debug").
    private static final String CLS_PREFIX = FestivalIcon.class.getPackage().getName() + ".";

    static final String PREFS = "festival_icon";
    static final String KEY_TEST = "test_festival";   // debug builds only
    static final String ACTION_TEST = "com.fastplanpdf.viewer.FESTIVAL_TEST";

    private static String day(Calendar c) {
        return String.format(Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    private static boolean inTable(String[] table, Calendar today) {
        Calendar tomorrow = (Calendar) today.clone();
        tomorrow.add(Calendar.DAY_OF_MONTH, 1);
        String t = day(today), t1 = day(tomorrow);
        for (String d : table) if (d.equals(t) || d.equals(t1)) return true;
        return false;
    }

    /** "" for the normal icon. */
    static String festivalFor(Calendar today) {
        int m = today.get(Calendar.MONTH) + 1, d = today.get(Calendar.DAY_OF_MONTH);
        if (m == 12 && (d == 24 || d == 25)) return "christmas";
        if ((m == 12 && d == 31) || (m == 1 && d == 1)) return "newyear";
        if (inTable(HOLI, today)) return "holi";
        if (inTable(DIWALI, today)) return "diwali";
        if (inTable(EID, today)) return "eid";
        return "";
    }

    static boolean isDebug(Context ctx) {
        return (ctx.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    /** Switches the launcher alias to today's festival (or the normal icon). Safe to call often. */
    static void apply(Context ctx) {
        String want = festivalFor(Calendar.getInstance());
        if (isDebug(ctx)) {
            SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String test = p.getString(KEY_TEST, null);
            if (test != null) want = test.equals("none") ? "" : test;
        }
        PackageManager pm = ctx.getPackageManager();
        String pkg = ctx.getPackageName();
        int wantIdx = 0;
        for (int i = 0; i < FESTIVALS.length; i++) if (FESTIVALS[i].equals(want)) wantIdx = i;
        try {
            // Turn the wanted icon on first, so the app is never without a launcher entry.
            setState(pm, new ComponentName(pkg, CLS_PREFIX + ALIASES[wantIdx]), true);
            for (int i = 0; i < ALIASES.length; i++) {
                if (i != wantIdx) setState(pm, new ComponentName(pkg, CLS_PREFIX + ALIASES[i]), false);
            }
        } catch (Exception ignored) {
        }
    }

    private static void setState(PackageManager pm, ComponentName cn, boolean on) {
        int want = on ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        if (pm.getComponentEnabledSetting(cn) == want) return;
        pm.setComponentEnabledSetting(cn, want, PackageManager.DONT_KILL_APP);
    }

    /** Wakes the receiver shortly after the next local midnight, when the icon may need to change. */
    static void scheduleNext(Context ctx) {
        try {
            Calendar next = Calendar.getInstance();
            next.add(Calendar.DAY_OF_MONTH, 1);
            next.set(Calendar.HOUR_OF_DAY, 0);
            next.set(Calendar.MINUTE, 1);
            next.set(Calendar.SECOND, 0);
            Intent i = new Intent(ctx, FestivalReceiver.class);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 7301, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) am.set(AlarmManager.RTC, next.getTimeInMillis(), pi);
        } catch (Exception ignored) {
        }
    }
}
