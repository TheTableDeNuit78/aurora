package fr.aurora.telephone.ui;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.os.Messenger;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityEvent;

/**
 * The player's lock, closed, keeps every finger from Android (APK-MOBILE.md, 3.58). The user switches this
 * service on once, in Android's accessibility settings; Android then asks nothing any more.
 *
 * A service may ask for the touches of the screen (Android 14): they come here before Home, Back, the recent
 * apps and the notifications see them, and go no further. Each one is handed to the app ({@link TouchHold}).
 * Nothing on the screen is ever read: no event is asked for, nor any right (res/xml/lock_service.xml).
 *
 * It has a process of its own, without page nor server: Android keeps it for as long as the service is on.
 * So it also gives the phone back when the app dies ({@link LockDoor}), or no longer answers.
 */
public final class LockService extends AccessibilityService {
    /** A finger the page has not answered after this long: the phone is given back. */
    private static final long ANSWER_MS = 5_000;

    /** Switched on, in this process; on its main thread only. */
    static LockService running;

    private final Handler handler = new Handler(Looper.getMainLooper());
    /** Who holds the phone; null: nobody, and Android has its touches. */
    private Messenger app;
    private boolean awaited;
    private final Runnable stuck = () -> {
        Messenger mute = app;
        letGo();
        TouchHold.tell(mute, TouchHold.STUCK, null, null);
    };

    @Override
    protected void onServiceConnected() {
        running = this;
    }

    /** False: switched off meanwhile. */
    boolean hold(Messenger by) {
        if (!listen(InputDevice.SOURCE_TOUCHSCREEN)) return false;
        app = by;
        return true;
    }

    void letGo() {
        if (app == null) return;
        app = null;
        answered();
        listen(0);
    }

    void answered() {
        awaited = false;
        handler.removeCallbacks(stuck);
    }

    private boolean listen(int sources) {
        AccessibilityServiceInfo info = getServiceInfo();
        if (info == null) return false;
        info.setMotionEventSources(sources);
        setServiceInfo(info);
        return true;
    }

    @Override
    public void onMotionEvent(MotionEvent event) {
        if (app == null) return;
        // The first finger left without an answer counts: tapping on does not put the end off.
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN && !awaited) {
            awaited = true;
            handler.postDelayed(stuck, ANSWER_MS);
        }
        TouchHold.tell(app, TouchHold.TOUCH, event, null);
    }

    /** Switched off, by the user or by Android: the app pins itself instead. */
    @Override
    public boolean onUnbind(Intent intent) {
        gone();
        return false;
    }

    @Override
    public void onDestroy() {
        gone();
        super.onDestroy();
    }

    private void gone() {
        if (running == this) running = null;
        Messenger left = app;
        app = null;
        answered();
        if (left != null) TouchHold.tell(left, TouchHold.OFF, null, null);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
    }

    @Override
    public void onInterrupt() {
    }
}
