package fr.aurora.telephone.ui;

import android.app.ActivityManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.WebView;

import java.util.List;

import fr.aurora.telephone.Prefs;
import fr.aurora.telephone.ShellApp;

/**
 * The player's lock, closed, holds the whole phone (APK-MOBILE.md, 3.45, 3.58), in two layers:
 *
 *   {@link PhoneScreen}   at once, nothing asked: Android's bars away, the screen no longer turning; a
 *                         finger that slips brings the bars back for a moment, and leaves nothing
 *   {@link TouchHold}     no finger reaches Android at all, and nothing is asked either: once the user has
 *                         switched our service on, which {@link LockHelp} offers at the first lock
 *   or the app, pinned    without that service: Home, the recent apps and the notifications held too
 *
 * Android alone pins an app, and asks the user every time (LockTaskController.startLockTaskMode): only a
 * phone run by a company is spared it. « No »: the first layer holds alone. Back is held by the page
 * ({@link PhoneBack}). Letting go, Android may show its own lock screen: that is the user's setting (« Ask
 * for PIN before unpinning »), and no app can change it.
 */
final class PhoneLock extends PhonePart {
    /** An answer given once the lock is open is looked for this often, this many times. */
    private static final long LATE_MS = 1_000;
    private static final int LATE_TIMES = 60;

    private final PhoneScreen screen;
    private final TouchHold touches;
    private final LockHelp help;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean closed;
    /** This lock asked for the pin. The one the user made from the recent apps is never undone here. */
    private boolean asked;
    private int late;

    PhoneLock(MainActivity app, PhoneScreen screen) {
        super(app);
        this.screen = screen;
        touches = new TouchHold(app, this::pinInstead);
        help = new LockHelp(app, handler, this::hold, this::pinInstead);
    }

    /** `InlinePlayerLock` (inline-player-lock.ts) says it, closed then open; the page « L'app », « lockSettings ». */
    @Override
    boolean onOrder(String order, List<?> args) {
        if (order.equals("lockSettings")) {
            if (TouchHold.switchedOn(app)) help.openSettings();
            else help.explain();
            return true;
        }
        if (!order.equals("lock")) return false;
        if (!args.isEmpty() && Boolean.TRUE.equals(args.get(0))) close();
        else open();
        return true;
    }

    /** A page starts unlocked, whatever the one before it said. */
    @Override
    void onPage(WebView page) {
        open();
    }

    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        open();
    }

    @Override
    void onFocus(boolean on) {
        touches.update();
    }

    /** Back from Android's settings, perhaps: a lock still closed holds with the service from now on. */
    @Override
    void onStart() {
        if (closed && TouchHold.ready(app)) touches.close();
        help.onStart();
    }

    @Override
    void onDestroy() {
        touches.open();
        handler.removeCallbacksAndMessages(null);
    }

    private void close() {
        if (closed) return;
        closed = true;
        handler.removeCallbacksAndMessages(null);
        screen.lock(true);
        if (TouchHold.ready(app)) {
            touches.close();
            return;
        }
        Prefs prefs = new Prefs(app);
        if (pinned() || prefs.lockExplained()) {
            pinInstead();
            return;
        }
        prefs.setLockExplained();
        help.explain();
    }

    /** Our service has just started: a lock still closed holds with it, or as before where it cannot. */
    private void hold() {
        if (closed && TouchHold.ready(app)) touches.close();
        else pinInstead();
    }

    /** Without our service: Android's own hold, and its question. */
    private void pinInstead() {
        if (!closed || pinned()) return;
        asked = true;
        pin(true);
    }

    private void open() {
        if (!closed) return;
        closed = false;
        screen.lock(false);
        touches.open();
        late = 0;
        letGo();
    }

    /** Android's question can outlive the lock (the film ends under it): « OK » said then must hold nothing. */
    private void letGo() {
        if (!asked) return;
        if (pinned()) {
            asked = false;
            pin(false);
        } else if (late++ < LATE_TIMES) {
            handler.postDelayed(this::letGo, LATE_MS);
        } else {
            asked = false;
        }
    }

    private boolean pinned() {
        return app.getSystemService(ActivityManager.class).getLockTaskModeState()
            != ActivityManager.LOCK_TASK_MODE_NONE;
    }

    /** A phone that forbids it keeps the first layer; a film never stops for it. */
    private void pin(boolean on) {
        try {
            if (on) app.startLockTask();
            else app.stopLockTask();
        } catch (RuntimeException e) {
            Log.w(ShellApp.TAG, "lock: pin " + on, e);
        }
    }
}
