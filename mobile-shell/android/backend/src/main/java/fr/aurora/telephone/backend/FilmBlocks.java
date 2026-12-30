package fr.aurora.telephone.backend;

/**
 * A Matroska film going by, piece after piece, on its way to the page: the packets of its subtitles are kept as they
 * pass ({@link FilmSubtitles}), everything else goes by unread. One for each connection. From the middle of a film, it
 * waits for the next cluster, which says the time: a few seconds of film at most.
 */
final class FilmBlocks {

    private static final int SEGMENT = 0x18538067;
    private static final int CLUSTER = 0x1F43B675;
    private static final int TIME = 0xE7;
    private static final int GROUP = 0xA0;
    private static final int BLOCK = 0xA1;
    private static final int SIMPLE_BLOCK = 0xA3;
    private static final int LASTS = 0x9B;
    private static final int TOP_LEVEL = 0x1000000;
    /** No subtitle is longer. */
    private static final int LONGEST = 4 * 1024 * 1024;

    private final FilmSubtitles subtitles;
    /** The start of a piece: its number and its size, and for a block its track, its time and its flags. */
    private final byte[] head = new byte[32];
    private int had;
    private long skipped;
    /** What is being taken, for the piece {@link #taking}. */
    private byte[] taken;
    private int filled;
    private int taking;
    /** In the middle of anything: only a cluster says where it is. */
    private boolean lost;
    /** Four bytes of a picture may look like a cluster: its first piece tells. */
    private boolean unsure;
    private int last;
    private long clusterAt = -1;
    /** The subtitle whose length may still come: it follows its block. */
    private FilmTrack track;
    private byte[] packet;
    private long at;
    private long lasts = -1;

    FilmBlocks(FilmSubtitles subtitles, boolean fromTheStart) {
        this.subtitles = subtitles;
        lost = !fromTheStart;
    }

    void pass(byte[] film, int offset, int length) {
        int end = offset + length;
        while (offset < end) {
            if (skipped > 0) {
                int by = (int) Math.min(skipped, end - offset);
                skipped -= by;
                offset += by;
            } else if (taken != null) {
                int by = Math.min(taken.length - filled, end - offset);
                System.arraycopy(film, offset, taken, filled, by);
                filled += by;
                offset += by;
                if (filled == taken.length) whole();
            } else if (lost) {
                last = last << 8 | film[offset++] & 0xFF;
                if (last == CLUSTER) found();
            } else {
                head[had++] = film[offset++];
                begun();
            }
        }
    }

    /** The film's end: nothing more follows its last subtitle. */
    void end() {
        send();
    }

    private void lose() {
        had = 0;
        last = 0;
        lost = true;
        unsure = false;
        packet = null;
    }

    private void found() {
        lost = false;
        for (had = 0; had < 4; had++) head[had] = (byte) (CLUSTER >> 24 - 8 * had);
    }

    private void begun() {
        Matroska part = Matroska.at(head, 0, had);
        if (part == null) return;
        if (!part.valid || unsure && !startsACluster(part.id)) {
            lose();
            return;
        }
        if (part.id == BLOCK || part.id == SIMPLE_BLOCK) {
            block(part);
            return;
        }
        had = 0;
        unsure = part.id == CLUSTER;
        if (part.id == SEGMENT || part.id == CLUSTER || part.id == GROUP) {
            // What they hold follows, piece after piece.
            send();
            if (part.id == CLUSTER) clusterAt = -1;
            return;
        }
        if (part.end == Matroska.UNKNOWN) {
            lose();
            return;
        }
        if (part.id >= TOP_LEVEL) send();
        int size = (int) Math.min(part.end - part.body, Integer.MAX_VALUE);
        if ((part.id == TIME || part.id == LASTS) && size > 0 && size <= 8) take(part.id, size);
        else skipped = part.end - part.body;
    }

    /** Its time, or what may come before it. */
    private static boolean startsACluster(int id) {
        return id == TIME || id == CLUSTER || id == 0xEC || id == 0xBF || id == 0xA7 || id == 0xAB || id == 0x5854;
    }

    private void block(Matroska part) {
        if (part.end == Matroska.UNKNOWN) {
            lose();
            return;
        }
        long size = part.end - part.body;
        if (had == part.body && size > 0) return;
        int wide = size == 0 ? 9 : Matroska.width(head[part.body]);
        int from = part.body + wide + 3;
        boolean broken = wide > 8 || size < wide + 3;
        if (!broken && had < from) return;
        if (part.id == SIMPLE_BLOCK) {
            send();
            lasts = -1;
        }
        long left = part.end - had;
        FilmTrack of = null;
        if (!broken && clusterAt >= 0) {
            long number = head[part.body] & 0xFF >> wide;
            for (int i = part.body + 1; i < from - 3; i++) number = number << 8 | head[i] & 0xFF;
            // Several pieces in one block: never a subtitle.
            if ((head[from - 1] & 6) == 0) of = subtitles.track(number);
            at = clusterAt + (short) (head[from - 3] << 8 | head[from - 2] & 0xFF);
        }
        had = 0;
        unsure = false;
        if (of == null || left <= 0 || left > LONGEST) {
            skipped = left;
            return;
        }
        track = of;
        take(BLOCK, (int) left);
    }

    private void take(int id, int size) {
        taking = id;
        taken = new byte[size];
        filled = 0;
    }

    private void whole() {
        byte[] all = taken;
        taken = null;
        if (taking == BLOCK) packet = all;
        else if (taking == LASTS) lasts = Matroska.value(all, 0, all.length);
        else clusterAt = Matroska.value(all, 0, all.length);
    }

    private void send() {
        if (packet != null) subtitles.add(track, at, lasts, packet);
        packet = null;
        lasts = -1;
    }
}
