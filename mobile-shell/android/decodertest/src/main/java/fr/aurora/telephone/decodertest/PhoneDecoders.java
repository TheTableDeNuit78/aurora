package fr.aurora.telephone.decodertest;

import android.content.Context;
import android.media.MediaCodecInfo;
import android.media.MediaCodecInfo.CodecCapabilities;
import android.media.MediaCodecInfo.CodecProfileLevel;
import android.media.MediaCodecList;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.decoder.ffmpeg.FfmpegLibrary;

/** Who decodes what on this phone: its video chip, its processor, or the decoder the app brings. */
@UnstableApi
final class PhoneDecoders {

    enum Who {
        CHIP(R.string.decodertest_by_chip),
        PROCESSOR(R.string.decodertest_by_processor),
        PHONE(R.string.decodertest_by_phone),
        OURS(R.string.decodertest_by_ours),
        NOBODY(R.string.decodertest_by_nobody);

        final int label;

        Who(int label) {
            this.label = label;
        }
    }

    /** One line of the list: a kind of picture (its size, its profile when it matters) or of sound. */
    private static final class Kind {
        final int label;
        final String mime;
        final int width;
        final int height;
        final int profile;

        Kind(int label, String mime, int width, int height, int profile) {
            this.label = label;
            this.mime = mime;
            this.width = width;
            this.height = height;
            this.profile = profile;
        }

        Kind(int label, String mime) {
            this(label, mime, 0, 0, 0);
        }
    }

    private static final Kind H264_10 =
        new Kind(R.string.decodertest_h264_10, MimeTypes.VIDEO_H264, 1920, 1080, CodecProfileLevel.AVCProfileHigh10);

    private static final Kind[] PICTURES = {
        new Kind(R.string.decodertest_h264_hd, MimeTypes.VIDEO_H264, 1920, 1080, 0),
        new Kind(R.string.decodertest_h264_4k, MimeTypes.VIDEO_H264, 3840, 2160, 0),
        H264_10,
        new Kind(R.string.decodertest_hevc_4k, MimeTypes.VIDEO_H265, 3840, 2160, 0),
        new Kind(R.string.decodertest_hevc_10, MimeTypes.VIDEO_H265, 3840, 2160, CodecProfileLevel.HEVCProfileMain10),
        new Kind(R.string.decodertest_av1_hd, MimeTypes.VIDEO_AV1, 1920, 1080, 0),
        new Kind(R.string.decodertest_av1_4k, MimeTypes.VIDEO_AV1, 3840, 2160, 0),
        new Kind(R.string.decodertest_vp9_4k, MimeTypes.VIDEO_VP9, 3840, 2160, 0),
        new Kind(R.string.decodertest_mpeg2, MimeTypes.VIDEO_MPEG2, 1920, 1080, 0),
        new Kind(R.string.decodertest_mpeg4, MimeTypes.VIDEO_MP4V, 720, 576, 0),
        new Kind(R.string.decodertest_dolby_vision, MimeTypes.VIDEO_DOLBY_VISION, 1920, 1080, 0),
    };

    private static final Kind[] SOUNDS = {
        new Kind(R.string.decodertest_aac, MimeTypes.AUDIO_AAC),
        new Kind(R.string.decodertest_mp3, MimeTypes.AUDIO_MPEG),
        new Kind(R.string.decodertest_mp2, MimeTypes.AUDIO_MPEG_L2),
        new Kind(R.string.decodertest_ac3, MimeTypes.AUDIO_AC3),
        new Kind(R.string.decodertest_eac3, MimeTypes.AUDIO_E_AC3),
        new Kind(R.string.decodertest_atmos, MimeTypes.AUDIO_E_AC3_JOC),
        new Kind(R.string.decodertest_dts, MimeTypes.AUDIO_DTS),
        new Kind(R.string.decodertest_dts_hd, MimeTypes.AUDIO_DTS_HD),
        new Kind(R.string.decodertest_truehd, MimeTypes.AUDIO_TRUEHD),
        new Kind(R.string.decodertest_opus, MimeTypes.AUDIO_OPUS),
        new Kind(R.string.decodertest_vorbis, MimeTypes.AUDIO_VORBIS),
        new Kind(R.string.decodertest_flac, MimeTypes.AUDIO_FLAC),
    };

    private PhoneDecoders() {
    }

    /** The whole list, a line each: « DTS : notre décodeur ». */
    static String list(Context context) {
        MediaCodecInfo[] codecs = new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos();
        StringBuilder out = new StringBuilder(context.getString(R.string.decodertest_pictures));
        for (Kind kind : PICTURES) line(context, out, kind, picture(codecs, kind));
        out.append("\n\n").append(context.getString(R.string.decodertest_sounds));
        for (Kind kind : SOUNDS) line(context, out, kind, sound(codecs, kind));
        return out.toString();
    }

    /** The decoder Media3 took, by its name; `sound` only chooses the words. */
    static Who named(String decoder, boolean sound) {
        if (decoder.startsWith("ffmpeg")) return Who.OURS;
        if (sound) return Who.PHONE;
        for (MediaCodecInfo codec : new MediaCodecList(MediaCodecList.ALL_CODECS).getCodecInfos()) {
            if (codec.getName().equals(decoder)) return codec.isHardwareAccelerated() ? Who.CHIP : Who.PROCESSOR;
        }
        return Who.PROCESSOR;
    }

    /**
     * H.264 on 10 bits, and no decoder of this phone announces it. Media3 only sees a picture « beyond » the chip, and
     * gives it to it all the same: it stops at once (Fight Club, 3.49), though the list said it is not read.
     */
    static boolean refuses(Format picture) {
        return onTenBits(picture)
            && picture(new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos(), H264_10) == Who.NOBODY;
    }

    /** What a film has of this kind, when nothing here decodes any of it; null: one of them is read, or it has none. */
    static Format unread(Tracks tracks, @C.TrackType int type) {
        Format unread = null;
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != type) continue;
            Format format = group.getTrackFormat(0);
            if (group.isSupported(/* allowExceedsCapabilities= */ true) && !refuses(format)) return null;
            if (unread == null) unread = format;
        }
        return unread;
    }

    private static boolean onTenBits(Format picture) {
        return MimeTypes.VIDEO_H264.equals(picture.sampleMimeType) && picture.colorInfo != null && picture.colorInfo.lumaBitdepth > 8;
    }

    /** As the list says it, when it is not read: « H.264 sur 10 bits », since the phone does read H.264. */
    static String unread(Context context, Format format) {
        return onTenBits(format) ? context.getString(H264_10.label) : name(context, format.sampleMimeType);
    }

    /** What a format is called on a film's page: « DTS », not « audio/vnd.dts ». */
    static String name(Context context, String mime) {
        if (mime == null) return context.getString(R.string.decodertest_unknown);
        switch (mime) {
            case MimeTypes.VIDEO_H264:
                return "H.264";
            case MimeTypes.VIDEO_H265:
                return "HEVC";
            case MimeTypes.VIDEO_AV1:
                return "AV1";
            case MimeTypes.VIDEO_VP9:
                return "VP9";
            case MimeTypes.VIDEO_MPEG2:
                return "MPEG-2";
            case MimeTypes.VIDEO_MP4V:
                return "MPEG-4";
            case MimeTypes.VIDEO_DOLBY_VISION:
                return "Dolby Vision";
            default:
                for (Kind kind : SOUNDS) if (kind.mime.equals(mime)) return context.getString(kind.label);
                return mime;
        }
    }

    private static void line(Context context, StringBuilder out, Kind kind, Who who) {
        out.append('\n').append(context.getString(R.string.decodertest_line, context.getString(kind.label), context.getString(who.label)));
    }

    private static Who picture(MediaCodecInfo[] codecs, Kind kind) {
        Who found = Who.NOBODY;
        for (MediaCodecInfo codec : codecs) {
            CodecCapabilities able = decodes(codec, kind.mime);
            if (able == null || !able.getVideoCapabilities().isSizeSupported(kind.width, kind.height)) continue;
            if (kind.profile != 0 && !hasProfile(able, kind.profile)) continue;
            if (codec.isHardwareAccelerated()) return Who.CHIP;
            found = Who.PROCESSOR;
        }
        return found;
    }

    private static Who sound(MediaCodecInfo[] codecs, Kind kind) {
        for (MediaCodecInfo codec : codecs) if (decodes(codec, kind.mime) != null) return Who.PHONE;
        return FfmpegLibrary.supportsFormat(kind.mime) ? Who.OURS : Who.NOBODY;
    }

    private static CodecCapabilities decodes(MediaCodecInfo codec, String mime) {
        if (codec.isEncoder()) return null;
        for (String type : codec.getSupportedTypes()) {
            if (type.equalsIgnoreCase(mime)) return codec.getCapabilitiesForType(type);
        }
        return null;
    }

    private static boolean hasProfile(CodecCapabilities able, int profile) {
        for (CodecProfileLevel level : able.profileLevels) if (level.profile == profile) return true;
        return false;
    }
}
