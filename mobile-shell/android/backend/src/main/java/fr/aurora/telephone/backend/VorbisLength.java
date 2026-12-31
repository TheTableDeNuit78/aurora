package fr.aurora.telephone.backend;

import java.nio.charset.StandardCharsets;

/**
 * How long one piece of a film's Vorbis sound lasts, where the film does not say it. mkvmerge puts eight pieces in a
 * block, and only the block has a time; the others got theirs from FFmpeg's Vorbis parser. Chrome 161 no longer has it
 * and throws them away, seven out of eight (Fight Club, Dragon Ball Z). {@link FilmStart} writes it.
 */
final class VorbisLength {

    /** The number of the piece that says it, in a track. */
    static final int SAID = 0x23E383;
    private static final int CODEC = 0x86;
    private static final int SETUP = 0x63A2;
    private static final int SEVERAL_PIECES = 0x9C;

    private VorbisLength() {
    }

    /** In nanoseconds, 0 when the track says it, needs none, or is of another sound. */
    static long missing(byte[] film, Matroska track) {
        String codec = "";
        Matroska setup = null;
        for (long at = track.body; at < track.end; ) {
            Matroska part = track.inside(film, at);
            if (part == null || part.id == SAID) return 0;
            int length = part.length();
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
}
