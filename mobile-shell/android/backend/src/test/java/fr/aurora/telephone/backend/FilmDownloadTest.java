package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import fr.aurora.telephone.backend.FilmDownload.End;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URL;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Queue;
import java.util.Random;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;

/** A film brought whole to the phone: cut, refused, replaced or short of room, nothing of what is here is lost. */
public class FilmDownloadTest {
    private static final String AGENT = "Mozilla/5.0 (Linux; Android 17) Chrome/161.0.0.0 Mobile";
    private static final byte[] FILM = noise(1, 1_500_000);
    /** What an earlier try left of it. */
    private static final int HERE = 1_000_000;
    private static final long ROOM = FilmDownload.LEFT_FREE;
    private static final String START = "from its start";
    private static final long SECOND = TimeUnit.SECONDS.toNanos(1);
    private static final long MB = 1024 * 1024;
    private static final long FAR = 100_000 * MB;

    public void testAFilmComesWholeAndTakesItsNameLast() throws Exception {
        // As some providers send them: called a page, it is told by its bytes.
        try (Bench bench = new Bench(new Answer(FILM).as("text/html"), 0)) {
            FilmDownload download = bench.download(0);
            assertEquals("whole", End.DONE, download.bring());
            bench.isWhole(FILM);
            assertEquals("asked once", Arrays.asList(START), bench.asked);
            assertEquals("as the page asks", AGENT, bench.agent);
            assertEquals("its size, said once", Arrays.asList(1_500_000L), bench.sizes);
            assertEquals("before its first byte", 0L, bench.hereAtItsSize);
            assertEquals("kept", 1_500_000L, download.kept());
            assertEquals("total", 1_500_000L, download.total());
        }
    }

    public void testCutAgainAndAgainItGoesOnFromWhereItWas() throws Exception {
        try (Bench bench = new Bench(new Answer(FILM).cutAfter(400_000), 0)) {
            assertEquals("whole in the end", End.DONE, bench.download(0).bring());
            bench.isWhole(FILM);
            assertEquals("its last bytes again", "bytes=137856-", bench.asked.get(1));
            assertEquals("and those that follow", "bytes=275712-", bench.asked.get(2));
            assertEquals("its size, said once", Arrays.asList(1_500_000L), bench.sizes);
        }
    }

    public void testStoppedItLetsGoAndIsTakenUpLater() throws Exception {
        try (Bench bench = new Bench(new Answer(FILM), 0)) {
            Answer slow = new Answer(FILM).slowAfter(600_000);
            bench.next.add(slow);
            FilmDownload download = bench.download(0);
            FutureTask<End> coming = new FutureTask<>(download::bring);
            Thread thread = new Thread(coming);
            thread.setDaemon(true);
            thread.start();
            long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
            while (download.kept() < 600_000 && System.nanoTime() < until) Thread.sleep(5);
            download.stop();
            assertEquals("at once", End.STOPPED, coming.get(5, TimeUnit.SECONDS));
            assertTrue("the account's place is free", slow.letGo.await(5, TimeUnit.SECONDS));
            long kept = download.kept();
            assertTrue("what came is here", kept >= 600_000 && kept < FILM.length);
            bench.holds(FILM, (int) kept);

            FilmDownload never = bench.download(download.total());
            never.stop();
            assertEquals("stopped before it starts", End.STOPPED, never.bring());
            FilmDownload opening = bench.download(download.total());
            bench.opener = place -> new HttpURLConnection(place) {
                @Override
                public int getResponseCode() {
                    opening.stop();
                    return 200;
                }

                @Override
                public InputStream getInputStream() {
                    return new ByteArrayInputStream(FILM);
                }

                @Override
                public void connect() {}

                @Override
                public void disconnect() {}

                @Override
                public boolean usingProxy() {
                    return false;
                }
            };
            assertEquals("stopped as its connection opens", End.STOPPED, opening.bring());
            assertEquals("no byte more", kept, opening.kept());
            bench.opener = URL::openConnection;
            assertEquals("later", End.DONE, bench.download(download.total()).bring());
            assertEquals("from where it was", Arrays.asList(START, "bytes=" + (kept - FilmDownload.COMPARED) + "-"), bench.asked);
            bench.isWhole(FILM);
        }
    }

    public void testAServerThatCannotResumeLosesNothing() throws Exception {
        try (Bench bench = new Bench(new Answer(FILM).fromItsStart().cutAfter(500_000), HERE)) {
            assertEquals("never as far as before", End.CUT, bench.download(FILM.length).bring());
            bench.holds(FILM, HERE);
            bench.usual = new Answer(FILM).fromItsStart();
            assertEquals("whole", End.DONE, bench.download(FILM.length).bring());
            bench.isWhole(FILM);
        }
    }

    public void testWhatIsNotTheFilmErasesNothing() throws Exception {
        Answer page = new Answer("<html>Account expired</html>".getBytes(StandardCharsets.UTF_8)).as("text/html").fromItsStart();
        byte[] itsStart = Arrays.copyOf(FILM, 500_000);
        assertEquals("refused", 403, stays(End.REFUSED, new Answer(FILM).refused(403)).refusal());
        stays(End.NOT_A_FILM, page);
        stays(End.ANOTHER_FILE, new Answer(noise(2, 300_000)).fromItsStart());
        stays(End.ANOTHER_FILE, new Answer(noise(2, 300_000)));
        stays(End.ANOTHER_FILE, new Answer(noise(2, 2_000_000)));
        stays(End.ANOTHER_FILE, new Answer(itsStart).fromItsStart());
        stays(End.ANOTHER_FILE, new Answer(itsStart));
        try (Bench bench = new Bench(page, 0)) {
            assertEquals("a page, and nothing here", End.NOT_A_FILM, bench.download(0).bring());
            assertTrue("nothing is written of it", !bench.part.exists());
        }
    }

    /** Asked for once, and everything here stays. */
    private static FilmDownload stays(End end, Answer answer) throws Exception {
        try (Bench bench = new Bench(answer, HERE)) {
            FilmDownload download = bench.download(FILM.length);
            assertEquals("the end", end, download.bring());
            assertEquals("asked once", 1, bench.asked.size());
            bench.holds(FILM, HERE);
            return download;
        }
    }

    public void testAFilmReplacedByAnotherIsTheNewOne() throws Exception {
        byte[] other = noise(3, FILM.length);
        System.arraycopy(FILM, 0, other, 0, 600_000);
        try (Bench bench = new Bench(new Answer(other), HERE)) {
            assertEquals("of the same size", End.DONE, bench.download(FILM.length).bring());
            assertEquals("compared from its start", Arrays.asList("bytes=737856-", START), bench.asked);
            bench.isWhole(other);
        }
        // A clip came first, of a film that was not there yet: nothing of it is the film's.
        byte[] film = noise(4, FILM.length);
        try (Bench bench = new Bench(new Answer(film), 50_000)) {
            assertEquals("the film takes its place", End.DONE, bench.download(60_000).bring());
            bench.isWhole(film);
            assertEquals("and its size", Arrays.asList(1_500_000L), bench.sizes);
        }
    }

    public void testThePhoneKeepsItsRoom() throws Exception {
        try (Bench bench = new Bench(new Answer(FILM), HERE)) {
            bench.free = new long[] {ROOM + 499_999};
            FilmDownload download = bench.download(FILM.length);
            assertEquals("one byte short", End.NO_ROOM, download.bring());
            assertEquals("what it needs", ROOM + 500_000, download.needed());
            bench.holds(FILM, HERE);
            bench.free = new long[] {ROOM + 500_000};
            assertEquals("just enough", End.DONE, bench.download(FILM.length).bring());
            bench.isWhole(FILM);
        }
        try (Bench bench = new Bench(new Answer(FILM), 0)) {
            // Something else fills the phone while it comes.
            bench.free = new long[] {2 * ROOM, ROOM / 2 - 1};
            FilmDownload download = bench.download(0);
            assertEquals("the room goes", End.NO_ROOM, download.bring());
            assertTrue("before the end", download.kept() >= Bench.LOOKED && download.kept() < FILM.length);
            assertEquals("what is left of it", ROOM + FILM.length - download.kept(), download.needed());
            bench.holds(FILM, (int) download.kept());
        }
        try (Bench bench = new Bench(new Answer(FILM), 0)) {
            assertTrue("its folder is gone", bench.folder.delete());
            assertEquals("room to spare, and yet", End.DISK, bench.download(0).bring());
        }
    }

    public void testRefusedAfterACutItIsAskedAgain() throws Exception {
        for (int refusals = 2; refusals <= 3; refusals++) {
            try (Bench bench = new Bench(new Answer(FILM), 0)) {
                bench.next.add(new Answer(FILM).cutAfter(400_000));
                for (int i = 0; i < refusals; i++) bench.next.add(new Answer(FILM).refused(403));
                assertEquals(refusals + " refusals", refusals == 2 ? End.DONE : End.REFUSED, bench.download(0).bring());
                assertEquals("asked, " + refusals, 4, bench.asked.size());
                if (refusals == 2) bench.isWhole(FILM);
                else bench.holds(FILM, 400_000);
            }
        }
    }

    public void testCutWithoutComingAnyFurtherItStops() throws Exception {
        try (Bench bench = new Bench(new Answer(FILM).cutAfter(0), 0)) {
            assertEquals("nothing comes", End.CUT, bench.download(0).bring());
            assertEquals("three times", 3, bench.asked.size());
        }
    }

    public void testASizeNobodySaysIsFoundAtItsEnd() throws Exception {
        try (Bench bench = new Bench(new Answer(FILM).unsized(), 0)) {
            FilmDownload download = bench.download(0);
            assertEquals("whole at once", End.DONE, download.bring());
            assertEquals("asked once", 1, bench.asked.size());
            bench.isWhole(FILM);
            assertEquals("its size, once whole", 1_500_000L, download.total());
        }
        try (Bench bench = new Bench(new Answer(FILM).unsized(), 0)) {
            bench.next.add(new Answer(FILM).unsized().cutAfter(700_000));
            assertEquals("cut, then to its end", End.DONE, bench.download(0).bring());
            bench.isWhole(FILM);
            assertEquals("until a piece adds nothing", 3, bench.asked.size());
            assertEquals("asked at its end", "bytes=1237856-", bench.asked.get(2));
        }
    }

    public void testKilledBeforeItsNameItAsksForNothing() throws Exception {
        try (Bench bench = new Bench(new Answer(FILM), FILM.length)) {
            assertEquals("whole", End.DONE, bench.download(FILM.length).bring());
            assertEquals("asked", 0, bench.asked.size());
            bench.isWhole(FILM);
        }
    }

    public void testAConnectionIsLeftOnlyOnceItBecameSlow() {
        FilmPace pace = new FilmPace();
        assertEquals("half as fast", 36, leftAt(pace, FAR, MB, 30, MB / 10, 1));
        assertEquals("the next one starts no faster", 0, leftAt(pace, FAR, 2 * MB / 3, 30, 1000, 1));
        assertEquals("the one after it does", 36, leftAt(pace, FAR, MB, 30, MB / 10, 1));
        assertEquals("not in its first seconds", 20, leftAt(new FilmPace(), FAR, MB, 10, MB / 10, 1));
        assertEquals("stopped dead", 36, leftAt(new FilmPace(), FAR, MB, 30, -1, 1));
        assertEquals("a little slower", 0, leftAt(new FilmPace(), FAR, MB, 30, 6 * MB / 10, 1));
        assertEquals("slow from its start", 0, leftAt(new FilmPace(), FAR, 60 * 1024, 30, 1000, 1));
        assertEquals("near the end of the film", 0, leftAt(new FilmPace(), 40 * MB, MB, 30, MB / 10, 1));
        assertEquals("the phone is what is slow", 0, leftAt(new FilmPace(), FAR, MB, 30, MB / 10, 0.2));

        FilmPace often = new FilmPace();
        for (int i = 1; i <= 20; i++) assertEquals("time " + i, 36, leftAt(often, FAR, MB, 30, MB / 10, 1));
        assertEquals("not for ever", 0, leftAt(often, FAR, MB, 30, MB / 10, 1));
    }

    /**
     * Seconds of so many bytes, then of so many others, or without any answer (-1).
     *
     * @param waited how much of each was spent waiting for them.
     * @return the second it is left at, 0 when it never is.
     */
    private static int leftAt(FilmPace pace, long toCome, long start, int during, long then, double waited) {
        long now = 0;
        pace.opens(toCome, now);
        for (int second = 1; second <= 60; second++, now += SECOND) {
            long bytes = second <= during ? start : then;
            if (bytes >= 0 || second == during + 1) pace.waits(now);
            if (bytes >= 0) pace.came((int) bytes, now + (long) (waited * SECOND));
            if (pace.slows(now + SECOND)) return second;
        }
        return 0;
    }

    public void testAFilmComesByAnotherConnectionOnceTheFirstIsSlow() throws Exception {
        try (Bench bench = new Bench(new Answer(FILM), 0)) {
            bench.pace = shortSeconds();
            Answer slowing = new Answer(FILM).slowing();
            bench.next.add(slowing);
            assertEquals("whole", End.DONE, bench.download(0).bring());
            assertEquals("asked twice", 2, bench.asked.size());
            assertTrue("from where it was", !bench.asked.get(1).equals(START));
            assertTrue("the slow one is let go", slowing.letGo.await(5, TimeUnit.SECONDS));
            bench.isWhole(FILM);
        }
        // A server that cannot resume would send all of it again.
        byte[] small = Arrays.copyOf(FILM, 900_000);
        try (Bench bench = new Bench(new Answer(small).fromItsStart().slowing(), 0)) {
            bench.pace = shortSeconds();
            assertEquals("slowly", End.DONE, bench.download(0).bring());
            assertEquals("asked once", 1, bench.asked.size());
            bench.isWhole(small);
        }
    }

    /** Twenty of them in one, for any film. */
    private static FilmPace shortSeconds() {
        return new FilmPace(SECOND / 20, 1, 1);
    }

    private static byte[] noise(int seed, int length) {
        byte[] noise = new byte[length];
        new Random(seed).nextBytes(noise);
        return noise;
    }

    /** What the provider sends when it is asked. */
    private static final class Answer {
        private final byte[] film;
        private int refusal;
        private String type = "video/x-matroska";
        private boolean resumes = true;
        private boolean sized = true;
        private boolean slowly;
        /** Of the kilobytes sent slowly, how many come fast first, and how long each other one takes. */
        private int quick;
        private int everyMs = 10;
        private int atOnce = Integer.MAX_VALUE;
        /** Counted down when what is sent slowly has nobody left to read it. */
        final CountDownLatch letGo = new CountDownLatch(1);

        Answer(byte[] film) {
            this.film = film;
        }

        Answer as(String type) {
            this.type = type;
            return this;
        }

        Answer refused(int status) {
            refusal = status;
            return this;
        }

        Answer fromItsStart() {
            resumes = false;
            return this;
        }

        Answer unsized() {
            sized = false;
            return this;
        }

        Answer cutAfter(int bytes) {
            atOnce = bytes;
            return this;
        }

        Answer slowAfter(int bytes) {
            slowly = true;
            return cutAfter(bytes);
        }

        /** Fast for more than a second, then twelve times slower. */
        Answer slowing() {
            quick = 800;
            everyMs = 25;
            return slowAfter(0);
        }

        /** @param place the one asked, -1 when none is. */
        void to(HttpExchange exchange, int place) throws IOException {
            boolean piece = resumes && place >= 0;
            int from = piece ? place : 0;
            int status = refusal != 0 ? refusal : !piece ? 200 : from < film.length ? 206 : 416;
            Headers says = exchange.getResponseHeaders();
            says.set("Connection", "close");
            says.set("Content-Type", type);
            if (resumes) says.set("Accept-Ranges", "bytes");
            if (status == 416) says.set("Content-Range", "bytes */" + film.length);
            if (status == 206) says.set("Content-Range", "bytes " + from + "-" + (film.length - 1) + "/" + (sized ? film.length : "*"));
            if (status != 200 && status != 206) {
                exchange.sendResponseHeaders(status, -1);
                exchange.close();
                return;
            }
            exchange.sendResponseHeaders(status, sized ? film.length - from : 0);
            OutputStream out = exchange.getResponseBody();
            int at = from + Math.min(film.length - from, atOnce);
            out.write(film, from, at - from);
            out.flush();
            // Thrown, the server drops the connection, where closing the answer would end it.
            if (at < film.length && !slowly) throw new IOException("Cut");
            try {
                for (int sent = 0; at < film.length; at += 1024, sent++) {
                    LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(sent < quick ? 2 : everyMs));
                    out.write(film, at, Math.min(1024, film.length - at));
                    out.flush();
                }
            } catch (IOException nobody) {
                letGo.countDown();
                throw nobody;
            }
            exchange.close();
        }
    }

    /** A provider and a phone. */
    private static final class Bench implements AutoCloseable, FilmDownload.Phone {
        static final int LOOKED = 200_000;

        final File folder = Files.createTempDirectory("film-download").toFile();
        final File part = new File(folder, "film.part");
        final File film = new File(folder, "film.mkv");
        /** Given first, one each time it is asked; then the usual one. */
        final Queue<Answer> next = new ConcurrentLinkedQueue<>();
        volatile Answer usual;
        final List<String> asked = Collections.synchronizedList(new ArrayList<>());
        volatile String agent;
        final List<Long> sizes = new ArrayList<>();
        long hereAtItsSize = -1;
        /** At each look; the last one from then on. */
        long[] free = {Long.MAX_VALUE};
        private int looks;
        FilmPace pace = new FilmPace();
        FilmConnection.Opener opener = URL::openConnection;
        private final HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);

        Bench(Answer usual, int here) throws IOException {
            this.usual = usual;
            if (here > 0) Files.write(part.toPath(), Arrays.copyOf(FILM, here));
            server.setExecutor(Executors.newCachedThreadPool(task -> {
                Thread thread = new Thread(task);
                thread.setDaemon(true);
                return thread;
            }));
            server.createContext("/film", exchange -> {
                String range = exchange.getRequestHeaders().getFirst("Range");
                agent = exchange.getRequestHeaders().getFirst("User-Agent");
                asked.add(range == null ? START : range);
                Answer first = next.poll();
                (first == null ? this.usual : first).to(exchange, range == null ? -1 : Integer.parseInt(range.substring(6, range.length() - 1)));
            });
            server.start();
        }

        FilmDownload download(long total) {
            looks = 0;
            return new FilmDownload("http://127.0.0.1:" + server.getAddress().getPort() + "/film", AGENT, part, film, total, this, false, LOOKED, pace);
        }

        @Override
        public long freeBytes() {
            return free[Math.min(looks++, free.length - 1)];
        }

        @Override
        public URLConnection open(URL place) throws IOException {
            return opener.open(place);
        }

        @Override
        public void sizeKnown(long bytes) {
            sizes.add(bytes);
            hereAtItsSize = part.length();
        }

        void isWhole(byte[] expected) throws IOException {
            assertTrue("byte for byte", Arrays.equals(expected, Files.readAllBytes(film.toPath())));
            assertTrue("under its name only", !part.exists());
        }

        void holds(byte[] expected, int length) throws IOException {
            assertTrue("its first " + length, Arrays.equals(Arrays.copyOf(expected, length), Files.readAllBytes(part.toPath())));
            assertTrue("not under its name", !film.exists());
        }

        @Override
        public void close() {
            server.stop(0);
            part.delete();
            film.delete();
            folder.delete();
        }
    }
}
