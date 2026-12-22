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
 * every picture (an access unit delimiter); most channels have it, some do not, and Media3 must be told
 * which. Told wrong, it cuts each marked picture in two, the first half with no picture in it (the
 * simulated phone stopped after 13 of them, the sound going on), or never shows an unmarked one. So
 * the first picture is looked at before any goes on.
 */
@UnstableApi
final class ChannelPictures implements ElementaryStreamReader {

    private static final int UNIT_TYPE = 0x1F;
    private static final int MARK = 9;

    private final H264Reader marked = reader(/* detectAccessUnits= */ false);
    private final H264Reader unmarked = reader(/* detectAccessUnits= */ true);
    /** Null until the first picture told which. */
    private H264Reader chosen;

    /** The first packet, kept until then: a channel sends one picture in each. */
    private boolean started;
    private long firstTimeUs;
    private int firstFlags;
    private byte[] first = new byte[64 * 1024];
    private int length;

    /** Both start on any whole picture, not only on those a film would be cut at: a channel starts anywhere. */
    private static H264Reader reader(boolean detectAccessUnits) {
        return new H264Reader(new SeiReader(Collections.emptyList(), MimeTypes.VIDEO_MP2T),
            /* allowNonIdrKeyframes= */ true, detectAccessUnits, MimeTypes.VIDEO_MP2T);
    }

    @Override
    public void createTracks(ExtractorOutput output, TsPayloadReader.TrackIdGenerator ids) {
        marked.createTracks(output, ids);
        // The same number is the same track: only one of the two ever writes in it.
        unmarked.createTracks(output, new TsPayloadReader.TrackIdGenerator(ids.getTrackId(), 1));
    }

    @Override
    public void seek() {
        started = false;
        length = 0;
        if (chosen != null) chosen.seek();
    }

    @Override
    public void packetStarted(long pesTimeUs, @TsPayloadReader.Flags int flags) {
        if (chosen == null && started) choose(unmarked); // a whole packet went by without a mark
        if (chosen != null) {
            chosen.packetStarted(pesTimeUs, flags);
            return;
        }
        started = true;
        firstTimeUs = pesTimeUs;
        firstFlags = flags;
    }

    @Override
    public void consume(ParsableByteArray data) {
        if (chosen != null) {
            chosen.consume(data);
            return;
        }
        int size = data.bytesLeft();
        if (length + size > first.length) first = Arrays.copyOf(first, Math.max(2 * first.length, length + size));
        data.readBytes(first, length, size);
        // From a little before: a mark may lie across two pieces.
        int from = Math.max(0, length - 3);
        length += size;
        if (hasMark(from)) choose(marked);
    }

    @Override
    public void packetFinished() {
        if (chosen != null) chosen.packetFinished();
    }

    @Override
    public void endOfInputReached() {
        if (chosen == null && started) choose(unmarked);
        if (chosen != null) chosen.endOfInputReached();
    }

    private boolean hasMark(int from) {
        for (int i = from; i + 3 < length; i++) {
            if (first[i] == 0 && first[i + 1] == 0 && first[i + 2] == 1 && (first[i + 3] & UNIT_TYPE) == MARK) return true;
        }
        return false;
    }

    private void choose(H264Reader reader) {
        chosen = reader;
        reader.packetStarted(firstTimeUs, firstFlags);
        reader.consume(new ParsableByteArray(first, length));
        first = null;
    }
}
