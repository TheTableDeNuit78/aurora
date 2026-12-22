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

import org.json.JSONException;
import org.json.JSONObject;

/** What one film or channel gave: who decodes it, its first picture, what was lost, why it stopped. */
@UnstableApi
final class Trial implements AnalyticsListener {

    private final Context context;
    private final long askedAt = SystemClock.elapsedRealtime();
    private Format picture;
    private String pictureDecoder;
    private Format sound;
    private String soundDecoder;
    /** A track nobody here decodes: Media3 plays the rest without a word, a film with no sound. */
    private Format unreadPicture;
    private Format unreadSound;
    private long firstPictureMs = -1;
    private PlaybackException error;

    Trial(Context context) {
        this.context = context;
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
    public void onPlayerErrorChanged(EventTime eventTime, PlaybackException playerError) {
        error = playerError;
    }

    private static Format unread(Tracks tracks, @C.TrackType int type) {
        if (!tracks.containsType(type) || tracks.isTypeSupported(type, /* allowExceedsCapabilities= */ true)) return null;
        for (Tracks.Group group : tracks.getGroups()) if (group.getType() == type) return group.getTrackFormat(0);
        return null;
    }

    /** One sentence: it plays, it waits, or why it does not. */
    String state(ExoPlayer player) {
        if (error != null) return why();
        if (unreadPicture != null) return context.getString(R.string.decodertest_unread_picture, name(unreadPicture));
        if (unreadSound != null) return context.getString(R.string.decodertest_unread_sound, name(unreadSound));
        switch (player.getPlaybackState()) {
            case Player.STATE_READY:
                return context.getString(player.isPlaying() ? R.string.decodertest_playing : R.string.decodertest_paused);
            case Player.STATE_ENDED:
                return context.getString(R.string.decodertest_ended);
            default:
                return context.getString(R.string.decodertest_loading);
        }
    }

    /** Who decodes, the first picture and the lost ones; a line each, only what is known. */
    String details(ExoPlayer player) {
        StringBuilder out = new StringBuilder();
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
            DecoderCounters pictures = player.getVideoDecoderCounters();
            out.append(context.getString(R.string.decodertest_first_picture, firstPictureMs, shown(pictures), lost(pictures)));
        }
        return out.toString().trim();
    }

    /** The same for the test of the simulated phone (tests/android-decodertest.mjs): never an address. */
    String log(ExoPlayer player) {
        JSONObject out = new JSONObject();
        try {
            out.put("playing", player.isPlaying());
            out.put("position", player.getCurrentPosition());
            out.put("error", error == null ? null : error.getErrorCodeName());
            out.put("picture", picture == null ? null : picture.sampleMimeType);
            out.put("pictureBy", pictureDecoder == null ? null : PhoneDecoders.named(pictureDecoder, false).name());
            out.put("sound", sound == null ? null : sound.sampleMimeType);
            out.put("soundBy", soundDecoder == null ? null : PhoneDecoders.named(soundDecoder, true).name());
            out.put("unreadPicture", unreadPicture == null ? null : unreadPicture.sampleMimeType);
            out.put("unreadSound", unreadSound == null ? null : unreadSound.sampleMimeType);
            out.put("firstPictureMs", firstPictureMs);
            out.put("shown", shown(player.getVideoDecoderCounters()));
            out.put("lost", lost(player.getVideoDecoderCounters()));
            out.put("heard", shown(player.getAudioDecoderCounters()));
        } catch (JSONException e) {
            return "{}"; // a number that is none: nothing here is
        }
        return out.toString();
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

    private static int shown(DecoderCounters counters) {
        if (counters == null) return 0;
        counters.ensureUpdated();
        return counters.renderedOutputBufferCount;
    }

    private static int lost(DecoderCounters counters) {
        return counters == null ? 0 : counters.droppedBufferCount;
    }
}
