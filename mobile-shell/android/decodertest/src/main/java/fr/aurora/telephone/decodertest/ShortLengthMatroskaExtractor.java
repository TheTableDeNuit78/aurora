package fr.aurora.telephone.decodertest;

import androidx.media3.common.ParserException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.mkv.MatroskaExtractor;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;

/**
 * Matroska whose H.264 units are prefixed with 3-byte lengths. ISO 14496-15 allows 1, 2 or 4, and
 * Media3 throws on 3 (AvcConfig.parse) before any decoder is asked, though what reads the units
 * takes every size. Some of the provider's episodes are made so (Dragon Ball Z, 1 and 8; on the PC,
 * 3R-DBZ-NAL-3-OCTETS). The header is parsed as if it said 4, then the track gets its 3 back.
 */
@UnstableApi
final class ShortLengthMatroskaExtractor extends MatroskaExtractor {

    private static final int TRACK_ENTRY = 0xAE;
    private static final String H264 = "V_MPEG4/ISO/AVC";
    /** In the header (AVCDecoderConfigurationRecord), the byte whose two last bits are the size less one. */
    private static final int LENGTH_SIZE = 4;

    ShortLengthMatroskaExtractor() {
        super(new DefaultSubtitleParserFactory());
    }

    @Override
    protected void endMasterElement(int id) throws ParserException {
        Track track = id == TRACK_ENTRY ? getCurrentTrack(id) : null;
        byte[] header = track != null && H264.equals(track.codecId) ? track.codecPrivate : null;
        boolean threeBytes = header != null && header.length > LENGTH_SIZE && (header[LENGTH_SIZE] & 3) == 2;
        if (threeBytes) header[LENGTH_SIZE] |= 3;
        super.endMasterElement(id);
        if (threeBytes) track.nalUnitLengthFieldLength = 3;
    }
}
