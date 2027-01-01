package fr.aurora.telephone.backend;

import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.SequenceInputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * A film the page reads through the app, for what {@link FilmStart} writes in its start: the provider's own answer
 * otherwise, asked by the page's own identity from the place the page asks. One connection at a time, the last asked:
 * the account has one place. Its subtitles are read as it goes by ({@link FilmSubtitles}).
 */
public final class FilmRelay {

    /** The tracks come first, sometimes after a poster: past this, the film goes as it is. */
    private static final int LONGEST_START = 1024 * 1024;
    /** How a browser asks for a film it opens. */
    private static final String FROM_ITS_START = "bytes=0-";
    /**
     * The page asks for the film as soon as it has its tracks: later, it left, and the account's place goes, to the
     * channel opened next. Later still, the film is asked of its provider again.
     */
    private static final int KEPT_MS = 2_000;
    private static final String[] PASSED = {"Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Cache-Control"};

    /** What the provider answers, the film's start changed; or a film kept here ({@link KeptFilms}). */
    public static final class Answer {
        public final int status;
        public final String contentType;
        public final Map<String, String> headers = new LinkedHashMap<String, String>();
        /** -1 when the provider does not say it. */
        public final long length;
        /** To be closed: it holds the account's place. */
        public final InputStream body;

        Answer(int status, String contentType, long length, InputStream body) {
            this.status = status;
            this.contentType = contentType;
            this.length = length;
            this.body = body;
        }
    }

    /** What {@link #within} says in the place of its answer: nothing came for as long as it was to wait. */
    static final String SILENT = "{\"silent\":true}";

    /** What is read of a film's start, on a thread of its own: a provider that says nothing can only be waited for. */
    private static final class Reading extends FutureTask<String> {
        final int turn;
        final boolean counted;
        final String url;
        /** Its answer was given: asked again, the film is read anew. */
        volatile boolean taken;

        Reading(int turn, boolean counted, String url, Callable<String> reads) {
            super(reads);
            this.turn = turn;
            this.counted = counted;
            this.url = url;
        }
    }

    /** A film opened at its beginning, and what was read of it to know its tracks. */
    private final class Opened {
        final String url;
        final HttpURLConnection provider;
        final InputStream in;
        /** Of the page's own request, once it takes it. */
        private int turn;
        private byte[] head = new byte[64 * 1024];
        private int read;

        Opened(String url, HttpURLConnection provider) throws IOException {
            this.url = url;
            this.provider = provider;
            in = provider.getInputStream();
        }

        FilmStart start(int sound) throws IOException {
            FilmStart found = read == 0 ? null : FilmStart.in(head, read, sound);
            while (found == null && read < LONGEST_START) {
                if (read == head.length) head = Arrays.copyOf(head, 2 * read);
                int more = in.read(head, read, head.length - read);
                if (more < 0) break;
                heardAt = System.nanoTime();
                read += more;
                found = FilmStart.in(head, read, sound);
            }
            return found == null ? FilmStart.AS_IT_IS : found;
        }

        InputStream whole() {
            return new SequenceInputStream(new ByteArrayInputStream(head, 0, read), in);
        }
    }

    private final int keptMs;
    private int turn;
    private HttpURLConnection current;
    /** Its tracks were read, and the page is about to ask for it. */
    private Opened kept;
    /** The last one asked by {@link #within}. */
    private Reading reading;
    /** When the provider last said something, or was last asked ({@link System#nanoTime}). */
    private volatile long heardAt;
    private String changedUrl;
    private int changedSound;
    private FilmStart change = FilmStart.AS_IT_IS;
    private String subtitledUrl;
    /** Of the last film; null: it has none that can be read. */
    private FilmSubtitles subtitles;

    public FilmRelay() {
        this(KEPT_MS);
    }

    FilmRelay(int keptMs) {
        this.keptMs = keptMs;
    }

    /**
     * The film's sounds, as the page reads those of the PC ({@code AudioRelayFilmTracks}): it chooses one, then asks
     * for the film, which goes on with this very connection.
     *
     * @return null when the provider gives no film: asked for it, it says why.
     */
    public String tracks(String url, String userAgent) throws IOException {
        return tracks(begin(), url, userAgent);
    }

    private String tracks(int mine, String url, String userAgent) throws IOException {
        HttpURLConnection provider = connect(mine, url, FROM_ITS_START, userAgent);
        try {
            if (!fromItsStart(provider)) {
                provider.disconnect();
                return null;
            }
            Opened film = new Opened(url, provider);
            Map<String, Object> tracks = Json.object();
            tracks.put("audioTracks", film.start(0).sounds);
            subtitle(mine, film);
            keep(mine, film);
            return Json.write(tracks);
        } catch (IOException | RuntimeException e) {
            provider.disconnect();
            throw e;
        }
    }

    /**
     * How many sounds and subtitles a film has that the page could play by itself: it lists neither, Android's player
     * lists both. {@code kept}: nothing to choose from, the page asks for the film next, which goes on with this very
     * connection (a second one was 100 ms more before its first picture). Otherwise it goes at once: Android's player
     * opens its own, and the account has one place.
     *
     * @return null when the provider gives no film.
     */
    public String languages(String url, String userAgent) throws IOException {
        return languages(begin(), url, userAgent);
    }

    private String languages(int mine, String url, String userAgent) throws IOException {
        HttpURLConnection provider = connect(mine, url, FROM_ITS_START, userAgent);
        boolean kept = false;
        try {
            if (!fromItsStart(provider)) return null;
            Opened film = new Opened(url, provider);
            FilmStart start = film.start(0);
            if (start.sounds.size() < 2 && start.subtitles == 0) {
                keep(mine, film);
                kept = true;
            }
            Map<String, Object> found = Json.object();
            found.put("sounds", start.sounds.size());
            found.put("subtitles", start.subtitles);
            found.put("kept", kept);
            return Json.write(found);
        } finally {
            if (!kept) provider.disconnect();
        }
    }

    /**
     * {@link #languages} when {@code counted}, {@link #tracks} otherwise, for whoever may have better to do than wait for a
     * provider that takes the question, then sends nothing: {@link #SILENT} once nothing came for {@code patienceMs}. Asked
     * again, it waits on, on this very connection: a provider that is only slow is never asked twice. {@link #leave} gives
     * that connection back.
     */
    public String within(int patienceMs, boolean counted, String url, String userAgent) throws IOException {
        Reading reading = reading(counted, url, userAgent);
        long asked = System.nanoTime();
        while (true) {
            long now = System.nanoTime();
            long quietMs = TimeUnit.NANOSECONDS.toMillis(Math.min(now - asked, now - heardAt));
            if (quietMs >= patienceMs && !reading.isDone()) return SILENT;
            try {
                String said = reading.get(patienceMs - quietMs, TimeUnit.MILLISECONDS);
                reading.taken = true;
                return said;
            } catch (TimeoutException notYet) {
                // Silent, unless something of it came meanwhile.
            } catch (ExecutionException failed) {
                reading.taken = true;
                throw new IOException(failed.getCause());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new InterruptedIOException();
            }
        }
    }

    private synchronized Reading reading(boolean counted, String url, String userAgent) {
        Reading last = reading;
        // Answered since it was said silent, its answer waits here for whoever asks again.
        boolean goesOn = last != null && last.turn == turn && !last.taken;
        if (goesOn && last.counted == counted && last.url.equals(url)) return last;
        int mine = begin();
        reading = new Reading(mine, counted, url, () -> counted ? languages(mine, url, userAgent) : tracks(mine, url, userAgent));
        Thread reads = new Thread(reading, "film-start");
        reads.setDaemon(true);
        reads.start();
        return reading;
    }

    /** The page leaves a film whose provider says nothing: the account's place goes at once, to what it opens next. */
    public synchronized void leave(String url) {
        if (reading != null && reading.turn == turn && reading.url.equals(url)) begin();
    }

    private static boolean fromItsStart(HttpURLConnection provider) throws IOException {
        int status = provider.getResponseCode();
        return status == 200 || status == 206 && FilmConnection.startOf(provider.getHeaderField("Content-Range")) == 0;
    }

    /**
     * What went by of the film's subtitles since {@code after}, as the page reads those of the PC
     * ({@code AudioRelaySubtitlesUpdate}).
     *
     * @return null when another film is read now, or when this one has none that can be read.
     */
    public String subtitles(String url, int after) {
        FilmSubtitles read = subtitlesOf(url);
        return read == null ? null : read.since(after);
    }

    /** One of its pictures, by the number its line gives, as a PNG; null when it is not kept (any more). */
    public byte[] subtitlePicture(int id) {
        FilmSubtitles read;
        synchronized (this) {
            read = subtitles;
        }
        return read == null ? null : read.png(id);
    }

    /**
     * @param sound the place, among its sounds, of the one to play.
     * @param range the page's own header, null from the start.
     * @param userAgent the page's own.
     */
    public Answer open(String url, int sound, String range, String userAgent) throws IOException {
        Opened ready = claim(url, range);
        int mine = ready == null ? begin() : ready.turn;
        HttpURLConnection provider = ready == null ? connect(mine, url, range, userAgent) : ready.provider;
        try {
            int status = provider.getResponseCode();
            if (!isLast(mine)) throw new IOException("Another place of a film was asked");
            boolean film = status == 200 || status == 206;
            InputStream body = new ByteArrayInputStream(new byte[0]);
            if (film) {
                long start = status == 206 ? FilmConnection.startOf(provider.getHeaderField("Content-Range")) : 0;
                Opened opened = ready != null || start != 0 ? ready : new Opened(url, provider);
                if (opened != null) {
                    remember(mine, url, sound, opened.start(sound));
                    subtitle(mine, opened);
                }
                FilmSubtitles read = subtitlesOf(url);
                FilmBlocks blocks = read == null || read.isEmpty() ? null : new FilmBlocks(read, start == 0);
                body = new Body(opened == null ? provider.getInputStream() : opened.whole(), provider, start, changeOf(url, sound), blocks);
            }
            Answer answer = new Answer(status, provider.getContentType(), film ? provider.getContentLengthLong() : 0, body);
            for (String name : PASSED) {
                String value = provider.getHeaderField(name);
                if (value != null) answer.headers.put(name, value);
            }
            if (!film) provider.disconnect();
            return answer;
        } catch (IOException | RuntimeException e) {
            provider.disconnect();
            throw e;
        }
    }

    /** The one before is let go first: a jump in the film is a new connection. */
    private synchronized int begin() {
        if (current != null) current.disconnect();
        current = null;
        kept = null;
        return ++turn;
    }

    private synchronized boolean isLast(int mine) {
        return mine == turn;
    }

    private synchronized void hold(int mine, HttpURLConnection connection) throws IOException {
        if (mine != turn) throw new IOException("Another place of a film was asked");
        current = connection;
        heardAt = System.nanoTime();
    }

    private synchronized void keep(int mine, final Opened film) throws IOException {
        if (mine != turn) throw new IOException("Another place of a film was asked");
        kept = film;
        Thread leaving = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    Thread.sleep(keptMs);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
                letGo(film);
            }
        }, "film-kept");
        leaving.setDaemon(true);
        leaving.start();
    }

    private synchronized void letGo(Opened film) {
        if (kept != film) return;
        kept = null;
        current = null;
        film.provider.disconnect();
    }

    /** The film whose tracks were just read, for whoever asks for it from its beginning; null: ask the provider. */
    private synchronized Opened claim(String url, String range) {
        Opened film = kept;
        if (film == null || !film.url.equals(url) || !FROM_ITS_START.equals(range)) return null;
        kept = null;
        film.turn = ++turn;
        return film;
    }

    private HttpURLConnection connect(int mine, String url, String range, String userAgent) throws IOException {
        HttpURLConnection provider = FilmConnection.open(url, range, userAgent, URL::openConnection, connection -> hold(mine, connection));
        heardAt = System.nanoTime();
        return provider;
    }

    /** Kept for the last film only: the page may ask again for a piece of its start. */
    private synchronized void remember(int mine, String url, int sound, FilmStart found) {
        if (mine != turn) return;
        changedUrl = url;
        changedSound = sound;
        change = found;
    }

    private synchronized FilmStart changeOf(String url, int sound) {
        return url.equals(changedUrl) && sound == changedSound ? change : FilmStart.AS_IT_IS;
    }

    /** Kept for the last film only: a jump in it, or another of its sounds, goes on with the lines already read. */
    private synchronized void subtitle(int mine, Opened film) {
        if (mine != turn || film.url.equals(subtitledUrl) && subtitles != null) return;
        subtitledUrl = film.url;
        subtitles = FilmSubtitles.in(film.head, film.read);
    }

    private synchronized FilmSubtitles subtitlesOf(String url) {
        return url.equals(subtitledUrl) ? subtitles : null;
    }

    private static final class Body extends FilterInputStream {
        private final HttpURLConnection provider;
        private final FilmStart change;
        /** Null: none of its subtitles can be read. */
        private FilmBlocks blocks;
        private long position;

        Body(InputStream in, HttpURLConnection provider, long position, FilmStart change, FilmBlocks blocks) {
            super(in);
            this.provider = provider;
            this.position = position;
            this.change = change;
            this.blocks = blocks;
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) < 0 ? -1 : one[0] & 0xFF;
        }

        @Override
        public int read(byte[] into, int offset, int length) throws IOException {
            int read = super.read(into, offset, length);
            // Before its start is changed: they are read as the film has them.
            subtitles(into, offset, read);
            if (read > 0) {
                change.over(into, offset, read, position);
                position += read;
            }
            return read;
        }

        /** Broken in any way, they never stop the film. */
        private void subtitles(byte[] from, int offset, int read) {
            if (blocks == null) return;
            try {
                if (read < 0) blocks.end();
                else blocks.pass(from, offset, read);
            } catch (RuntimeException broken) {
                blocks = null;
            }
        }

        @Override
        public long skip(long count) {
            return 0;
        }

        /** Cut first: closing alone reads on, to use the connection again, and keeps the account's place meanwhile. */
        @Override
        public void close() throws IOException {
            provider.disconnect();
            super.close();
        }
    }
}
