package fr.aurora.telephone.decodertest;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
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
import android.widget.Button;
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

    private static final String TAG = "DecoderTest";
    private static final String TITLE = "title";
    private static final long EVERY_MS = 1000;
    private static final long JUMP_MS = 30_000;

    /** What each title gave since the app opened, for « Copier le relevé ». */
    private static final List<String> done = new ArrayList<>();

    private final Handler clock = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::tick;
    private SurfaceView picture;
    private TextView state;
    private TextView details;
    private Button pause;
    private View[] jumps;
    private View otherSound;
    private String phone;
    private ExoPlayer player;
    private Trial trial;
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
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        picture = findViewById(R.id.decodertest_picture);
        // The phone turned: the film says nothing, only its frame is wider. After this layout, not inside it.
        ((View) picture.getParent()).addOnLayoutChangeListener((frame, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            if (right - left != oldRight - oldLeft) frame.post(this::fitPicture);
        });
        state = findViewById(R.id.decodertest_state);
        details = findViewById(R.id.decodertest_details);
        pause = findViewById(R.id.decodertest_pause);
        View back = findViewById(R.id.decodertest_back);
        View forward = findViewById(R.id.decodertest_forward);
        jumps = new View[] {back, forward};
        otherSound = findViewById(R.id.decodertest_other_sound);
        // Media3's own: after the end it starts again, after an error it tries again.
        pause.setOnClickListener(view -> Util.handlePlayPauseButtonAction(player));
        back.setOnClickListener(view -> player.seekTo(Math.max(0, player.getCurrentPosition() - JUMP_MS)));
        forward.setOnClickListener(view -> player.seekTo(player.getCurrentPosition() + JUMP_MS));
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

    /** Another title, the screen already in front: onStart does not come again. */
    private void load(Intent intent) {
        stop();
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
        Uri uri = getIntent().getData();
        findViewById(R.id.decodertest_player).setVisibility(uri == null ? View.GONE : View.VISIBLE);
        if (uri == null) {
            state.setText(R.string.decodertest_how);
            details.setText("");
            return;
        }
        ((TextView) findViewById(R.id.decodertest_name)).setText(title());
        trial = new Trial(this);
        player = PhonePlayer.create(this);
        player.addAnalyticsListener(trial);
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
        String gave = title() + "\n" + trial.state(player) + "\n" + trial.details(player);
        done.removeIf(line -> line.startsWith(title() + "\n"));
        done.add(gave);
        player.release();
        player = null;
        picture.setKeepScreenOn(false);
    }

    private void tick() {
        clock.removeCallbacks(tick);
        state.setText(trial.state(player));
        details.setText(trial.details(player));
        Log.i(TAG, trial.log(player));
        clock.postDelayed(tick, EVERY_MS);
    }

    @Override
    public void onEvents(Player from, Player.Events events) {
        if (player == null) return;
        pause.setText(Util.shouldShowPlayButton(player) ? R.string.decodertest_play : R.string.decodertest_pause);
        picture.setKeepScreenOn(player.isPlaying());
        for (View jump : jumps) jump.setVisibility(player.isCurrentMediaItemSeekable() ? View.VISIBLE : View.GONE);
        otherSound.setVisibility(sounds().size() > 1 ? View.VISIBLE : View.GONE);
        tick();
    }

    @Override
    public void onVideoSizeChanged(VideoSize size) {
        fitPicture();
    }

    /** The whole picture, at its own shape, in the frame. */
    private void fitPicture() {
        if (player == null) return;
        VideoSize size = player.getVideoSize();
        View frame = (View) picture.getParent();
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

    private void takeNextSound() {
        List<Tracks.Group> sounds = sounds();
        int next = 0;
        for (int i = 0; i < sounds.size(); i++) if (sounds.get(i).isSelected()) next = (i + 1) % sounds.size();
        if (sounds.isEmpty()) return;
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
        for (String line : done) out.append("\n\n").append(line);
        if (player != null) out.append("\n\n").append(title()).append('\n').append(state.getText()).append('\n').append(details.getText());
        getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText(getString(R.string.decodertest_title), out));
    }
}
