package fr.aurora.telephone.decodertest;

import android.content.Context;
import android.os.SystemClock;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.DecoderCounters;
import androidx.media3.exoplayer.DecoderReuseEvaluation;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.audio.AudioSink;

import fr.aurora.telephone.backend.Skips;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * What one film or channel gave: who decodes it, its first picture, each skip, why it stopped. The screen left then
 * found again, it is the same trial: another player, which it follows.
 */
@UnstableApi
final class Trial implements AnalyticsListener {

    /** How far cause() goes up: who fell, and who asked it. */
    private static final int CALLS = 4;
    /** Android cuts a line of its journal at 4000 bytes: the last skips. */
    private static final int LOGGED = 20;

    /** Its name among the trials of before. */
    final long startedAt = System.currentTimeMillis();
    private final Context context;
    private final long askedAt = SystemClock.elapsedRealtime();
    private final Skips skips = new Skips();
    private final SkipLines skipLines;
    private final Counted pictures = new Counted();
    private final Counted sounds = new Counted();
    /** Read by the thread of the pictures too. */
    private volatile ExoPlayer player;
    private long leftAt = -1;
    private Format picture;
    private String pictureDecoder;
    private Format sound;
    private String soundDecoder;
    /** A track nobody here decodes: Media3 plays the rest without a word, a film with no sound. */
    private Format unreadPicture;
    private Format unreadSound;
    private long firstPictureMs = -1;
    /** What makes pictures late: a sound whose times leap (the film's clock follows it), or missing. */
    private int soundLeaps;
    private long longestLeapMs;
    private int soundGaps;
    private PlaybackException error;

    /** What each player of the trial counted: Media3 gives its counters, then takes them back when it stops. */
    private static final class Counted {
        private final DecoderCounters before = new DecoderCounters();
        private volatile DecoderCounters now;

        void take(DecoderCounters counters) {
            giveBack();
            now = counters;
        }

        void giveBack() {
            if (now == null) return;
            now.ensureUpdated();
            before.merge(now);
            now = null;
        }

        DecoderCounters all() {
            DecoderCounters all = new DecoderCounters();
            all.merge(before);
            if (now == null) return all;
            now.ensureUpdated();
            all.merge(now);
            return all;
        }
    }

    Trial(Context context) {
        this.context = context;
        skipLines = new SkipLines(context, skips);
    }

    /** The film starts, or goes on after a return. */
    void follow(ExoPlayer next) {
        if (leftAt >= 0) skips.back(SystemClock.elapsedRealtime() - leftAt, now());
        error = null;
        player = next;
        next.addAnalyticsListener(this);
        next.setVideoFrameMetadataListener((film, shownAt, format, media) -> {
            DecoderCounters counters = pictures.now;
            // The player before may still show one.
            if (next == player && counters != null) skips.picture(film / 1000, shownAt / 1_000_000, counters.droppedBufferCount);
        });
    }

    /** Before its player goes: that one says an error while it closes (3.46). */
    void leave() {
        ExoPlayer leaving = player;
        player = null;
        leaving.removeAnalyticsListener(this);
        DecoderCounters counters = pictures.now;
        skips.leaving(leaving.getCurrentPosition(), now(), counters == null ? 0 : counters.droppedBufferCount);
        pictures.giveBack();
        sounds.giveBack();
        leftAt = SystemClock.elapsedRealtime();
    }

    /** « − 30 s », « + 30 s »: to be said before the player moves. */
    void moved(long from, long to) {
        skips.moved(from, to, now());
    }

    /** Another sound, « Lire » after the end: the film waits because it was asked. */
    void touched() {
        skips.touched(now());
    }

    /** The clock Media3 gives its pictures by. */
    private static long now() {
        return System.nanoTime() / 1_000_000;
    }

    @Override
    public void onVideoEnabled(EventTime eventTime, DecoderCounters counters) {
        pictures.take(counters);
    }

    @Override
    public void onVideoDisabled(EventTime eventTime, DecoderCounters counters) {
        pictures.giveBack();
    }

    @Override
    public void onAudioEnabled(EventTime eventTime, DecoderCounters counters) {
        sounds.take(counters);
    }

    @Override
    public void onAudioDisabled(EventTime eventTime, DecoderCounters counters) {
        sounds.giveBack();
    }

    @Override
    public void onIsPlayingChanged(EventTime eventTime, boolean isPlaying) {
        skips.playing(isPlaying, now());
    }

    @Override
    public void onPlaybackStateChanged(EventTime eventTime, @Player.State int state) {
        if (state == Player.STATE_BUFFERING) skips.waiting(eventTime.currentPlaybackPositionMs, eventTime.totalBufferedDurationMs, now());
        else if (state != Player.STATE_IDLE) skips.ready(now());
    }

    @Override
    public void onTracksChanged(EventTime eventTime, Tracks tracks) {
        unreadPicture = unread(tracks, C.TRACK_TYPE_VIDEO);
        unreadSound = unread(tracks, C.TRACK_TYPE_AUDIO);
    }

    @Override
    public void onVideoInputFormatChanged(EventTime eventTime, Format format, DecoderReuseEvaluation reuse) {
        picture = format;
    }

    @Override
    public void onVideoDecoderInitialized(EventTime eventTime, String decoderName, long initializedTimestampMs, long initializationDurationMs) {
        pictureDecoder = decoderName;
    }

    @Override
    public void onAudioInputFormatChanged(EventTime eventTime, Format format, DecoderReuseEvaluation reuse) {
        sound = format;
    }

    @Override
    public void onAudioDecoderInitialized(EventTime eventTime, String decoderName, long initializedTimestampMs, long initializationDurationMs) {
        soundDecoder = decoderName;
    }

    @Override
    public void onRenderedFirstFrame(EventTime eventTime, Object output, long renderTimeMs) {
        if (firstPictureMs < 0) firstPictureMs = SystemClock.elapsedRealtime() - askedAt;
    }

    @Override
    public void onAudioSinkError(EventTime eventTime, Exception audioSinkError) {
        if (!(audioSinkError instanceof AudioSink.UnexpectedDiscontinuityException)) return;
        AudioSink.UnexpectedDiscontinuityException leap = (AudioSink.UnexpectedDiscontinuityException) audioSinkError;
        soundLeaps++;
        long by = Math.abs(leap.actualPresentationTimeUs - leap.expectedPresentationTimeUs) / 1000;
        longestLeapMs = Math.max(longestLeapMs, by);
        skips.soundMoved(eventTime.currentPlaybackPositionMs, by, now());
    }

    @Override
    public void onAudioUnderrun(EventTime eventTime, int bufferSize, long bufferSizeMs, long elapsedSinceLastFeedMs) {
        soundGaps++;
        // What it still had to play was heard.
        skips.soundMissing(eventTime.currentPlaybackPositionMs, elapsedSinceLastFeedMs - Math.max(0, bufferSizeMs), now());
    }

    @Override
    public void onPlayerErrorChanged(EventTime eventTime, PlaybackException playerError) {
        error = playerError;
        if (playerError != null) skips.stopped(eventTime.currentPlaybackPositionMs, playerError.getErrorCodeName(), now());
    }

    private static Format unread(Tracks tracks, @C.TrackType int type) {
        Format unread = null;
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != type) continue;
            Format format = group.getTrackFormat(0);
            if (group.isSupported(/* allowExceedsCapabilities= */ true) && !PhoneDecoders.refuses(format)) return null;
            if (unread == null) unread = format;
        }
        return unread;
    }

    /** One sentence: it plays, it waits, or why it does not. */
    String state(ExoPlayer player) {
        // Before the error: the chip given a picture it does not read stops, and that is why.
        if (unreadPicture != null) return context.getString(R.string.decodertest_unread_picture, PhoneDecoders.unread(context, unreadPicture));
        if (error != null) return why();
        if (unreadSound != null) return context.getString(R.string.decodertest_unread_sound, PhoneDecoders.unread(context, unreadSound));
        switch (player.getPlaybackState()) {
            case Player.STATE_READY:
                return context.getString(player.isPlaying() ? R.string.decodertest_playing : R.string.decodertest_paused);
            case Player.STATE_ENDED:
                return context.getString(R.string.decodertest_ended);
            default:
                return context.getString(R.string.decodertest_loading);
        }
    }

    /** When, for how long, who decodes, the first picture and the lost ones; a line each, only what is known. */
    String details() {
        Date start = new Date(startedAt);
        StringBuilder out = new StringBuilder(context.getString(R.string.decodertest_start,
            new SimpleDateFormat("dd/MM", Locale.FRENCH).format(start), new SimpleDateFormat("HH:mm", Locale.FRENCH).format(start),
            SkipLines.time(skips.played(now())))).append('\n');
        if (picture != null && pictureDecoder != null) {
            String bits = picture.colorInfo != null && picture.colorInfo.lumaBitdepth > 8
                ? context.getString(R.string.decodertest_bits, picture.colorInfo.lumaBitdepth) : "";
            out.append(context.getString(R.string.decodertest_picture, name(picture), picture.width, picture.height, bits,
                who(pictureDecoder, false), pictureDecoder)).append('\n');
        }
        if (sound != null && soundDecoder != null) {
            out.append(context.getString(R.string.decodertest_sound, name(sound), sound.channelCount,
                who(soundDecoder, true), soundDecoder)).append('\n');
        }
        if (firstPictureMs >= 0) {
            DecoderCounters all = pictures.all();
            out.append(context.getString(R.string.decodertest_first_picture, firstPictureMs, all.renderedOutputBufferCount,
                all.droppedBufferCount)).append('\n');
            if (all.droppedBufferCount > 0 || soundLeaps > 0 || soundGaps > 0) {
                out.append(context.getString(R.string.decodertest_lost, all.maxConsecutiveDroppedBufferCount, skips.moves(), soundLeaps,
                    longestLeapMs, soundGaps)).append('\n');
            }
        }
        if (error != null) out.append(context.getString(R.string.decodertest_cause, cause()));
        return out.toString().trim();
    }

    /** Each skip, a line each; nothing before it played. */
    String skips() {
        return skips.played(now()) > 0 ? skipLines.all() : "";
    }

    /** All of it, once left: « Ça joue » would not be true any more. */
    String told(ExoPlayer left) {
        boolean plays = unreadPicture == null && unreadSound == null && error == null && left.getPlaybackState() != Player.STATE_ENDED;
        return whole(plays ? context.getString(R.string.decodertest_left, SkipLines.time(left.getCurrentPosition())) : state(left));
    }

    String whole(String state) {
        return (state + "\n" + details() + "\n" + skips()).trim();
    }

    /**
     * What stopped it, under its code: Media3 says ERROR_CODE_IO_UNSPECIFIED of all it did not foresee in a file. Its
     * kind, where, and its own words but for an address, which holds the account's password, and a server's name.
     */
    private String cause() {
        Throwable cause = error;
        while (cause.getCause() != null) cause = cause.getCause();
        StringBuilder out = new StringBuilder(shortened(cause.getClass().getName()));
        StackTraceElement[] calls = cause.getStackTrace();
        for (int i = 0; i < Math.min(calls.length, CALLS); i++) {
            out.append(i == 0 ? ", " : " < ").append(shortened(calls[i].getClassName())).append('.').append(calls[i].getMethodName());
        }
        if (cause.getMessage() != null) out.append(" : ").append(cause.getMessage().replaceAll("\\S*(/|\\w\\.[a-zA-Z])\\S*", "…"));
        return out.toString();
    }

    private static String shortened(String type) {
        return type.substring(type.lastIndexOf('.') + 1);
    }

    /** The same for the test of the simulated phone (tests/android-decodertest.mjs): never an address. */
    String log(ExoPlayer player, int before) {
        JSONObject out = new JSONObject();
        DecoderCounters all = pictures.all();
        try {
            out.put("playing", player.isPlaying());
            out.put("position", player.getCurrentPosition());
            out.put("error", error == null ? null : error.getErrorCodeName());
            out.put("cause", error == null ? null : cause());
            out.put("picture", picture == null ? null : picture.sampleMimeType);
            out.put("pictureBy", pictureDecoder == null ? null : PhoneDecoders.named(pictureDecoder, false).name());
            out.put("sound", sound == null ? null : sound.sampleMimeType);
            out.put("soundBy", soundDecoder == null ? null : PhoneDecoders.named(soundDecoder, true).name());
            out.put("unreadPicture", unreadPicture == null ? null : unreadPicture.sampleMimeType);
            out.put("unreadSound", unreadSound == null ? null : unreadSound.sampleMimeType);
            out.put("firstPictureMs", firstPictureMs);
            out.put("shown", all.renderedOutputBufferCount);
            out.put("lost", all.droppedBufferCount);
            out.put("lostTold", skips.lost());
            out.put("lostInARow", all.maxConsecutiveDroppedBufferCount);
            out.put("jumps", skips.moves());
            out.put("left", skips.returns());
            out.put("before", before);
            out.put("played", skips.played(now()));
            out.put("skips", logged());
            out.put("soundLeaps", soundLeaps);
            out.put("longestLeapMs", longestLeapMs);
            out.put("soundGaps", soundGaps);
            out.put("heard", sounds.all().renderedOutputBufferCount);
        } catch (JSONException e) {
            return "{}"; // a number that is none: nothing here is
        }
        return out.toString();
    }

    private JSONArray logged() throws JSONException {
        List<Skips.Line> lines = skips.lines();
        JSONArray out = new JSONArray();
        for (Skips.Line line : lines.subList(Math.max(0, lines.size() - LOGGED), lines.size())) {
            out.put(new JSONObject().put("kind", line.kind.name()).put("at", line.at).put("until", line.until).put("lasts", line.lasts)
                .put("lost", line.lost).put("times", line.times).put("after", line.after == null ? null : line.after.name()));
        }
        return out;
    }

    private String why() {
        for (Throwable cause = error.getCause(); cause != null; cause = cause.getCause()) {
            if (cause instanceof HttpDataSource.InvalidResponseCodeException) {
                return context.getString(R.string.decodertest_refused, ((HttpDataSource.InvalidResponseCodeException) cause).responseCode);
            }
        }
        int sentence;
        switch (error.errorCode) {
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED:
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT:
                sentence = R.string.decodertest_no_answer;
                break;
            case PlaybackException.ERROR_CODE_DECODER_INIT_FAILED:
            case PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED:
            case PlaybackException.ERROR_CODE_DECODING_FAILED:
            case PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES:
            case PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED:
                sentence = R.string.decodertest_decoder_failed;
                break;
            case PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED:
            case PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED:
                sentence = R.string.decodertest_malformed;
                break;
            default:
                sentence = R.string.decodertest_stopped;
        }
        return context.getString(sentence, error.getErrorCodeName());
    }

    private String name(Format format) {
        return PhoneDecoders.name(context, format.sampleMimeType);
    }

    private String who(String decoder, boolean isSound) {
        return context.getString(PhoneDecoders.named(decoder, isSound).label);
    }
}
