package fr.aurora.telephone.ui;

import android.app.ActivityManager;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.WebView;

import androidx.lifecycle.Lifecycle;

import java.util.List;

import fr.aurora.telephone.ShellApp;

/**
 * The player's lock, closed, holds the whole phone (APK-MOBILE.md, 3.45 and 3.61), and asks nothing:
 *
 *   {@link PhoneScreen}   Android's bars away, the screen no longer turning; a finger that slips brings
 *                         the bars back for a moment, and leaves nothing
 *   {@link SmallWindow}   Home makes the film small, for a moment; under the recent apps, it goes on in its
 *                         card. An app still seen may open itself: Aurora takes the screen again. A call is
 *                         let through
 *
 * Without a small window (refused in Android's settings), the app is pinned: Android asks the user every
 * time (LockTaskController.startLockTaskMode), only a phone run by a company is spared it. « No »: the first
 * layer holds alone. Back is held by the page ({@link PhoneBack}). Letting go of a pin, Android may show its
 * own lock screen: that is the user's setting (« Ask for PIN before unpinning »), and no app can change it.
 */
final class PhoneLock extends PhonePart {
    /** An answer given once the lock is open is looked for this often, this many times. */
    private static final long LATE_MS = 1_000;
    private static final int LATE_TIMES = 60;
    /**
     * After Home, once Android says the film is small. Asked while it still shrinks, Android 16 sends Aurora away
     * instead, one time in three, and lets it come back no more (seen on a simulated phone, 31 Dec 2026).
     */
    private static final long SMALL_MS = 400;
    /** Under the recent apps. */
    private static final long COVERED_MS = 550;
    /** Android's own steps last a second: asked again within them, they begin again. */
    private static final long AGAIN_MS = 1_500;
    private static final int TIMES = 6;

    private final PhoneScreen screen;
    private final SmallWindow smallWindow;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable comeBack = this::comeBack;
    private boolean closed;
    /** This lock asked for the pin. The one the user made from the recent apps is never undone here. */
    private boolean asked;
    private int late;
    private boolean call;
    private boolean small;
    private int back;

    PhoneLock(MainActivity app, PhoneScreen screen, SmallWindow smallWindow) {
        super(app);
        this.screen = screen;
        this.smallWindow = smallWindow;
    }

    /** `InlinePlayerLock` (inline-player-lock.ts) says it, closed then open. */
    @Override
    boolean onOrder(String order, List<?> args) {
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
    void onCall(boolean on) {
        call = on;
    }

    @Override
    void onSmallWindow(boolean on) {
        small = on;
        watch();
    }

    /** All that Android says of the recent apps: until he chooses there, it neither pauses the app nor makes it small. */
    @Override
    void onWindowFocus(boolean on) {
        watch();
    }

    @Override
    void onDestroy() {
        handler.removeCallbacksAndMessages(null);
    }

    private void close() {
        if (closed) return;
        closed = true;
        handler.removeCallbacksAndMessages(null);
        screen.lock(true);
        if (smallWindow.hold(true) || pinned()) return;
        asked = true;
        pin(true);
    }

    private void open() {
        if (!closed) return;
        closed = false;
        screen.lock(false);
        smallWindow.hold(false);
        late = 0;
        letGo();
    }

    private void watch() {
        handler.removeCallbacks(comeBack);
        back = 0;
        if (closed && away()) handler.postDelayed(comeBack, small ? SMALL_MS : COVERED_MS);
    }

    private boolean away() {
        return app.seen() && !app.hasWindowFocus();
    }

    /** Over Android's own screens, as if its icon had been touched. Under its notifications, it changes nothing. */
    private void comeBack() {
        if (!closed || call || !away()) return;
        // Left by Home, and not small yet: onSmallWindow() will say it. Under the recent apps, it is never paused.
        boolean leaving = back == 0 && !small && !app.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED);
        if (!leaving) askBack();
        if (++back < TIMES) handler.postDelayed(comeBack, AGAIN_MS);
        else Log.w(ShellApp.TAG, "lock: Android keeps the screen");
    }

    private void askBack() {
        try {
            app.startActivity(new Intent(Intent.ACTION_MAIN).setClass(app, MainActivity.class));
        } catch (RuntimeException e) {
            Log.w(ShellApp.TAG, "lock: back", e);
        }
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
