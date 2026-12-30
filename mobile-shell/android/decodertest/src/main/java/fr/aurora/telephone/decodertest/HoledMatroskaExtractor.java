package fr.aurora.telephone.decodertest;

import androidx.media3.common.C;
import androidx.media3.common.ParserException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.ExtractorInput;
import androidx.media3.extractor.ExtractorOutput;
import androidx.media3.extractor.ForwardingExtractor;
import androidx.media3.extractor.ForwardingExtractorOutput;
import androidx.media3.extractor.ForwardingTrackOutput;
import androidx.media3.extractor.PositionHolder;
import androidx.media3.extractor.SeekMap;
import androidx.media3.extractor.TrackOutput;
import androidx.media3.extractor.mkv.MatroskaExtractor;

import java.io.IOException;

/**
 * A Matroska film with a hole goes on after it, as in the page and on the PC. Some of the provider's files miss a
 * piece, read as zeros (974216.mkv, from 8 MiB on): Media3 stops for good on the first byte it cannot read
 * (ERROR_CODE_IO_UNSPECIFIED). Here, what cannot be read is skipped up to the next cluster, on the same connection:
 * the account has one place.
 */
@UnstableApi
final class HoledMatroskaExtractor extends ForwardingExtractor {

    /** What opens the next seconds of the film; they read without what comes before. */
    private static final byte[] CLUSTER = {0x1F, 0x43, (byte) 0xB6, 0x75};

    /** Read a piece at a time: the player may leave in the middle of a hole. */
    private final byte[] piece = new byte[16 * 1024];
    /** Before both, there is no film yet to go on with. */
    private boolean tracksKnown;
    private boolean mapKnown;
    private boolean inHole;
    private boolean picturesMissing;

    HoledMatroskaExtractor(@MatroskaExtractor.Flags int flags) {
        super(new ShortLengthMatroskaExtractor(flags));
    }

    @Override
    public void init(ExtractorOutput output) {
        super.init(new ForwardingExtractorOutput(output) {
            @Override
            public TrackOutput track(int id, int type) {
                TrackOutput track = super.track(id, type);
                return type == C.TRACK_TYPE_VIDEO ? new Pictures(track) : track;
            }

            @Override
            public void endTracks() {
                tracksKnown = true;
                super.endTracks();
            }

            @Override
            public void seekMap(SeekMap seekMap) {
                mapKnown = true;
                super.seekMap(seekMap);
            }
        });
    }

    @Override
    public void seek(long position, long timeUs) {
        inHole = false;
        super.seek(position, timeUs);
    }

    @Override
    public int read(ExtractorInput input, PositionHolder seekPosition) throws IOException {
        if (inHole) return leaveHole(input);
        try {
            return super.read(input, seekPosition);
        } catch (IllegalStateException | ParserException unreadable) {
            if (!tracksKnown || !mapKnown) throw unreadable;
            inHole = true;
            picturesMissing = true;
            return RESULT_CONTINUE;
        }
    }

    private int leaveHole(ExtractorInput input) throws IOException {
        input.resetPeekPosition();
        int length = 0;
        while (length < piece.length) {
            int more = input.peek(piece, length, piece.length - length);
            if (more == C.RESULT_END_OF_INPUT) break;
            length += more;
        }
        int cluster = clusterIn(length);
        if (cluster >= 0) {
            input.skipFully(cluster);
            seek(input.getPosition(), /* timeUs= */ 0);
            return RESULT_CONTINUE;
        }
        if (length < piece.length) return RESULT_END_OF_INPUT;
        // Its mark may lie across two pieces.
        input.skipFully(length - CLUSTER.length + 1);
        return RESULT_CONTINUE;
    }

    private int clusterIn(int length) {
        for (int at = 0; at + CLUSTER.length <= length; at++) {
            int same = 0;
            while (same < CLUSTER.length && piece[at + same] == CLUSTER[same]) same++;
            if (same == CLUSTER.length) return at;
        }
        return -1;
    }

    /** A picture that only says what changed since a lost one is a smear: the last good one stays until a whole one. */
    private final class Pictures extends ForwardingTrackOutput {

        Pictures(TrackOutput track) {
            super(track);
        }

        @Override
        public void sampleMetadata(long timeUs, int flags, int size, int offset, CryptoData cryptoData) {
            if ((flags & C.BUFFER_FLAG_KEY_FRAME) != 0) picturesMissing = false;
            if (!picturesMissing) super.sampleMetadata(timeUs, flags, size, offset, cryptoData);
        }
    }
}
