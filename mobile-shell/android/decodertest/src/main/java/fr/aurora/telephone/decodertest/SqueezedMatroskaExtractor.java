package fr.aurora.telephone.decodertest;

import androidx.media3.common.ParserException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.DefaultExtractorInput;
import androidx.media3.extractor.ExtractorInput;
import androidx.media3.extractor.mkv.MatroskaExtractor;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.HashSet;
import java.util.Set;
import java.util.zip.DataFormatException;
import java.util.zip.Inflater;

/**
 * Matroska with a track squeezed by zlib, as mkvmerge does of a DVD's subtitles. Media3 1.11 refuses the whole film
 * where the file says so (« ContentCompAlgo 0 not supported »), and gives the track as it is where the file leaves it
 * out, which means zlib too. Here each of its blocks is given to Media3 as it was before. Squeezed another way, the
 * track is left out, and the film plays without it.
 */
@UnstableApi
class SqueezedMatroskaExtractor extends MatroskaExtractor {

    private static final int TRACK_ENTRY = 0xAE;
    /** Squeezed, unless it says that it is encrypted. */
    private static final int ENCODING = 0x6240;
    private static final int ENCRYPTION = 0x5035;
    private static final int ALGORITHM = 0x4254;
    private static final int BLOCK = 0xA1;
    private static final int SIMPLE_BLOCK = 0xA3;

    /** What Matroska means when it does not say how. */
    private static final int ZLIB = 0;
    /** The start they all share is taken off: Media3 puts it back by itself. */
    private static final int STRIPPED = 3;
    /** After the track's number: its time (2 bytes), then what says that several samples are in one block. */
    private static final int HEAD = 3;
    private static final int LACED = 0x06;
    /** Media3 leaves a codec it does not know alone, and its blocks. */
    private static final String UNREAD = "S_UNREAD";
    /** A subtitle's picture is far below; beyond, the file is broken. */
    private static final int MOST = 8 * 1024 * 1024;

    private final Set<Integer> squeezed = new HashSet<>();
    private int algorithm = STRIPPED;

    SqueezedMatroskaExtractor(@Flags int flags) {
        super(new DefaultSubtitleParserFactory(), flags);
    }

    @Override
    protected void startMasterElement(int id, long contentPosition, long contentSize) throws ParserException {
        if (id == TRACK_ENTRY || id == ENCRYPTION) algorithm = STRIPPED;
        if (id == ENCODING) algorithm = ZLIB;
        super.startMasterElement(id, contentPosition, contentSize);
    }

    @Override
    protected void integerElement(int id, long value) throws ParserException {
        if (id == ALGORITHM) {
            algorithm = (int) value;
            if (algorithm != STRIPPED) return;
        }
        super.integerElement(id, value);
    }

    @Override
    protected void endMasterElement(int id) throws ParserException {
        if (id == TRACK_ENTRY && algorithm != STRIPPED) {
            Track track = getCurrentTrack(id);
            if (algorithm == ZLIB) squeezed.add(track.number);
            else if (track.codecId != null) track.codecId = UNREAD;
        }
        super.endMasterElement(id);
    }

    @Override
    protected void binaryElement(int id, int contentSize, ExtractorInput input) throws IOException {
        int number = squeezed.isEmpty() || (id != BLOCK && id != SIMPLE_BLOCK) ? 0 : numberLength(input);
        if (number == 0) {
            super.binaryElement(id, contentSize, input);
            return;
        }
        byte[] block = new byte[contentSize];
        input.readFully(block, 0, contentSize);
        int from = number + HEAD;
        // Several in one block, or broken: this one is left out, the film goes on.
        if (from > contentSize || (block[from - 1] & LACED) != 0) return;
        byte[] whole = unsqueezed(block, from);
        if (whole == null) return;
        super.binaryElement(id, whole.length,
            new DefaultExtractorInput(new ByteArrayInputStream(whole)::read, /* position= */ 0, whole.length));
    }

    /** How many bytes the block's track number takes; 0: that track is not squeezed. Nothing is read. */
    private int numberLength(ExtractorInput input) throws IOException {
        byte[] bytes = new byte[8];
        input.resetPeekPosition();
        input.peekFully(bytes, 0, 1);
        int length = Integer.numberOfLeadingZeros(bytes[0] & 0xFF) - 23;
        long number = -1;
        if (length <= bytes.length) {
            input.peekFully(bytes, 1, length - 1);
            number = bytes[0] & (0xFF >> length);
            for (int i = 1; i < length; i++) number = number << 8 | (bytes[i] & 0xFF);
        }
        input.resetPeekPosition();
        return squeezed.contains((int) number) ? length : 0;
    }

    /** The block, its first `from` bytes as they are; null: it cannot be read. */
    private static byte[] unsqueezed(byte[] block, int from) {
        Inflater inflater = new Inflater();
        try {
            inflater.setInput(block, from, block.length - from);
            ByteArrayOutputStream whole = new ByteArrayOutputStream(block.length * 4);
            whole.write(block, 0, from);
            byte[] piece = new byte[16 * 1024];
            while (!inflater.finished()) {
                int more = inflater.inflate(piece);
                if (more == 0 && !inflater.finished()) return null;
                whole.write(piece, 0, more);
                if (whole.size() > MOST) return null;
            }
            return whole.toByteArray();
        } catch (DataFormatException broken) {
            return null;
        } finally {
            inflater.end();
        }
    }
}
