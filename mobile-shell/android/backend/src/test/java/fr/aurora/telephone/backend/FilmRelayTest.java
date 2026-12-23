package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** A film through the app: its Vorbis sound says how long a piece lasts, and everything else is the provider's. */
public class FilmRelayTest {
    private static final String AGENT = "Mozilla/5.0 (Linux; Android 17) Chrome/161.0.0.0 Mobile";
    /** 1024 samples at 48000 Hz: 21,333,333 ns. */
    private static final byte[] SAID = {0x23, (byte) 0xE3, (byte) 0x83, (byte) 0x84, 0x01, 0x45, (byte) 0x85, 0x55};

    public void testVorbisSaysHowLongItsPiecesLast() {
        byte[] film = film(track("A_VORBIS", setup(48000, 0xB8)), empty(1024));
        byte[] changed = changed(film);
        assertEquals("length", film.length, changed.length);
        assertEquals("said once", 1, count(changed, SAID));
        // Before the tracks, and from what follows the empty space, not a byte has moved.
        int tracks = find(film, bytes(0x16, 0x54, 0xAE, 0x6B));
        int clusters = find(film, bytes(0x1F, 0x43, 0xB6, 0x75));
        assertTrue("before", Arrays.equals(Arrays.copyOf(film, tracks + 4), Arrays.copyOf(changed, tracks + 4)));
        assertTrue("after", Arrays.equals(Arrays.copyOfRange(film, clusters, film.length), Arrays.copyOfRange(changed, clusters, changed.length)));
        assertEquals("the film follows the empty space", clusters, clusterAt(changed));
        // Read again, there is nothing left to say.
        assertTrue("whole", VorbisLength.in(changed, changed.length) == VorbisLength.NONE);

        byte[] cd = changed(film(track("A_VORBIS", setup(44100, 0xB8)), empty(1024)));
        assertEquals("44100 Hz: 23,219,955 ns", 1, count(cd, bytes(0x23, 0xE3, 0x83, 0x84, 0x01, 0x62, 0x4E, 0xF3)));
    }

    public void testEachVorbisTrackIsSaidAndASizeMayGrow() {
        byte[] three = join(track("V_MPEG4/ISO/AVC", new byte[40]), track("A_VORBIS", setup(48000, 0xB8)), track("A_VORBIS", setup(48000, 0xB8)));
        assertEquals("two", 2, count(changed(film(three, empty(1024))), SAID));
        // From 120 bytes of track to 128, its size takes a second byte: the empty space gives nine.
        for (int more = 0; more < 40; more++) {
            byte[] track = element(0xAE, join(element(0x86, text("A_VORBIS")), element(0x63A2, join(setup(48000, 0xB8), new byte[more]))));
            byte[] film = film(track, empty(64));
            byte[] changed = changed(film);
            assertEquals("said, " + more, 1, count(changed, SAID));
            assertEquals("the film follows, " + more, clusterAt(film), clusterAt(changed));
        }
    }

    public void testAChecksumThatWouldLieBecomesEmpty() {
        byte[] sum = element(0xBF, bytes(1, 2, 3, 4));
        byte[] changed = changed(film(join(sum, track("A_VORBIS", setup(48000, 0xB8))), empty(64)));
        assertEquals("said", 1, count(changed, SAID));
        assertEquals("no sum", 0, count(changed, sum));
        assertEquals("empty instead", 1, count(changed, element(0xEC, bytes(1, 2, 3, 4))));
    }

    public void testAnyOtherFilmIsLeftAsItIs() {
        byte[] vorbis = setup(48000, 0xB8);
        byte[][] films = {
            film(track("A_AAC", new byte[5]), empty(64)),
            film(track("A_OPUS", vorbis), empty(64)),
            // It says it already.
            film(element(0xAE, join(element(0x86, text("A_VORBIS")), element(0x63A2, vorbis), SAID)), empty(64)),
            // One piece in each block: each has its time.
            film(element(0xAE, join(element(0x86, text("A_VORBIS")), element(0x9C, bytes(0)), element(0x63A2, vorbis))), empty(64)),
            // No room, or none next to the tracks.
            film(track("A_VORBIS", vorbis), empty(6)),
            film(track("A_VORBIS", vorbis), new byte[0]),
            // A setup that is not one.
            film(track("A_VORBIS", bytes(2, 30)), empty(64)),
            film(track("A_VORBIS", setup(0, 0xB8)), empty(64)),
            film(track("A_VORBIS", setup(48000, 0x00)), empty(64)),
            // An .mp4, a page of the provider, nothing.
            join(bytes(0, 0, 0, 32), text("ftypisom"), new byte[200]),
            text("<html><body>403 Forbidden</body></html>"),
        };
        for (int i = 0; i < films.length; i++) assertTrue("film " + i, Arrays.equals(films[i], changed(films[i])));
    }

    /** Broken in any way, a film never stops the app, and nothing but its tracks and the space after them moves. */
    public void testABrokenStartChangesNothingElse() {
        byte[] good = film(join(track("V_VP9", new byte[3]), track("A_VORBIS", setup(48000, 0xB8))), empty(64));
        int clusters = find(good, bytes(0x1F, 0x43, 0xB6, 0x75));
        Random random = new Random(350);
        for (int turn = 0; turn < 20_000; turn++) {
            byte[] film = good.clone();
            for (int n = 0; n <= turn % 3; n++) film[random.nextInt(clusters)] = (byte) random.nextInt(256);
            int read = turn % 2 == 0 ? film.length : random.nextInt(film.length);
            VorbisLength found = VorbisLength.in(film, read);
            assertTrue("inside what was read", found == null || found.end() <= read + 64);
        }
    }

    public void testItIsKnownAsSoonAsTheTracksAreRead() {
        byte[] film = film(track("A_VORBIS", setup(48000, 0xB8)), empty(1024));
        int spaceAt = find(film, bytes(0xEC, 0x44, 0x00));
        assertTrue("found", spaceAt > 0);
        for (int read = 0; read < spaceAt + 3; read++) assertTrue("too few: " + read, VorbisLength.in(film, read) == null);
        assertTrue("enough", VorbisLength.in(film, spaceAt + 3).end() > 0);
    }

    public void testThePageReadsTheProvidersFilmWithItsStartChanged() throws Exception {
        byte[] film = join(film(track("A_VORBIS", setup(48000, 0xB8)), empty(1024)), noise(300_000));
        byte[] expected = changed(film);
        try (Provider provider = new Provider(film)) {
            FilmRelay relay = new FilmRelay();
            FilmRelay.Answer whole = relay.open(provider.at("/moved"), null, AGENT);
            assertEquals("status", 200, whole.status);
            assertEquals("length", (long) film.length, whole.length);
            assertEquals("type", "video/x-matroska", whole.contentType);
            assertTrue("the film, its start changed", Arrays.equals(expected, read(whole)));
            assertEquals("as the page", AGENT, provider.agent);
            assertEquals("nothing of ours goes out", null, provider.cookie);

            // A jump, then a piece of the start asked again, as Chrome does.
            for (int from : new int[] {0, 1, 60, 90, 200, 1300, film.length - 10}) {
                FilmRelay.Answer jump = relay.open(provider.at("/moved"), "bytes=" + from + "-", AGENT);
                assertEquals("status", 206, jump.status);
                assertEquals("place", "bytes " + from + "-" + (film.length - 1) + "/" + film.length, jump.headers.get("Content-Range"));
                assertTrue("from " + from, Arrays.equals(Arrays.copyOfRange(expected, from, film.length), read(jump)));
            }
        }
    }

    public void testWhatTheProviderRefusesIsSaidAsIs() throws Exception {
        try (Provider provider = new Provider(new byte[10])) {
            FilmRelay.Answer refused = new FilmRelay().open(provider.at("/refused"), "bytes=0-", AGENT);
            assertEquals("status", 403, refused.status);
            assertEquals("nothing", 0, read(refused).length);
            assertThrows("not of the web", "file:///etc/hosts");
            assertThrows("in circles", provider.at("/circles"));
        }
    }

    /** The account has one place: a jump lets go of it before it asks again, and so does leaving the film. */
    public void testOnlyTheLastConnectionStaysOpen() throws Exception {
        try (Provider provider = new Provider(film(track("A_VORBIS", setup(48000, 0xB8)), empty(1024)))) {
            FilmRelay relay = new FilmRelay();
            FilmRelay.Answer first = relay.open(provider.at("/endless"), null, AGENT);
            assertTrue("it plays", first.body.read(new byte[100]) > 0);
            CountDownLatch cut = provider.cut;
            FilmRelay.Answer second = relay.open(provider.at("/endless"), "bytes=5000-", AGENT);
            assertTrue("the first is let go", cut.await(5, TimeUnit.SECONDS));
            cut = provider.cut;
            assertTrue("the second plays", second.body.read(new byte[100]) > 0);
            second.body.close();
            assertTrue("and closing lets go", cut.await(5, TimeUnit.SECONDS));
        }
    }

    private static void assertThrows(String what, String url) {
        try {
            new FilmRelay().open(url, null, AGENT);
        } catch (IOException expected) {
            return;
        }
        assertTrue(what, false);
    }

    private static final class Provider implements AutoCloseable {
        private final HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        volatile String agent;
        volatile String cookie;
        /** Counted down when the endless film being sent is let go. */
        volatile CountDownLatch cut = new CountDownLatch(1);

        Provider(byte[] film) throws IOException {
            server.setExecutor(Executors.newCachedThreadPool(task -> {
                Thread thread = new Thread(task);
                thread.setDaemon(true);
                return thread;
            }));
            redirect("/moved", "/film");
            redirect("/circles", "/circles");
            server.createContext("/film", exchange -> {
                agent = exchange.getRequestHeaders().getFirst("User-Agent");
                cookie = exchange.getRequestHeaders().getFirst("Cookie");
                String range = exchange.getRequestHeaders().getFirst("Range");
                int from = range == null ? 0 : Integer.parseInt(range.substring(6, range.length() - 1));
                exchange.getResponseHeaders().set("Content-Type", "video/x-matroska");
                if (range != null) exchange.getResponseHeaders().set("Content-Range", "bytes " + from + "-" + (film.length - 1) + "/" + film.length);
                exchange.sendResponseHeaders(range == null ? 200 : 206, film.length - from);
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(film, from, film.length - from);
                }
            });
            server.createContext("/refused", exchange -> {
                exchange.sendResponseHeaders(403, 5);
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(text("sorry"));
                }
            });
            server.createContext("/endless", exchange -> {
                CountDownLatch mine = new CountDownLatch(1);
                cut = mine;
                exchange.sendResponseHeaders(200, 0);
                OutputStream out = exchange.getResponseBody();
                try {
                    out.write(film);
                    while (true) out.write(new byte[64 * 1024]);
                } catch (IOException letGo) {
                    mine.countDown();
                } finally {
                    exchange.close();
                }
            });
            server.start();
        }

        private void redirect(String from, String to) {
            server.createContext(from, exchange -> {
                exchange.getResponseHeaders().set("Location", to);
                exchange.sendResponseHeaders(302, -1);
                exchange.close();
            });
        }

        String at(String path) {
            return "http://127.0.0.1:" + server.getAddress().getPort() + path;
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }

    private static byte[] read(FilmRelay.Answer answer) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] piece = new byte[777];
        for (int n; (n = answer.body.read(piece, 0, piece.length)) != -1; ) out.write(piece, 0, n);
        answer.body.close();
        return out.toByteArray();
    }

    private static byte[] changed(byte[] film) {
        byte[] out = film.clone();
        VorbisLength found = VorbisLength.in(film, film.length);
        // Read whole without an answer, it goes as it is.
        if (found != null) found.over(out, 0, out.length, 0);
        return out;
    }

    /** As mkvmerge writes it: its name, a segment of unknown length, the tracks, the space it keeps, the film. */
    private static byte[] film(byte[] tracks, byte[] space) {
        byte[] name = element(0x1A45DFA3, element(0x4282, text("matroska")));
        byte[] segment = bytes(0x18, 0x53, 0x80, 0x67, 0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF);
        return join(name, segment, element(0x1549A966, new byte[20]), element(0x1654AE6B, tracks), space, element(0x1F43B675, noise(500)));
    }

    private static byte[] track(String codec, byte[] setup) {
        return element(0xAE, join(element(0xD7, bytes(1)), element(0x86, text(codec)), element(0x63A2, setup)));
    }

    /** Vorbis's three packets; the first, whole, says the rate and the two blocks (0xB8: 2048 and 256 samples). */
    private static byte[] setup(int rate, int blocks) {
        byte[] first = join(bytes(1), text("vorbis"), bytes(0, 0, 0, 0, 6, rate, rate >> 8, rate >> 16, rate >> 24), new byte[12], bytes(blocks, 1));
        return join(bytes(2, first.length, 9), first, bytes(3), text("vorbis"), bytes(0, 0), bytes(5), text("vorbis"));
    }

    private static byte[] empty(int length) {
        return element(0xEC, new byte[length]);
    }

    private static byte[] element(int id, byte[] inside) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (int shift = 24; shift >= 0; shift -= 8) if (id >>> shift != 0) out.write(id >>> shift);
        if (inside.length < 127) out.write(0x80 | inside.length);
        else {
            out.write(0x40 | inside.length >> 8);
            out.write(inside.length);
        }
        out.write(inside, 0, inside.length);
        return out.toByteArray();
    }

    private static byte[] noise(int length) {
        byte[] out = new byte[length];
        new Random(length).nextBytes(out);
        return out;
    }

    private static byte[] text(String text) {
        return text.getBytes(StandardCharsets.ISO_8859_1);
    }

    private static byte[] bytes(int... values) {
        byte[] out = new byte[values.length];
        for (int i = 0; i < out.length; i++) out[i] = (byte) values[i];
        return out;
    }

    private static byte[] join(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] part : parts) out.write(part, 0, part.length);
        return out.toByteArray();
    }

    /** From element to element, as a player reads: where the first cluster is. */
    private static int clusterAt(byte[] film) {
        int at = 0;
        while (film[at] != 0x1F) {
            int id = at;
            at += Integer.numberOfLeadingZeros(film[at] & 0xFF) - 23;
            int wide = Integer.numberOfLeadingZeros(film[at] & 0xFF) - 23;
            int size = film[at] & 0xFF >> wide;
            for (int i = 1; i < wide; i++) size = size << 8 | film[at + i] & 0xFF;
            at += wide;
            // The segment holds the rest.
            if (film[id] != 0x18) at += size;
        }
        return at;
    }

    private static int find(byte[] in, byte[] what) {
        for (int at = 0; at + what.length <= in.length; at++) if (Arrays.equals(what, Arrays.copyOfRange(in, at, at + what.length))) return at;
        return -1;
    }

    private static int count(byte[] in, byte[] what) {
        int n = 0;
        for (int at = 0; at + what.length <= in.length; at++) if (Arrays.equals(what, Arrays.copyOfRange(in, at, at + what.length))) n++;
        return n;
    }
}
