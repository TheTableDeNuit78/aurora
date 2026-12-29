package fr.aurora.telephone.decodertest;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.common.util.Util;
import androidx.media3.exoplayer.ExoPlayer;

import java.util.ArrayList;
import java.util.List;

/**
 * The player's trial (step 2): a film or a channel played by the phone itself, who decodes its
 * picture and its sound, and all this phone can read. The picture has its own layer (SurfaceView),
 * the way that costs the battery least.
 */
@UnstableApi
public final class DecoderTestActivity extends Activity implements Player.Listener {

    static final String TAG = "DecoderTest";
    private static final String TITLE = "title";
    private static final long EVERY_MS = 1000;
    private static final long JUMP_MS = 30_000;
    /** Under the buttons, over the picture: they are read on a white one too. */
    private static final int VEIL = 0xCC000000;

    private final Handler clock = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::tick;
    private SurfaceView picture;
    private View frame;
    private View buttons;
    /** The picture alone on the whole screen: arrange(). */
    private boolean alone;
    private TextView state;
    private TextView details;
    private TextView skips;
    private TextView before;
    private Button pause;
    private View[] jumps;
    private View otherSound;
    private String phone;
    private ExoPlayer player;
    /** Of this title: the screen left then found again, the same one goes on. */
    private Trial trial;
    /** What each title gave, for « Avant » and « Copier le relevé ». */
    private PastTrials past;
    private long resumeAt = C.TIME_UNSET;

    /** `url` null: only the list of what the phone reads. */
    public static void open(Context context, String url, String title) {
        Intent intent = new Intent(context, DecoderTestActivity.class).putExtra(TITLE, title);
        if (url != null) intent.setData(Uri.parse(url));
        context.startActivity(intent);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.decodertest);
        // Android draws the app under its bars and the camera hole.
        findViewById(R.id.decodertest_root).setOnApplyWindowInsetsListener((view, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            // As much on both sides: out of the camera hole, the picture stays in the middle.
            int side = Math.max(bars.left, bars.right);
            view.setPadding(side, bars.top, side, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        picture = findViewById(R.id.decodertest_picture);
        frame = findViewById(R.id.decodertest_frame);
        buttons = findViewById(R.id.decodertest_buttons);
        // The phone turned: the film says nothing, only its frame has another size. After this layout, not inside it.
        frame.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) view.post(this::fitPicture);
        });
        frame.setOnClickListener(view -> {
            if (alone) buttons.setVisibility(buttons.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE);
        });
        state = findViewById(R.id.decodertest_state);
        details = findViewById(R.id.decodertest_details);
        skips = findViewById(R.id.decodertest_skips);
        before = findViewById(R.id.decodertest_before);
        past = new PastTrials(this);
        pause = findViewById(R.id.decodertest_pause);
        View back = findViewById(R.id.decodertest_back);
        View forward = findViewById(R.id.decodertest_forward);
        jumps = new View[] {back, forward};
        otherSound = findViewById(R.id.decodertest_other_sound);
        // Media3's own: after the end it starts again, after an error it tries again.
        pause.setOnClickListener(view -> playOrPause());
        back.setOnClickListener(view -> jump(-JUMP_MS));
        forward.setOnClickListener(view -> jump(JUMP_MS));
        otherSound.setOnClickListener(view -> takeNextSound());
        findViewById(R.id.decodertest_read_copied).setOnClickListener(view -> readCopied());
        findViewById(R.id.decodertest_copy).setOnClickListener(view -> copy());
        phone = getString(R.string.decodertest_phone, Build.MODEL, Build.VERSION.RELEASE) + "\n\n" + PhoneDecoders.list(this);
        ((TextView) findViewById(R.id.decodertest_list)).setText(phone);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        load(intent);
    }

    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        arrange();
    }

    /** Another title, the screen already in front: onStart does not come again. */
    private void load(Intent intent) {
        stop();
        trial = null;
        setIntent(intent);
        resumeAt = C.TIME_UNSET;
        play();
    }

    /** The link Aurora's page copied. Its title is the end of it: the rest holds the account's password. */
    private void readCopied() {
        ClipData copied = getSystemService(ClipboardManager.class).getPrimaryClip();
        Uri link = Uri.parse(copied == null ? "" : copied.getItemAt(0).coerceToText(this).toString().trim());
        if ("http".equalsIgnoreCase(link.getScheme()) || "https".equalsIgnoreCase(link.getScheme())) {
            load(new Intent().setData(link).putExtra(TITLE, link.getLastPathSegment()));
        } else {
            Toast.makeText(this, R.string.decodertest_no_link, Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        play();
    }

    /** Left by Back, it lets the stream go at once: Android may call onStop seconds later. */
    @Override
    protected void onPause() {
        if (isFinishing()) stop();
        super.onPause();
    }

    /** Hidden, it lets the stream go: the account may allow one at a time. */
    @Override
    protected void onStop() {
        stop();
        super.onStop();
    }

    private void play() {
        if (player != null) return;
        arrange(); // no picture yet
        Uri uri = getIntent().getData();
        findViewById(R.id.decodertest_player).setVisibility(uri == null ? View.GONE : View.VISIBLE);
        if (uri != null && trial == null) trial = new Trial(this);
        List<String> done = done();
        before.setVisibility(done.isEmpty() ? View.GONE : View.VISIBLE);
        before.setText(getString(R.string.decodertest_before, String.join("\n\n", done)));
        if (uri == null) {
            state.setText(R.string.decodertest_how);
            details.setText("");
            skips.setText("");
            return;
        }
        ((TextView) findViewById(R.id.decodertest_name)).setText(title());
        player = PhonePlayer.create(this);
        trial.follow(player);
        player.addListener(this);
        player.setVideoSurfaceView(picture);
        player.setMediaItem(MediaItem.fromUri(uri), resumeAt);
        player.prepare();
        player.play();
        tick();
    }

    private void stop() {
        clock.removeCallbacks(tick);
        if (player == null) return;
        if (player.isCurrentMediaItemSeekable()) resumeAt = player.getCurrentPosition();
        trial.leave();
        past.keep(trial.startedAt, title() + "\n" + trial.told(player));
        // No longer ours before it goes: a decoder that takes over 500 ms to close is an error Media3 says inside
        // release(). onEvents would start the clock again, and the app would stop at its next tick (3.46).
        ExoPlayer leaving = player;
        player = null;
        leaving.release();
        picture.setKeepScreenOn(false);
    }

    private void tick() {
        clock.removeCallbacks(tick);
        say(state, trial.state(player));
        say(details, trial.details());
        say(skips, trial.skips());
        Log.i(TAG, trial.log(player, done().size()));
        clock.postDelayed(tick, EVERY_MS);
    }

    /** The same words again would lay the whole text out again, every second. */
    private static void say(TextView where, String text) {
        if (!text.contentEquals(where.getText())) where.setText(text);
    }

    private List<String> done() {
        return past.without(trial == null ? -1 : trial.startedAt);
    }

    @Override
    public void onEvents(Player from, Player.Events events) {
        if (player == null) return;
        pause.setText(Util.shouldShowPlayButton(player) ? R.string.decodertest_play : R.string.decodertest_pause);
        picture.setKeepScreenOn(player.isPlaying());
        for (View jump : jumps) jump.setVisibility(player.isCurrentMediaItemSeekable() ? View.VISIBLE : View.GONE);
        otherSound.setVisibility(sounds().size() > 1 ? View.VISIBLE : View.GONE);
        arrange();
        tick();
    }

    /**
     * Lying, the picture alone on the whole screen; touched, it shows its buttons, or hides them. Not before there is
     * a picture, nor after an error: the text says why.
     */
    private void arrange() {
        boolean lying = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        boolean now = lying && player != null && player.getPlayerError() == null && player.getVideoSize().width > 0;
        if (now == alone) return;
        alone = now;
        int others = alone ? View.GONE : View.VISIBLE;
        buttons.setVisibility(others);
        findViewById(R.id.decodertest_name).setVisibility(others);
        findViewById(R.id.decodertest_text).setVisibility(others);
        findViewById(R.id.decodertest_root).setBackgroundColor(alone ? Color.BLACK : Color.TRANSPARENT);
        buttons.setBackgroundColor(alone ? VEIL : Color.TRANSPARENT);
        findViewById(R.id.decodertest_player).getLayoutParams().height =
            alone ? ViewGroup.LayoutParams.MATCH_PARENT : ViewGroup.LayoutParams.WRAP_CONTENT;
        LinearLayout.LayoutParams over = (LinearLayout.LayoutParams) buttons.getLayoutParams();
        over.topMargin = alone ? -getResources().getDimensionPixelSize(R.dimen.decodertest_buttons) : 0;
        LinearLayout.LayoutParams room = (LinearLayout.LayoutParams) frame.getLayoutParams();
        room.height = alone ? 0 : getResources().getDimensionPixelSize(R.dimen.decodertest_frame);
        room.weight = alone ? 1 : 0;
        frame.setLayoutParams(room); // asks for the new layout of all
        WindowInsetsController bars = getWindow().getInsetsController();
        if (bars == null) return;
        bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        if (alone) bars.hide(WindowInsets.Type.systemBars());
        else bars.show(WindowInsets.Type.systemBars());
    }

    @Override
    public void onVideoSizeChanged(VideoSize size) {
        fitPicture();
    }

    /** The whole picture, at its own shape, in the frame. */
    private void fitPicture() {
        if (player == null) return;
        VideoSize size = player.getVideoSize();
        if (size.width == 0 || size.height == 0 || frame.getWidth() == 0) return;
        float shape = size.width * size.pixelWidthHeightRatio / size.height;
        ViewGroup.LayoutParams box = picture.getLayoutParams();
        boolean wide = shape * frame.getHeight() > frame.getWidth();
        box.width = wide ? frame.getWidth() : Math.round(frame.getHeight() * shape);
        box.height = wide ? Math.round(frame.getWidth() / shape) : frame.getHeight();
        picture.setLayoutParams(box);
    }

    /** The sounds of the film that something here can read. */
    private List<Tracks.Group> sounds() {
        List<Tracks.Group> out = new ArrayList<>();
        for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
            if (group.getType() == C.TRACK_TYPE_AUDIO && group.isSupported()) out.add(group);
        }
        return out;
    }

    /** A button may still be touched while the screen leaves, its player gone. */
    private void playOrPause() {
        if (player == null) return;
        trial.touched();
        Util.handlePlayPauseButtonAction(player);
    }

    private void jump(long ms) {
        if (player == null) return;
        long from = player.getCurrentPosition();
        long to = Math.max(0, from + ms);
        if (player.getDuration() != C.TIME_UNSET) to = Math.min(to, player.getDuration());
        trial.moved(from, to);
        player.seekTo(to);
    }

    private void takeNextSound() {
        if (player == null) return;
        List<Tracks.Group> sounds = sounds();
        int next = 0;
        for (int i = 0; i < sounds.size(); i++) if (sounds.get(i).isSelected()) next = (i + 1) % sounds.size();
        if (sounds.isEmpty()) return;
        trial.touched();
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
            .setOverrideForType(new TrackSelectionOverride(sounds.get(next).getMediaTrackGroup(), 0))
            .build());
    }

    private String title() {
        String title = getIntent().getStringExtra(TITLE);
        return title == null || title.isEmpty() ? getString(R.string.decodertest_no_name) : title;
    }

    /** Titles and decoders, never an address: it holds the account's password. */
    private void copy() {
        StringBuilder out = new StringBuilder(phone);
        for (String one : done()) out.append("\n\n").append(one);
        if (player != null) out.append("\n\n").append(title()).append('\n').append(trial.whole(trial.state(player)));
        getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText(getString(R.string.decodertest_title), out));
    }
}
