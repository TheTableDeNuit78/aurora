package fr.aurora.telephone.decodertest;

import androidx.media3.common.C;
import androidx.media3.common.ParserException;
import androidx.media3.common.util.ParsableByteArray;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.ExtractorOutput;
import androidx.media3.extractor.MpegAudioUtil;
import androidx.media3.extractor.SeekMap;
import androidx.media3.extractor.TrackOutput;
import androidx.media3.extractor.ts.AdtsReader;
import androidx.media3.extractor.ts.ElementaryStreamReader;
import androidx.media3.extractor.ts.TsPayloadReader;

import java.util.function.IntUnaryOperator;
import java.util.function.Supplier;

/**
 * The sound of a .ts channel, AAC or MPEG. Media3's reader tells the decoder once how many voices it has: a channel that
 * goes from mono to stereo, for an advert, then plays silence, its picture going on (androidx/media#3547). Here the first
 * header of each packet is looked at: when it tells of another sound, a new reader takes over on the same track and
 * tells the decoder, and the channel is not opened again. Dolby's reader does it by itself (Ac3Reader).
 */
@UnstableApi
final class ChannelSound implements ElementaryStreamReader {

    private static final int HEADER_SIZE = 4;
    /** No header there: a packet may start in the middle of a piece of sound. */
    private static final int NONE = -1;

    private final Supplier<ElementaryStreamReader> readers;
    /** What a header tells of its sound. */
    private final IntUnaryOperator kinds;
    private ElementaryStreamReader reader;
    private int kind = NONE;

    private ExtractorOutput sameTrack;
    private int trackId;
    private String formatId;

    /** The packet that starts. */
    private boolean starts;
    private long timeUs;
    private int flags;

    private ChannelSound(Supplier<ElementaryStreamReader> readers, IntUnaryOperator kinds) {
        this.readers = readers;
        this.kinds = kinds;
    }

    static ChannelSound aac(Supplier<ElementaryStreamReader> readers) {
        return new ChannelSound(readers, ChannelSound::aacKind);
    }

    static ChannelSound mpeg(Supplier<ElementaryStreamReader> readers) {
        return new ChannelSound(readers, ChannelSound::mpegKind);
    }

    @Override
    public void createTracks(ExtractorOutput output, TsPayloadReader.TrackIdGenerator ids) {
        ids.generateNewId();
        trackId = ids.getTrackId();
        formatId = ids.getFormatId();
        sameTrack = new OneTrack(output.track(trackId, C.TRACK_TYPE_AUDIO));
        startReader();
    }

    @Override
    public void seek() {
        reader.seek();
    }

    @Override
    public void packetStarted(long pesTimeUs, @TsPayloadReader.Flags int flags) {
        starts = true;
        timeUs = pesTimeUs;
        this.flags = flags;
        reader.packetStarted(pesTimeUs, flags);
    }

    @Override
    public void consume(ParsableByteArray data) throws ParserException {
        if (starts && data.bytesLeft() >= HEADER_SIZE) {
            int header = data.readInt();
            data.setPosition(data.getPosition() - HEADER_SIZE);
            follow(kinds.applyAsInt(header));
        }
        starts = false;
        reader.consume(data);
    }

    @Override
    public void packetFinished() {
        reader.packetFinished();
    }

    @Override
    public void endOfInputReached() {
        reader.endOfInputReached();
    }

    private void follow(int told) {
        if (told == NONE || told == kind) return;
        kind = told;
        startReader();
        reader.packetStarted(timeUs, flags);
    }

    private void startReader() {
        reader = readers.get();
        // The same names as the first reader's: « programme/track », or the track alone.
        int slash = formatId.indexOf('/');
        reader.createTracks(sameTrack, slash < 0
            ? new TsPayloadReader.TrackIdGenerator(trackId, 0)
            : new TsPayloadReader.TrackIdGenerator(Integer.parseInt(formatId.substring(0, slash)), trackId, 0));
    }

    /** Its profile, its rate and its channels. */
    private static int aacKind(int header) {
        return AdtsReader.isAdtsSyncWord(header >>> 16) ? header & 0xFDC0 : NONE;
    }

    /** Its layer, its rate, and one channel or two: joint or not, stereo changes from a piece to the next, and is still two. */
    private static int mpegKind(int header) {
        if (MpegAudioUtil.getFrameSize(header) == C.LENGTH_UNSET) return NONE;
        boolean mono = (header & 0xC0) == 0xC0;
        return header & 0x1E0C00 | (mono ? 1 : 2);
    }

    /** The track of the first reader, for each one after it. */
    private static final class OneTrack implements ExtractorOutput {
        private final TrackOutput track;

        OneTrack(TrackOutput track) {
            this.track = track;
        }

        @Override
        public TrackOutput track(int id, int type) {
            return track;
        }

        @Override
        public void endTracks() {
        }

        @Override
        public void seekMap(SeekMap seekMap) {
        }
    }
}
