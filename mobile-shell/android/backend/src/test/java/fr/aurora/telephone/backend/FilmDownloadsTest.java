package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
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
import java.util.Map;
import java.util.Random;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** The films asked for on the phone: one at a time, in his order, and none is lost whatever happens to the app. */
public class FilmDownloadsTest {
    private static final int SIZE = 1_000_000;
    /** Where the provider holds each film until the test lets it finish. */
    private static final int HALF = 600_000;
    private static final String AGAIN = " bytes=" + (HALF - FilmDownload.COMPARED) + "-";
    private static final String WAITS = "DOWNLOAD_WAITS_FOR_PLACE";
    private static final byte[] JPEG = "\377\330\377, then a picture".getBytes(StandardCharsets.ISO_8859_1);

    public void testTenFilmsComeOneAtATimeInTheirOrder() throws Exception {
        try (Bench bench = new Bench()) {
            bench.refused = 3;
            bench.films.watches(Arrays.asList("one"));
            long[] ids = new long[11];
            for (int film = 1; film <= 10; film++) ids[film] = bench.ask(film);
            assertEquals("each needs a thread", 10, bench.films.missing());
            bench.carryAll();
            assertEquals("each has one", 0, bench.films.missing());
            bench.until("they wait for their turn", () -> bench.threads(Thread.State.WAITING) == 10);
            assertEquals("none comes while he watches", 0, bench.asked.size());
            assertEquals("and it is said", WAITS, bench.film(ids[1]).get("errorMessage"));

            bench.films.watches(Collections.emptyList());
            List<String> order = new ArrayList<>();
            for (int film = 1; film <= 10; film++) {
                bench.finish(film);
                order.add("" + film);
            }
            bench.until("all are over", () -> bench.count("queued") + bench.count("downloading") == 0);
            assertEquals("in their order", order, bench.asked);
            assertEquals("never two at once", 1, bench.most);
            assertEquals("the third is refused", "failed", bench.status(ids[3]));
            assertEquals("and says it", "DOWNLOAD_REFUSED (403)", bench.film(ids[3]).get("errorMessage"));
            for (int film = 1; film <= 10; film++) if (film != 3) bench.isWhole(film, ids[film]);
            bench.until("no thread is kept", () -> bench.threads(Thread.State.TERMINATED) == 10);
        }
    }

    public void testPausedCanceledOrRemovedItMakesWay() throws Exception {
        try (Bench bench = new Bench()) {
            long one = bench.ask(1);
            long two = bench.ask(2);
            long three = bench.ask(3);
            long four = bench.ask(4);
            bench.carryAll();
            bench.isHalfway(one);
            bench.films.pause(one);
            bench.isHalfway(two);
            assertEquals("paused", "paused", bench.status(one));
            assertEquals("what came is here", (long) HALF, bench.film(one).get("bytesDownloaded"));
            assertEquals("of its whole size", (long) SIZE, bench.film(one).get("totalBytes"));

            bench.films.cancel(two);
            bench.isHalfway(three);
            assertEquals("canceled", "canceled", bench.status(two));
            assertEquals("nothing of it is left", Arrays.asList("card.json"), names(bench.folder(two)));

            bench.films.resume(one);
            bench.carryAll();
            bench.films.remove(three);
            assertEquals("out of the list at once", null, bench.film(three));
            bench.until("its film goes with it", () -> names(bench.root).equals(Arrays.asList("" + one, "" + two, "" + four)));
            for (int film = 1; film <= 4; film++) bench.finish(film);
            bench.until("the last one is here", () -> bench.status(four).equals("completed"));
            assertEquals("each in its turn, from where it was", Arrays.asList("1", "2", "3", "1" + AGAIN, "4"), bench.asked);
            bench.isWhole(1, one);

            bench.films.remove(one);
            assertEquals("a whole film goes too", Arrays.asList("" + two, "" + four), names(bench.root));
            assertEquals("out of the list", null, bench.film(one));
            assertEquals("asked again, the same line", two, bench.ask(2));
            bench.carryAll();
            bench.until("it is here", () -> bench.status(two).equals("completed"));
            bench.isWhole(2, two);
        }
    }

    public void testTheAppKilledTheyGoOnFromWhereTheyWere() throws Exception {
        try (Bench bench = new Bench()) {
            bench.refused = 5;
            long four = bench.ask(4);
            long five = bench.ask(5);
            bench.finish(4);
            bench.carryAll();
            bench.until("one is refused", () -> bench.status(five).equals("failed"));
            long one = bench.ask(1);
            long two = bench.ask(2);
            long three = bench.ask(3);
            bench.films.pause(three);
            bench.carryAll();
            bench.isHalfway(one);

            bench.isKilled();
            assertEquals("the one that came", "queued", bench.status(one));
            assertEquals("what came is here", (long) HALF, bench.film(one).get("bytesDownloaded"));
            assertEquals("of its whole size", (long) SIZE, bench.film(one).get("totalBytes"));
            assertEquals("paused", "paused", bench.status(three));
            assertEquals("whole", "available", bench.film(four).get("fileAvailability"));
            assertEquals("refused", "DOWNLOAD_REFUSED (403)", bench.film(five).get("errorMessage"));
            assertEquals("as it was asked", "Film 5", bench.film(five).get("title"));
            assertEquals("in the same order", Arrays.asList(one, two, three), bench.order());
            assertEquals("those that are not paused need a thread", 2, bench.films.missing());

            bench.finish(1);
            bench.finish(2);
            bench.carryAll();
            bench.until("both are here", () -> bench.status(two).equals("completed"));
            assertEquals("from where it was", Arrays.asList("1" + AGAIN, "2"), bench.asked);
            bench.isWhole(1, one);

            // Whole, and killed before its card said it; another one was being erased.
            File card = new File(bench.folder(one), "card.json");
            write(card, new String(Files.readAllBytes(card.toPath()), StandardCharsets.UTF_8).replace("\"completed\"", "\"downloading\""));
            assertTrue("a film half erased", new File(bench.root, "12.gone").mkdir());
            write(new File(bench.root, "12.gone/Film.mkv.part"), "?");
            bench.isKilled();
            assertEquals("told by its file", "completed", bench.status(one));
            assertTrue("erased for good", !names(bench.root).contains("12.gone"));
        }
    }

    public void testACardLostLosesNoFilm() throws Exception {
        try (Bench bench = new Bench()) {
            long one = bench.ask(1);
            long two = bench.ask(2);
            bench.finish(1);
            bench.carryAll();
            bench.isHalfway(two);
            bench.isKilled();
            assertTrue("a card lost", new File(bench.folder(one), "card.json").delete());
            write(new File(bench.folder(two), "card.json"), "{\"name\":");
            assertTrue("a film of which nothing is left", new File(bench.root, "77").mkdir());
            assertTrue("another one", new File(bench.root, "78").mkdir());
            write(new File(bench.root, "78/0.jpg"), "its poster alone");

            bench.isKilled();
            assertEquals("its title", "Film 1", bench.film(one).get("title"));
            assertEquals("to be watched", "available", bench.film(one).get("fileAvailability"));
            assertEquals("the title of the other", "Film 2", bench.film(two).get("title"));
            assertEquals("not whole", "failed", bench.status(two));
            assertEquals("what came is here", (long) HALF, bench.film(two).get("bytesDownloaded"));
            assertEquals("nobody knows its address", false, bench.films.retry(two).get("success"));
            bench.films.remove(two);
            assertEquals("the whole one only", Arrays.asList("" + one), names(bench.root));
        }
    }

    public void testAFilmAskedAgainIsNotThereTwice() throws Exception {
        try (Bench bench = new Bench()) {
            long one = bench.ask(1);
            assertEquals("it waits already", "already-in-progress", bench.start(1, "one", "one").get("reason"));
            assertTrue("the same number in another account", !bench.start(1, "two", "two").get("id").equals(one));
            bench.finish(1);
            bench.carryAll();
            bench.until("both are here", () -> bench.count("completed") == 2);
            Map<String, Object> known = bench.start(1, "one", "one");
            assertEquals("it is here already", "already-downloaded", known.get("reason"));
            assertEquals("that one", one, known.get("id"));

            assertTrue("its file gone", new File(bench.folder(one), "Film 1.mkv").delete());
            assertEquals("it is said", "missing", bench.film(one).get("fileAvailability"));
            assertEquals("the same line", one, bench.ask(1));
            bench.carryAll();
            bench.until("here again", () -> bench.status(one).equals("completed"));
            bench.isWhole(1, one);
        }
    }

    public void testRefusedItGoesOnAtItsNewAddress() throws Exception {
        try (Bench bench = new Bench()) {
            long one = bench.ask(1);
            bench.carryAll();
            bench.isHalfway(one);
            bench.films.pause(one);
            bench.refused = 1;
            bench.films.resume(one);
            bench.until("refused", () -> {
                bench.carryAll();
                return bench.status(one).equals("failed");
            });
            assertEquals("what came is here", (long) HALF, bench.film(one).get("bytesDownloaded"));
            bench.refused = 0;
            bench.asked.clear();
            assertEquals("the same line", one, bench.start(1, "one", "elsewhere").get("id"));
            bench.finish(1);
            bench.carryAll();
            bench.until("it is here", () -> bench.status(one).equals("completed"));
            assertEquals("from where it was", Arrays.asList("1" + AGAIN), bench.asked);
            assertEquals("at its new address", "/elsewhere/1.mkv", bench.lastPath);
            assertEquals("no reason left", null, bench.film(one).get("errorMessage"));
            bench.isWhole(1, one);
        }
    }

    /** A programme watched again: the page does not know which of its addresses is the provider's. */
    public void testAProgrammeIsAskedAtEachOfItsAddresses() throws Exception {
        try (Bench bench = new Bench()) {
            long id = (Long) bench.films.start(bench.programme(1, bench.address("gone", 2), bench.address("one", 3))).get("id");
            long next = bench.ask(4);
            bench.carryAll();
            bench.isHalfway(id);
            assertEquals("before the next film", Arrays.asList("1", "2", "3"), bench.asked);
            assertEquals("nothing of it is an error", null, bench.film(id).get("errorMessage"));
            bench.isKilled();
            bench.finish(3);
            bench.finish(4);
            bench.carryAll();
            bench.until("both are here", () -> bench.status(next).equals("completed"));
            assertEquals("where it was found", Arrays.asList("3" + AGAIN, "4"), bench.asked);
            assertEquals("a « .ts », as on the PC", Arrays.asList("Film 1.ts", "card.json"), names(bench.folder(id)));
            assertTrue("byte for byte", Arrays.equals(bytes(3), Files.readAllBytes(new File(bench.folder(id), "Film 1.ts").toPath())));

            // None of them gives anything: it is said once, as the one that tells the most.
            bench.refused = 6;
            bench.asked.clear();
            long none = (Long) bench.films.start(bench.programme(5, bench.address("one", 6), bench.address("gone", 7))).get("id");
            bench.carryAll();
            bench.until("refused everywhere", () -> bench.status(none).equals("failed"));
            assertEquals("each once", Arrays.asList("5", "6", "7"), bench.asked);
            assertEquals("not that it has no such page", "DOWNLOAD_REFUSED (403)", bench.film(none).get("errorMessage"));
            bench.refused = 0;
            bench.finish(6);
            bench.films.retry(none);
            bench.carryAll();
            bench.until("tried again, it is here", () -> bench.status(none).equals("completed"));
            assertEquals("in the same order", Arrays.asList("5", "6", "7", "5", "6"), bench.asked);

            // Refused halfway, then asked anew from its sheet, which says the first address first: it goes on where it was found.
            long half = (Long) bench.films.start(bench.programme(8, bench.address("gone", 9), bench.address("one", 10))).get("id");
            bench.carryAll();
            bench.isHalfway(half);
            bench.films.pause(half);
            bench.refused = 10;
            bench.films.resume(half);
            bench.carryAll();
            bench.until("refused halfway", () -> bench.status(half).equals("failed"));
            bench.refused = 0;
            bench.finish(10);
            bench.asked.clear();
            assertEquals("the same one", half, bench.films.start(bench.programme(8, bench.address("gone", 9), bench.address("one", 10))).get("id"));
            bench.carryAll();
            bench.until("asked anew, it is here", () -> bench.status(half).equals("completed"));
            assertEquals("that address alone, from what is here", Arrays.asList("10" + AGAIN), bench.asked);
        }
    }

    public void testWhatHeWatchesComesFirst() throws Exception {
        try (Bench bench = new Bench()) {
            long one = bench.ask(1);
            long other = (Long) bench.start(2, "two", "two").get("id");
            bench.carryAll();
            bench.isHalfway(one);
            bench.films.watches(Arrays.asList("one"));
            bench.isHalfway(other);
            assertEquals("it gave its place", "queued", bench.status(one));
            assertEquals("and says why", WAITS, bench.film(one).get("errorMessage"));
            bench.films.watches(Collections.emptyList());
            assertEquals("its turn will come", null, bench.film(one).get("errorMessage"));
            assertEquals("the other one is not cut for it", "downloading", bench.status(other));

            // VLC takes his film. The page says whose place that is, maybe late, then that it closed its own player.
            bench.films.lend(true);
            bench.films.watches(Arrays.asList("one"));
            bench.films.watches(Collections.emptyList());
            bench.finish(2);
            bench.until("the other one is here", () -> bench.status(other).equals("completed"));
            assertEquals("VLC keeps the place", WAITS, bench.film(one).get("errorMessage"));
            bench.films.sleeps(true);
            // Its half is here since its first time: it is coming again once its provider was asked.
            bench.until("it goes on", () -> bench.asked.size() == 3);
            bench.films.sleeps(false);
            bench.until("VLC plays again, and has it back", () -> bench.status(one).equals("queued"));
            bench.films.lend(false);
            bench.finish(1);
            bench.until("he is back: both are here", () -> bench.count("completed") == 2);
            assertEquals("from where it was", Arrays.asList("1", "2", "1" + AGAIN, "1" + AGAIN), bench.asked);
            bench.isWhole(1, one);
        }
    }

    public void testHisOrderIsKept() throws Exception {
        try (Bench bench = new Bench()) {
            long one = bench.ask(1);
            long two = bench.ask(2);
            long three = bench.ask(3);
            long four = bench.ask(4);
            // A single thread for all of them: the phone gives no more than it likes, his order holds all the same.
            bench.carry();
            bench.isHalfway(one);
            assertEquals("at once", null, bench.films.move(three, "first", 0).get("startsAfterActive"));
            bench.isHalfway(three);
            assertEquals("the one it cut is next", Arrays.asList(three, one, two, four), bench.order());
            bench.films.move(four, "before", two);
            assertEquals("before", Arrays.asList(three, one, four, two), bench.order());
            bench.films.move(one, "after", two);
            assertEquals("after", Arrays.asList(three, four, two, one), bench.order());
            assertEquals("not before the one that comes", false, bench.films.move(two, "before", three).get("success"));
            assertEquals("nor next to nothing", false, bench.films.move(two, "after", 12).get("success"));
            assertEquals("the app killed, the same", Arrays.asList(three, four, two, one), order(bench.copy()));

            // From now on, a film cut comes from its start again.
            bench.resumes = false;
            bench.finish(3);
            bench.isHalfway(four);
            assertEquals("it lets it finish", true, bench.films.move(one, "first", 0).get("startsAfterActive"));
            assertEquals("right behind", Arrays.asList(four, one, two), bench.order());
            bench.films.pause(two);
            bench.films.move(two, "first", 0);
            assertEquals("a paused one goes on", "queued", bench.status(two));
            assertEquals("in front", Arrays.asList(four, two, one), bench.order());
            bench.finish(1);
            bench.finish(2);
            bench.finish(4);
            bench.until("all are here", () -> bench.count("completed") == 4);
            assertEquals("as he said", Arrays.asList("1", "3", "4", "2", "1" + AGAIN), bench.asked);
            bench.isWhole(1, one);
        }
    }

    public void testAThreadTakenBackTheFilmsStayInTheQueue() throws Exception {
        try (Bench bench = new Bench()) {
            long one = bench.ask(1);
            long two = bench.ask(2);
            Object first = bench.carry();
            bench.isHalfway(one);
            Object second = bench.carry();
            bench.films.dismiss(first);
            bench.until("the other thread takes it", () -> bench.asked.size() == 2);
            bench.films.dismiss(second);
            bench.until("nobody brings it", () -> bench.status(one).equals("queued"));
            assertEquals("both need a thread again", 2, bench.films.missing());

            bench.carry();
            bench.until("a new thread takes it", () -> bench.asked.size() == 3);
            bench.films.pauseAll();
            assertEquals("the one that waited too", Arrays.asList("paused", "paused"), Arrays.asList(bench.status(one), bench.status(two)));
            assertEquals("a paused film needs no thread", 0, bench.films.missing());
            // Taken up before the thread that brought it has left, or after.
            bench.films.resume(one);
            bench.films.resume(two);
            bench.finish(1);
            bench.until("the first is here", () -> {
                bench.carryAll();
                return bench.status(one).equals("completed");
            });
            bench.finish(2);
            bench.until("both are here", () -> bench.count("completed") == 2);
            assertEquals("each time from where it was", Arrays.asList("1", "1" + AGAIN, "1" + AGAIN, "1" + AGAIN, "2"), bench.asked);
            bench.isWhole(1, one);
            bench.isWhole(2, two);
        }
    }

    public void testAFullPhoneSaysHowMuchItNeeds() throws Exception {
        try (Bench bench = new Bench()) {
            bench.free = 1000;
            long one = bench.ask(1);
            bench.carryAll();
            bench.until("no room", () -> bench.status(one).equals("paused"));
            assertEquals("what it needs", "DOWNLOAD_WAITS_FOR_SPACE (" + (SIZE + FilmDownload.LEFT_FREE) + ")", bench.film(one).get("errorMessage"));
            assertEquals("not yet", Collections.emptyList(), bench.films.space().get("ready"));
            bench.free = Long.MAX_VALUE;
            assertEquals("it has its room", Arrays.asList(one), bench.films.space().get("ready"));
            bench.films.resume(one);
            assertEquals("it waits for no room any more", Collections.emptyList(), bench.films.space().get("ready"));
            bench.finish(1);
            bench.carryAll();
            bench.until("it is here", () -> bench.status(one).equals("completed"));
            bench.isWhole(1, one);
        }
    }

    public void testThePageAsksInItsOwnWords() throws Exception {
        try (Bench bench = new Bench()) {
            FilmOrders orders = new FilmOrders(() -> bench.films, new KeptFilms(() -> bench.films));
            long[] ids = new long[3];
            for (int film = 1; film <= 2; film++) {
                Map<?, ?> said = said(orders, "\"start\",\"film\":" + Json.write(bench.request(film, "one", "one")));
                assertEquals("film " + film + " is taken: " + said, true, said.get("success"));
                ids[film] = ((Number) said.get("id")).longValue();
            }
            List<?> films = (List<?>) said(orders, "\"list\"").get("films");
            assertEquals("both are in the list", 2, films.size());
            assertEquals("as they were asked", "Film 1", ((Map<?, ?>) films.get(0)).get("title"));

            String second = "\"id\":" + ids[2];
            assertEquals("moved", true, said(orders, "\"move\"," + second + ",\"position\":\"before\",\"target\":" + ids[1]).get("success"));
            assertEquals("before the first", Arrays.asList(ids[2], ids[1]), bench.order());
            said(orders, "\"pause\"," + second);
            assertEquals("paused", "paused", bench.status(ids[2]));
            said(orders, "\"resume\"," + second);
            assertEquals("taken up", "queued", bench.status(ids[2]));
            said(orders, "\"cancel\"," + second);
            assertEquals("canceled", "canceled", bench.status(ids[2]));
            said(orders, "\"retry\"," + second);
            assertEquals("asked again", "queued", bench.status(ids[2]));
            said(orders, "\"remove\"," + second);
            assertEquals("out of the list", null, bench.film(ids[2]));
            assertEquals("no film has this number", false, said(orders, "\"pause\"," + second).get("success"));
            said(orders, "\"watches\",\"accounts\":[\"one\"]");
            assertEquals("he watches", WAITS, bench.film(ids[1]).get("errorMessage"));
            said(orders, "\"watches\",\"accounts\":[]");
            assertEquals("he has stopped", null, bench.film(ids[1]).get("errorMessage"));

            for (String wrong : new String[] {null, "", "null", "[]", "{", "{}", "{\"do\":\"dance\"}", "{\"do\":\"start\"}", "{\"do\":\"start\",\"film\":1}",
                "{\"do\":\"move\",\"id\":1,\"position\":\"last\"}", "{\"do\":\"watches\",\"accounts\":\"one\"}"}) {
                assertEquals("not an order: " + wrong, 400, orders.answer(wrong).status);
            }

            bench.finish(1);
            bench.carryAll();
            bench.until("it is here", () -> bench.status(ids[1]).equals("completed"));
            assertEquals("by the network the phone gave", 1, bench.opened);
        }
    }

    public void testOnceHereItIsReadLikeAnyOther() throws Exception {
        try (Bench bench = new Bench()) {
            KeptFilms kept = new KeptFilms(() -> bench.films);
            FilmOrders orders = new FilmOrders(() -> bench.films, kept);
            long id = bench.ask(1);
            String open = "\"open\",\"id\":" + id;
            assertEquals("not here yet", "File not found", said(orders, open).get("error"));
            bench.finish(1);
            bench.carryAll();
            bench.until("it is here", () -> bench.status(id).equals("completed"));

            String address = (String) said(orders, open).get("url");
            byte[] film = bytes(1);
            isRead(kept.open(address, null), 200, null, film);
            isRead(kept.open(address, "bytes=600000-"), 206, "bytes 600000-999999/1000000", Arrays.copyOfRange(film, 600_000, SIZE));
            isRead(kept.open(address, "bytes=10-19"), 206, "bytes 10-19/1000000", Arrays.copyOfRange(film, 10, 20));
            isRead(kept.open(address, "bytes=999990-2000000"), 206, "bytes 999990-999999/1000000", Arrays.copyOfRange(film, SIZE - 10, SIZE));
            isRead(kept.open(address, "bytes=-5"), 206, "bytes 999995-999999/1000000", Arrays.copyOfRange(film, SIZE - 5, SIZE));
            isRead(kept.open(address, "bytes=0-1,5-6"), 200, null, film);
            isRead(kept.open(address, "bytes=1000000-"), 416, "bytes */1000000", new byte[0]);

            String another = new KeptFilms(() -> bench.films).addressOf(id);
            assertTrue("each start of the app has its key", !another.equals(address));
            for (String wrong : new String[] {another, address.replace("" + id, "" + (id + 1)), KeptFilms.PATH + id + ".mkv", KeptFilms.PATH + "../" + id}) {
                isRead(kept.open(wrong, null), 404, null, new byte[0]);
            }
            bench.films.remove(id);
            isRead(kept.open(address, null), 404, null, new byte[0]);
            assertEquals("no more here", "File not found", said(orders, open).get("error"));
        }
    }

    /** As its server does: as many bytes as the answer says, no more. */
    private static void isRead(FilmRelay.Answer answer, int status, String piece, byte[] bytes) throws IOException {
        try (InputStream body = answer.body) {
            assertEquals("its status", status, answer.status);
            assertEquals("the piece", piece, answer.headers.get("Content-Range"));
            assertEquals("its length", (long) bytes.length, answer.length);
            assertTrue("byte for byte", Arrays.equals(bytes, body.readNBytes(bytes.length)));
            if (status < 300) assertEquals("a film", "video/x-matroska", answer.contentType);
        }
    }

    public void testItsPicturesAreHereForTheDayWithoutANetwork() throws Exception {
        try (Bench bench = new Bench()) {
            KeptFilms kept = new KeptFilms(() -> bench.films);
            FilmOrders orders = new FilmOrders(() -> bench.films, kept);
            Map<String, Object> request = bench.request(1, "one", "one");
            String moved = "http://Moved.invalid:80/pictures/poster";
            request.put("posterUrl", " " + moved + " ");
            request.put("movedSites", Json.parse("{\"http://moved.invalid\":\"" + bench.site() + "\"}"));
            request.put("metadataSnapshot", Json.parse("{\"posterUrl\":\"" + bench.picture("page") + "\",\"backdropUrl\":\"" + bench.picture("late")
                + "\",\"episode\":{\"stillUrl\":\"" + bench.picture("later") + "\"}}"));
            long id = (Long) bench.films.start(request).get("id");
            bench.carryAll();
            bench.isHalfway(id);
            assertEquals("its film first", 0, bench.pictured.size());
            bench.finish(1);
            bench.until("its transfer is over", () -> bench.threads(Thread.State.TERMINATED) == 1);
            assertEquals("it lasted as long as them, and a site that is unwell is asked once", Arrays.asList("poster", "page", "late"), bench.pictured);
            assertEquals("a web page is no picture, a site that moved is found", Collections.singleton(moved), pictures(orders).keySet());
            assertEquals("by the network of the transfers", 4, bench.opened);

            bench.unwell = false;
            bench.films.bringPictures();
            assertEquals("the page follows them", true, said(orders, "\"list\"").get("pictures"));
            bench.until("they are all over", () -> said(orders, "\"list\"").get("pictures") == null);
            assertEquals("those that were missing are here", 3, pictures(orders).size());
            assertEquals("a web page is not asked again", Arrays.asList("poster", "page", "late", "late", "later"), bench.pictured);

            bench.isKilled();
            String address = (String) pictures(orders).get(moved);
            assertTrue("kept for the next start", address != null);
            FilmRelay.Answer poster = kept.open(address, null);
            assertEquals("a picture", "image/jpeg", poster.contentType);
            try (InputStream body = poster.body) {
                assertTrue("byte for byte", Arrays.equals(JPEG, body.readAllBytes()));
            }
            String another = address.replaceFirst("[0-9a-f]{32}", String.join("", Collections.nCopies(32, "0")));
            for (String wrong : new String[] {another, address.replace("0.jpg", "9.jpg"), address.replace("0.jpg", "card.json")}) {
                isRead(kept.open(wrong, null), 404, null, new byte[0]);
            }
            bench.films.remove(id);
            assertEquals("erased with their film", Collections.emptyList(), names(bench.root));
        }
    }

    /** Those of the only film, as the page has them. */
    private static Map<?, ?> pictures(FilmOrders orders) throws IOException {
        Object pictures = ((Map<?, ?>) ((List<?>) said(orders, "\"list\"").get("films")).get(0)).get("keptImages");
        return pictures == null ? Collections.emptyMap() : (Map<?, ?>) pictures;
    }

    public void testThePageFollowsTheListWithoutReadingItAgain() throws Exception {
        try (Bench bench = new Bench()) {
            FilmOrders orders = new FilmOrders(() -> bench.films, new KeptFilms(() -> bench.films));
            long one = bench.ask(1);
            bench.carryAll();
            bench.until("it is held at its half", () -> ((Number) bench.film(one).get("bytesDownloaded")).longValue() == HALF);
            Map<?, ?> all = said(orders, "\"list\"");
            assertEquals("the whole list", 1, ((List<?>) all.get("films")).size());
            String seen = "\"list\",\"seen\":" + all.get("revision");
            Map<?, ?> next = said(orders, seen);
            assertEquals("not twice", null, next.get("films"));
            assertEquals("the one that comes", one, ((Number) next.get("id")).longValue());
            assertEquals("how far it is", (long) HALF, ((Number) next.get("bytesDownloaded")).longValue());
            bench.films.pause(one);
            assertEquals("it changed", 1, ((List<?>) said(orders, seen).get("films")).size());
        }
    }

    public void testWhatIsNotHereLeavesTheListAndASheetIsReadAgain() throws Exception {
        try (Bench bench = new Bench()) {
            FilmOrders orders = new FilmOrders(() -> bench.films, new KeptFilms(() -> bench.films));
            bench.refused = 2;
            long[] ids = new long[4];
            for (int film = 1; film <= 3; film++) {
                Map<String, Object> request = bench.request(film, film == 3 ? "two" : "one", "one");
                request.put("contentType", "episode");
                request.put("seriesXtreamId", 7);
                request.put("metadataSnapshot", Json.parse("{\"title\":\"Old\",\"episode\":{\"episodeNumber\":" + film + "}}"));
                ids[film] = (Long) bench.films.start(request).get("id");
                bench.finish(film);
            }
            bench.carryAll();
            bench.until("all are over", () -> bench.count("completed") == 2 && bench.count("failed") == 1);

            assertEquals("described", true, said(orders, "\"describe\",\"id\":" + ids[1] + ",\"sheet\":{\"title\":\"New\"}").get("success"));
            for (int film = 1; film <= 3; film++) {
                Map<?, ?> sheet = (Map<?, ?>) bench.copy().list().get(film - 1).get("metadataSnapshot");
                assertEquals("its series, on its account", film == 3 ? "Old" : "New", sheet.get("title"));
                assertEquals("each keeps its number", (double) film, ((Number) ((Map<?, ?>) sheet.get("episode")).get("episodeNumber")).doubleValue());
            }

            said(orders, "\"clear\",\"account\":\"two\"");
            assertEquals("nothing of that account", 3, bench.films.list().size());
            said(orders, "\"clear\"");
            assertEquals("the one refused is gone", null, bench.film(ids[2]));
            assertEquals("a film that is here stays", 2, bench.films.list().size());

            assertEquals("asked again", true, said(orders, "\"again\",\"id\":" + ids[1]).get("success"));
            bench.carryAll();
            bench.until("it is here again", () -> bench.status(ids[1]).equals("completed"));
            assertEquals("from its start", "1", bench.asked.get(bench.asked.size() - 1));
            bench.isWhole(1, ids[1]);
        }
    }

    /** What the page is answered: {@code {"do":} is before, a brace after. */
    private static Map<?, ?> said(FilmOrders orders, String order) throws IOException {
        WebBackend.Response said = orders.answer("{\"do\":" + order + "}");
        assertEquals(order, 200, said.status);
        return (Map<?, ?>) Json.parse(new String(said.openBody().readAllBytes(), StandardCharsets.UTF_8));
    }

    public void testItsNameIsOneThePhoneTakes() {
        assertEquals("no folder in it", "A_B_ _C__.mkv", FilmDownloads.nameOf(" A/B: \"C\"? ", "http://a.b/movie/u/p/1.MKV?token=1.php"));
        assertEquals("no film says .php", "A.mp4", FilmDownloads.nameOf("A", "http://a.b/movie.php?id=1"));
        assertEquals("nothing", "_.ts", FilmDownloads.nameOf(" ", "http://a.b/1.ts"));
        String accents = new String(new char[300]).replace((char) 0, (char) 233);
        assertEquals("two bytes each", 100 + 4, FilmDownloads.nameOf(accents, "http://a.b/1.mkv").length());
    }

    private static byte[] bytes(int film) {
        byte[] bytes = new byte[SIZE];
        new Random(film).nextBytes(bytes);
        return bytes;
    }

    private static List<String> names(File folder) {
        String[] names = folder.list();
        Arrays.sort(names);
        return Arrays.asList(names);
    }

    private static void write(File file, String text) throws IOException {
        Files.write(file.toPath(), text.getBytes(StandardCharsets.UTF_8));
    }

    /** Those in the queue, as the list places them. */
    private static List<Long> order(FilmDownloads films) {
        TreeMap<Integer, Long> order = new TreeMap<>();
        for (Map<String, Object> film : films.list()) {
            if (film.get("queuePosition") != null) order.put((Integer) film.get("queuePosition"), (Long) film.get("id"));
        }
        return new ArrayList<>(order.values());
    }

    private interface Check {
        boolean holds() throws Exception;
    }

    /** A phone, and a provider that holds each film at its half. */
    private static final class Bench implements AutoCloseable, FilmDownloads.Phone {
        File root = Files.createTempDirectory("film-downloads").toFile();
        volatile FilmDownloads films = open(root);
        private final List<File> roots = new ArrayList<>(Arrays.asList(root));
        private final List<Thread> threads = new ArrayList<>();
        /** What each request asked: the film, then its place when it was not from its start. */
        final List<String> asked = Collections.synchronizedList(new ArrayList<>());
        volatile String lastPath;
        /** How many came at once, as the list said it at each request. */
        volatile int most;
        volatile int refused;
        volatile boolean resumes = true;
        volatile long free = Long.MAX_VALUE;
        /** How many connections went by the network of the phone. */
        volatile int opened;
        /** The pictures asked for. */
        final List<String> pictured = Collections.synchronizedList(new ArrayList<>());
        /** Their site cannot answer for the late ones. */
        volatile boolean unwell = true;
        private final Map<Integer, CountDownLatch> held = new ConcurrentHashMap<>();
        private final HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);

        Bench() throws IOException {
            server.setExecutor(Executors.newCachedThreadPool(task -> {
                Thread thread = new Thread(task);
                thread.setDaemon(true);
                return thread;
            }));
            server.createContext("/", this::answer);
            server.createContext("/pictures/", this::show);
            server.start();
        }

        private void answer(HttpExchange exchange) throws IOException {
            lastPath = exchange.getRequestURI().getPath();
            int film = Integer.parseInt(lastPath.replaceAll(".*/|\\..*", ""));
            String range = exchange.getRequestHeaders().getFirst("Range");
            asked.add(film + (range == null ? "" : " " + range));
            most = Math.max(most, count("downloading"));
            Headers says = exchange.getResponseHeaders();
            says.set("Connection", "close");
            says.set("Content-Type", "video/x-matroska");
            if (film == refused || lastPath.startsWith("/gone/")) {
                exchange.sendResponseHeaders(film == refused ? 403 : 404, -1);
                exchange.close();
                return;
            }
            boolean piece = resumes && range != null;
            int from = piece ? Integer.parseInt(range.substring(6, range.length() - 1)) : 0;
            if (resumes) says.set("Accept-Ranges", "bytes");
            if (piece) says.set("Content-Range", "bytes " + from + "-" + (SIZE - 1) + "/" + SIZE);
            exchange.sendResponseHeaders(piece ? 206 : 200, SIZE - from);
            OutputStream out = exchange.getResponseBody();
            byte[] bytes = bytes(film);
            int half = Math.max(from, HALF);
            out.write(bytes, from, half - from);
            out.flush();
            try {
                holder(film).await();
            } catch (InterruptedException e) {
                throw new IOException(e);
            }
            out.write(bytes, half, SIZE - half);
            exchange.close();
        }

        String site() {
            return "http://127.0.0.1:" + server.getAddress().getPort();
        }

        String picture(String name) {
            return site() + "/pictures/" + name;
        }

        /** Not at once: a transfer that does not wait for them would be over before. */
        private void show(HttpExchange exchange) throws IOException {
            String name = exchange.getRequestURI().getPath().replaceAll(".*/", "");
            pictured.add(name);
            try {
                Thread.sleep(200);
            } catch (InterruptedException e) {
                throw new IOException(e);
            }
            if (unwell && name.startsWith("late")) {
                exchange.sendResponseHeaders(503, -1);
            } else {
                byte[] bytes = name.equals("page") ? "<html>".getBytes(StandardCharsets.US_ASCII) : JPEG;
                exchange.sendResponseHeaders(200, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
            exchange.close();
        }

        private CountDownLatch holder(int film) {
            return held.computeIfAbsent(film, any -> new CountDownLatch(1));
        }

        /** This film is held no more. */
        void finish(int film) {
            holder(film).countDown();
        }

        // ------------------------------------------------------------ the page
        long ask(int film) {
            Map<String, Object> said = start(film, "one", "one");
            assertEquals("film " + film + " is taken: " + said, true, said.get("success"));
            return (Long) said.get("id");
        }

        Map<String, Object> start(int film, String playlist, String place) {
            return films.start(request(film, playlist, place));
        }

        Map<String, Object> request(int film, String playlist, String place) {
            Map<String, Object> request = Json.object();
            request.put("playlistId", playlist);
            request.put("contentType", "vod");
            request.put("xtreamId", film);
            request.put("title", "Film " + film);
            request.put("url", address(place, film));
            return request;
        }

        /** Its provider has no such page at the first address, nor at some of the others maybe. */
        Map<String, Object> programme(int film, String... others) {
            Map<String, Object> request = request(film, "one", "gone");
            request.put("contentType", "catchup");
            request.put("otherUrls", Arrays.asList(others));
            return request;
        }

        String address(String place, int film) {
            return site() + "/" + place + "/" + film + ".mkv";
        }

        Map<String, Object> film(long id) {
            for (Map<String, Object> film : films.list()) if (film.get("id").equals(id)) return film;
            return null;
        }

        String status(long id) {
            return (String) film(id).get("status");
        }

        int count(String status) {
            int count = 0;
            for (Map<String, Object> film : films.list()) if (film.get("status").equals(status)) count++;
            return count;
        }

        List<Long> order() {
            return FilmDownloadsTest.order(films);
        }

        // ----------------------------------------------------------- the phone
        /** One more thread, as the phone gives it. */
        Object carry() {
            FilmDownloads list = films;
            Object hand = list.hand();
            Thread thread = new Thread(() -> list.bring(hand));
            thread.setDaemon(true);
            thread.start();
            threads.add(thread);
            return hand;
        }

        /** As many as they need. */
        void carryAll() {
            for (int more = films.missing(); more > 0; more--) carry();
        }

        /** How many of its threads are there now. */
        int threads(Thread.State state) {
            int count = 0;
            for (Thread thread : threads) if (thread.getState() == state) count++;
            return count;
        }

        @Override
        public long freeBytes() {
            return free;
        }

        @Override
        public URLConnection open(URL place) throws IOException {
            opened++;
            return place.openConnection();
        }

        @Override
        public void changed() {}

        private FilmDownloads open(File folder) {
            return new FilmDownloads(folder, this, (url, agent, part, film, total, phone) ->
                new FilmDownload(url, agent, part, film, total, phone, false, 200_000, new FilmPace()));
        }

        /** The list of an app that starts on the folder as it is now. */
        FilmDownloads copy() throws IOException {
            File copy = Files.createTempDirectory("film-downloads").toFile();
            roots.add(copy);
            for (File folder : root.listFiles()) {
                File into = new File(copy, folder.getName());
                into.mkdir();
                for (File file : folder.listFiles()) Files.copy(file.toPath(), new File(into, file.getName()).toPath());
            }
            return open(copy);
        }

        /** The app is killed now, and starts again. */
        void isKilled() throws Exception {
            FilmDownloads after = copy();
            // The one before asks nothing any more, and its threads leave.
            films.pauseAll();
            until("its threads are gone", () -> threads(Thread.State.TERMINATED) == threads.size());
            root = roots.get(roots.size() - 1);
            films = after;
            asked.clear();
        }

        // ---------------------------------------------------------- the checks
        void until(String what, Check check) throws Exception {
            long limit = System.nanoTime() + TimeUnit.SECONDS.toNanos(15);
            while (!check.holds()) {
                assertTrue(what + " (" + films.list() + ")", System.nanoTime() < limit);
                Thread.sleep(5);
            }
        }

        void isHalfway(long id) throws Exception {
            until("halfway " + id, () -> status(id).equals("downloading") && ((Number) film(id).get("bytesDownloaded")).longValue() >= HALF);
        }

        File folder(long id) {
            return new File(root, "" + id);
        }

        void isWhole(int film, long id) throws IOException {
            assertEquals("film " + film, "completed", status(id));
            assertEquals("its file, under its name", Arrays.asList("Film " + film + ".mkv", "card.json"), names(folder(id)));
            assertTrue("byte for byte", Arrays.equals(bytes(film), Files.readAllBytes(new File(folder(id), "Film " + film + ".mkv").toPath())));
        }

        @Override
        public void close() {
            for (int film = 1; film <= 10; film++) finish(film);
            server.stop(0);
            for (File one : roots) {
                for (File folder : one.listFiles()) {
                    File[] files = folder.listFiles();
                    if (files != null) for (File file : files) file.delete();
                    folder.delete();
                }
                one.delete();
            }
        }
    }
}
