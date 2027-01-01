package fr.aurora.telephone.backend;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.function.LongUnaryOperator;

/**
 * A Matroska film that begins at a place ({@link ResumedFilm}): its start, its list of places, nothing for a while, the
 * film from there to its end, then the whole film again. A player reads on from the start, and meets the place first;
 * one that goes back finds in the list where that is, in the whole film, and reads on to the end from there.
 */
final class ResumedMatroska {

    private static final int SEGMENT = 0x18538067;
    private static final int LISTS = 0x114D9B74;
    private static final int LISTED = 0x4DBB;
    private static final int LISTED_ID = 0x53AB;
    private static final int LISTED_AT = 0x53AC;
    private static final int INFO = 0x1549A966;
    private static final int TICK = 0x2AD7B1;
    private static final int TRACKS = 0x1654AE6B;
    private static final int PLACES = 0x1C53BB6B;
    private static final int PLACE = 0xBB;
    private static final int TIME = 0xB3;
    private static final int WHERE = 0xB7;
    private static final int WHOSE = 0xF7;
    private static final int AT = 0xF1;
    private static final int CLUSTER = 0x1F43B675;
    private static final int EMPTY = 0xEC;
    private static final int CHECKSUM = 0xBF;
    /** The film's start, or its list: posters and letters may come before the pictures. */
    private static final int LONGEST = 8 * 1024 * 1024;
    /**
     * Before the place, a stretch of nothing as long as what ExoPlayer loads before it asks itself whether to go on. It
     * counts what it holds from the film's start: pictures at 1:31 are a minute and a half to it, more than it wants. It
     * stopped with a picture or two, and never played, once in three (31 Dec 2026). Past the nothing it asks with one
     * picture and no sound: that counts for none, and it goes on.
     */
    private static final int NOTHING = 1024 * 1024;

    private final ResumedFilm out;
    private final FilmBytes film;
    private byte[] start = new byte[0];
    private Matroska segment;
    /** Everything in the list is counted from here. */
    private long base = -1;
    private final List<Matroska> lists = new ArrayList<Matroska>();
    private Matroska places;
    private long tick = 1_000_000;
    /** The number of the pictures' track; 0: not said. */
    private long pictures;

    ResumedMatroska(ResumedFilm out) {
        this.out = out;
        this.film = out.film;
    }

    boolean prepare() throws IOException {
        long first = firstCluster();
        if (first < 0 || base < 0) return false;
        byte[] list = start;
        long end = film.length();
        if (places == null) {
            // Written once the film was over: past its last picture. Ours takes its place.
            end = listed();
            list = end < first || end >= film.length() ? null : listAt(end);
            if (list == null) return false;
            places = Matroska.at(list, 0, list.length);
        }
        long from = placeBefore(list);
        if (from <= first || from >= end || Matroska.value(film.bytes(from, 4), 0, 4) != CLUSTER) return false;

        // Twice: where each part falls depends on how long the list is, never on what it says.
        long last = end;
        byte[] moved = moved(list, at -> base + at < first || base + at >= last ? -1 : 0);
        if (moved == null) return false;
        ByteArrayOutputStream nothing = new ByteArrayOutputStream(NOTHING + 12);
        Matroska.number(nothing, EMPTY);
        Matroska.size(nothing, NOTHING, 8);
        nothing.write(new byte[NOTHING], 0, NOTHING);
        long resumed = first + moved.length + nothing.size();
        long whole = resumed + end - from + ResumedFilm.HOLE;
        moved = moved(list, at -> (base + at < from ? whole - first : resumed - from) + at);

        for (Matroska one : lists) empty(one);
        if (list == start) empty(places);
        resize(whole + end - first - base);
        out.add(start);
        out.add(moved);
        out.add(nothing.toByteArray());
        out.add(from, end);
        out.addHole();
        out.add(first, end);
        return true;
    }

    /** Reads the start of the film, up to its first pictures; -1: it is not one this knows. */
    private long firstCluster() throws IOException {
        long at = 0;
        while (true) {
            Matroska part = Matroska.at(start, (int) at, start.length);
            if (part != null && !part.valid) return -1;
            if (part != null && part.id == CLUSTER) break;
            if (part != null && part.id == SEGMENT) {
                base = part.body;
                segment = part;
                at = part.body;
                continue;
            }
            if (part != null && part.end == Matroska.UNKNOWN) return -1;
            if (part == null || part.end > start.length) {
                if (start.length == Math.min(LONGEST, film.length())) return -1;
                start = film.bytes(0, (int) Math.min(film.length(), Math.min(LONGEST, Math.max(256 * 1024, 4L * start.length))));
                continue;
            }
            if (part.id == LISTS) lists.add(part);
            if (part.id == PLACES) places = part;
            if (part.id == INFO) tick = number(start, part, TICK, tick);
            if (part.id == TRACKS) {
                for (Matroska track : inside(start, part)) {
                    FilmTrack said = FilmTrack.in(start, track);
                    if (said.kind == FilmTrack.PICTURES && pictures == 0) pictures = said.number;
                    if (said.kind == FilmTrack.SOUND) out.hears(said.codec);
                }
            }
            at = part.end;
        }
        start = Arrays.copyOf(start, (int) at);
        return at;
    }

    /** Where the start says the list of places is, -1 when it does not. */
    private long listed() {
        for (Matroska one : lists) {
            for (Matroska entry : inside(start, one)) {
                if (entry.id == LISTED && number(start, entry, LISTED_ID, 0) == PLACES) return base + number(start, entry, LISTED_AT, -1 - base);
            }
        }
        return -1;
    }

    /** @return null when it is not there. */
    private byte[] listAt(long at) throws IOException {
        byte[] head = film.bytes(at, (int) Math.min(12, film.length() - at));
        Matroska said = Matroska.at(head, 0, head.length);
        if (said == null || !said.valid || said.id != PLACES || said.end > Math.min(LONGEST, film.length() - at)) return null;
        return film.bytes(at, (int) said.end);
    }

    /** The last place where the pictures can begin, at the time asked or before; -1: none. */
    private long placeBefore(byte[] list) {
        long found = -1;
        long latest = -1;
        for (Matroska place : inside(list, places)) {
            long time = number(list, place, TIME, Long.MAX_VALUE);
            if (place.id != PLACE || time <= latest || time > out.seconds * 1e9 / tick) continue;
            for (Matroska where : inside(list, place)) {
                if (where.id != WHERE || pictures != 0 && number(list, where, WHOSE, pictures) != pictures) continue;
                found = base + number(list, where, AT, -1 - base);
                latest = time;
            }
        }
        return found;
    }

    /** The list, each of its places as {@code to} says it, all on eight bytes; null when one is refused (-1). */
    private byte[] moved(byte[] list, LongUnaryOperator to) {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        for (Matroska place : inside(list, places)) {
            if (place.id != PLACE) continue; // its sum, that would be wrong; empty space
            ByteArrayOutputStream one = new ByteArrayOutputStream();
            for (Matroska part : inside(list, place)) {
                if (part.id != WHERE) {
                    copy(one, list, part);
                    continue;
                }
                ByteArrayOutputStream where = new ByteArrayOutputStream();
                for (Matroska said : inside(list, part)) {
                    if (said.id != AT) {
                        copy(where, list, said);
                        continue;
                    }
                    long at = to.applyAsLong(Matroska.value(list, said.body, said.length()));
                    if (at < 0) return null;
                    Matroska.number(where, AT);
                    where.write(0x88);
                    for (int shift = 56; shift >= 0; shift -= 8) where.write((int) (at >> shift));
                }
                put(one, WHERE, where);
            }
            put(all, PLACE, one);
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        put(out, PLACES, all);
        return out.toByteArray();
    }

    /** What the film's start said of where things are would be wrong: made empty, in place. */
    private void empty(Matroska part) {
        long left = part.end - part.start - 2;
        Arrays.fill(start, part.start, (int) part.end, (byte) 0);
        start[part.start] = (byte) EMPTY;
        if (left < 127) {
            start[part.start + 1] = (byte) (0x80 | left);
            return;
        }
        start[part.start + 1] = 0x01;
        for (int i = 0; i < 7; i++) start[part.start + 2 + i] = (byte) (left - 7 >> 8 * (6 - i));
    }

    /** Too long for the bytes it has there: said unknown, as of a film being written. */
    private void resize(long length) {
        int width = segment.body - segment.sizeAt;
        long said = length < (1L << 7 * width) - 1 ? length : (1L << 7 * width) - 1;
        for (int i = 0; i < width; i++) start[segment.sizeAt + i] = (byte) (said >> 8 * (width - 1 - i));
        start[segment.sizeAt] |= (byte) (0x80 >> width - 1);
    }

    /** The parts in this one, as far as they can be read. */
    private static List<Matroska> inside(byte[] bytes, Matroska of) {
        List<Matroska> parts = new ArrayList<Matroska>();
        for (long at = of.body; at < of.end; ) {
            Matroska part = of.inside(bytes, at);
            if (part == null) break;
            if (part.id != CHECKSUM && part.id != EMPTY) parts.add(part);
            at = part.end;
        }
        return parts;
    }

    private static long number(byte[] bytes, Matroska of, int id, long unsaid) {
        for (Matroska part : inside(bytes, of)) if (part.id == id && part.length() <= 8) return Matroska.value(bytes, part.body, part.length());
        return unsaid;
    }

    private static void copy(ByteArrayOutputStream to, byte[] from, Matroska part) {
        to.write(from, part.start, (int) part.end - part.start);
    }

    private static void put(ByteArrayOutputStream to, int id, ByteArrayOutputStream inside) {
        Matroska.number(to, id);
        Matroska.size(to, inside.size(), 1);
        to.write(inside.toByteArray(), 0, inside.size());
    }
}
