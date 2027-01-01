package fr.aurora.telephone.backend;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * A film that begins by itself at a given place, for a player that reads no place it is told (Google Photos, Hugo, 30
 * Dec 2026): the provider's own bytes, and a few of ours that say where things are ({@link ResumedMatroska},
 * {@link ResumedMp4}). Its times and its length stay the film's own. One thread reads it; any may cut it.
 */
public final class ResumedFilm {

    /** Whoever reads on until here has reached the end of the film. */
    static final int HOLE = 1024 * 1024;
    /** Whoever starts this near to its end jumped to what follows: Android reads by whole pages, from a little before. */
    private static final int BEFORE_NEXT = 256 * 1024;
    /** How Android's decoders call each sound, then how a film does: a Matroska one, an MP4 one. Any other is rare. */
    private static final String[][] SOUNDS = {
        {"audio/mp4a-latm", "A_AAC", "mp4a"},
        {"audio/ac3", "A_AC3", "ac-3"},
        {"audio/eac3", "A_EAC3", "ec-3"},
        {"audio/vnd.dts", "A_DTS", "dts"},
        {"audio/true-hd", "A_TRUEHD", "mlpa"},
        {"audio/mpeg", "A_MPEG/L3", ".mp3"},
        {"audio/mpeg-l2", "A_MPEG/L2"},
        {"audio/opus", "A_OPUS", "Opus"},
        {"audio/vorbis", "A_VORBIS"},
        {"audio/flac", "A_FLAC", "fLaC"},
    };

    /** So many bytes of ours, of the provider's, or of nothing. */
    private static final class Part {
        final long start;
        final long end;
        final byte[] ours;
        /** Where they are in the provider's film; -1: nowhere. */
        final long from;

        Part(long start, long length, byte[] ours, long from) {
            this.start = start;
            this.end = start + length;
            this.ours = ours;
            this.from = from;
        }
    }

    final FilmBytes film;
    final double seconds;
    private final List<Part> parts = new ArrayList<Part>();
    private final Set<String> sounds = new HashSet<String>();
    private String type;

    public ResumedFilm(String url, double seconds, String userAgent) {
        this(url, seconds, userAgent, FilmBytes.SILENT_MS);
    }

    ResumedFilm(String url, double seconds, String userAgent, int silentMs) {
        this.film = new FilmBytes(url, userAgent, silentMs);
        this.seconds = seconds;
    }

    /**
     * @param withinMs past which it gives up.
     * @return false for a film it cannot do it to: it is given as it is, by its own address.
     */
    public boolean prepare(final int withinMs) throws IOException {
        Thread late = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    Thread.sleep(withinMs);
                    close();
                } catch (InterruptedException ready) {
                    // Nothing to give up.
                }
            }
        }, "film-late");
        late.setDaemon(true);
        late.start();
        try {
            return begins();
        } finally {
            late.interrupt();
        }
    }

    private boolean begins() throws IOException {
        byte[] start = film.bytes(0, (int) Math.min(8, film.length()));
        if (start.length < 8) return false;
        if (Matroska.value(start, 0, 4) == 0x1A45DFA3) {
            type = "video/x-matroska";
            return new ResumedMatroska(this).prepare();
        }
        type = "video/mp4";
        return Matroska.value(start, 4, 4) == 0x66747970 && new ResumedMp4(this).prepare();
    }

    public String type() {
        return type;
    }

    /** Its sounds, as Android's decoders call them, in small letters. */
    public Set<String> sounds() {
        return sounds;
    }

    public long size() {
        return parts.isEmpty() ? 0 : parts.get(parts.size() - 1).end;
    }

    /** @return how many bytes were read; fewer than asked at the end of the film alone, then none. */
    public int read(long at, byte[] into, int length) throws IOException {
        int done = 0;
        for (Part part : parts) {
            if (done == length) break;
            if (at + done >= part.end) continue;
            int count = (int) Math.min(length - done, part.end - at - done);
            long inside = at + done - part.start;
            if (part.ours != null) System.arraycopy(part.ours, (int) inside, into, done, count);
            else if (part.from >= 0) film.read(part.from + inside, into, done, count);
            else if (done > 0 || part.end - at > BEFORE_NEXT) break;
            else Arrays.fill(into, 0, count, (byte) 0);
            done += count;
        }
        return done;
    }

    /** Lets the account go, until the next read. */
    public void rest() {
        film.rest();
    }

    public void close() {
        film.close();
    }

    /** @param name what the film calls one of its sounds. */
    void hears(String name) {
        for (String[] sound : SOUNDS) for (int i = 1; i < sound.length; i++) if (name.startsWith(sound[i])) sounds.add(sound[0]);
    }

    void add(byte[] ours) {
        parts.add(new Part(size(), ours.length, ours, -1));
    }

    void add(long from, long to) {
        parts.add(new Part(size(), to - from, null, from));
    }

    void addHole() {
        parts.add(new Part(size(), HOLE, null, -1));
    }
}
