package fr.aurora.telephone.backend;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.regex.Pattern;

/**
 * One film brought whole to the phone, by as many connections as it takes.
 *
 * <p>The file itself says how far it came: nothing else has to be written as it goes, and the app may be killed at
 * any byte. Nothing the provider answers erases it either: a refusal, a page in the place of the film, another file
 * at the same address, a full disk leave it there for a later try.
 *
 * <p>Each connection asks for the last bytes again, and compares them before it adds a single one. A server that
 * cannot resume sends the film from its start: all of it is compared, then what follows is added, where Google's own
 * downloader throws away what it had.
 *
 * <p>A connection that became slow is left for another one: {@link FilmPace}.
 */
public final class FilmDownload {

    public enum End {
        /** Whole, and under its name. */
        DONE,
        /** By {@link #stop}. */
        STOPPED,
        /** Out of reach, or cut several times in a row without coming any further. */
        CUT,
        /** The provider says no: {@link #refusal}. */
        REFUSED,
        /** A page came in its place (« account expired »). */
        NOT_A_FILM,
        /** Its address now gives another one. */
        ANOTHER_FILE,
        /** The phone needs {@link #needed} free. */
        NO_ROOM,
        /** The phone refuses to write it, with room to spare. */
        DISK
    }

    /** What it needs of the phone. */
    public interface Phone {
        long freeBytes();

        default URLConnection open(URL place) throws IOException {
            return place.openConnection();
        }

        /** To be given back at the next try. Said before the first byte of a film is written. */
        void sizeKnown(long bytes) throws IOException;
    }

    /** Asked again and compared: two films do not share them at the same place. */
    static final int COMPARED = 256 * 1024;
    /** Always left to the phone. Something else may fill it meanwhile: at half, the download stops. */
    static final long LEFT_FREE = 2L * 1024 * 1024 * 1024;
    private static final int LOOKED = 32 * 1024 * 1024;
    /** A server that gives less at each connection could go on forever. */
    private static final int MOVED = 64 * 1024;
    private static final int TRIES = 3;
    private static final int STARTS_OVER = 2;
    /** After a cut or a refusal: the provider may still count the connection it cut. */
    private static final int CUT_MS = 5_000;
    /** After an answer shorter than the film, given whole, or a connection left from here: the provider cut nothing. */
    private static final int LIMIT_MS = 1_000;
    /** Enough to tell a page from a film. */
    private static final int HEAD = 512;
    private static final Pattern TEXT = Pattern.compile("mpegurl|html|json|xml|text/", Pattern.CASE_INSENSITIVE);

    /** The phone, not the provider. */
    private static final class DiskException extends IOException {
        private static final long serialVersionUID = 1L;

        DiskException(IOException cause) {
            super(cause);
        }
    }

    private final String url;
    private final String userAgent;
    private final File part;
    private final File film;
    private final Phone phone;
    private final boolean patient;
    private final int looked;
    private final FilmPace pace;

    private volatile long kept;
    private volatile long total;
    private volatile int refusal;
    private volatile long needed;
    private volatile boolean resumes = true;

    /** Its last bytes are not those of the film: it is compared from its start. */
    private boolean wholeAgain;
    private int startsOver;
    private int pause;

    private boolean stopped;
    private HttpURLConnection current;

    /**
     * @param part what is already here of it, or nothing yet; its folder exists.
     * @param film its name once whole.
     * @param total its size, as {@link Phone#sizeKnown} said it; 0 when nothing did.
     */
    public FilmDownload(String url, String userAgent, File part, File film, long total, Phone phone) {
        this(url, userAgent, part, film, total, phone, true, LOOKED, new FilmPace());
    }

    FilmDownload(
        String url, String userAgent, File part, File film, long total, Phone phone, boolean patient, int looked, FilmPace pace
    ) {
        this.url = url;
        this.userAgent = userAgent;
        this.part = part;
        this.film = film;
        this.total = total;
        this.phone = phone;
        this.patient = patient;
        this.looked = looked;
        this.pace = pace;
        kept = part.length();
    }

    /** How much of it is here. */
    public long kept() {
        return kept;
    }

    /** 0 as long as the provider has not said it. */
    public long total() {
        return total;
    }

    /** What the provider answered instead, as HTTP says it. */
    public int refusal() {
        return refusal;
    }

    public long needed() {
        return needed;
    }

    /** False once its server said it cannot: stopped, all of it would come again. */
    public boolean resumes() {
        return resumes;
    }

    /** From any thread but the screen's: it lets go of the account's place at once. */
    public synchronized void stop() {
        stopped = true;
        if (current != null) current.disconnect();
        notifyAll();
    }

    /** Once, on a thread of its own: it returns when there is nothing more to try. */
    public End bring() {
        boolean came = false;
        int still = 0;
        while (true) {
            long before = kept;
            End end = null;
            pause = CUT_MS;
            try {
                end = isStopped() ? End.STOPPED : ask();
            } catch (DiskException refused) {
                end = phone.freeBytes() < LEFT_FREE / 2 ? noRoom(total) : End.DISK;
            } catch (IOException | RuntimeException cut) {
                // Asked again, from where it is.
            }
            if (end != End.DONE && isStopped()) return End.STOPPED;
            // Refused at once, it is said. Refused after it was coming, it is asked again like a cut.
            if (end != null && !(end == End.REFUSED && came)) return end;
            came |= kept > before;
            still = kept - before >= MOVED ? 0 : still + 1;
            if (still == TRIES || startsOver > STARTS_OVER) return end == null ? End.CUT : end;
            rest();
        }
    }

    /** One connection; null: another one is needed. */
    private End ask() throws IOException {
        // The app was killed between its last byte and its name.
        if (total > 0 && kept == total) return named();
        long from = wholeAgain ? 0 : Math.max(0, kept - COMPARED);
        HttpURLConnection provider = FilmConnection.open(url, from == 0 ? null : "bytes=" + from + "-", userAgent, phone::open, this::hold);
        try {
            // Stopped while it opened, when there was nothing to cut yet.
            if (isStopped()) return End.STOPPED;
            int status = provider.getResponseCode();
            long size = sizeOf(provider);
            // It is shorter than that, or the server takes no place at all.
            if (status == 416 && from > 0) return size >= 0 && isAnother(size) ? End.ANOTHER_FILE : fromItsStart();
            if (status != 200 && status != 206) {
                refusal = status;
                return End.REFUSED;
            }
            long start = status == 206 ? FilmConnection.startOf(provider.getHeaderField("Content-Range")) : 0;
            if (start != from && start != 0) throw new IOException("Not the place asked");
            // Left without that, it would come from its start again.
            resumes = status == 206 || from == 0 && "bytes".equalsIgnoreCase(provider.getHeaderField("Accept-Ranges"));
            pace.watch(provider, resumes ? size - start : 0);
            return take(provider, start, size, status == 206);
        } finally {
            if (pace.unwatch()) pause = LIMIT_MS;
            provider.disconnect();
        }
    }

    private End take(HttpURLConnection provider, long start, long size, boolean piece) throws IOException {
        InputStream in = provider.getInputStream();
        byte[] bytes = new byte[64 * 1024];
        int read = in.readNBytes(bytes, 0, HEAD);
        if (start == 0 && (read == 0 ? size <= 0 : isAPage(provider.getContentType(), bytes, read))) return End.NOT_A_FILM;
        if (phone.freeBytes() < Math.max(0, size - kept) + LEFT_FREE) return noRoom(size);

        long before = kept;
        long at = start;
        long look = at + looked;
        boolean proven = false;
        byte[] here = new byte[bytes.length];
        try (RandomAccessFile file = opened()) {
            for (; read > 0; read = next(in, bytes)) {
                int known = (int) Math.min(read, Math.max(0, kept - at));
                int same = same(file, at, bytes, here, known);
                if (same < known) {
                    if (isAnother(size)) return End.ANOTHER_FILE;
                    if (start > 0) return fromItsStart();
                    // The film was replaced: what both have in common stays, and the new one goes on from there.
                    shorten(file, at + same);
                }
                if (!proven && at + read >= kept) proven = believe(size);
                if (read > same) write(file, at + same, bytes, same, read - same);
                at += read;
                if (at >= look) {
                    look = at + looked;
                    if (phone.freeBytes() < LEFT_FREE / 2) return noRoom(size);
                }
            }
        }
        // stop() may end an answer as if it were whole, and so may a cut.
        if (isStopped() || at - start < provider.getContentLengthLong()) throw new IOException("Cut");
        // The film as it is now, whole, is shorter than what is here.
        if (at < kept && at == size) return End.ANOTHER_FILE;
        long whole = size >= 0 ? size : total >= at ? total : 0;
        // A size nobody says: a piece proves nothing of what follows it, until one comes that adds nothing.
        if (at < kept || (whole > 0 ? at != whole : piece && at > before)) {
            pause = LIMIT_MS;
            return null;
        }
        return named();
    }

    private int next(InputStream in, byte[] bytes) throws IOException {
        pace.waits(System.nanoTime());
        int read = in.read(bytes);
        pace.came(read, System.nanoTime());
        return read;
    }

    /** Its bytes differ. Only a film of the same size takes its place, or one so big that a clip had come first. */
    private boolean isAnother(long size) {
        return total > 0 && size != total && size <= Math.max(total, 10 * kept);
    }

    private End fromItsStart() {
        wholeAgain = true;
        startsOver++;
        pause = 0;
        return null;
    }

    private End noRoom(long size) {
        needed = Math.max(0, size - kept) + LEFT_FREE;
        return End.NO_ROOM;
    }

    /** All that is here was compared: this answer is the film's, and so is the size it says. */
    private boolean believe(long size) throws DiskException {
        wholeAgain = false;
        if (size > 0 && size != total) {
            try {
                phone.sizeKnown(size);
            } catch (IOException e) {
                throw new DiskException(e);
            }
            total = size;
        }
        return true;
    }

    // -------------------------------------------------------------- the answer
    /** -1 when it is not said. */
    private static long sizeOf(HttpURLConnection provider) {
        String range = provider.getHeaderField("Content-Range");
        if (range == null) return provider.getContentLengthLong();
        try {
            return Long.parseLong(range.substring(range.indexOf('/') + 1).trim());
        } catch (NumberFormatException unsaid) {
            return -1;
        }
    }

    /** Some providers call their films « text/html »: a film has control bytes in its first ones, a page has none. */
    private static boolean isAPage(String type, byte[] bytes, int length) {
        if (type == null || !TEXT.matcher(type).find()) return false;
        for (int i = 0; i < length; i++) {
            if (bytes[i] >= 0 && (bytes[i] < 9 || bytes[i] > 13 && bytes[i] < 32)) return false;
        }
        return true;
    }

    // ---------------------------------------------------------------- the file
    private RandomAccessFile opened() throws DiskException {
        try {
            return new RandomAccessFile(part, "rw");
        } catch (IOException e) {
            throw new DiskException(e);
        }
    }

    /** How many of these bytes are the film's here, from its place {@code at} on. */
    private static int same(RandomAccessFile file, long at, byte[] bytes, byte[] here, int length) throws DiskException {
        if (length == 0) return 0;
        try {
            file.seek(at);
            file.readFully(here, 0, length);
        } catch (IOException e) {
            throw new DiskException(e);
        }
        int differs = Arrays.mismatch(here, 0, length, bytes, 0, length);
        return differs < 0 ? length : differs;
    }

    private void write(RandomAccessFile file, long at, byte[] bytes, int from, int length) throws DiskException {
        try {
            file.seek(at);
            file.write(bytes, from, length);
        } catch (IOException e) {
            // A part of them may be there: they are the film's.
            kept = part.length();
            throw new DiskException(e);
        }
        kept = at + length;
    }

    private void shorten(RandomAccessFile file, long length) throws DiskException {
        try {
            file.setLength(length);
        } catch (IOException e) {
            throw new DiskException(e);
        }
        kept = length;
    }

    /** On the disk for good before its name says it is whole. */
    private End named() throws DiskException {
        try {
            try (RandomAccessFile file = new RandomAccessFile(part, "rw")) {
                file.getFD().sync();
            }
            Files.move(part.toPath(), film.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            throw new DiskException(e);
        }
        total = kept;
        return End.DONE;
    }

    // ---------------------------------------------------------------- the stop
    private synchronized void hold(HttpURLConnection connection) throws IOException {
        if (stopped) throw new IOException("Stopped");
        current = connection;
    }

    private synchronized boolean isStopped() {
        return stopped;
    }

    private synchronized void rest() {
        long until = System.nanoTime() + (patient ? pause : pause / 100) * 1_000_000L;
        try {
            for (long left; !stopped && (left = (until - System.nanoTime()) / 1_000_000L) > 0; ) wait(left);
        } catch (InterruptedException e) {
            stopped = true;
            Thread.currentThread().interrupt();
        }
    }
}
