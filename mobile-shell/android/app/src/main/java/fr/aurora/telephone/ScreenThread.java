package fr.aurora.telephone;

import android.os.StrictMode;
import android.os.strictmode.NetworkViolation;
import android.os.strictmode.Violation;

/**
 * The trial app closes as soon as its screen waits for the network or for a database (APK-MOBILE.md, 4.42):
 * the simulated phone then says so, long before anyone feels it. In the app people use, none of this is there.
 */
final class ScreenThread {
    /** Android's own classes, which keep their name whatever R8 does. */
    private static final String DATABASE = "android.database.sqlite.";

    private ScreenThread() {}

    /**
     * On the screen's thread. Android already refuses it the network, in every app, but by an exception that
     * any {@code catch} may swallow; this one comes once the turn is over, when nothing of ours is there to
     * catch it. Android remembers ten faults a turn, the files read included: an eleventh is not seen.
     */
    static void watch() {
        StrictMode.setThreadPolicy(new StrictMode.ThreadPolicy.Builder()
            .detectNetwork()
            .detectDiskReads()
            .detectDiskWrites()
            .penaltyListener(Runnable::run, ScreenThread::judge)
            .build());
    }

    /** A small file is let through: Android reads some there itself. */
    private static void judge(Violation fault) {
        if (fault instanceof NetworkViolation || inDatabase(fault)) {
            throw new IllegalStateException("The screen's thread waited for the network or a database", fault);
        }
    }

    private static boolean inDatabase(Violation fault) {
        for (StackTraceElement step : fault.getStackTrace()) {
            if (step.getClassName().startsWith(DATABASE)) return true;
        }
        return false;
    }
}
