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
 * {@link MediaButtonsService} holds it. Hidden, for ten minutes at most: for as long as they are there, Android
 * cannot put the app to sleep. Seen, for as long as the page has its film: the small window has no other button.
 */
@UnstableApi
final class MediaButtons extends PhonePart {
    /** The card was touched: the app opens, and the film goes on. */
    static final String RESUME = "fr.aurora.telephone.RESUME";
    static final long LONGEST_PAUSE_MS = 10 * 60_000;

    /** Android refused to start the service: asked again after this long. */
    private static final long AGAIN_MS = 100;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable rest = this::rest;
    private final Runnable start = this::start;
    /** The headphones just went: nothing goes on out loud. Plugged in again, nothing plays by itself. */
    private final BroadcastReceiver unplugged = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            pause();
        }
    };
    /** The phone rings, or a call begins: after it, nothing plays by itself either (C643). */
    private final AudioManager.OnModeChangedListener calls = mode -> {
        if (isCall(mode)) pause();
        app.onCall(isCall(mode));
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
        app.tell("media", button, seconds);
    }

    /** Until the page itself plays again: phone.js sees to it. */
    private void pause() {
        app.tell("pause");
    }

    private static boolean isCall(int mode) {
        return mode == AudioManager.MODE_RINGTONE || mode == AudioManager.MODE_IN_CALL
            || mode == AudioManager.MODE_IN_COMMUNICATION;
    }

    private void follow() {
        if (player == null) return;
        if (visible) handler.removeCallbacks(rest);
        else if (!handler.hasCallbacks(rest)) handler.postDelayed(rest, LONGEST_PAUSE_MS);
        if (player.playing()) start();
    }

    private void start() {
        handler.removeCallbacks(start);
        if (player == null || MediaButtonsService.running()) return;
        MediaButtonsService.player = player;
        try {
            app.startService(service());
        } catch (IllegalStateException e) {
            // Android starts nothing for an app out of sight: hidden just before, and the page is being cut; or
            // seen again after a long sleep, and Android does not count it as seen yet. Asked once, the small
            // window would stay without its buttons.
            Log.w(ShellApp.TAG, "media buttons not started: " + e.getMessage());
            if (visible) handler.postDelayed(start, AGAIN_MS);
        }
    }

    private Intent service() {
        return new Intent(app, MediaButtonsService.class);
    }

    /** The card goes, and its service; what it showed is kept, for the app to come back to. */
    private void rest() {
        handler.removeCallbacks(rest);
        player.end();
        // Only its own: made again, the activity leaves after the new one may have begun.
        if (MediaButtonsService.player != player) return;
        MediaButtonsService.player = null;
        app.stopService(service());
    }

    private void end() {
        if (player == null) return;
        rest();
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
        AudioManager audio = app.getSystemService(AudioManager.class);
        audio.addOnModeChangedListener(app.getMainExecutor(), calls);
        app.onCall(isCall(audio.getMode())); // begun or over while nothing was heard
        if (player != null) player.hide(false);
        follow();
        if (app.isInPictureInPictureMode()) start(); // the screen was off for long over a paused film
        resume();
    }

    /** Opened in pause, after its card went or before it ever played. */
    @Override
    void onSmallWindow(boolean on) {
        if (on) start();
    }

    @Override
    void onStop() {
        visible = false;
        handler.removeCallbacks(start);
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
