package fr.aurora.telephone.backend;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * An MP4 film that begins at a place ({@link ResumedFilm}): the film as it is, its index hidden, and another one after it,
 * that names only what plays from there on, each at its own time. Nothing in the film moves. A player cannot go back
 * before the place: its index no longer says what is there. To name everything, and ask to wait until the place (an
 * "edit list"), is not enough: Android's own reader then plays the film from its start (seen in Photos, on Android 16).
 */
final class ResumedMp4 {

    private static final int INDEX = 0x6D6F6F76; // moov
    private static final int FREE = 0x66726565; // free
    private static final int INDEX_HEAD = 0x6D766864; // mvhd
    private static final int IN_PIECES = 0x6D766578; // mvex
    private static final int TRACK = 0x7472616B; // trak
    private static final int EDITS = 0x65647473; // edts
    private static final int EDIT_LIST = 0x656C7374; // elst
    private static final int MEDIA = 0x6D646961; // mdia
    private static final int MEDIA_HEAD = 0x6D646864; // mdhd
    private static final int KIND = 0x68646C72; // hdlr
    private static final int PICTURES = 0x76696465; // vide
    private static final int SOUND = 0x736F756E; // soun
    private static final int MEDIA_INSIDE = 0x6D696E66; // minf
    private static final int TABLES = 0x7374626C; // stbl
    private static final int FORMATS = 0x73747364; // stsd
    private static final int TIMES = 0x73747473; // stts
    private static final int DELAYS = 0x63747473; // ctts
    private static final int KEYS = 0x73747373; // stss
    private static final int CHUNKS = 0x73747363; // stsc
    private static final int SIZES = 0x7374737A; // stsz
    private static final int OFFSETS = 0x7374636F; // stco
    private static final int LONG_OFFSETS = 0x636F3634; // co64
    private static final int LONGEST_INDEX = 32 * 1024 * 1024;
    /** Ten hours of pictures and sound have three million of them: past that, it is not such a film. */
    private static final int MOST_SAMPLES = 16_000_000;

    /** A box: a size, a name, what it holds. */
    private static final class Box {
        final int name;
        final int start;
        final int body;
        final int end;

        Box(int name, int start, int body, int end) {
            this.name = name;
            this.start = start;
            this.body = body;
            this.end = end;
        }
    }

    /** Said of so many samples at a time: how long each lasts, or how late it shows. */
    private final class Runs {
        private final Box of;
        private final int count;
        private int run = -1;
        private long left;

        Runs(Box of) {
            this.of = of;
            this.count = of == null ? 0 : count(of, 4, 8);
        }

        int next() {
            if (of == null) return 0;
            while (left == 0) {
                if (++run >= count) throw new IndexOutOfBoundsException();
                left = index.getInt(of.body + 8 + run * 8) & 0xFFFFFFFFL;
            }
            left--;
            return index.getInt(of.body + 12 + run * 8);
        }
    }

    /** What the index says of one track, by the track's own clock. */
    private final class Track {
        final Box box;
        final Box media;
        final Box inside;
        final Box tables;
        final long mediaTick;
        final boolean pictures;
        /** It may wait already, and leave out a little of its beginning. */
        long moves;
        final int samples;
        /** Where it begins now: which sample, when it is read, when it shows. */
        int first;
        long firstRead;
        long firstShown;

        Track(Box box) {
            this.box = box;
            List<Box> parts = inside(box.body, box.end);
            media = needed(parts, MEDIA);
            List<Box> ofMedia = inside(media.body, media.end);
            Box head = needed(ofMedia, MEDIA_HEAD);
            mediaTick = index.getInt(head.body + (index.get(head.body) == 1 ? 20 : 12)) & 0xFFFFFFFFL;
            if (mediaTick == 0) throw new IndexOutOfBoundsException();
            Box kind = needed(ofMedia, KIND);
            pictures = index.getInt(kind.body + 8) == PICTURES;
            inside = needed(ofMedia, MEDIA_INSIDE);
            tables = needed(inside(inside.body, inside.end), TABLES);
            samples = index.getInt(needed(inside(tables.body, tables.end), SIZES).body + 8);
            if (samples < 0 || samples > MOST_SAMPLES) throw new IndexOutOfBoundsException();
            if (index.getInt(kind.body + 8) == SOUND) {
                Box formats = needed(inside(tables.body, tables.end), FORMATS);
                if (count(formats, 4, 8) > 0) out.hears(new String(index.array(), formats.body + 12, 4, StandardCharsets.ISO_8859_1));
            }
            Box edits = one(parts, EDITS);
            Box list = edits == null ? null : one(inside(edits.body, edits.end), EDIT_LIST);
            if (list != null) moves = moves(list);
        }

        private long moves(Box list) {
            boolean wide = index.get(list.body) == 1;
            int count = count(list, 4, wide ? 20 : 12);
            long waits = 0;
            for (int i = 0; i < count; i++) {
                int at = list.body + 8 + i * (wide ? 20 : 12);
                long from = wide ? index.getLong(at + 8) : index.getInt(at + 4);
                if (from >= 0 && i == count - 1) return waits - from;
                if (from != -1 || i > 0) break;
                waits = Math.round((double) (wide ? index.getLong(at) : index.getInt(at) & 0xFFFFFFFFL) * mediaTick / tick);
            }
            throw new IndexOutOfBoundsException();
        }

        /** Begins at the last sample a player can begin at, among those shown at this time of the film or before. */
        void beginAt(double seconds) {
            List<Box> parts = inside(tables.body, tables.end);
            Runs times = new Runs(needed(parts, TIMES));
            Runs delays = new Runs(one(parts, DELAYS));
            Box keys = one(parts, KEYS);
            int keyCount = keys == null ? 0 : count(keys, 4, 4);
            long until = Math.round(seconds * mediaTick);
            long read = 0;
            for (int sample = 0, key = 0; sample < samples; sample++) {
                long shown = read + delays.next() + moves;
                boolean canBegin = keys == null || key < keyCount && index.getInt(keys.body + 8 + key * 4) == sample + 1;
                if (canBegin) key++;
                if (sample == 0 || canBegin && shown <= until) {
                    first = sample;
                    firstRead = read;
                    firstShown = shown;
                }
                read += times.next() & 0xFFFFFFFFL;
            }
        }

        /** Its tables, from there on; its own times are kept in how late each sample shows. */
        byte[] tables() {
            List<Box> parts = inside(tables.body, tables.end);
            Box keys = one(parts, KEYS);
            ByteArrayOutputStream all = new ByteArrayOutputStream(tables.end - tables.start + 64);
            copy(all, needed(parts, FORMATS));
            put(all, box(TIMES, runs(needed(parts, TIMES), 0)));
            put(all, box(DELAYS, runs(one(parts, DELAYS), firstRead + moves)));
            if (keys != null) put(all, box(KEYS, keys(keys)));
            Box sizes = needed(parts, SIZES);
            Box offsets = one(parts, OFFSETS);
            chunks(all, needed(parts, CHUNKS), sizes, offsets != null ? offsets : needed(parts, LONG_OFFSETS), offsets == null);
            put(all, box(SIZES, sizes(sizes)));
            return box(TABLES, all);
        }

        private ByteArrayOutputStream runs(Box of, long more) {
            ByteArrayOutputStream runs = new ByteArrayOutputStream();
            int count = of == null ? 0 : count(of, 4, 8);
            int kept = 0;
            boolean negative = false;
            long skipped = first;
            for (int i = 0; i < count; i++) {
                long left = index.getInt(of.body + 8 + i * 8) & 0xFFFFFFFFL;
                long over = Math.min(left, skipped);
                skipped -= over;
                if (left == over) continue;
                long said = index.getInt(of.body + 12 + i * 8) + more;
                if (said != (int) said) throw new IndexOutOfBoundsException();
                negative |= of.name == DELAYS && said < 0;
                number(runs, (int) (left - over));
                number(runs, (int) said);
                kept++;
            }
            if (of == null) {
                if (more != (int) more) throw new IndexOutOfBoundsException();
                negative = more < 0;
                number(runs, samples - first);
                number(runs, (int) more);
                kept = 1;
            }
            return table(negative ? 1 << 24 : 0, kept, runs);
        }

        private ByteArrayOutputStream keys(Box of) {
            ByteArrayOutputStream keys = new ByteArrayOutputStream();
            int kept = 0;
            for (int i = 0, count = count(of, 4, 4); i < count; i++) {
                int key = index.getInt(of.body + 8 + i * 4) - first;
                if (key <= 0) continue;
                number(keys, key);
                kept++;
            }
            return table(0, kept, keys);
        }

        private ByteArrayOutputStream sizes(Box of) {
            int same = index.getInt(of.body + 4);
            ByteArrayOutputStream sizes = new ByteArrayOutputStream(16 + (same == 0 ? (samples - first) * 4 : 0));
            number(sizes, 0);
            number(sizes, same);
            number(sizes, samples - first);
            if (same == 0) {
                count(of, 8, 4);
                sizes.write(index.array(), of.body + 12 + first * 4, (samples - first) * 4);
            }
            return sizes;
        }

        /** They come by chunks: the first one kept may begin in its middle. */
        private void chunks(ByteArrayOutputStream to, Box of, Box sizes, Box offsets, boolean wide) {
            int runs = count(of, 4, 12);
            int count = count(offsets, 4, wide ? 8 : 4);
            int same = index.getInt(sizes.body + 4);
            ByteArrayOutputStream chunks = new ByteArrayOutputStream();
            ByteArrayOutputStream where = new ByteArrayOutputStream();
            int said = 0;
            int kept = 0;
            long sample = 0;
            int lastHeld = -1;
            int lastFormat = -1;
            for (int chunk = 0, run = 0; chunk < count; chunk++) {
                while (run + 1 < runs && index.getInt(of.body + 8 + (run + 1) * 12) <= chunk + 1) run++;
                int held = index.getInt(of.body + 12 + run * 12);
                int format = index.getInt(of.body + 16 + run * 12);
                if (runs == 0 || held <= 0) throw new IndexOutOfBoundsException();
                long start = sample;
                sample += held;
                if (sample <= first) continue;
                long at = wide ? index.getLong(offsets.body + 8 + chunk * 8) : index.getInt(offsets.body + 8 + chunk * 4) & 0xFFFFFFFFL;
                for (long before = start; before < first; before++) {
                    at += (same != 0 ? same : index.getInt(sizes.body + 12 + (int) before * 4)) & 0xFFFFFFFFL;
                    held--;
                }
                if (wide) number(where, (int) (at >> 32));
                number(where, (int) at);
                kept++;
                if (held == lastHeld && format == lastFormat) continue;
                number(chunks, kept);
                number(chunks, lastHeld = held);
                number(chunks, lastFormat = format);
                said++;
            }
            put(to, box(CHUNKS, table(0, said, chunks)));
            put(to, box(wide ? LONG_OFFSETS : OFFSETS, table(0, kept, where)));
        }

        byte[] whole() {
            ByteArrayOutputStream all = new ByteArrayOutputStream(box.end - box.start + 64);
            for (Box part : inside(box.body, box.end)) {
                if (part.name == EDITS) continue;
                if (part.start == media.start) put(all, with(media, inside, with(inside, tables, tables())));
                else copy(all, part);
            }
            return box(TRACK, all);
        }
    }

    private final ResumedFilm out;
    private final FilmBytes film;
    private ByteBuffer index;
    /** The film's own clock. */
    private long tick;

    ResumedMp4(ResumedFilm out) {
        this.out = out;
        this.film = out.film;
    }

    boolean prepare() throws IOException {
        long indexAt = 0;
        byte[] resumed = null;
        // To its very end: a player comes to what is added there from box to box.
        for (long at = 0; at < film.length(); ) {
            if (at + 16 > film.length()) return false;
            ByteBuffer head = ByteBuffer.wrap(film.bytes(at, 16));
            long size = head.getInt(0) & 0xFFFFFFFFL;
            if (size == 1) size = head.getLong(8);
            // 0: until the end of the film, where nothing can be added.
            if (size < 8 || size > film.length() - at) return false;
            if (head.getInt(4) == INDEX) {
                if (resumed != null || size > LONGEST_INDEX) return false;
                indexAt = at;
                index = ByteBuffer.wrap(film.bytes(at, (int) size));
                try {
                    resumed = resumed();
                } catch (IndexOutOfBoundsException broken) {
                    return false;
                }
                if (resumed == null) return false;
            }
            at += size;
        }
        if (resumed == null) return false;
        out.add(0, indexAt + 4);
        out.add(ByteBuffer.allocate(4).putInt(FREE).array());
        out.add(indexAt + 8, film.length());
        out.add(resumed);
        return true;
    }

    /** The index, from the place on; null when that cannot be said of this film. */
    private byte[] resumed() {
        List<Box> parts = inside(8, index.capacity());
        Box head = one(parts, INDEX_HEAD);
        if (head == null || one(parts, IN_PIECES) != null) return null;
        boolean wide = index.get(head.body) == 1;
        tick = index.getInt(head.body + (wide ? 20 : 12)) & 0xFFFFFFFFL;
        long length = wide ? index.getLong(head.body + 24) : index.getInt(head.body + 16) & 0xFFFFFFFFL;
        if (tick == 0 || out.seconds * tick >= length) return null;
        List<Track> tracks = new ArrayList<Track>();
        Track shown = null;
        for (Box part : parts) {
            if (part.name != TRACK) continue;
            Track track = new Track(part);
            tracks.add(track);
            // A poster is a track of one picture.
            if (track.pictures && (shown == null || track.samples > shown.samples)) shown = track;
        }
        double from = out.seconds;
        if (shown != null) {
            shown.beginAt(from);
            if (shown.first == 0) return null;
            from = (double) shown.firstShown / shown.mediaTick;
        }
        ByteArrayOutputStream all = new ByteArrayOutputStream(index.capacity() + 1024);
        int next = 0;
        for (Box part : parts) {
            if (part.name != TRACK) {
                copy(all, part);
                continue;
            }
            Track track = tracks.get(next++);
            if (track != shown) track.beginAt(from);
            if (track.first == 0) copy(all, part);
            else put(all, track.whole());
        }
        return box(INDEX, all);
    }

    private List<Box> inside(int from, int to) {
        List<Box> parts = new ArrayList<Box>();
        for (int at = from; at + 8 <= to; ) {
            long size = index.getInt(at) & 0xFFFFFFFFL;
            if (size < 8 || at + size > to) throw new IndexOutOfBoundsException();
            parts.add(new Box(index.getInt(at + 4), at, at + 8, (int) (at + size)));
            at += (int) size;
        }
        return parts;
    }

    private static Box one(List<Box> parts, int name) {
        for (Box part : parts) if (part.name == name) return part;
        return null;
    }

    private static Box needed(List<Box> parts, int name) {
        Box part = one(parts, name);
        if (part == null) throw new IndexOutOfBoundsException();
        return part;
    }

    /** How many a table says it lists, of so many bytes each; it must hold them. */
    private int count(Box table, int at, int each) {
        int count = index.getInt(table.body + at);
        if (count < 0 || table.body + at + 4 + (long) count * each > table.end) throw new IndexOutOfBoundsException();
        return count;
    }

    /** This box, one of those it holds said anew. */
    private byte[] with(Box of, Box old, byte[] anew) {
        ByteArrayOutputStream all = new ByteArrayOutputStream(of.end - of.start + 64);
        for (Box part : inside(of.body, of.end)) {
            if (part.start == old.start) put(all, anew);
            else copy(all, part);
        }
        return box(of.name, all);
    }

    private void copy(ByteArrayOutputStream to, Box part) {
        to.write(index.array(), part.start, part.end - part.start);
    }

    private static void put(ByteArrayOutputStream to, byte[] all) {
        to.write(all, 0, all.length);
    }

    private static void number(ByteArrayOutputStream to, int value) {
        for (int shift = 24; shift >= 0; shift -= 8) to.write(value >> shift);
    }

    private static ByteArrayOutputStream table(int version, int count, ByteArrayOutputStream lines) {
        ByteArrayOutputStream table = new ByteArrayOutputStream(8 + lines.size());
        number(table, version);
        number(table, count);
        put(table, lines.toByteArray());
        return table;
    }

    private static byte[] box(int name, ByteArrayOutputStream inside) {
        return ByteBuffer.allocate(8 + inside.size()).putInt(8 + inside.size()).putInt(name).put(inside.toByteArray()).array();
    }
}
