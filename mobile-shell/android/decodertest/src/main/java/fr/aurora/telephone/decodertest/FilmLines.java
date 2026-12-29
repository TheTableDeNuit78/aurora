package fr.aurora.telephone.decodertest;

import android.os.Handler;
import android.os.Looper;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.text.Cue;
import androidx.media3.common.text.CueGroup;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.decoder.DecoderInputBuffer;
import androidx.media3.exoplayer.BaseRenderer;
import androidx.media3.exoplayer.ExoPlaybackException;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.FormatHolder;
import androidx.media3.exoplayer.Renderer;
import androidx.media3.exoplayer.RendererCapabilities;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.SampleStream;
import androidx.media3.exoplayer.text.TextOutput;
import androidx.media3.extractor.text.CueDecoder;
import androidx.media3.extractor.text.CuesWithTiming;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * The film's own subtitles, later or sooner than the film says: the player's panel, as on the PC (C291 b). Media3 has no
 * setting for it, and its own text throws a line away once it is over: asked for later, it could not come back, and the
 * one on the screen stayed there (TextRenderer.renderFromCuesWithTiming). Here every line is kept for as long as the page
 * may ask for it, and what is on is looked up at each picture.
 */
@UnstableApi
final class FilmLines extends BaseRenderer {

    private static final int SHIFT = Renderer.MSG_CUSTOM_BASE + 1;
    /** Read this long before they are due, as Media3 does. */
    private static final long AHEAD_US = 1_000_000;
    /** The page asks for a minute at most, either way (SUBTITLE_DELAY_LIMIT_SECONDS). */
    private static final long KEPT_US = 61_000_000;
    /** The last one is drawn on top: the later one, and of two that start together, the one that goes first. */
    private static final Comparator<CuesWithTiming> TOP_LAST =
        Comparator.<CuesWithTiming>comparingLong(line -> line.startTimeUs)
            .thenComparing(Comparator.<CuesWithTiming>comparingLong(line -> line.durationUs).reversed());

    private final TextOutput output;
    private final Handler app;
    private final CueDecoder decoder = new CueDecoder();
    private final FormatHolder holder = new FormatHolder();
    private final DecoderInputBuffer sample = new DecoderInputBuffer(DecoderInputBuffer.BUFFER_REPLACEMENT_MODE_NORMAL);
    /** By their start. */
    private final ArrayList<CuesWithTiming> lines = new ArrayList<>();
    private List<CuesWithTiming> shown = List.of();
    /** A line ends where the next one starts: some say no end at all. */
    private boolean replacing;
    private long shiftUs;

    FilmLines(TextOutput output, Looper app) {
        super(C.TRACK_TYPE_TEXT);
        this.output = output;
        this.app = new Handler(app);
    }

    /** Heard on Media3's own thread, which then draws again, in pause too: the film is never asked for again. */
    static void shift(ExoPlayer player, double seconds) {
        for (int i = 0; i < player.getRendererCount(); i++) {
            Renderer one = player.getRenderer(i);
            if (one instanceof FilmLines) {
                player.createMessage(one).setType(SHIFT).setPayload(Math.round(seconds * 1_000_000)).send();
            }
        }
    }

    @Override
    public void handleMessage(int type, Object message) throws ExoPlaybackException {
        if (type == SHIFT && message != null) shiftUs = (Long) message;
        else super.handleMessage(type, message);
    }

    @Override
    public String getName() {
        return "FilmLines";
    }

    /** What Media3 already read out of the film. The rest (a channel's CEA-608) is its own text's, after this one. */
    @Override
    public int supportsFormat(Format format) {
        if (MimeTypes.APPLICATION_MEDIA3_CUES.equals(format.sampleMimeType)) {
            return RendererCapabilities.create(
                format.cryptoType == C.CRYPTO_TYPE_NONE ? C.FORMAT_HANDLED : C.FORMAT_UNSUPPORTED_DRM);
        }
        return RendererCapabilities.create(
            MimeTypes.isText(format.sampleMimeType) ? C.FORMAT_UNSUPPORTED_SUBTYPE : C.FORMAT_UNSUPPORTED_TYPE);
    }

    @Override
    protected void onStreamChanged(
        Format[] formats, long startPositionUs, long offsetUs, MediaSource.MediaPeriodId mediaPeriodId) {
        replacing = formats[0].cueReplacementBehavior != Format.CUE_REPLACEMENT_BEHAVIOR_MERGE;
    }

    /** A jump: the lines around the new place are read again. */
    @Override
    protected void onPositionReset(long positionUs, boolean joining, boolean sampleStreamIsResetToKeyFrame) {
        // Not read again, those it has are all it will ever have.
        if (sampleStreamIsResetToKeyFrame) lines.clear();
        show(List.of(), positionUs);
    }

    @Override
    protected void onDisabled() {
        lines.clear();
        show(List.of(), getStreamOffsetUs());
    }

    @Override
    public void render(long positionUs, long elapsedRealtimeUs) throws ExoPlaybackException {
        long asked = positionUs - shiftUs;
        // All of them at once: in pause, Media3 comes back in a second only.
        while (readOne(asked + AHEAD_US)) continue;
        forgetBefore(positionUs - KEPT_US);
        show(on(asked), positionUs);
    }

    /** False: nothing more for now. */
    private boolean readOne(long untilUs) {
        sample.clear();
        int read = readSource(holder, sample, SampleStream.FLAG_PEEK | SampleStream.FLAG_OMIT_SAMPLE_DATA);
        if (read == C.RESULT_NOTHING_READ) return false;
        if (read == C.RESULT_BUFFER_READ && (sample.isEndOfStream() || sample.timeUs > untilUs)) return false;
        sample.clear();
        read = readSource(holder, sample, /* readFlags= */ 0);
        if (read != C.RESULT_BUFFER_READ) return read == C.RESULT_FORMAT_READ;
        if (sample.isEndOfStream()) return false;
        sample.flip();
        ByteBuffer data = sample.data;
        if (data == null) return true;
        CuesWithTiming line = decoder.decode(sample.timeUs, data.array(), data.arrayOffset(), data.limit());
        int at = lines.size();
        while (at > 0 && lines.get(at - 1).startTimeUs > line.startTimeUs) at--;
        lines.add(at, line);
        return true;
    }

    private void forgetBefore(long us) {
        // Without an end of its own, a line is over once the next one is on.
        while (replacing && lines.size() > 1 && lines.get(1).startTimeUs < us) lines.remove(0);
        lines.removeIf(line -> line.endTimeUs != C.TIME_UNSET && line.endTimeUs < us);
    }

    private List<CuesWithTiming> on(long us) {
        ArrayList<CuesWithTiming> on = new ArrayList<>();
        for (CuesWithTiming line : lines) {
            if (line.startTimeUs > us) break;
            if (replacing) on.clear();
            if (line.endTimeUs == C.TIME_UNSET || us < line.endTimeUs) on.add(line);
        }
        on.sort(TOP_LAST);
        return on;
    }

    private void show(List<CuesWithTiming> on, long positionUs) {
        if (on.equals(shown)) return;
        shown = on;
        ArrayList<Cue> cues = new ArrayList<>();
        for (CuesWithTiming line : on) cues.addAll(line.cues);
        CueGroup group = new CueGroup(cues, positionUs - getStreamOffsetUs());
        app.post(() -> {
            output.onCues(group.cues);
            output.onCues(group);
        });
    }

    /** The film never waits for its subtitles. */
    @Override
    public boolean isReady() {
        return true;
    }

    /**
     * Nor does its end. Asked for later than the film says, its last lines are never due: waiting for them to be read
     * (isCurrentStreamFinal, hasReadStreamToEnd), Media3 would never say that the film is over.
     */
    @Override
    public boolean isEnded() {
        return true;
    }
}
