package fr.aurora.telephone.decodertest;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.SurfaceView;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.text.Cue;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.upstream.Loader;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The film or the channel Media3 plays under the page's own {@code <video>} (APK-MOBILE.md, 4.19). The page
 * numbers its films and its orders (phone-video.ts); after each order, and at each change, it is told all there
 * is to know ({@code PhoneVideoReport}). One at a time: the next one opens once this one gave its connection back.
 */
@UnstableApi
public final class PhoneFilm implements Player.Listener {

    /** Who hears it: the page. */
    public interface Page {
        void hear(Map<String, Object> report);
    }

    /** While it plays or loads, how much is held is said again; the page counts the time itself. */
    private static final long EVERY_MS = 1000;
    /** The page's own numbers for what stops a film (`MediaError.code`): cut, not decoded, not readable. */
    private static final int CUT = 2;
    private static final int UNDECODED = 3;
    private static final int UNREADABLE = 4;

    private final Context context;
    private final SurfaceView picture;
    private final Page page;
    private final Handler clock = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::tick;
    private final PhonePictures pictures = new PhonePictures(tick);
    /** Its sounds and subtitles, as they are met: a place in here is their number for the whole film. */
    private final List<TrackGroup> known = new ArrayList<>();
    private ExoPlayer player;
    private long film;
    private long order;
    /** What it holds is known: its length, its tracks. */
    private boolean read;
    /** Why it stopped for good, in the page's words; null: it did not. */
    private Map<String, Object> failure;

    public PhoneFilm(Context context, SurfaceView picture, Page page) {
        this.context = context;
        this.picture = picture;
        this.page = page;
    }

    public boolean isOpen() {
        return player != null;
    }

    /** One of the page's (`PhoneVideoOrder`), with its details. One for a film that is gone is dropped. */
    public void order(String name, Map<?, ?> said) {
        long which = (long) number(said, "film");
        if (name.equals("open")) open(which, said);
        else if (player == null || which != film) return;
        order = (long) number(said, "order");
        switch (name) {
            case "play":
                player.play();
                break;
            case "pause":
                player.pause();
                break;
            case "seek":
                player.seekTo(milliseconds(said, "to"));
                break;
            case "speed":
                speed(said);
                break;
            case "volume":
                volume(said);
                break;
            case "sound":
                choose(C.TRACK_TYPE_AUDIO, (int) number(said, "id"));
                break;
            case "caption":
                choose(C.TRACK_TYPE_TEXT, (int) number(said, "id"));
                break;
            case "delay":
                ShiftedLines.shift(player, number(said, "delay"));
                break;
            case "close":
                close();
                return;
            default:
        }
        // Not now: what Media3 makes of the order is said with it.
        clock.removeCallbacks(tick);
        clock.post(tick);
    }

    private void open(long which, Map<?, ?> said) {
        close();
        film = which;
        player = PhonePlayer.film(context);
        player.addListener(this);
        Object url = said.get("url");
        Uri uri = Uri.parse(url instanceof String ? (String) url : "");
        if (!"http".equalsIgnoreCase(uri.getScheme()) && !"https".equalsIgnoreCase(uri.getScheme())) {
            fail(UNREADABLE, "address");
            return;
        }
        Object language = said.get("language");
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
            .setPreferredAudioLanguage(language instanceof String && !((String) language).isEmpty() ? (String) language : null)
            // No subtitle by itself: the page picks.
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            .build());
        player.setVideoSurfaceView(picture);
        speed(said);
        volume(said);
        ShiftedLines.shift(player, number(said, "delay"));
        long at = milliseconds(said, "at");
        // Unset, a channel starts at its present, and a film at its beginning.
        player.setMediaItem(MediaItem.fromUri(uri), at > 0 ? at : C.TIME_UNSET);
        player.prepare();
    }

    /** Its connection and its decoders are given back at once. */
    public void close() {
        clock.removeCallbacks(tick);
        if (player == null) return;
        // No longer ours before it goes: release() may still say an error (DecoderTestActivity.stop, 3.46).
        ExoPlayer leaving = player;
        player = null;
        leaving.release();
        pictures.close();
        known.clear();
        read = false;
        failure = null;
    }

    /** The app cannot be seen any more: nothing plays, nothing loads, the chip is free. It keeps its place. */
    public void hide() {
        if (player == null || failure != null) return;
        player.pause();
        player.stop();
    }

    /** Seen again, its picture is back, in pause. */
    public void show() {
        if (player != null && failure == null && player.getPlaybackState() == Player.STATE_IDLE) player.prepare();
    }

    private void speed(Map<?, ?> said) {
        double speed = number(said, "speed");
        if (speed > 0) player.setPlaybackSpeed((float) speed);
    }

    private void volume(Map<?, ?> said) {
        player.setVolume((float) Math.max(0, Math.min(1, number(said, "volume"))));
    }

    /** `id`: its number, or -1 for no subtitle. */
    private void choose(@C.TrackType int type, int id) {
        TrackSelectionParameters.Builder asked = player.getTrackSelectionParameters().buildUpon();
        if (id < 0) {
            if (type == C.TRACK_TYPE_TEXT) player.setTrackSelectionParameters(asked.setTrackTypeDisabled(type, true).build());
            return;
        }
        for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
            if (group.getType() != type || idOf(group) != id) continue;
            // The same sound at several bitrates is one group: Media3 goes on choosing between those it reads.
            List<Integer> readable = new ArrayList<>();
            for (int i = 0; i < group.length; i++) if (group.isTrackSupported(i, /* allowExceedsCapabilities= */ true)) readable.add(i);
            player.setTrackSelectionParameters(asked
                .setTrackTypeDisabled(type, false)
                .setOverrideForType(new TrackSelectionOverride(group.getMediaTrackGroup(), readable))
                .build());
            return;
        }
    }

    // ------------------------------------------------------- what Media3 says
    @Override
    public void onTracksChanged(Tracks tracks) {
        if (player == null || tracks.isEmpty()) return;
        read = true;
        Format picture = PhoneDecoders.unread(tracks, C.TRACK_TYPE_VIDEO);
        // Media3 would play its sound alone, or stop on it (Fight Club, 3.49): the page's own player may read it.
        if (picture != null) fail(UNREADABLE, "picture " + picture.sampleMimeType);
    }

    /** A call, or another app that plays: it stays paused after it, until « Lecture » (C643). */
    @Override
    public void onPlaybackSuppressionReasonChanged(int reason) {
        if (player != null && reason == Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS) player.pause();
    }

    @Override
    public void onPlayerError(PlaybackException error) {
        if (player == null) return;
        if (error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
            // A channel paused for so long that its server no longer has this part: its present.
            player.seekToDefaultPosition();
            player.prepare();
            return;
        }
        fail(kind(error), words(error));
    }

    @Override
    public void onEvents(Player from, Player.Events events) {
        if (player != null) tick();
    }

    /** Over: only another `open` changes that. What it held goes at once. */
    private void fail(int code, String message) {
        if (failure != null) return;
        failure = new LinkedHashMap<>();
        failure.put("code", code);
        failure.put("message", message);
        player.stop();
    }

    private static int kind(PlaybackException error) {
        // Media3 says « input/output » of whatever it did not foresee in a file, too.
        for (Throwable cause = error.getCause(); cause != null; cause = cause.getCause()) {
            if (cause instanceof Loader.UnexpectedLoaderException) return UNREADABLE;
        }
        int family = error.errorCode / 1000;
        if (family == 2) return error.errorCode == PlaybackException.ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE ? UNREADABLE : CUT;
        // 3: what holds the film; 6: its protection.
        return family == 3 || family == 6 ? UNREADABLE : UNDECODED;
    }

    /** Never an address: it holds the account's password. */
    private static String words(PlaybackException error) {
        for (Throwable cause = error.getCause(); cause != null; cause = cause.getCause()) {
            if (cause instanceof HttpDataSource.InvalidResponseCodeException) {
                return error.getErrorCodeName() + " " + ((HttpDataSource.InvalidResponseCodeException) cause).responseCode;
            }
        }
        return error.getErrorCodeName();
    }

    // ------------------------------------------------------ what the page hears
    private void tick() {
        clock.removeCallbacks(tick);
        if (player == null) return;
        page.hear(report());
        boolean goesOn = player.isPlaying() || player.isLoading() || player.getPlaybackState() == Player.STATE_BUFFERING;
        if (goesOn) clock.postDelayed(tick, EVERY_MS);
    }

    private Map<String, Object> report() {
        Map<String, Object> out = new LinkedHashMap<>();
        long length = player.getDuration();
        boolean channel = length == C.TIME_UNSET || player.isCurrentMediaItemLive();
        long before = channel ? windowStart() : 0;
        long at = Math.max(0, player.getCurrentPosition() + before);
        out.put("film", film);
        out.put("order", order);
        out.put("state", state());
        out.put("wanted", player.getPlayWhenReady());
        out.put("moving", player.isPlaying());
        out.put("at", at / 1000.0);
        out.put("duration", channel ? null : length / 1000.0);
        out.put("seekable", !channel && player.isCurrentMediaItemSeekable());
        out.put("heldFrom", at / 1000.0);
        out.put("heldTo", Math.max(at, player.getBufferedPosition() + before) / 1000.0);
        shape(out);
        out.put("sounds", tracks(C.TRACK_TYPE_AUDIO));
        out.put("captions", tracks(C.TRACK_TYPE_TEXT));
        List<Cue> lines = player.getCurrentCues().cues;
        out.put("lines", PhoneLines.of(lines));
        out.put("pictures", pictures.of(lines));
        if (failure != null) out.put("error", failure);
        return out;
    }

    private String state() {
        if (failure != null) return "failed";
        if (!read) return "opening";
        switch (player.getPlaybackState()) {
            case Player.STATE_READY:
                return "ready";
            case Player.STATE_ENDED:
                return "ended";
            default:
                return "waiting";
        }
    }

    /** A channel's server keeps its last minutes only, and what it keeps moves: counted from there, its time would stand still. */
    private long windowStart() {
        Timeline timeline = player.getCurrentTimeline();
        if (timeline.isEmpty()) return 0;
        return -timeline.getPeriod(player.getCurrentPeriodIndex(), new Timeline.Period()).getPositionInWindowMs();
    }

    /** As it is seen: turned, and its points made square. Before the first picture, what the film says of itself. */
    private void shape(Map<String, Object> out) {
        VideoSize size = player.getVideoSize();
        int width = Math.round(size.width * size.pixelWidthHeightRatio);
        int height = size.height;
        for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
            if (width > 0 || group.getType() != C.TRACK_TYPE_VIDEO || !group.isSelected()) continue;
            Format format = group.getTrackFormat(0);
            boolean lying = format.rotationDegrees % 180 == 0;
            int wide = Math.round(Math.max(0, format.width) * format.pixelWidthHeightRatio);
            int high = Math.max(0, format.height);
            width = lying ? wide : high;
            height = lying ? high : wide;
        }
        out.put("width", width);
        out.put("height", height);
    }

    /** Those something here reads. */
    private List<Map<String, Object>> tracks(@C.TrackType int type) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
            if (group.getType() != type || !group.isSupported(/* allowExceedsCapabilities= */ true)) continue;
            Format format = group.getTrackFormat(0);
            Map<String, Object> track = new LinkedHashMap<>();
            track.put("id", idOf(group));
            track.put("label", format.label == null ? "" : format.label);
            track.put("language", format.language == null || format.language.equals(C.LANGUAGE_UNDETERMINED) ? "" : format.language);
            track.put("on", isOn(group));
            if (type == C.TRACK_TYPE_TEXT) {
                track.put("forced", (format.selectionFlags & C.SELECTION_FLAG_FORCED) != 0);
                track.put("picture", isPicture(format));
            }
            out.add(track);
        }
        return out;
    }

    private int idOf(Tracks.Group group) {
        TrackGroup tracks = group.getMediaTrackGroup();
        if (!known.contains(tracks)) known.add(tracks);
        return known.indexOf(tracks);
    }

    /** The one just asked for, before Media3 has changed to it. */
    private boolean isOn(Tracks.Group group) {
        TrackSelectionParameters asked = player.getTrackSelectionParameters();
        if (asked.disabledTrackTypes.contains(group.getType())) return false;
        for (TrackSelectionOverride override : asked.overrides.values()) {
            if (override.getType() == group.getType()) return override.mediaTrackGroup.equals(group.getMediaTrackGroup());
        }
        return group.isSelected();
    }

    /** Read ahead, a subtitle becomes Media3's own kind; what it was is then said beside. */
    private static boolean isPicture(Format format) {
        String kind = MimeTypes.APPLICATION_MEDIA3_CUES.equals(format.sampleMimeType) ? format.codecs : format.sampleMimeType;
        return MimeTypes.APPLICATION_PGS.equals(kind) || MimeTypes.APPLICATION_VOBSUB.equals(kind)
            || MimeTypes.APPLICATION_DVBSUBS.equals(kind);
    }

    /** 0 for what is not said. */
    private static double number(Map<?, ?> said, String name) {
        Object value = said.get(name);
        return value instanceof Number ? ((Number) value).doubleValue() : 0;
    }

    private static long milliseconds(Map<?, ?> said, String name) {
        return Math.max(0, Math.round(number(said, name) * 1000));
    }
}
