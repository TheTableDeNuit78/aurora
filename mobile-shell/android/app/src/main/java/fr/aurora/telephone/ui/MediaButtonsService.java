package fr.aurora.telephone.ui;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;

import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import fr.aurora.telephone.R;

/**
 * Keeps the buttons of {@link MediaButtons} alive outside the app: Android's card (no permission to ask
 * for) and what a headset presses. Not exported: a headset's button never opens Aurora when it is closed.
 */
@UnstableApi
public final class MediaButtonsService extends MediaSessionService {
    private static final int CARD = 1;
    private static final String CHANNEL = "lecture";

    /** What to show, set by {@link MediaButtons} before it starts this service. */
    static PagePlayer player;
    private static boolean running;

    private MediaSession session;

    static boolean running() {
        return running;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        DefaultMediaNotificationProvider card = new DefaultMediaNotificationProvider.Builder(this)
            .setNotificationId(CARD)
            .setChannelId(CHANNEL)
            .setChannelName(R.string.playback_channel)
            .build();
        card.setSmallIcon(R.drawable.aurora_small);
        setMediaNotificationProvider(card);
        // MediaButtons ends the pause itself: left behind sooner, the card would stay without its buttons.
        setForegroundServiceTimeoutMs(2 * MediaButtons.LONGEST_PAUSE_MS);
        if (player == null) { // ended before it began
            stopSelf();
            return;
        }
        Intent resume = new Intent(this, MainActivity.class).setAction(MediaButtons.RESUME);
        session = new MediaSession.Builder(this, player)
            .setSessionActivity(PendingIntent.getActivity(this, 0, resume, PendingIntent.FLAG_IMMUTABLE))
            .build();
        addSession(session);
        running = true;
    }

    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controller) {
        return session;
    }

    /** Killed, it does not come back by itself: it would have nothing to show. */
    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        super.onStartCommand(intent, flags, startId);
        return START_NOT_STICKY;
    }

    /** Aurora swiped away from the recent apps. */
    @Override
    public void onTaskRemoved(Intent root) {
        if (player != null) player.end();
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        if (session != null) session.release();
        session = null;
        super.onDestroy();
        getSystemService(NotificationManager.class).cancel(CARD);
    }
}
