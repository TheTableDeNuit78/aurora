package fr.aurora.telephone.decodertest;

import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * One film's decoders, in Android's own order: its video chip first. A chip may fail on a film it said it reads, at its
 * start (Dolby Vision) or in the middle (HEVC on some Exynos); Media3 only looks for another decoder when one does not
 * open. From then on, the phone's processor comes first for the picture; the sound stays where it is.
 */
@UnstableApi
final class ChipFirst implements MediaCodecSelector {

    /** Written by the app, read by Media3 on its own thread. */
    private volatile boolean left;

    /** False: this film left it already. */
    boolean leaveChip() {
        if (left) return false;
        left = true;
        return true;
    }

    @Override
    public List<MediaCodecInfo> getDecoderInfos(String mimeType, boolean secure, boolean tunneling)
        throws MediaCodecUtil.DecoderQueryException {
        List<MediaCodecInfo> found = DEFAULT.getDecoderInfos(mimeType, secure, tunneling);
        if (!left || !MimeTypes.isVideo(mimeType)) return found;
        // Only a chip reads it. Under what it adds, most are ordinary films: Media3 then asks for the decoders of those.
        if (mimeType.equals(MimeTypes.VIDEO_DOLBY_VISION)) return List.of();
        List<MediaCodecInfo> sorted = new ArrayList<>(found);
        sorted.sort(Comparator.comparing(one -> !one.softwareOnly));
        return sorted;
    }
}
