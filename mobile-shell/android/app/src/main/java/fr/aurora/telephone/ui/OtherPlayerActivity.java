package fr.aurora.telephone.ui;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;

import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

/**
 * Between Aurora and the other player, never seen: Android brings a player's answer back to the task it was
 * opened in, and to no other. In Aurora's own, touching Aurora's icon would close that player, and the place
 * with it ({@code singleTask}); so this one has a task of its own, where the player stays open.
 *
 * What VLC answers (its VideoPlayerActivity.exit): the address, the place and the length, in milliseconds. A
 * player that says nothing changes nothing. The page may not be there to hear it: it is kept until then.
 *
 * A player that reads no place is given the film by {@link FilmProvider}, made here while Aurora still shows.
 */
public final class OtherPlayerActivity extends ComponentActivity {
    private static final String KEPT = "otherPlayer";
    static final String FILM = "film";
    static final String SECONDS = "seconds";
    static final String LENGTH = "length";
    static final String SINCE = "since";
    static final String AT = "at";
    private static final String GIVEN = "given";
    private static final String BY_ITSELF = "byItself";

    private ActivityResultLauncher<Intent> player;
    /** When the film left, by the clock that stops while the phone sleeps: a night in between is not a film watched. 0: not yet. */
    private long since;
    /** What the player was given: the film's own address, or {@link FilmProvider}'s. */
    private String given;

    /**
     * @param film what the page wants back with where it stopped: nothing here reads it.
     * @param byItself the player reads no place: the film is to begin there by itself.
     */
    static void open(Context from, String url, String title, double startSeconds, String preferredPackage, String film, boolean byItself) {
        // CLEAR_TASK: a player left open in the recent apps gives way to this film.
        // NO_USER_ACTION: he does not leave Aurora, no small window of ours opens (SmallWindow).
        from.startActivity(new Intent(from, OtherPlayerActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION)
            .putExtra("url", url)
            .putExtra("title", title)
            .putExtra("startSeconds", startSeconds)
            .putExtra("package", preferredPackage)
            .putExtra(FILM, film)
            .putExtra(BY_ITSELF, byItself));
    }

    /** Where the last film stopped, until the page has it ({@link OtherPlayer}). */
    static SharedPreferences kept(Context context) {
        return context.getApplicationContext().getSharedPreferences(KEPT, Context.MODE_PRIVATE);
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        player = registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), this::closed);
        // Made again by Android under the player, for its answer.
        if (saved != null) {
            since = saved.getLong(SINCE);
            given = saved.getString(GIVEN);
        }
        if (since != 0) return;
        if (!getIntent().getBooleanExtra(BY_ITSELF, false)) {
            leave(null);
            return;
        }
        String url = getIntent().getStringExtra("url");
        double startSeconds = getIntent().getDoubleExtra("startSeconds", 0);
        String title = getIntent().getStringExtra("title");
        new Thread(() -> {
            boolean lateMp4 = ExternalPlayer.playsLateMp4(getApplicationContext(), getIntent().getStringExtra("package"));
            Uri film = FilmProvider.prepare(getApplicationContext(), url, title, startSeconds, lateMp4);
            runOnUiThread(() -> leave(film));
        }, "film-begins").start();
    }

    /** @param film what begins at the place by itself; null: the film's own address, and the place said beside it. */
    private void leave(Uri film) {
        if (isFinishing() || isDestroyed()) return;
        Intent asked = getIntent();
        since = SystemClock.uptimeMillis();
        given = ExternalPlayer.open(this, asked.getStringExtra("url"), film, asked.getStringExtra("title"),
            asked.getDoubleExtra("startSeconds", 0), asked.getStringExtra("package"), player::launch);
        if (given == null) finishAndRemoveTask();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putLong(SINCE, since);
        out.putString(GIVEN, given);
    }

    /** In Android's sheet, a player that reads a place is given the film's own address, whatever the others are given. */
    private boolean isThisFilm(String address) {
        return address != null && (address.equals(given) || address.equals(getIntent().getStringExtra("url")));
    }

    private void closed(ActivityResult answer) {
        Intent said = answer.getData();
        // Another address: he went on to something else in that player, whose place is not this film's.
        if (answer.getResultCode() == Activity.RESULT_OK && said != null && isThisFilm(said.getStringExtra("extra_uri"))) {
            // Zero is said too: of a film that never began, and of one played to its end. The page tells them apart,
            // by how long it was open.
            long now = System.currentTimeMillis();
            kept(this).edit()
                .putString(FILM, getIntent().getStringExtra(FILM))
                .putLong(SECONDS, Math.max(0, said.getLongExtra("extra_position", 0)) / 1000)
                .putLong(LENGTH, Math.max(0, said.getLongExtra("extra_duration", 0)) / 1000)
                .putLong(SINCE, now - (SystemClock.uptimeMillis() - since))
                .putLong(AT, now)
                .apply();
        }
        // Found again among the recent apps, the player would leave the phone's own home screen behind it.
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finishAndRemoveTask();
    }
}
