package fr.aurora.telephone.ui;

import android.os.Looper;
import android.os.SystemClock;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.SimpleBasePlayer;
import androidx.media3.common.util.UnstableApi;

import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import java.util.Collections;
import java.util.Map;

/**
 * What the page plays, as Android's buttons see it: a title, a second line, where it is. It plays nothing
 * itself, and never asks Android for the sound: the app would take it from its own page, and the film
 * would pause, then play, without end.
 */
@UnstableApi
final class PagePlayer extends SimpleBasePlayer {
    /** A button pressed outside the page, under the name the page's media session gives it (phone.js). */
    interface Press {
        void on(String button, double seconds);
    }

    private final String touchToResume;
    private final Press press;

    private boolean there;
    private boolean hidden;
    private String title = "";
    private String line = "";
    private boolean playing;
    private boolean next;
    private boolean previous;
    private float speed = 1f;
    /** 0: a channel, live. */
    private long lengthMs;
    /** Where it was at {@link #saidAt}, on the clock that no change of the time touches. */
    private long positionMs;
    private long saidAt;

    PagePlayer(String touchToResume, Press press) {
        super(Looper.getMainLooper());
        this.touchToResume = touchToResume;
        this.press = press;
    }

    /** What the page says it plays now. */
    void say(Map<?, ?> media) {
        there = true;
        title = text(media.get("title"));
        line = text(media.get("artist"));
        playing = !hidden && Boolean.TRUE.equals(media.get("playing"));
        next = Boolean.TRUE.equals(media.get("next"));
        previous = Boolean.TRUE.equals(media.get("previous"));
        double rate = number(media.get("rate"));
        speed = rate > 0 ? (float) rate : 1f;
        lengthMs = Math.round(number(media.get("duration")) * 1000);
        moveTo(Math.round(number(media.get("position")) * 1000));
        invalidateState();
    }

    /**
     * Hidden, the page is cut and sleeps, and Android lets no button open an app: the card says to touch it
     * instead, which does.
     */
    void hide(boolean now) {
        if (hidden == now) return;
        moveTo(position());
        hidden = now;
        if (hidden) playing = false;
        else there = true; // gone after ten minutes hidden, it is back with the app
        invalidateState();
    }

    /** Nothing plays any more: the card goes. */
    void end() {
        there = false;
        playing = false;
        invalidateState();
    }

    boolean playing() {
        return playing;
    }

    private void moveTo(long ms) {
        positionMs = Math.max(0, lengthMs > 0 ? Math.min(ms, lengthMs) : ms);
        saidAt = SystemClock.elapsedRealtime();
    }

    private long position() {
        if (!playing) return positionMs;
        long now = positionMs + (long) ((SystemClock.elapsedRealtime() - saidAt) * speed);
        return lengthMs > 0 ? Math.min(now, lengthMs) : now;
    }

    @Override
    protected State getState() {
        State.Builder state = new State.Builder();
        if (!there) return state.build();
        Player.Commands.Builder can = new Player.Commands.Builder().addAll(
            Player.COMMAND_GET_CURRENT_MEDIA_ITEM, Player.COMMAND_GET_TIMELINE, Player.COMMAND_GET_METADATA);
        if (!hidden) {
            can.add(Player.COMMAND_PLAY_PAUSE);
            can.addIf(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, lengthMs > 0);
            can.addIf(Player.COMMAND_SEEK_TO_NEXT, next);
            can.addIf(Player.COMMAND_SEEK_TO_PREVIOUS, previous);
        }
        MediaMetadata about = new MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(hidden ? touchToResume : line)
            .build();
        MediaItemData.Builder item = new MediaItemData.Builder(title + '\n' + line)
            .setMediaItem(new MediaItem.Builder().setMediaId("page").setMediaMetadata(about).build())
            .setIsSeekable(lengthMs > 0)
            .setIsDynamic(lengthMs == 0);
        if (lengthMs > 0) item.setDurationUs(lengthMs * 1000);
        else item.setLiveConfiguration(MediaItem.LiveConfiguration.UNSET);
        return state
            .setAvailableCommands(can.build())
            .setPlaybackState(Player.STATE_READY)
            .setPlayWhenReady(playing, Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST)
            .setPlaybackParameters(new PlaybackParameters(speed))
            .setPlaylist(Collections.singletonList(item.build()))
            .setCurrentMediaItemIndex(0)
            .setContentPositionMs(lengthMs > 0 ? position() : 0)
            .build();
    }

    /** Shown at once; the page says it again as it is (phone.js), should it have done otherwise. */
    @Override
    protected ListenableFuture<?> handleSetPlayWhenReady(boolean play) {
        moveTo(position());
        playing = play;
        press.on(play ? "play" : "pause", 0);
        return Futures.immediateVoidFuture();
    }

    /** « Suivant » and « précédent » come here too, with no place to go to: the command alone tells. */
    @Override
    protected ListenableFuture<?> handleSeek(int item, long ms, @Player.Command int command) {
        if (command == Player.COMMAND_SEEK_TO_NEXT) {
            press.on("nexttrack", 0);
        } else if (command == Player.COMMAND_SEEK_TO_PREVIOUS) {
            press.on("previoustrack", 0);
        } else if (ms != C.TIME_UNSET) {
            moveTo(ms);
            press.on("seekto", positionMs / 1000.0);
        }
        return Futures.immediateVoidFuture();
    }

    private static String text(Object value) {
        return value instanceof String ? (String) value : "";
    }

    /** 0 for what is not said, or no number: a channel's length has none. */
    private static double number(Object value) {
        double read = value instanceof Number ? ((Number) value).doubleValue() : 0;
        return read > 0 && read < 1e9 ? read : 0;
    }
}
