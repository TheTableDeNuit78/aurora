package fr.aurora.telephone.ui;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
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
 */
public final class OtherPlayerActivity extends ComponentActivity {
    private static final String KEPT = "otherPlayer";
    static final String FILM = "film";
    static final String SECONDS = "seconds";
    static final String LENGTH = "length";
    static final String SINCE = "since";
    static final String AT = "at";

    private ActivityResultLauncher<Intent> player;
    /** When the film left, by the clock that stops while the phone sleeps: a night in between is not a film watched. */
    private long since;

    /** @param film what the page wants back with where it stopped: nothing here reads it. */
    static void open(Context from, String url, String title, double startSeconds, String preferredPackage, String film) {
        // CLEAR_TASK: a player left open in the recent apps gives way to this film.
        // NO_USER_ACTION: he does not leave Aurora, no small window of ours opens (SmallWindow).
        from.startActivity(new Intent(from, OtherPlayerActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION)
            .putExtra("url", url)
            .putExtra("title", title)
            .putExtra("startSeconds", startSeconds)
            .putExtra("package", preferredPackage)
            .putExtra(FILM, film));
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
            return;
        }
        since = SystemClock.uptimeMillis();
        Intent asked = getIntent();
        if (!ExternalPlayer.open(this, asked.getStringExtra("url"), asked.getStringExtra("title"),
            asked.getDoubleExtra("startSeconds", 0), asked.getStringExtra("package"), player::launch)) finishAndRemoveTask();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putLong(SINCE, since);
    }

    private void closed(ActivityResult answer) {
        Intent said = answer.getData();
        // Another address: he went on to something else in that player, whose place is not this film's.
        if (answer.getResultCode() == Activity.RESULT_OK && said != null
            && getIntent().getStringExtra("url").equals(said.getStringExtra("extra_uri"))) {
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
