package fr.aurora.telephone.backend;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * The start of a Matroska film, with the length of one piece of its Vorbis sound written where the file does not say
 * it. mkvmerge puts eight pieces in a block, and only the block has a time; the others got theirs from FFmpeg's Vorbis
 * parser. Chrome 161 no longer has it and throws them away, seven out of eight (Fight Club, Dragon Ball Z).
 * Nothing else of the film moves: the empty space after its tracks gives back the bytes written.
 */
final class VorbisLength {

    private static final int FILM = 0x1A45DFA3;
    private static final int SEGMENT = 0x18538067;
    private static final int TRACKS = 0x1654AE6B;
    private static final int EMPTY = 0xEC;
    private static final int CHECKSUM = 0xBF;
    private static final int TRACK = 0xAE;
    private static final int CODEC = 0x86;
    private static final int SETUP = 0x63A2;
    private static final int LENGTH = 0x23E383;
    private static final int SEVERAL_PIECES = 0x9C;

    /** A film left as it is. */
    static final VorbisLength NONE = new VorbisLength(0, new byte[0]);

    private final int at;
    private final byte[] bytes;

    private VorbisLength(int at, byte[] bytes) {
        this.at = at;
        this.bytes = bytes;
    }

    /** Where the change ends, 0 when there is none. */
    int end() {
        return at + bytes.length;
    }

    /** Writes on a piece of the film, whose first byte is at {@code position}, what falls in it. */
    void over(byte[] piece, int offset, int length, long position) {
        long from = Math.max(at, position);
        long to = Math.min(end(), position + length);
        if (from < to) System.arraycopy(bytes, (int) (from - at), piece, offset + (int) (from - position), (int) (to - from));
    }

    /** @return null while {@code read} bytes of the film are too few to tell. */
    static VorbisLength in(byte[] film, int read) {
        long at = 0;
        while (true) {
            if (at >= read) return null;
            Element element = Element.at(film, (int) at, read);
            if (element == null) return null;
            if (!element.sound || (at == 0) != (element.id == FILM)) return NONE;
            if (element.id == SEGMENT) {
                at = element.body;
                continue;
            }
            // A size not known is a film being written: only the segment may have it here.
            if (element.end == Element.UNKNOWN) return NONE;
            if (element.id == TRACKS) {
                if (element.end >= read) return null;
                Element space = Element.at(film, (int) element.end, read);
                return space == null ? null : rewrite(film, element, space);
            }
            at = element.end;
        }
    }

    private static VorbisLength rewrite(byte[] film, Element tracks, Element space) {
        if (!space.sound || space.id != EMPTY || space.end == Element.UNKNOWN) return NONE;
        ByteArrayOutputStream inside = new ByteArrayOutputStream();
        boolean changed = false;
        for (long at = tracks.body; at < tracks.end; ) {
            Element part = Element.at(film, (int) at, (int) tracks.end);
            if (part == null || !part.sound || part.end > tracks.end) return NONE;
            long nanos = part.id == TRACK ? missingLength(film, part) : 0;
            if (nanos > 0) {
                changed = true;
                number(inside, TRACK);
                size(inside, part.end - part.body + 8, part.body - part.sizeAt);
                inside.write(film, part.body, (int) part.end - part.body);
                number(inside, LENGTH);
                inside.write(0x84);
                for (int shift = 24; shift >= 0; shift -= 8) inside.write((int) (nanos >> shift));
            } else if (part.id == CHECKSUM) {
                // It would be wrong now: made empty, in place.
                inside.write(EMPTY);
                inside.write(film, part.sizeAt, (int) part.end - part.sizeAt);
            } else {
                inside.write(film, (int) at, (int) (part.end - at));
            }
            at = part.end;
        }
        if (!changed) return NONE;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        number(out, TRACKS);
        size(out, inside.size(), tracks.body - tracks.sizeAt);
        out.write(inside.toByteArray(), 0, inside.size());
        int width = space.body - space.sizeAt;
        long left = space.end - tracks.start - out.size() - 1 - width;
        if (left < 0) return NONE;
        number(out, EMPTY);
        size(out, left, width);
        return new VorbisLength(tracks.start, out.toByteArray());
    }

    /** In nanoseconds, 0 when the track says it, needs none, or is of another sound. */
    private static long missingLength(byte[] film, Element track) {
        String codec = "";
        Element setup = null;
        for (long at = track.body; at < track.end; ) {
            Element part = Element.at(film, (int) at, (int) track.end);
            if (part == null || !part.sound || part.end > track.end || part.id == LENGTH) return 0;
            int length = (int) part.end - part.body;
            if (part.id == SEVERAL_PIECES && (length == 0 || film[part.body + length - 1] == 0)) return 0;
            if (part.id == CODEC) codec = new String(film, part.body, length, StandardCharsets.ISO_8859_1);
            if (part.id == SETUP) setup = part;
            at = part.end;
        }
        return setup != null && codec.trim().equals("A_VORBIS") ? pieceLength(film, setup.body, (int) setup.end) : 0;
    }

    /** Half the long block Vorbis announces in the first of its three packets: what nearly every piece lasts. */
    private static long pieceLength(byte[] film, int at, int end) {
        if (at == end || film[at++] != 2) return 0;
        for (int packet = 0; packet < 2; packet++) {
            while (at < end && film[at] == -1) at++;
            at++;
        }
        if (at + 30 > end || !new String(film, at, 7, StandardCharsets.ISO_8859_1).equals("\u0001vorbis")) return 0;
        long rate = 0;
        for (int i = 3; i >= 0; i--) rate = rate << 8 | film[at + 12 + i] & 0xFF;
        int samples = 1 << ((film[at + 28] & 0xFF) >> 4) >> 1;
        // The norm: 64 to 8192 samples in a block. A rate from another world would not fit in four bytes.
        return samples >= 32 && samples <= 4096 && rate >= 1000 ? Math.round(samples * 1e9 / rate) : 0;
    }

    private static void number(ByteArrayOutputStream out, int id) {
        for (int shift = 24; shift >= 0; shift -= 8) if (id >>> shift != 0) out.write(id >>> shift);
    }

    /** As wide as it was, or wider if it no longer fits. */
    private static void size(ByteArrayOutputStream out, long size, int width) {
        while (size >= (1L << 7 * width) - 1) width++;
        for (int i = width - 1; i >= 0; i--) out.write((int) (size >> 8 * i) | (i == width - 1 ? 0x80 >> width - 1 : 0));
    }

    /** A number, a size, then what it holds. */
    private static final class Element {
        static final long UNKNOWN = Long.MAX_VALUE;

        final int id;
        final int start;
        final int sizeAt;
        final int body;
        final long end;
        /** False: not Matroska, or broken. */
        final boolean sound;

        private Element(int id, int start, int sizeAt, int body, long end, boolean sound) {
            this.id = id;
            this.start = start;
            this.sizeAt = sizeAt;
            this.body = body;
            this.end = end;
            this.sound = sound;
        }

        /** @return null when its head is not all there. */
        static Element at(byte[] film, int start, int read) {
            if (start >= read) return null;
            int sizeAt = start + width(film[start]);
            if (sizeAt - start > 4) return new Element(0, start, start, start, start, false);
            if (sizeAt >= read) return null;
            int width = width(film[sizeAt]);
            int body = sizeAt + width;
            if (width > 8) return new Element(0, start, start, start, start, false);
            if (body > read) return null;
            int id = 0;
            for (int i = start; i < sizeAt; i++) id = id << 8 | film[i] & 0xFF;
            long size = film[sizeAt] & 0xFF >> width;
            for (int i = sizeAt + 1; i < body; i++) size = size << 8 | film[i] & 0xFF;
            boolean unknown = size == (1L << 7 * width) - 1;
            return new Element(id, start, sizeAt, body, unknown ? UNKNOWN : body + size, true);
        }

        /** 1 to 8, by the first bit set; 9: none. */
        private static int width(byte first) {
            return Integer.numberOfLeadingZeros(first & 0xFF) - 23;
        }
    }
}
