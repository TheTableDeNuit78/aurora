package fr.aurora.telephone;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.util.Log;

import fr.aurora.telephone.backend.DiagnosticRedactor;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.DateFormat;
import java.util.Date;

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

    /** The newest end of the app Android remembers, or null. The page's own process is another one. */
    public static ApplicationExitInfo lastEnd(Context context) {
        try {
            ActivityManager manager = context.getSystemService(ActivityManager.class);
            for (ApplicationExitInfo end : manager.getHistoricalProcessExitReasons(null, 0, 8)) {
                if (context.getPackageName().equals(end.getProcessName())) return end;
            }
        } catch (RuntimeException e) {
            Log.w(ShellApp.TAG, "why the app was closed is not known", e);
        }
        return null;
    }

    /** Both, in a line or two each, for the diagnostics; empty when there is nothing to say. */
    public static String summary(Context context) {
        StringBuilder text = new StringBuilder();
        ApplicationExitInfo end = lastEnd(context);
        if (end != null) {
            text.append('\n').append(context.getString(R.string.last_end, when(end.getTimestamp()), reason(context, end)));
            // What it took then, in Android's own unit: KB.
            if (end.getRss() > 0) text.append(" ").append(context.getString(R.string.last_end_memory, end.getRss() / 1024));
        }
        String crash = last(context);
        if (crash != null) {
            String[] lines = crash.split("\n", 3);
            text.append('\n').append(context.getString(R.string.last_crash, lines[0], lines.length > 1 ? lines[1] : "?"));
        }
        return text.toString();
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
                return context.getString(R.string.end_update);
            default:
                // Android's own words: whoever reads the report knows them.
                return context.getString(R.string.end_other, end.getReason(), told);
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
