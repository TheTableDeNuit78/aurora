package fr.aurora.telephone.decodertest;

import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.ParsableByteArray;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.ExtractorOutput;
import androidx.media3.extractor.ts.ElementaryStreamReader;
import androidx.media3.extractor.ts.H264Reader;
import androidx.media3.extractor.ts.SeiReader;
import androidx.media3.extractor.ts.TsPayloadReader;

import java.util.Arrays;
import java.util.Collections;

/**
 * The H.264 pictures of a .ts channel, each given whole to the decoder. The format wants a mark before
 * every picture (an access unit delimiter), and Media3 cuts there. Most channels have it; a channel that
 * has none gets ours, before each packet: a channel sends one picture in each. Media3's own way without
 * marks (FLAG_DETECT_ACCESS_UNITS) also cuts after every unit that is no picture, and the simulated
 * phone stops after a dozen of those, the sound going on. The first packet tells which channel it is.
 */
@UnstableApi
final class ChannelPictures implements ElementaryStreamReader {

    private static final int UNIT_TYPE = 0x1F;
    private static final int MARK = 9;
    /** « Any kind of picture follows ». */
    private static final byte[] OUR_MARK = {0, 0, 0, 1, MARK, (byte) 0xF0};

    /** It starts on any whole picture, not only on those a film would be cut at: a channel starts anywhere. */
    private final H264Reader pictures = new H264Reader(new SeiReader(Collections.emptyList(), MimeTypes.VIDEO_MP2T),
        /* allowNonIdrKeyframes= */ true, /* detectAccessUnits= */ false, MimeTypes.VIDEO_MP2T);
    /** The first packet told whether the channel marks its pictures. */
    private boolean told;
    private boolean marked;

    /** The first packet, kept until then. */
    private boolean started;
    private long firstTimeUs;
    private int firstFlags;
    private byte[] first = new byte[64 * 1024];
    private int length;

    @Override
    public void createTracks(ExtractorOutput output, TsPayloadReader.TrackIdGenerator ids) {
        pictures.createTracks(output, ids);
    }

    @Override
    public void seek() {
        started = false;
        length = 0;
        pictures.seek();
    }

    @Override
    public void packetStarted(long pesTimeUs, @TsPayloadReader.Flags int flags) {
        if (!told && started) tell(false); // a whole packet went by without a mark
        if (told) {
            startPacket(pesTimeUs, flags);
            return;
        }
        started = true;
        firstTimeUs = pesTimeUs;
        firstFlags = flags;
    }

    @Override
    public void consume(ParsableByteArray data) {
        if (told) {
            pictures.consume(data);
            return;
        }
        int size = data.bytesLeft();
        if (length + size > first.length) first = Arrays.copyOf(first, Math.max(2 * first.length, length + size));
        data.readBytes(first, length, size);
        // From a little before: a mark may lie across two pieces.
        int from = Math.max(0, length - 3);
        length += size;
        if (hasMark(from)) tell(true);
    }

    @Override
    public void packetFinished() {
        if (told) pictures.packetFinished();
    }

    @Override
    public void endOfInputReached() {
        if (!told && started) tell(false);
        if (told) pictures.endOfInputReached();
    }

    private boolean hasMark(int from) {
        for (int i = from; i + 3 < length; i++) {
            if (first[i] == 0 && first[i + 1] == 0 && first[i + 2] == 1 && (first[i + 3] & UNIT_TYPE) == MARK) return true;
        }
        return false;
    }

    private void tell(boolean isMarked) {
        told = true;
        marked = isMarked;
        startPacket(firstTimeUs, firstFlags);
        pictures.consume(new ParsableByteArray(first, length));
        first = null;
    }

    private void startPacket(long pesTimeUs, @TsPayloadReader.Flags int flags) {
        pictures.packetStarted(pesTimeUs, flags);
        if (!marked) pictures.consume(new ParsableByteArray(OUR_MARK));
    }
}
