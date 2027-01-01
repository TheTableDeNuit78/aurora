package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

import com.sun.net.httpserver.HttpServer;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.DeflaterOutputStream;
import javax.imageio.ImageIO;

/** A film through the app: its Vorbis sound says how long a piece lasts, the sound asked comes first, the rest is the provider's. */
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
        assertTrue("whole", FilmStart.in(changed, changed.length, 0).end() == 0);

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

    /** The page plays the first sound of a film: Fight Club spoke English, its French second. */
    public void testTheSoundAskedComesFirstAndNothingElseMoves() {
        byte[] picture = element(0xAE, join(element(0x83, bytes(1)), element(0x86, text("V_MPEG4/ISO/AVC"))));
        byte[] english = sound("English 5.1", element(0x22B59C, text("eng")));
        byte[] french = sound("Fran\u00E7ais (5.1)", element(0x22B59C, text("fre")));
        byte[] subtitle = element(0xAE, join(element(0x83, bytes(17)), element(0x22B59C, text("fre"))));
        byte[] tracks = join(picture, english, french, subtitle);
        byte[] frenchFirst = join(picture, french, english, subtitle);
        byte[] film = film(tracks, empty(64));
        byte[] asked = changed(film, 1);
        assertTrue("as a film made with its French first", Arrays.equals(changed(film(frenchFirst, empty(64))), asked));
        assertEquals("both say how long their pieces last", 2, count(asked, SAID));
        assertEquals("the film follows", clusterAt(film), clusterAt(asked));
        assertTrue("a sound it has not", Arrays.equals(changed(film), changed(film, 2)));
        // No room for what Vorbis needs said: the sounds change places all the same.
        assertTrue("no room", Arrays.equals(film(frenchFirst, new byte[0]), changed(film(tracks, new byte[0]), 1)));

        String sounds = "[{\"index\":0,\"language\":\"eng\",\"title\":\"English 5.1\"},{\"index\":1,\"language\":\"fre\",\"title\":\"Fran\u00E7ais (5.1)\"}]";
        for (int first = 0; first < 2; first++) assertEquals("in the film's own order", sounds, Json.write(FilmStart.in(film, film.length, first).sounds));
        // The precise language before the other; unknown; none, which the format says is English.
        byte[] said = join(sound("", element(0x22B59D, text("fr-CA")), element(0x22B59C, text("fre"))), sound("", element(0x22B59C, text("und"))), sound(""));
        byte[] others = film(said, empty(64));
        assertEquals("languages", "[{\"index\":0,\"language\":\"fr-CA\",\"title\":\"\"},{\"index\":1,\"language\":\"\",\"title\":\"\"},{\"index\":2,\"language\":\"eng\",\"title\":\"\"}]",
            Json.write(FilmStart.in(others, others.length, 0).sounds));
    }

    /** Broken in any way, a film never stops the app, and nothing but its tracks and the space after them moves. */
    public void testABrokenStartChangesNothingElse() {
        byte[] good = film(join(track("V_VP9", new byte[3]), sound("One", element(0x22B59C, text("eng"))), sound("Two")), empty(64));
        int clusters = find(good, bytes(0x1F, 0x43, 0xB6, 0x75));
        Random random = new Random(350);
        for (int turn = 0; turn < 20_000; turn++) {
            byte[] film = good.clone();
            for (int n = 0; n <= turn % 3; n++) film[random.nextInt(clusters)] = (byte) random.nextInt(256);
            int read = turn % 2 == 0 ? film.length : random.nextInt(film.length);
            FilmStart found = FilmStart.in(film, read, turn % 5 % 2);
            assertTrue("inside what was read", found == null || found.end() <= read + 64);
        }
    }

    public void testItIsKnownAsSoonAsTheTracksAreRead() {
        byte[] film = film(track("A_VORBIS", setup(48000, 0xB8)), empty(1024));
        int spaceAt = find(film, bytes(0xEC, 0x44, 0x00));
        assertTrue("found", spaceAt > 0);
        for (int read = 0; read < spaceAt + 3; read++) assertTrue("too few: " + read, FilmStart.in(film, read, 0) == null);
        assertTrue("enough", FilmStart.in(film, spaceAt + 3, 0).end() > 0);
    }

    public void testThePageReadsTheProvidersFilmWithItsStartChanged() throws Exception {
        byte[] film = join(film(track("A_VORBIS", setup(48000, 0xB8)), empty(1024)), noise(300_000));
        byte[] expected = changed(film);
        try (Provider provider = new Provider(film)) {
            FilmRelay relay = new FilmRelay();
            FilmRelay.Answer whole = relay.open(provider.at("/moved"), 0, null, AGENT);
            assertEquals("status", 200, whole.status);
            assertEquals("length", (long) film.length, whole.length);
            assertEquals("type", "video/x-matroska", whole.contentType);
            assertTrue("the film, its start changed", Arrays.equals(expected, read(whole)));
            assertEquals("as the page", AGENT, provider.agent);
            assertEquals("nothing of ours goes out", null, provider.cookie);

            // A jump, then a piece of the start asked again, as Chrome does.
            for (int from : new int[] {0, 1, 60, 90, 200, 1300, film.length - 10}) {
                FilmRelay.Answer jump = relay.open(provider.at("/moved"), 0, "bytes=" + from + "-", AGENT);
                assertEquals("status", 206, jump.status);
                assertEquals("place", "bytes " + from + "-" + (film.length - 1) + "/" + film.length, jump.headers.get("Content-Range"));
                assertTrue("from " + from, Arrays.equals(Arrays.copyOfRange(expected, from, film.length), read(jump)));
            }
        }
    }

    /** The account has one place: the film goes on with the connection its sounds were read on. */
    public void testItsSoundsAreSaidThenItPlaysOnTheSameConnection() throws Exception {
        byte[] film = join(film(join(sound("", element(0x22B59C, text("eng"))), sound("", element(0x22B59C, text("fre")))), empty(1024)), noise(300_000));
        byte[] french = changed(film, 1);
        try (Provider provider = new Provider(film)) {
            FilmRelay relay = new FilmRelay();
            String url = provider.at("/moved");
            assertEquals("its sounds", "{\"audioTracks\":[{\"index\":0,\"language\":\"eng\",\"title\":\"\"},{\"index\":1,\"language\":\"fre\",\"title\":\"\"}]}", relay.tracks(url, AGENT));
            FilmRelay.Answer whole = relay.open(url, 1, "bytes=0-", AGENT);
            assertEquals("status", 206, whole.status);
            assertEquals("place", "bytes 0-" + (film.length - 1) + "/" + film.length, whole.headers.get("Content-Range"));
            assertTrue("in the sound asked", Arrays.equals(french, read(whole)));
            assertEquals("asked once", 1, provider.asked.get());

            assertTrue("a jump into its start", Arrays.equals(Arrays.copyOfRange(french, 60, film.length), read(relay.open(url, 1, "bytes=60-", AGENT))));
            assertTrue("another sound", Arrays.equals(changed(film), read(relay.open(url, 0, "bytes=0-", AGENT))));
            assertEquals("one request each", 3, provider.asked.get());
            assertEquals("counted, for Android's player", "{\"sounds\":2,\"subtitles\":0,\"kept\":false}", relay.languages(url, AGENT));
        }

        // Nothing to choose from: counted, the page goes on with it.
        byte[] plain = join(film(sound(""), empty(1024)), noise(300_000));
        byte[] read = changed(plain);
        try (Provider provider = new Provider(plain)) {
            FilmRelay relay = new FilmRelay();
            String url = provider.at("/moved");
            assertEquals("counted, for the page", "{\"sounds\":1,\"subtitles\":0,\"kept\":true}", relay.languages(url, AGENT));
            assertTrue("whole", Arrays.equals(read, read(relay.open(url, 0, "bytes=0-", AGENT))));
            assertEquals("asked once", 1, provider.asked.get());
            assertTrue("a jump", Arrays.equals(Arrays.copyOfRange(read, 200_000, read.length), read(relay.open(url, 0, "bytes=200000-", AGENT))));
        }
    }

    /** The phone's browser shows none of a film's own subtitles: they are read as it goes by, a DVD's pictures like a text. */
    public void testItsSubtitlesAreReadAsItGoesBy() throws Exception {
        byte[] dvd = pressed(dvdPicture());
        byte[] first = cluster(10_000, group(5, 0, 1500, text("Hello <font color=\"red\">you</font>")), simple(3, 500, dvd), simple(1, 600, noise(3000)));
        byte[] second = cluster(20_000, group(3, 0, 2500, dvd), simple(5, -1000, text("<i>Later</i>\r\n")));
        byte[] film = join(film(join(track("V_MPEG4/ISO/AVC", new byte[40]), subtitle(3, "S_VOBSUB", "fre", "", element(0x63A2, DISC), packed(0)),
            subtitle(4, "S_HDMV/PGS", "fre", "Forced"), subtitle(5, "S_TEXT/UTF8", "eng", "SDH")), empty(64)), first, second);
        String tracks = "{\"tracks\":[{\"index\":0,\"language\":\"fre\",\"title\":\"\",\"picture\":\"dvd\"},{\"index\":2,\"language\":\"eng\",\"title\":\"SDH\"}]";
        String hello = "{\"track\":2,\"startSeconds\":10,\"endSeconds\":11.5,\"text\":\"Hello you\"}";
        String drawn = ",\"text\":\"\",\"picture\":{\"id\":0,\"planeWidth\":720,\"planeHeight\":480,\"x\":100,\"y\":400,\"width\":8,\"height\":4}}";
        // The film does not say when this one goes: its own orders do.
        String itsOwnEnd = "{\"track\":0,\"startSeconds\":10.5,\"endSeconds\":" + (10_500 * 0.001 + 176 * (1024 / 90000.0)) + drawn;
        String again = "{\"track\":0,\"startSeconds\":20,\"endSeconds\":22.5" + drawn;
        String later = "{\"track\":2,\"startSeconds\":19,\"endSeconds\":24,\"text\":\"<i>Later</i>\"}";
        String all = tracks + ",\"cues\":[" + String.join(",", hello, itsOwnEnd, again, later) + "],\"next\":4}";
        try (Provider provider = new Provider(film)) {
            FilmRelay relay = new FilmRelay();
            String url = provider.at("/film");
            relay.tracks(url, AGENT);
            assertEquals("named before it plays", tracks + ",\"cues\":[],\"next\":0}", relay.subtitles(url, 0));
            assertTrue("the page reads the film as it is", Arrays.equals(film, read(relay.open(url, 0, "bytes=0-", AGENT))));
            assertEquals("in the order they came", all, said(relay, url, 0));
            assertEquals("since the last ones", tracks + ",\"cues\":[" + later + "],\"next\":4}", said(relay, url, 3));

            // From the middle of the first cluster, then from the start again: nothing is said twice.
            String middle = "bytes=" + (film.length - second.length - 1500) + "-";
            read(relay.open(url, 0, middle, AGENT));
            read(relay.open(url, 0, "bytes=0-", AGENT));
            assertEquals("once each", all, said(relay, url, 0));
            FilmRelay resumed = new FilmRelay();
            resumed.tracks(url, AGENT);
            read(resumed.open(url, 0, middle, AGENT));
            assertEquals("from the next cluster", tracks + ",\"cues\":[" + again + "," + later + "],\"next\":2}", said(resumed, url, 0));

            BufferedImage picture = ImageIO.read(new ByteArrayInputStream(relay.subtitlePicture(pictures(relay.subtitles(url, 0)).get(0))));
            assertEquals("its size", "8x4", picture.getWidth() + "x" + picture.getHeight());
            for (int x = 0; x < 8; x++) {
                assertEquals("the first line, " + x, x < 4 ? 0xFFFF0000 : 0xFF00FF00, picture.getRGB(x, 0));
                assertEquals("the next even one, " + x, 0xFF00FF00, picture.getRGB(x, 2));
                for (int y = 1; y < 4; y += 2) assertEquals("an odd line, half clear, " + x, 0x770000FF, picture.getRGB(x, y));
            }
            assertTrue("no such picture", relay.subtitlePicture(0) == null);
            assertEquals("counted, those the app cannot read too", "{\"sounds\":0,\"subtitles\":3,\"kept\":false}", relay.languages(url, AGENT));
            assertEquals("another film", null, relay.subtitles(provider.at("/moved"), 0));
        }
    }

    public void testHowSubtitlesAreWritten() {
        // Its first bytes said once for all, the style, the margins, a line's end: SubStation Alpha.
        byte[] styled = film(subtitle(3, "S_TEXT/ASS", "fre", "", packed(3, text("0,0,"))), empty(64));
        byte[] lines = cluster(1000, simple(3, 0, text("Default,,0,0,0,,{\\i1}Bonjour,\\Ntoi{\\i0}")), simple(3, 100, text("Default,,0,0,0,,{\\p1}m 0 0 l 9 9{\\p0}")));
        assertTrue("words, never a drawing", passed(join(styled, lines), 1 << 20).since(0).endsWith("\"text\":\"Bonjour,\\ntoi\"}],\"next\":1}"));
        // A Blu-ray's pictures, a way to press that nobody reads: the menu says there are some.
        for (byte[] track : new byte[][] {subtitle(3, "S_HDMV/PGS", "fre", ""), subtitle(3, "S_TEXT/UTF8", "fre", "", packed(1))})
            assertEquals("none to show", "{\"tracks\":[],\"pictureSubtitlesOnly\":true,\"cues\":[],\"next\":0}", passed(film(track, empty(64)), 0).since(0));
        assertEquals("none at all", "{\"tracks\":[],\"cues\":[],\"next\":0}", passed(film(track("A_AAC", new byte[5]), empty(64)), 0).since(0));
    }

    /** The oldest pictures leave their place to the next ones; a jump back reads them again, and says nothing twice. */
    public void testTheOldestPicturesMakeRoom() {
        byte[] dvd = pressed(dvdPicture());
        byte[] start = film(subtitle(3, "S_VOBSUB", "fre", "", element(0x63A2, DISC), packed(0)), empty(64));
        byte[] first = cluster(1000, simple(3, 0, dvd));
        byte[] film = join(start, first, cluster(5000, simple(3, 0, dvd)), cluster(9000, simple(3, 0, dvd)), cluster(13_000, simple(3, 0, dvd)));
        FilmSubtitles read = passed(film, 3 * dvd.length);
        List<Integer> pictures = pictures(read.since(0));
        assertEquals("told", 4, pictures.size());
        assertTrue("the oldest is gone", read.png(pictures.get(0)) == null);
        for (int i = 1; i < 4; i++) assertTrue("kept, " + i, read.png(pictures.get(i)) != null);
        FilmBlocks back = new FilmBlocks(read, true);
        back.pass(film, 0, start.length + first.length);
        back.end();
        assertTrue("read again", read.png(pictures.get(0)) != null);
        assertEquals("told once", pictures, pictures(read.since(0)));
    }

    /** Broken in any way, its subtitles never stop the film. */
    public void testBrokenSubtitlesStopNothing() {
        byte[] dvd = pressed(dvdPicture());
        byte[] good = join(film(join(subtitle(3, "S_VOBSUB", "fre", "", element(0x63A2, DISC), packed(0)), subtitle(4, "S_VOBSUB", "eng", "", element(0x63A2, DISC)),
            subtitle(5, "S_TEXT/UTF8", "eng", "")), empty(64)), cluster(1000, group(3, 0, 2500, dvd), simple(4, 100, dvdPicture()), group(5, 0, 1500, text("Hello"))),
            cluster(9000, simple(4, 0, dvdPicture()), simple(3, 100, dvd), simple(5, 200, text("Later"))));
        Random random = new Random(229);
        for (int turn = 0; turn < 20_000; turn++) {
            byte[] film = good.clone();
            for (int n = 0; n <= turn % 4; n++) film[random.nextInt(film.length)] = (byte) random.nextInt(256);
            FilmSubtitles read = FilmSubtitles.in(film, film.length, 1 << 20);
            if (read == null) continue;
            FilmBlocks blocks = new FilmBlocks(read, turn % 3 != 0);
            for (int at = 0; at < film.length; ) {
                int length = Math.min(1 + random.nextInt(200), film.length - at);
                blocks.pass(film, at, length);
                at += length;
            }
            blocks.end();
            String said = read.since(0);
            assertTrue("it can be read: " + said, Json.isValid(said));
            for (int picture : pictures(said)) read.png(picture);
        }
    }

    public void testWhatTheProviderRefusesIsSaidAsIs() throws Exception {
        try (Provider provider = new Provider(new byte[10])) {
            FilmRelay.Answer refused = new FilmRelay().open(provider.at("/refused"), 0, "bytes=0-", AGENT);
            assertEquals("no sounds of it", null, new FilmRelay().tracks(provider.at("/refused"), AGENT));
            assertEquals("nor any count", null, new FilmRelay().languages(provider.at("/refused"), AGENT));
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
            FilmRelay.Answer first = relay.open(provider.at("/endless"), 0, null, AGENT);
            assertTrue("it plays", first.body.read(new byte[100]) > 0);
            CountDownLatch cut = provider.cut;
            FilmRelay.Answer second = relay.open(provider.at("/endless"), 0, "bytes=5000-", AGENT);
            assertTrue("the first is let go", cut.await(5, TimeUnit.SECONDS));
            cut = provider.cut;
            assertTrue("the second plays", second.body.read(new byte[100]) > 0);
            second.body.close();
            assertTrue("and closing lets go", cut.await(5, TimeUnit.SECONDS));

            relay.tracks(provider.at("/endless"), AGENT);
            cut = provider.cut;
            assertTrue("kept for the film", !cut.await(300, TimeUnit.MILLISECONDS));
            relay.open(provider.at("/endless"), 0, "bytes=5000-", AGENT).body.close();
            assertTrue("another place asked, its sounds' connection goes", cut.await(5, TimeUnit.SECONDS));
            new FilmRelay(200).tracks(provider.at("/endless"), AGENT);
            assertTrue("nobody asks for the film: it goes by itself", provider.cut.await(5, TimeUnit.SECONDS));
            new FilmRelay(200).languages(provider.at("/endless"), AGENT);
            assertTrue("nor for one counted", provider.cut.await(5, TimeUnit.SECONDS));
        }
        // Android's player asks for this one next: kept 60 s, it would find its place taken.
        try (Provider provider = new Provider(film(join(sound(""), sound("")), empty(64)))) {
            new FilmRelay(60_000).languages(provider.at("/endless"), AGENT);
            assertTrue("with something to choose, it goes at once", provider.cut.await(5, TimeUnit.SECONDS));
        }
    }

    /** A provider may take the question, then send nothing: whoever asks is told so, and its one connection is waited for. */
    public void testASilentProviderIsToldFromASlowOneAndNeverAskedTwice() throws Exception {
        byte[] film = film(sound(""), empty(1024));
        String silent = "{\"silent\":true}";
        String counted = "{\"sounds\":1,\"subtitles\":0,\"kept\":true}";
        for (String path : new String[] {"/mute", "/hesitates"}) {
            try (Provider provider = new Provider(film)) {
                FilmRelay relay = new FilmRelay(200);
                String url = provider.at(path);
                for (int turn = 0; turn < 3; turn++) assertEquals(path + " says nothing", silent, relay.within(300, true, url, AGENT));
                // It speaks before it is asked for again: its answer waits for whoever asks.
                CountDownLatch cut = provider.cut;
                provider.speaks.countDown();
                assertTrue(path + " is read, then let go", cut.await(5, TimeUnit.SECONDS));
                assertEquals(path + " spoke at last", counted, relay.within(300, true, url, AGENT));
                assertEquals(path + " was asked once", 1, provider.asked.get());
            }
            // Kept 60 s once it is read: only being left gives its place back.
            try (Provider provider = new Provider(film)) {
                FilmRelay relay = new FilmRelay(60_000);
                String url = provider.at(path);
                assertEquals(path + " says none of its sounds", silent, relay.within(300, false, url, AGENT));
                relay.leave(provider.at("/film"));
                assertEquals("another film is left: this one is still waited for", silent, relay.within(300, false, url, AGENT));
                assertEquals("on the same connection", 1, provider.asked.get());
                CountDownLatch cut = provider.cut;
                relay.leave(url);
                provider.speaks.countDown();
                assertTrue(path + " is let go", cut.await(5, TimeUnit.SECONDS));
                assertEquals("wanted again, it is asked anew", counted, relay.within(5_000, true, url, AGENT));
                assertEquals("once more", 2, provider.asked.get());
            }
        }
        try (Provider provider = new Provider(film)) {
            FilmRelay relay = new FilmRelay();
            String slow = provider.at("/slow");
            long asked = System.nanoTime();
            assertEquals("slow, never silent", counted, relay.within(1_000, true, slow, AGENT));
            assertTrue("past its patience", System.nanoTime() - asked > TimeUnit.SECONDS.toNanos(1));
            assertTrue("the page goes on with it", Arrays.equals(changed(film), read(relay.open(slow, 0, "bytes=0-", AGENT))));
            assertEquals("on the same connection", 1, provider.asked.get());
            assertEquals("its sounds", "{\"audioTracks\":[{\"index\":0,\"language\":\"eng\",\"title\":\"\"}]}", relay.within(5_000, false, provider.at("/moved"), AGENT));
            assertEquals("refused", null, relay.within(5_000, true, provider.at("/refused"), AGENT));
        }
    }

    private static void assertThrows(String what, String url) {
        try {
            new FilmRelay().open(url, 0, null, AGENT);
        } catch (IOException expected) {
            return;
        }
        assertTrue(what, false);
    }

    private static final class Provider implements AutoCloseable {
        private final HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        volatile String agent;
        volatile String cookie;
        final AtomicInteger asked = new AtomicInteger();
        /** Counted down when the endless film being sent is let go. */
        volatile CountDownLatch cut = new CountDownLatch(1);
        /** Until then, « /mute » answers nothing, and « /hesitates » sends nothing after its headers. */
        final CountDownLatch speaks = new CountDownLatch(1);

        Provider(byte[] film) throws IOException {
            server.setExecutor(Executors.newCachedThreadPool(task -> {
                Thread thread = new Thread(task);
                thread.setDaemon(true);
                return thread;
            }));
            redirect("/moved", "/film");
            redirect("/circles", "/circles");
            server.createContext("/film", exchange -> {
                asked.incrementAndGet();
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
            for (String path : new String[] {"/endless", "/mute", "/hesitates"}) server.createContext(path, exchange -> {
                CountDownLatch mine = new CountDownLatch(1);
                cut = mine;
                asked.incrementAndGet();
                if (path.equals("/mute")) silent(60_000);
                try {
                    exchange.sendResponseHeaders(200, 0);
                    OutputStream out = exchange.getResponseBody();
                    out.flush();
                    if (path.equals("/hesitates")) silent(60_000);
                    out.write(film);
                    while (true) out.write(new byte[64 * 1024]);
                } catch (IOException letGo) {
                    mine.countDown();
                } finally {
                    exchange.close();
                }
            });
            server.createContext("/slow", exchange -> {
                asked.incrementAndGet();
                exchange.sendResponseHeaders(200, 0);
                try (OutputStream out = exchange.getResponseBody()) {
                    // A second and a half, before its tracks are there.
                    for (int at = 0; at < 60; at += 4) {
                        out.write(film, at, 4);
                        out.flush();
                        silent(100);
                    }
                    out.write(film, 60, film.length - 60);
                }
            });
            server.start();
        }

        /** For so long, or until it is told to speak. */
        private void silent(int milliseconds) throws IOException {
            try {
                speaks.await(milliseconds, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                throw new IOException(e);
            }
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
        return changed(film, 0);
    }

    private static byte[] changed(byte[] film, int first) {
        byte[] out = film.clone();
        FilmStart found = FilmStart.in(film, film.length, first);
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

    /** A sound as mkvmerge writes it, its languages where it says any. */
    private static byte[] sound(String title, byte[]... languages) {
        byte[] name = element(0x536E, title.getBytes(StandardCharsets.UTF_8));
        return element(0xAE, join(element(0x83, bytes(2)), name, join(languages), element(0x86, text("A_VORBIS")), element(0x63A2, setup(48000, 0xB8))));
    }

    private static final byte[] DISC = text("# VobSub index file, v7\nsize: 720x480\npalette: 000000, ff0000, 00ff00, 0000ff, "
        + "111111, 222222, 333333, 444444, 555555, 666666, 777777, 888888, 999999, aaaaaa, bbbbbb, cccccc\n");

    private static byte[] subtitle(int number, String codec, String language, String title, byte[]... more) {
        return element(0xAE, join(element(0xD7, bytes(number)), element(0x83, bytes(17)), element(0x86, text(codec)), element(0x22B59C, text(language)),
            element(0x536E, text(title)), join(more)));
    }

    /** How a track's packets are pressed (0: zlib; 3: their first bytes are said once). */
    private static byte[] packed(int method, byte[]... removed) {
        byte[] start = removed.length == 0 ? new byte[0] : element(0x4255, removed[0]);
        return element(0x6D80, element(0x6240, element(0x5034, join(element(0x4254, bytes(method)), start))));
    }

    private static byte[] pressed(byte[] packet) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (DeflaterOutputStream zlib = new DeflaterOutputStream(out)) {
            zlib.write(packet);
        } catch (IOException never) {
            throw new IllegalStateException(never);
        }
        return out.toByteArray();
    }

    /**
     * Eight pixels by four, at 100 x 400: four red and four green, then, two lines lower, all green; the odd lines are of
     * a blue that is half clear; gone after 176 ticks. The first line stops in the middle of a byte: the next starts on a whole one.
     */
    private static byte[] dvdPicture() {
        byte[] even = bytes(0x11, 0x60, 0x00, 0x20, 0x00, 0x02);
        byte[] odd = bytes(0x00, 0x03, 0x00, 0x03);
        byte[] shown = bytes(0, 0, 0, 38, 3, 0x32, 0x10, 4, 0x7F, 0xF0, 5, 0x06, 0x40, 0x6B, 0x19, 0x01, 0x93, 6, 0, 4, 0, 10, 1, 255);
        byte[] gone = bytes(0, 176, 0, 38, 2, 255);
        return join(bytes(0, 44, 0, 14), even, odd, shown, gone);
    }

    private static byte[] cluster(int milliseconds, byte[]... blocks) {
        return element(0x1F43B675, join(element(0xE7, bytes(milliseconds >> 8, milliseconds)), join(blocks)));
    }

    private static byte[] simple(int track, int after, byte[] packet) {
        return element(0xA3, join(bytes(0x80 | track, after >> 8, after, 0x80), packet));
    }

    private static byte[] group(int track, int after, int lasts, byte[] packet) {
        return element(0xA0, join(element(0xA1, join(bytes(0x80 | track, after >> 8, after, 0), packet)), element(0x9B, bytes(lasts >> 8, lasts))));
    }

    /** What is read of a film's subtitles once it went by whole. */
    private static FilmSubtitles passed(byte[] film, int keptBytes) {
        FilmSubtitles read = FilmSubtitles.in(film, film.length, keptBytes);
        FilmBlocks blocks = new FilmBlocks(read, true);
        blocks.pass(film, 0, film.length);
        blocks.end();
        return read;
    }

    /** Their pictures' numbers are never the same twice: 0 here. */
    private static String said(FilmRelay relay, String url, int after) {
        return relay.subtitles(url, after).replaceAll("\"id\":\\d+", "\"id\":0");
    }

    private static List<Integer> pictures(String said) {
        List<Integer> pictures = new ArrayList<Integer>();
        for (Matcher id = Pattern.compile("\"id\":(\\d+)").matcher(said); id.find(); ) pictures.add(Integer.parseInt(id.group(1)));
        return pictures;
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
