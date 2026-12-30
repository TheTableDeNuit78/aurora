package fr.aurora.telephone.backend;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The start of a Matroska film as the page is to read it. The phone's browser plays the first sound of a film and
 * lists none: the one asked for is put first (Fight Club, in English, its French second). And its Vorbis sound says how
 * long its pieces last ({@link VorbisLength}): the empty space after the tracks gives back the bytes written.
 * Nothing else of the film moves.
 */
final class FilmStart {

    private static final int FILM = 0x1A45DFA3;
    private static final int SEGMENT = 0x18538067;
    private static final int TRACKS = 0x1654AE6B;
    private static final int EMPTY = 0xEC;
    private static final int CHECKSUM = 0xBF;
    private static final int TRACK = 0xAE;

    /** A film left as it is, of which nothing is known. */
    static final FilmStart AS_IT_IS = new FilmStart(0, new byte[0], Collections.<Object>emptyList(), 0);

    private final int at;
    private final byte[] bytes;
    /** Its sounds in the film's own order, as the page reads those of the PC ({@code AudioRelayAudioTrack}). */
    final List<Object> sounds;
    /** How many it has, whether or not the app can read them itself. */
    final int subtitles;

    private FilmStart(int at, byte[] bytes, List<Object> sounds, int subtitles) {
        this.at = at;
        this.bytes = bytes;
        this.sounds = sounds;
        this.subtitles = subtitles;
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

    /**
     * @param first the place, among its sounds, of the one to play.
     * @return null while {@code read} bytes of the film are too few to tell.
     */
    static FilmStart in(byte[] film, int read, int first) {
        long at = 0;
        while (true) {
            if (at >= read) return null;
            Matroska part = Matroska.at(film, (int) at, read);
            if (part == null) return null;
            if (!part.valid || (at == 0) != (part.id == FILM)) return AS_IT_IS;
            if (part.id == SEGMENT) {
                at = part.body;
                continue;
            }
            // A size not known is a film being written: only the segment may have it here.
            if (part.end == Matroska.UNKNOWN) return AS_IT_IS;
            if (part.id == TRACKS) {
                if (part.end >= read) return null;
                Matroska space = Matroska.at(film, (int) part.end, read);
                if (space == null) return null;
                FilmStart changed = changed(film, part, space, first, true);
                // No room for what Vorbis needs said: the sounds change places all the same.
                return changed != null ? changed : changed(film, part, space, first, false);
            }
            at = part.end;
        }
    }

    /** @return null when it does not fit. */
    private static FilmStart changed(byte[] film, Matroska tracks, Matroska space, int first, boolean lengths) {
        List<byte[]> parts = new ArrayList<byte[]>();
        List<Integer> soundsAt = new ArrayList<Integer>();
        List<Object> sounds = Json.array();
        int subtitles = 0;
        boolean changed = false;
        for (long at = tracks.body; at < tracks.end; ) {
            Matroska part = tracks.inside(film, at);
            if (part == null) return AS_IT_IS;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            long nanos = lengths && part.id == TRACK ? VorbisLength.missing(film, part) : 0;
            if (nanos > 0) {
                changed = true;
                Matroska.number(out, TRACK);
                Matroska.size(out, part.end - part.body + 8, part.body - part.sizeAt);
                out.write(film, part.body, part.length());
                Matroska.number(out, VorbisLength.SAID);
                out.write(0x84);
                for (int shift = 24; shift >= 0; shift -= 8) out.write((int) (nanos >> shift));
            } else if (part.id == CHECKSUM) {
                // It would be wrong once anything changes: made empty, in place.
                out.write(EMPTY);
                out.write(film, part.sizeAt, (int) part.end - part.sizeAt);
            } else {
                out.write(film, part.start, (int) part.end - part.start);
            }
            FilmTrack track = part.id == TRACK ? FilmTrack.in(film, part) : null;
            if (track != null && track.kind == FilmTrack.SOUND) {
                soundsAt.add(parts.size());
                sounds.add(track.said(sounds.size()));
            }
            if (track != null && track.kind == FilmTrack.SUBTITLE) subtitles++;
            parts.add(out.toByteArray());
            at = part.end;
        }
        if (first > 0 && first < sounds.size()) {
            changed = true;
            parts.add(soundsAt.get(0), parts.remove((int) soundsAt.get(first)));
        }
        if (!changed) return new FilmStart(0, new byte[0], sounds, subtitles);
        ByteArrayOutputStream inside = new ByteArrayOutputStream();
        for (byte[] part : parts) inside.write(part, 0, part.length);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Matroska.number(out, TRACKS);
        Matroska.size(out, inside.size(), tracks.body - tracks.sizeAt);
        out.write(inside.toByteArray(), 0, inside.size());
        if (out.size() > tracks.end - tracks.start) {
            if (!space.valid || space.id != EMPTY || space.end == Matroska.UNKNOWN) return null;
            int width = space.body - space.sizeAt;
            long left = space.end - tracks.start - out.size() - 1 - width;
            if (left < 0) return null;
            Matroska.number(out, EMPTY);
            Matroska.size(out, left, width);
        }
        return new FilmStart(tracks.start, out.toByteArray(), sounds, subtitles);
    }
}
