package fr.aurora.telephone.ui;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.WebView;

import androidx.media3.common.util.UnstableApi;

import java.util.List;
import java.util.Map;

import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;

/**
 * A headset's buttons, the small window's and the locked screen's (APK-MOBILE.md, 3.11). A WebView gives
 * none of them: the page says what it plays (`media`, phone.js), {@link PagePlayer} shows it to Android,
 * {@link MediaButtonsService} holds it. Only while something plays, or is paused for ten minutes at most:
 * for as long as they are there, Android cannot put the app to sleep.
 */
@UnstableApi
final class MediaButtons extends PhonePart {
    /** The card was touched: the app opens, and the film goes on. */
    static final String RESUME = "fr.aurora.telephone.RESUME";
    static final long LONGEST_PAUSE_MS = 10 * 60_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable end = this::end;
    /** The headphones just went: nothing goes on out loud. Plugged in again, nothing plays by itself. */
    private final BroadcastReceiver unplugged = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            pause();
        }
    };
    /** The phone rings, or a call begins: after it, nothing plays by itself either (C643). */
    private final AudioManager.OnModeChangedListener calls = mode -> {
        if (mode == AudioManager.MODE_RINGTONE || mode == AudioManager.MODE_IN_CALL
            || mode == AudioManager.MODE_IN_COMMUNICATION) pause();
    };
    private PagePlayer player;
    private boolean visible;
    private boolean resume;

    MediaButtons(MainActivity app) {
        super(app);
    }

    /** { title, artist, playing, position, duration, rate, next, previous }, in seconds; null: nothing. */
    @Override
    boolean onOrder(String order, List<?> args) {
        if (!order.equals("media")) return false;
        if (!args.isEmpty() && args.get(0) instanceof Map) show((Map<?, ?>) args.get(0));
        else end();
        return true;
    }

    private void show(Map<?, ?> media) {
        if (player == null) {
            player = new PagePlayer(app.getString(R.string.touch_to_resume), this::press);
            player.hide(!visible);
        }
        player.say(media);
        follow();
    }

    private void press(String button, double seconds) {
        if (button.equals("pause")) app.onPausePressed();
        app.tell("media", button, seconds);
    }

    /** Until the page itself plays again: phone.js sees to it. */
    private void pause() {
        app.onPausePressed();
        app.tell("pause");
    }

    private void follow() {
        if (player == null) return;
        if (!player.playing()) {
            if (!handler.hasCallbacks(end)) handler.postDelayed(end, LONGEST_PAUSE_MS);
            return;
        }
        handler.removeCallbacks(end);
        if (MediaButtonsService.running()) return;
        MediaButtonsService.player = player;
        try {
            app.startService(service());
        } catch (IllegalStateException e) {
            // Hidden just before: Android starts nothing for an app out of sight, and the page is being cut.
            Log.w(ShellApp.TAG, "media buttons not started: " + e.getMessage());
        }
    }

    private Intent service() {
        return new Intent(app, MediaButtonsService.class);
    }

    /** Only its own: made again, the activity leaves after the new one may have begun. */
    private void end() {
        handler.removeCallbacks(end);
        if (player == null) return;
        player.end();
        if (MediaButtonsService.player == player) {
            MediaButtonsService.player = null;
            app.stopService(service());
        }
        player = null;
    }

    @Override
    void onPage(WebView page) {
        end();
    }

    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        end();
    }

    @Override
    void onDestroy() {
        end();
    }

    @Override
    void onStart() {
        visible = true;
        app.registerReceiver(unplugged, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            Context.RECEIVER_NOT_EXPORTED);
        app.getSystemService(AudioManager.class).addOnModeChangedListener(app.getMainExecutor(), calls);
        if (player != null) player.hide(false);
        resume();
    }

    @Override
    void onStop() {
        visible = false;
        app.unregisterReceiver(unplugged);
        app.getSystemService(AudioManager.class).removeOnModeChangedListener(calls);
        if (player != null) player.hide(true);
        follow();
    }

    /** Android calls it before onStart() or after, as it likes. */
    @Override
    void onNewIntent(Intent intent) {
        resume = RESUME.equals(intent.getAction());
        if (visible) resume();
    }

    private void resume() {
        if (resume) app.tell("media", "play", 0);
        resume = false;
    }
}
