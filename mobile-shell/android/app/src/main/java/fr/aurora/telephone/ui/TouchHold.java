package fr.aurora.telephone.ui;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.media.AudioManager;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.RemoteException;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityManager;
import android.webkit.WebView;

import fr.aurora.telephone.ShellApp;

/**
 * The app's end of {@link LockService}: while the player's lock is closed, each touch comes here instead of
 * going to Android, and is given to the page. Its round opens the lock as ever.
 *
 * The phone is given back, lock closed, whenever it is needed: something over Aurora takes the keys (the
 * screen off, Android's lock screen, the power menu, the assistant, a window of ours), it rings, a call is
 * on, or the page answers nothing, until it does. On silent, a phone does not say that it rings, and never
 * that an alarm does: the round comes first there.
 */
final class TouchHold implements ServiceConnection, AudioManager.OnModeChangedListener {
    /** What the app says to {@link LockDoor}. */
    static final int HOLD = 1;
    static final int LET_GO = 2;
    static final int ANSWERED = 3;
    /** What it hears: a touch; the service is off; the page answered nothing, the phone is given back. */
    static final int TOUCH = 4;
    static final int OFF = 5;
    static final int STUCK = 6;

    private final MainActivity app;
    private final Runnable off;
    private final Messenger ear = new Messenger(new Handler(Looper.getMainLooper(), this::heard));
    private final int[] corner = new int[2];
    private Messenger door;
    private boolean closed;
    private boolean holding;
    /** The service is off: until the next lock. */
    private boolean gone;
    /** The page answers nothing: until it does. */
    private boolean mute;
    /** A finger is down in the page, by us. */
    private boolean touching;

    /** @param off the service cannot hold the phone after all. */
    TouchHold(MainActivity app, Runnable off) {
        this.app = app;
        this.off = off;
    }

    /** The user switched our service on: Android's own setting. It starts it only a moment later. */
    static boolean switchedOn(Context context) {
        String on = Settings.Secure.getString(context.getContentResolver(),
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (on == null) return false;
        ComponentName ours = new ComponentName(context, LockService.class);
        for (String service : on.split(":")) {
            if (ours.equals(ComponentName.unflattenFromString(service))) return true;
        }
        return false;
    }

    /** Android has started it. */
    static boolean runs(Context context) {
        ComponentName ours = new ComponentName(context, LockService.class);
        for (AccessibilityServiceInfo service : context.getSystemService(AccessibilityManager.class)
            .getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)) {
            if (ours.equals(ComponentName.unflattenFromString(service.getId()))) return true;
        }
        return false;
    }

    /** It can hold the phone too: under TalkBack, Android gives the touches to no other service. */
    static boolean ready(Context context) {
        return runs(context) && !context.getSystemService(AccessibilityManager.class).isTouchExplorationEnabled();
    }

    void close() {
        if (closed) return;
        closed = true;
        gone = false;
        mute = false;
        audio().addOnModeChangedListener(app.getMainExecutor(), this);
        if (!app.bindService(new Intent(app, LockDoor.class), this, Context.BIND_AUTO_CREATE)) off.run();
    }

    void open() {
        if (!closed) return;
        closed = false;
        update();
        audio().removeOnModeChangedListener(this);
        app.unbindService(this);
        door = null;
    }

    /** The one rule, at each change of what it reads. */
    void update() {
        boolean hold = closed && !gone && !mute && door != null && app.hasWindowFocus()
            && audio().getMode() == AudioManager.MODE_NORMAL;
        if (hold == holding) return;
        holding = hold;
        tell(door, hold ? HOLD : LET_GO, null, ear);
        if (!hold) liftFinger();
    }

    private AudioManager audio() {
        return app.getSystemService(AudioManager.class);
    }

    @Override
    public void onModeChanged(int mode) {
        update();
    }

    @Override
    public void onServiceConnected(ComponentName name, IBinder binder) {
        if (!closed) return;
        door = new Messenger(binder);
        update();
    }

    /** Its process died, and Android has its touches again; it comes back by itself. */
    @Override
    public void onServiceDisconnected(ComponentName name) {
        door = null;
        update();
    }

    private boolean heard(Message said) {
        if (said.what == TOUCH) {
            touch((MotionEvent) said.obj);
        } else if (holding) {
            if (said.what == OFF) gone = true;
            else mute = true;
            update();
            if (gone) off.run();
            else ask(() -> {
                mute = false;
                update();
            });
        }
        return true;
    }

    /** The page answers once it is no longer busy. */
    private void ask(Runnable answered) {
        WebView page = app.page();
        if (page != null) page.evaluateJavascript("1", answer -> answered.run());
    }

    private void touch(MotionEvent event) {
        int action = event.getActionMasked();
        // What was still on its way when the phone was given back, or began before it was held.
        if (!holding || action != MotionEvent.ACTION_DOWN && !touching) return;
        if (action == MotionEvent.ACTION_DOWN) ask(() -> tell(door, ANSWERED, null, null));
        touching = action != MotionEvent.ACTION_UP && action != MotionEvent.ACTION_CANCEL;
        app.getWindow().getDecorView().getLocationOnScreen(corner);
        event.offsetLocation(-corner[0], -corner[1]);
        app.dispatchTouchEvent(event);
    }

    /** Given back with a finger still down: the page would wait for its end for ever. */
    private void liftFinger() {
        if (!touching) return;
        touching = false;
        long now = SystemClock.uptimeMillis();
        MotionEvent end = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, 0, 0, 0);
        end.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        app.dispatchTouchEvent(end);
        end.recycle();
    }

    /** Between the two processes; one that is gone hears nothing, and Android says so to the other. */
    static void tell(Messenger to, int what, MotionEvent touch, Messenger from) {
        if (to == null) return;
        Message message = Message.obtain(null, what, touch);
        message.replyTo = from;
        try {
            to.send(message);
        } catch (RemoteException e) {
            Log.w(ShellApp.TAG, "lock: " + what + " not heard");
        }
    }
}
