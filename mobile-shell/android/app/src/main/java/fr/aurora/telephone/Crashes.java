package fr.aurora.telephone;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.util.Log;
import android.webkit.WebView;

import fr.aurora.telephone.backend.DiagnosticRedactor;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;

/**
 * Why the app closed by itself (APK-MOBILE.md, 3.15): its own last crash, written down before Android
 * closes it, and what Android remembers of its last end. Kept on the phone, out of any backup; it leaves
 * only when the user shares it.
 */
public final class Crashes {
    /** Its first line says when and which Aurora, the others are the crash, without any address. */
    private static final String FILE = "last-crash";
    /** Android 17 closes an app that takes too much: said so in words, under a reason that changed since. */
    private static final String MEMORY_LIMITER = "MemoryLimiter";
    /** There from the start of the app until its page is ready. */
    private static final String STARTING = "starting";
    /** In a row, as Reopen counts them once the screen is there. */
    private static final int LOOP_DEATHS = 3;
    /** Java's own words, before each thing that made the one above fall; the last one is where it began. */
    private static final String CAUSE = "\nCaused by: ";

    private Crashes() {}

    /** First of all: nothing of the app has run yet. */
    static void watch(Context app) {
        Thread.UncaughtExceptionHandler android = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            try (FileOutputStream out = new FileOutputStream(file(app))) {
                String crash = when(System.currentTimeMillis()) + ", " + version(app) + "\n" + DiagnosticRedactor.stackTrace(error);
                out.write(crash.getBytes(StandardCharsets.UTF_8));
            } catch (Throwable ignored) {
                // Out of memory or of room: the crash goes on to Android all the same.
            }
            if (android != null) android.uncaughtException(thread, error);
        });
    }

    /** The app's own last crash in full, or null. */
    public static String last(Context context) {
        try {
            return new String(Files.readAllBytes(file(context).toPath()), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null; // it never crashed
        }
    }

    /** The newest end of the app Android remembers, or null. */
    public static ApplicationExitInfo lastEnd(Context context) {
        List<ApplicationExitInfo> ends = ends(context);
        return ends.isEmpty() ? null : ends.get(0);
    }

    /** The ends of the app Android remembers, the newest first. The page's own process is another one. */
    private static List<ApplicationExitInfo> ends(Context context) {
        List<ApplicationExitInfo> own = new ArrayList<>();
        try {
            ActivityManager manager = context.getSystemService(ActivityManager.class);
            for (ApplicationExitInfo end : manager.getHistoricalProcessExitReasons(null, 0, 8)) {
                if (context.getPackageName().equals(end.getProcessName())) own.add(end);
            }
        } catch (RuntimeException e) {
            Log.w(ShellApp.TAG, "why the app was closed is not known", e);
        }
        return own;
    }

    /**
     * True when the app closed by itself three times in a row before its page was ready (3.60): the user saw no
     * screen at all, and Reopen, which counts from the screen on, knows nothing of it. One empty file at each
     * start; Android is asked only when the start before never got there. What closed it before its last update
     * does not count ({@link #updatedAt}).
     */
    static boolean diesAtStart(Context app) {
        File starting = new File(app.getNoBackupFilesDir(), STARTING);
        try {
            if (starting.createNewFile()) return false;
        } catch (IOException e) {
            return false; // no room left: the app starts as it can
        }
        long since = Math.max(starting.lastModified(), updatedAt(app));
        int deaths = 0;
        for (ApplicationExitInfo end : ends(app)) {
            if (end.getTimestamp() >= since && isCrash(end.getReason())) deaths++;
        }
        return deaths >= LOOP_DEATHS;
    }

    /**
     * When Aurora, or the web engine that shows its page, was last put on the phone. What closed the app before
     * was another one: the update that repairs it opens at once, not on the error screen. Asked only after a death.
     */
    public static long updatedAt(Context context) {
        long own = 0;
        try {
            own = context.getPackageManager().getPackageInfo(context.getPackageName(), PackageManager.PackageInfoFlags.of(0)).lastUpdateTime;
            PackageInfo engine = WebView.getCurrentWebViewPackage();
            return engine == null ? own : Math.max(own, engine.lastUpdateTime);
        } catch (PackageManager.NameNotFoundException | RuntimeException e) { // the engine missing, off or being updated
            return own;
        }
    }

    private static boolean isCrash(int reason) {
        return reason == ApplicationExitInfo.REASON_CRASH || reason == ApplicationExitInfo.REASON_CRASH_NATIVE
            || reason == ApplicationExitInfo.REASON_INITIALIZATION_FAILURE || reason == ApplicationExitInfo.REASON_ANR;
    }

    /** Its page is ready: the next start counts anew. */
    public static void started(Context context) {
        new File(context.getNoBackupFilesDir(), STARTING).delete();
    }

    /** All of it, in a line or two each, for the diagnostics, and when the Wi-Fi last left; empty when there is nothing to say. */
    public static String summary(Context context) {
        StringBuilder text = new StringBuilder();
        ApplicationExitInfo end = lastEnd(context);
        if (end != null) {
            text.append('\n').append(context.getString(R.string.last_end, when(end.getTimestamp()), reason(context, end)));
            // What it took then, in Android's own unit: KB.
            if (end.getRss() > 0) text.append(" ").append(context.getString(R.string.last_end_memory, end.getRss() / 1024));
        }
        long wifiLost = new Prefs(context).wifiLostAt();
        if (wifiLost > 0) text.append('\n').append(context.getString(R.string.wifi_lost, when(wifiLost)));
        String crash = last(context);
        if (crash != null) {
            String[] lines = crash.split("\n", 3);
            text.append('\n').append(context.getString(R.string.last_crash, lines[0], lines.length > 1 ? lines[1] + cause(crash, lines[1]) : "?"));
        }
        return text.toString();
    }

    /** What Android wrapped in words of its own, when they do not say it: since Android 17, they no longer do (3.60). */
    private static String cause(String crash, String told) {
        int at = crash.lastIndexOf(CAUSE);
        if (at < 0) return "";
        String cause = crash.substring(at + CAUSE.length()).split("\n", 2)[0];
        return told.contains(cause) ? "" : CAUSE + cause;
    }

    private static String reason(Context context, ApplicationExitInfo end) {
        String told = String.valueOf(end.getDescription());
        if (told.contains(MEMORY_LIMITER)) return context.getString(R.string.end_memory);
        switch (end.getReason()) {
            case ApplicationExitInfo.REASON_LOW_MEMORY:
                return context.getString(R.string.end_memory);
            case ApplicationExitInfo.REASON_CRASH:
            case ApplicationExitInfo.REASON_CRASH_NATIVE:
            case ApplicationExitInfo.REASON_INITIALIZATION_FAILURE:
                return context.getString(R.string.end_crash);
            case ApplicationExitInfo.REASON_ANR:
                return context.getString(R.string.end_frozen);
            case ApplicationExitInfo.REASON_USER_REQUESTED:
            case ApplicationExitInfo.REASON_USER_STOPPED:
                return context.getString(R.string.end_user);
            case ApplicationExitInfo.REASON_DEPENDENCY_DIED:
            case ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE:
            case ApplicationExitInfo.REASON_PACKAGE_UPDATED:
                return context.getString(namesPageEngine(told) ? R.string.end_page_engine : R.string.end_update);
            default:
                // Android's own words: whoever reads the report knows them.
                return context.getString(R.string.end_other, end.getReason(), told);
        }
    }

    /** Android's web engine is an app of its own: its update closes every app that shows a page, and is named there. */
    private static boolean namesPageEngine(String told) {
        if (told.contains("webview")) return true;
        try {
            PackageInfo engine = WebView.getCurrentWebViewPackage();
            return engine != null && told.contains(engine.packageName);
        } catch (RuntimeException e) { // missing, off or being updated
            return false;
        }
    }

    public static String version(Context context) {
        try {
            PackageInfo own = context.getPackageManager().getPackageInfo(context.getPackageName(), PackageManager.PackageInfoFlags.of(0));
            return "Aurora " + own.versionName + " (" + own.getLongVersionCode() + ")";
        } catch (PackageManager.NameNotFoundException | RuntimeException e) {
            return "Aurora ?";
        }
    }

    public static String when(long at) {
        return DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(new Date(at));
    }

    private static File file(Context context) {
        return new File(context.getNoBackupFilesDir(), FILE);
    }
}
