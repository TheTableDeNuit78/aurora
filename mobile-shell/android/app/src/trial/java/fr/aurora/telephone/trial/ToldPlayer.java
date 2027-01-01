package fr.aurora.telephone.trial;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.SurfaceView;

import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;

import java.util.ArrayList;
import java.util.List;

/**
 * The other player of a simulated phone, in the trial app alone (android-bridge.mjs): it says the place it was
 * handed, in the words VLC, MX Player and Samsung's player read, then closes and answers as VLC does. Given a film
 * that begins there by itself, it plays it first, with Media3 as it comes and no word of any place, as Google Photos
 * does: from its start, then back where the film can go back, then up to its end; and it says where it was each time.
 */
public final class ToldPlayer extends Activity implements Player.Listener {
    private static final String TAG = "ToldPlayer";
    private static final int BACK_MS = 5_000;
    private static final int BEFORE_END_MS = 3_000;

    private final Handler hands = new Handler(Looper.getMainLooper());
    private final List<Long> seen = new ArrayList<>();
    private ExoPlayer player;
    private boolean goesBack;
    private boolean nearEnd;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Intent told = getIntent();
        Log.i(TAG, "position " + told.getIntExtra("position", -1)
            + ", resume_position " + told.getLongExtra("resume_position", -1));
        Uri film = told.getData();
        Log.i(TAG, "given " + (film == null ? null : film.getScheme()));
        boolean byItself = film != null && "content".equals(film.getScheme());
        goesBack = byItself && "video/x-matroska".equals(getContentResolver().getType(film));
        // The other film is named by its own address, as by a player that Android's sheet gave it to.
        setResult(RESULT_OK, new Intent()
            .putExtra("extra_uri", byItself && !goesBack ? film.getQueryParameter("url") : told.getDataString())
            .putExtra("extra_position", 42_000L)
            .putExtra("extra_duration", 50_000L));
        if (!byItself) {
            finish();
            return;
        }
        SurfaceView picture = new SurfaceView(this);
        setContentView(picture);
        player = new ExoPlayer.Builder(this).build();
        player.setVideoSurfaceView(picture);
        player.addListener(this);
        player.setMediaItem(MediaItem.fromUri(film));
        player.prepare();
        player.play();
    }

    /** A second after it plays on: the clock follows the sound, which begins a moment after the picture. */
    @Override
    public void onIsPlayingChanged(boolean playing) {
        hands.removeCallbacksAndMessages(null);
        if (playing && !nearEnd) hands.postDelayed(this::goOn, 1_000);
    }

    private void goOn() {
        seen.add(player.getCurrentPosition());
        Log.i(TAG, "plays on, " + seen);
        if (goesBack) {
            goesBack = false;
            player.seekTo(BACK_MS);
        } else {
            nearEnd = true;
            player.seekTo(player.getDuration() - BEFORE_END_MS);
        }
    }

    @Override
    public void onPlaybackStateChanged(int state) {
        Log.i(TAG, "state " + state + " at " + player.getCurrentPosition());
        if (state != Player.STATE_ENDED) return;
        seen.add(player.getCurrentPosition());
        Log.i(TAG, "played " + seen);
        finish();
    }

    @Override
    public void onPlayerError(PlaybackException error) {
        Log.e(TAG, "stopped after " + seen, error);
        finish();
    }

    @Override
    protected void onDestroy() {
        hands.removeCallbacksAndMessages(null);
        if (player != null) player.release();
        super.onDestroy();
    }
}
