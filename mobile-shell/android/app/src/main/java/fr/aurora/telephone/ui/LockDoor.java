package fr.aurora.telephone.ui;

import android.app.Service;
import android.content.Intent;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;

/**
 * Where the app speaks to {@link LockService}, in the same process: the way into an accessibility service
 * itself is Android's alone.
 */
public final class LockDoor extends Service {
    private final Messenger door = new Messenger(new Handler(Looper.getMainLooper(), LockDoor::heard));

    @Override
    public IBinder onBind(Intent intent) {
        return door.getBinder();
    }

    /** The lock is open, or the app is dead: Android says both here. */
    @Override
    public boolean onUnbind(Intent intent) {
        if (LockService.running != null) LockService.running.answered();
        return false;
    }

    private static boolean heard(Message said) {
        LockService service = LockService.running;
        if (said.what == TouchHold.HOLD) {
            if (service == null || !service.hold(said.replyTo)) TouchHold.tell(said.replyTo, TouchHold.OFF, null, null);
        } else if (service != null) {
            if (said.what == TouchHold.LET_GO) service.letGo();
            else if (said.what == TouchHold.ANSWERED) service.answered();
        }
        return true;
    }
}
