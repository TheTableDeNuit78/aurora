package fr.aurora.telephone.ui;

import android.content.ComponentCallbacks2;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import fr.aurora.telephone.ShellApp;

/**
 * The page's memory, given back while nobody looks at it (APK-MOBILE.md, 4.40): the posters already drawn,
 * what its code no longer uses; the screens it keeps aside go first ("memory", mini-player-route-reuse.ts).
 * Android asks for it only once the app does nothing at all: never under
 * the small window, nor while a paused film keeps its card. The page's engine answers no other request
 * than Android's, so the app makes that one itself.
 */
final class SpareMemory extends PhonePart {
    /** Back sooner, nothing has to be drawn again. */
    private static final long GLANCE_MS = 4_000;
    /** The engine hears one request a minute, and forgets those that come meanwhile. */
    private static final long HEARD_AGAIN_MS = 61_000;
    private static long givenAt = -HEARD_AGAIN_MS;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable give = this::give;
    private boolean hidden;
    private boolean small;

    SpareMemory(MainActivity app) {
        super(app);
    }

    @Override
    void onStart() {
        hidden = false;
        follow();
    }

    @Override
    void onStop() {
        hidden = true;
        follow();
    }

    /** Closed by its cross, the window goes after onStop(): the app is still hidden then. */
    @Override
    void onSmallWindow(boolean on) {
        small = on;
        follow();
    }

    @Override
    void onDestroy() {
        handler.removeCallbacks(give);
    }

    private void follow() {
        handler.removeCallbacks(give);
        if (!hidden && !small) return;
        handler.postAtTime(give, Math.max(SystemClock.uptimeMillis() + GLANCE_MS, givenAt + HEARD_AGAIN_MS));
    }

    /** RUNNING_CRITICAL: Android sends it no more, the engine still knows it, and keeps the picture on the screen. */
    @SuppressWarnings("deprecation")
    private void give() {
        givenAt = SystemClock.uptimeMillis();
        app.tell("memory");
        app.getApplication().onTrimMemory(hidden
            ? ComponentCallbacks2.TRIM_MEMORY_BACKGROUND
            : ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL);
        Log.i(ShellApp.TAG, "memory given back: " + (hidden ? "hidden" : "small window"));
    }
}
