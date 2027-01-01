package fr.aurora.telephone.backend;

import fr.aurora.telephone.backend.FilmDownload.End;

import java.io.File;
import java.io.IOException;
import java.net.URL;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The films asked for on this phone, and the one that comes: one at a time, an account often has a single place.
 *
 * <p>The folder is the list. Each film has its own in it, named by its number, which is also when it was asked: the
 * film, and a small card that says what the page asked. How far it came is never written, its file says it. A card
 * lost or damaged loses no film: its file still tells its title.
 *
 * <p>Pure Java. The phone gives a thread for each film that waits: for Android, a transfer the user asked for is one job
 * for each title. It runs some ten of them at once, whichever it likes: no thread is a film's own, each takes the first
 * of the line.
 */
public final class FilmDownloads {

    /** What it needs of the phone. */
    public interface Phone {
        long freeBytes();

        /** By the network of the transfers. */
        default URLConnection open(URL place) throws IOException {
            return place.openConnection();
        }

        /** The list changed, or a film needs a thread. Said from any thread, the list held: to be passed on. */
        void changed();
    }

    /** The tests do not wait as long as he does. */
    interface Maker {
        FilmDownload of(String url, String userAgent, File part, File film, long total, FilmDownload.Phone phone);
    }

    private static final String QUEUED = "queued";
    private static final String DOWNLOADING = "downloading";
    private static final String PAUSED = "paused";
    private static final String COMPLETED = "completed";
    private static final String FAILED = "failed";
    private static final String CANCELED = "canceled";

    private static final String CARD = "card.json";
    private static final String PART = ".part";
    private static final String GONE = ".gone";
    /** A name longer than 255 bytes is refused by the phone; the rest is for its ends. */
    private static final int NAME_BYTES = 200;
    private static final Pattern FORBIDDEN = Pattern.compile("[<>:\"/\\\\|?*\\p{Cntrl}]");
    private static final Pattern ROOM = Pattern.compile("DOWNLOAD_WAITS_FOR_SPACE \\((\\d+)\\)");
    private static final Pattern EXTENSION =
        Pattern.compile("[^?#]*\\.(mkv|mp4|avi|ts|m4v|mov|webm|mpg|mpeg|wmv|flv|m2ts|3gp)(?:[?#].*)?", Pattern.CASE_INSENSITIVE);

    /** Given back to the page as it asked them: it shows a film from the phone as it does one from the PC. */
    private static final String[] SHOWN = {
        "playlistId", "xtreamId", "contentType", "catchup", "seriesXtreamId", "seasonNumber", "episodeNumber",
        "episodeIdentityScope", "title", "url", "posterUrl", "metadataSnapshot"
    };

    private static final Comparator<Item> ORDER = Comparator.<Item>comparingDouble(item -> item.place).thenComparingLong(item -> item.id);

    private static final class Item {
        final long id;
        final File folder;
        /** Word for word. */
        Map<String, Object> asked = Json.object();
        String name;
        String status = QUEUED;
        /** Why it failed, in the words the page knows. */
        String reason;
        /** How many of its addresses gave nothing, one after the other, and why ({@link #orElsewhere}). */
        int silent;
        String nothing;
        /** 0 as long as the provider has not said it. */
        long total;
        double place;
        long changed;
        /** Each address of its sheet whose picture is here, then its file. Written after it: one that is not here is not whole. */
        Map<String, Object> pictures = Json.object();
        /** While it comes. */
        FilmDownload download;

        Item(long id, File folder) {
            this.id = id;
            this.folder = folder;
        }

        File film() {
            return new File(folder, name);
        }

        File part() {
            return new File(folder, name + PART);
        }

        boolean is(String... statuses) {
            for (String one : statuses) if (one.equals(status)) return true;
            return false;
        }

        String url() {
            return Json.optString(asked, "url");
        }
    }

    private final File root;
    private final Phone phone;
    private final Maker maker;
    private final TreeMap<Long, Item> items = new TreeMap<>();
    /** No number is given twice, even once its film is gone. */
    private long last;
    /** Another one each time the list changes: the bytes that come do not count. */
    private long revision = 1;
    /** The threads given, and not wanted back. */
    private final Set<Object> hands = new HashSet<>();
    private Item coming;
    /** The thread that brings it. */
    private Object carrier;
    /** The accounts whose last place is taken by what he watches himself. */
    private Set<String> watched = new HashSet<>();
    /** As the page said them last. */
    private Set<String> said = new HashSet<>();
    /** Those of the film another player has; null: none has any. */
    private Set<String> lent;
    /** It is asleep there, and keeps none. */
    private boolean asleep;
    /** Pictures come now; the page follows the list until they are here. */
    private boolean picturesCome;
    /** Those their site does not have: not asked again before the next start. */
    private final Set<String> refused = new HashSet<>();

    /** @param root on the storage of the app, for nothing else; it is made when it is not there. */
    public FilmDownloads(File root, Phone phone) {
        this(root, phone, FilmDownload::new);
    }

    FilmDownloads(File root, Phone phone, Maker maker) {
        this.root = root;
        this.phone = phone;
        this.maker = maker;
        root.mkdirs();
        for (File folder : files(root)) {
            if (folder.getName().endsWith(GONE)) erase(folder);
            if (!folder.getName().matches("\\d{1,18}")) continue;
            Item item = read(folder);
            if (item != null) items.put(item.id, item);
        }
        if (!items.isEmpty()) last = items.lastKey();
    }

    // ---------------------------------------------------------------- the page
    /** Every film, the oldest first, each as the PC says its own. */
    public synchronized List<Map<String, Object>> list() {
        return list("");
    }

    private List<Map<String, Object>> list(String place) {
        List<Item> line = line();
        List<Map<String, Object>> all = new ArrayList<>();
        for (Item item : items.values()) {
            Map<String, Object> said = Json.object();
            said.put("id", item.id);
            for (String name : SHOWN) if (item.asked.get(name) != null) said.put(name, item.asked.get(name));
            Map<String, Object> pictures = Json.object();
            for (Map.Entry<String, Object> one : item.pictures.entrySet()) pictures.put(one.getKey(), place + item.id + "/" + one.getValue());
            if (!pictures.isEmpty()) said.put("keptImages", pictures);
            boolean whole = item.is(COMPLETED);
            File file = whole ? item.film() : item.part();
            said.put("fileName", item.name);
            said.put("filePath", item.id + "/" + item.name);
            said.put("status", item.status);
            said.put("fileAvailability", !whole ? "not-applicable" : file.isFile() ? "available" : "missing");
            said.put("bytesDownloaded", item.is(CANCELED) ? 0 : item.download != null ? item.download.kept() : file.length());
            if (item.total > 0) said.put("totalBytes", item.total);
            String reason = item.is(QUEUED) && waitsForPlace(item) ? "DOWNLOAD_WAITS_FOR_PLACE" : item.reason;
            if (reason != null) said.put("errorMessage", reason);
            int rank = line.indexOf(item);
            said.put("queuePosition", rank < 0 ? null : rank + 1);
            said.put("createdAt", Instant.ofEpochMilli(item.id).toString());
            said.put("updatedAt", Instant.ofEpochMilli(item.changed).toString());
            all.add(said);
        }
        return all;
    }

    /** To be played; null when it is not here, or not whole. */
    synchronized File film(long id) {
        Item item = items.get(id);
        return item != null && isHere(item) ? item.film() : null;
    }

    /** One of its pictures; null when there is none of that name. */
    synchronized File picture(long id, String name) {
        Item item = items.get(id);
        return item != null && item.pictures.containsValue(name) ? new File(item.folder, name) : null;
    }

    /**
     * For a page that has the list already: only how far the film that comes is, as long as nothing else changed.
     *
     * @param seen the revision of the list it has; 0 when it has none.
     * @param place where the pictures are read, before the number of their film ({@link KeptFilms}).
     */
    public synchronized Map<String, Object> list(long seen, String place) {
        Map<String, Object> said = Json.object();
        said.put("revision", revision);
        if (picturesCome) said.put("pictures", true);
        if (seen != revision) {
            said.put("films", list(place));
        } else if (coming != null) {
            said.put("id", coming.id);
            said.put("bytesDownloaded", coming.download.kept());
        }
        return said;
    }

    /** What is free on the phone, and those that waited for room and have it now. */
    public synchronized Map<String, Object> space() {
        long free = phone.freeBytes();
        List<Long> ready = new ArrayList<>();
        for (Item item : line()) {
            Matcher needs = ROOM.matcher(item.is(PAUSED) && item.reason != null ? item.reason : "");
            if (needs.matches() && Long.parseLong(needs.group(1)) <= free) ready.add(item.id);
        }
        Map<String, Object> said = Json.object();
        said.put("freeBytes", free);
        said.put("ready", ready);
        return said;
    }

    /** A film as the page asks it. One that failed, or whose file is gone, goes on with what is here of it. */
    public synchronized Map<String, Object> start(Map<String, Object> asked) {
        String url = Json.optString(asked, "url");
        String title = Json.optString(asked, "title");
        if (url == null || title == null) return failed("No film asked");
        Item same = same(asked);
        if (same != null && same.is(QUEUED, DOWNLOADING, PAUSED)) return known(same, "already-in-progress", "Download already in progress");
        if (same != null && isHere(same)) return known(same, "already-downloaded", "Download already completed");

        long id = Math.max(last + 1, System.currentTimeMillis());
        Item item = same != null ? same : new Item(id, new File(root, Long.toString(id)));
        item.asked = same == null ? asked : whereItWas(same, asked);
        item.silent = 0;
        // What is here of it goes on under the name it has.
        if (same == null || !item.part().isFile()) {
            // As on the PC: a programme is always a « .ts », whatever its address says.
            item.name = nameOf(title, "catchup".equals(asked.get("contentType")) ? ".ts" : url);
            item.total = 0;
        }
        toTheEnd(item);
        if (same == null) {
            // Without its card, nobody would know at the next start what this file was.
            if (!item.folder.mkdirs() || !keep(item)) {
                erase(item.folder);
                return failed("DOWNLOAD_DISK_WRITE_FAILED");
            }
            last = item.id;
            items.put(item.id, item);
        }
        becomes(item, QUEUED);
        return done(item.id);
    }

    /** From any thread but the screen's, as all those that may cut the film that comes. */
    public Map<String, Object> pause(long id) {
        FilmDownload cut;
        synchronized (this) {
            Item item = items.get(id);
            if (item == null || !item.is(QUEUED, DOWNLOADING)) return failed("Download is not in the queue");
            becomes(item, PAUSED);
            cut = item.download;
        }
        if (cut != null) cut.stop();
        return done(id);
    }

    /** All those that come or wait: what is here of them stays. */
    public void pauseAll() {
        FilmDownload cut;
        synchronized (this) {
            cut = coming != null ? coming.download : null;
            for (Item item : line()) if (!item.is(PAUSED)) becomes(item, PAUSED);
        }
        if (cut != null) cut.stop();
    }

    /** It keeps the place it had. */
    public synchronized Map<String, Object> resume(long id) {
        Item item = items.get(id);
        if (item == null || !item.is(PAUSED)) return failed("Download is not paused");
        becomes(item, QUEUED);
        return done(id);
    }

    /** One that failed, was canceled, or whose file is gone: after all the others. */
    public synchronized Map<String, Object> retry(long id) {
        Item item = items.get(id);
        if (item == null || item.is(QUEUED, DOWNLOADING, PAUSED) || isHere(item)) return failed("Download cannot be retried");
        if (item.url() == null) return failed("DOWNLOAD_UNREACHABLE");
        if (!item.part().isFile()) item.total = 0;
        toTheEnd(item);
        becomes(item, QUEUED);
        return done(id);
    }

    /** One that is here, or is no more: what is left of it is erased, and it comes from its start, after all the others. */
    public synchronized Map<String, Object> again(long id) {
        Item item = items.get(id);
        if (item == null || item.is(QUEUED, DOWNLOADING, PAUSED)) return failed("Download cannot be retried");
        if (item.url() == null) return failed("DOWNLOAD_UNREACHABLE");
        item.film().delete();
        return retry(id);
    }

    /** Its sheet, read again with a network. All the episodes of a series have the same one, each with its own number. */
    public synchronized Map<String, Object> describe(long id, Map<String, Object> sheet) {
        Item item = items.get(id);
        if (item == null) return failed("Download not found");
        for (Item one : items.values()) {
            if (one != item && !sameSeries(one, item)) continue;
            Map<String, Object> its = Json.object();
            its.putAll(sheet);
            Object before = one.asked.get("metadataSnapshot");
            Object episode = before instanceof Map ? ((Map<?, ?>) before).get("episode") : null;
            if (episode != null) its.put("episode", episode);
            else if (one != item) its.remove("episode");
            one.asked.put("metadataSnapshot", its);
            one.changed = System.currentTimeMillis();
            keep(one);
        }
        told();
        return done(id);
    }

    /**
     * Out of the list, those that failed, were canceled or are no more on the phone: never a film that is here.
     *
     * @param playlist of this account only; null for all of them.
     */
    public synchronized Map<String, Object> clear(String playlist) {
        for (Item item : new ArrayList<>(items.values())) {
            boolean asked = playlist == null || playlist.equals(Json.optString(item.asked, "playlistId"));
            if (!asked || item.is(QUEUED, DOWNLOADING, PAUSED) || isHere(item)) continue;
            Map<String, Object> said = remove(item.id);
            if (said.get("error") != null) return said;
        }
        return done(0);
    }

    /** What came of it is erased; it stays in the list. */
    public Map<String, Object> cancel(long id) {
        FilmDownload cut;
        synchronized (this) {
            Item item = items.get(id);
            if (item == null || !item.is(QUEUED, DOWNLOADING, PAUSED)) return failed("Download is not in the queue");
            cut = item.download;
            // Still written, it goes in settle().
            if (cut == null) item.part().delete();
            item.total = 0;
            becomes(item, CANCELED);
        }
        if (cut != null) cut.stop();
        return done(id);
    }

    /** Out of the list, and its film out of the phone. */
    public Map<String, Object> remove(long id) {
        File gone = new File(root, id + GONE);
        FilmDownload cut;
        synchronized (this) {
            Item item = items.get(id);
            if (item == null) return failed("Download not found");
            cut = item.download;
            // Still written, it goes in settle(): not every system moves a folder whose file is open.
            // Otherwise at once, and for good: whatever is not erased now is at the next start.
            if (cut == null && item.folder.exists() && !item.folder.renameTo(gone)) return failed("DOWNLOAD_DISK_WRITE_FAILED");
            items.remove(id);
            item.status = CANCELED;
            // The app killed before settle(), its next start erases what came.
            if (cut != null) keep(item);
            told();
        }
        if (cut != null) cut.stop();
        else erase(gone);
        return done(id);
    }

    /**
     * Another place for one that waits.
     *
     * @param position « first »: it comes now, paused or not, and the one that comes gives way; « before » or « after »
     *     the one that waits as {@code target}.
     * @return with « startsAfterActive » when the one that comes stays: cut, it would come from its start again.
     */
    public Map<String, Object> move(long id, String position, long target) {
        FilmDownload cut = null;
        Map<String, Object> said = done(id);
        synchronized (this) {
            Item item = items.get(id);
            if (item == null || !item.is(QUEUED, PAUSED)) return failed("Download is not waiting in the queue");
            List<Item> line = line();
            line.remove(item);
            int at;
            if (position.equals("first")) {
                boolean stays = coming != null && (waitsForPlace(item) || !coming.download.resumes());
                if (coming != null && !stays) cut = coming.download;
                if (stays) said.put("startsAfterActive", true);
                at = stays ? 1 : 0;
                item.status = QUEUED;
            } else {
                at = line.indexOf(items.get(target));
                if (at < 0 || line.get(at) == coming) return failed("Download is not waiting in the queue");
                if (position.equals("after")) at++;
            }
            place(item, line, at);
            becomes(item, item.status);
        }
        if (cut != null) cut.stop();
        return said;
    }

    /**
     * He starts to watch something, or stops: the film that comes gives its place, or takes it back.
     *
     * @param accounts all those that have no place left for a film.
     */
    public void watches(Collection<String> accounts) {
        takes(() -> said = new HashSet<>(accounts));
    }

    /**
     * Another player has his film, or he is back from it. The page closes its own player then, and sleeps: the places
     * taken when he left stay so, with those it says meanwhile.
     */
    public void lend(boolean now) {
        takes(() -> {
            lent = now ? new HashSet<>(watched) : null;
            asleep = false;
        });
    }

    /** Paused there for long, his film gives its place, as it does here (long-pause.ts); played again, it takes it back. */
    public void sleeps(boolean now) {
        takes(() -> asleep = now);
    }

    private void takes(Runnable change) {
        FilmDownload cut;
        synchronized (this) {
            change.run();
            Set<String> now = new HashSet<>(said);
            if (lent != null) {
                lent.addAll(said);
                if (!asleep) now.addAll(lent);
            }
            if (now.equals(watched)) return;
            watched = now;
            cut = coming != null && waitsForPlace(coming) ? coming.download : null;
            told();
        }
        if (cut != null) cut.stop();
    }

    // --------------------------------------------------------------- the phone
    /** How many more threads they need. */
    public synchronized int missing() {
        return Math.max(0, wanted() - hands.size());
    }

    /** A thread is given: {@link #bring} is to be called on it, and until then it counts already. */
    public synchronized Object hand() {
        Object hand = new Object();
        hands.add(hand);
        return hand;
    }

    /** On the thread given: the first film of the line, then others as long as they are no fewer than the threads. */
    public void bring(Object hand) {
        Thread pictures = null;
        Item item = turn(hand);
        while (item != null) {
            End end = item.download.bring();
            synchronized (this) {
                settle(item, end);
                if (end == End.DONE && !picturesCome) pictures = bringPictures(phone::open);
                // Before those that wait: Android counts the hours of each, the one that worked leaves first.
                item = turn(hand);
            }
        }
        try {
            // Once its last transfer is over, Android may stop the app.
            if (pictures != null) pictures.join();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** The phone wants this thread back: the film it brings stays in the queue, for another one. */
    public void dismiss(Object hand) {
        FilmDownload cut;
        synchronized (this) {
            hands.remove(hand);
            cut = hand == carrier ? coming.download : null;
            notifyAll();
        }
        if (cut != null) cut.stop();
    }

    // ------------------------------------------------------------ the pictures
    /** Those that did not come with their film: their site did not answer, or its sheet changed since. */
    public synchronized void bringPictures() {
        if (!picturesCome) bringPictures(URL::openConnection);
    }

    /** On a thread of their own: no film waits for them. */
    private Thread bringPictures(FilmConnection.Opener opener) {
        picturesCome = true;
        Thread thread = new Thread(() -> {
            // Asked again the next time only, whatever they still have to give.
            Set<String> silent = new HashSet<>();
            for (Picture next = nextPicture(silent); next != null; next = nextPicture(silent)) {
                try {
                    take(next, FilmPictures.read(next.place, opener));
                } catch (IOException | RuntimeException e) {
                    silent.add(FilmPictures.siteOf(next.place));
                }
            }
        }, "film-pictures");
        thread.start();
        return thread;
    }

    private static final class Picture {
        final Item item;
        /** As its sheet says it: the page asks for it under that name. */
        final String address;
        /** Where it is now. */
        final String place;

        Picture(Item item, String address, String place) {
            this.item = item;
            this.address = address;
            this.place = place;
        }
    }

    /** Of the last film first; null when none is left to ask. */
    private synchronized Picture nextPicture(Set<String> silent) {
        for (Item item : items.descendingMap().values()) {
            if (!isHere(item)) continue;
            for (String address : FilmPictures.of(item.asked)) {
                String place = FilmPictures.now(address, item.asked);
                if (item.pictures.containsKey(address) || refused.contains(place) || silent.contains(FilmPictures.siteOf(place))) continue;
                return new Picture(item, address, place);
            }
        }
        picturesCome = false;
        return null;
    }

    private synchronized void take(Picture picture, byte[] bytes) throws IOException {
        Item item = picture.item;
        if (bytes == null) refused.add(picture.place);
        // He may have removed its film meanwhile.
        if (bytes == null || items.get(item.id) != item) return;
        String name = item.pictures.size() + "." + FilmPictures.kindOf(bytes);
        Files.write(new File(item.folder, name).toPath(), bytes);
        item.pictures.put(picture.address, name);
        keep(item);
        told();
    }

    // ---------------------------------------------------------------- its turn
    private int wanted() {
        int films = 0;
        for (Item item : items.values()) if (item.is(QUEUED, DOWNLOADING)) films++;
        return films;
    }

    /** Waits for the film this thread is to bring. null: it is one too many, or wanted back, and counts no more. */
    private synchronized Item turn(Object hand) {
        while (hands.contains(hand) && hands.size() <= wanted()) {
            Item next = coming == null ? next() : null;
            if (next != null) {
                carrier = hand;
                comes(next);
                return next;
            }
            if (!waited()) hands.remove(hand);
        }
        hands.remove(hand);
        return null;
    }

    /** The first of those whose account has a place free. */
    private Item next() {
        for (Item item : line()) if (item.is(QUEUED) && !waitsForPlace(item)) return item;
        return null;
    }

    private void comes(Item item) {
        // The next start of the app finds the order he sees now.
        List<Item> line = line();
        if (line.get(0) != item) place(item, line, 0);
        coming = item;
        item.download = maker.of(item.url(), agentOf(item), item.part(), item.film(), item.total, phoneOf(item));
        becomes(item, DOWNLOADING);
    }

    private void settle(Item item, End end) {
        FilmDownload download = item.download;
        item.download = null;
        coming = null;
        carrier = null;
        if (items.get(item.id) != item) {
            erase(item.folder);
            told();
            return;
        }
        String status = item.status;
        String reason = null;
        if (item.is(CANCELED)) {
            item.part().delete();
            item.film().delete();
            item.total = 0;
        } else {
            item.total = download.total();
            if (end == End.DONE) {
                status = COMPLETED;
            } else if (item.is(DOWNLOADING)) {
                // Otherwise he paused it, or asked it again meanwhile: it is as he said last.
                status = end == End.STOPPED ? QUEUED : end == End.NO_ROOM ? PAUSED : FAILED;
                if (end != End.STOPPED) reason = why(end, download);
                if (end == End.REFUSED || end == End.NOT_A_FILM) {
                    reason = orElsewhere(item, reason);
                    if (reason == null) status = QUEUED;
                }
            }
            if (!status.equals(QUEUED)) item.silent = 0;
        }
        becomes(item, status, reason);
    }

    /**
     * A programme may be at several addresses, and only one is its provider's: when one gives nothing, the next is asked,
     * at the same place in the line. All of them asked, they are in their first order again, for another try.
     *
     * @return null when the next one is to be asked, or why it failed.
     */
    private static String orElsewhere(Item item, String reason) {
        Object others = item.asked.get("otherUrls");
        if (item.part().length() > 0 || !(others instanceof List) || ((List<?>) others).isEmpty()) return reason;
        List<Object> line = new ArrayList<>((List<?>) others);
        line.add(item.url());
        item.asked.put("url", line.remove(0));
        item.asked.put("otherUrls", line);
        // « It has no such page » is what an address that is not its own says: any other answer tells more.
        if (item.silent == 0 || item.nothing.contains("(404)")) item.nothing = reason;
        return ++item.silent <= line.size() ? null : item.nothing;
    }

    /**
     * What is here of a programme came from one of its addresses. Asked anew, that one is first again, the others behind it:
     * with something of it here, {@link #orElsewhere} asks no other.
     */
    private static Map<String, Object> whereItWas(Item item, Map<String, Object> asked) {
        Object others = asked.get("otherUrls");
        if (item.part().length() == 0 || !(others instanceof List) || !((List<?>) others).contains(item.url())) return asked;
        List<Object> line = new ArrayList<>((List<?>) others);
        line.remove(item.url());
        line.add(0, asked.get("url"));
        asked.put("url", item.url());
        asked.put("otherUrls", line);
        return asked;
    }

    private static String why(End end, FilmDownload download) {
        switch (end) {
            case REFUSED:
                return "DOWNLOAD_REFUSED (" + download.refusal() + ")";
            case NOT_A_FILM:
                return "DOWNLOAD_NOT_A_FILM";
            case ANOTHER_FILE:
                return "DOWNLOAD_ANOTHER_FILE";
            case NO_ROOM:
                // As on the PC: paused, the page starts it again once it has its room (space()).
                return "DOWNLOAD_WAITS_FOR_SPACE (" + download.needed() + ")";
            case DISK:
                return "DOWNLOAD_DISK_WRITE_FAILED";
            default:
                return download.kept() > 0 ? "DOWNLOAD_NETWORK_INTERRUPTED" : "DOWNLOAD_UNREACHABLE";
        }
    }

    private FilmDownload.Phone phoneOf(Item item) {
        return new FilmDownload.Phone() {
            @Override
            public long freeBytes() {
                return phone.freeBytes();
            }

            @Override
            public URLConnection open(URL place) throws IOException {
                return phone.open(place);
            }

            @Override
            public void sizeKnown(long bytes) throws IOException {
                synchronized (FilmDownloads.this) {
                    item.total = bytes;
                    write(item);
                    told();
                }
            }
        };
    }

    private boolean waitsForPlace(Item item) {
        return watched.contains(Json.optString(item.asked, "playlistId"));
    }

    private boolean waited() {
        try {
            wait();
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    // ---------------------------------------------------------------- the line
    /** The one that comes, then those that wait or are paused. */
    private List<Item> line() {
        List<Item> line = new ArrayList<>();
        for (Item item : items.values()) if (item.is(QUEUED, DOWNLOADING, PAUSED)) line.add(item);
        line.sort(ORDER);
        return line;
    }

    private void toTheEnd(Item item) {
        List<Item> line = line();
        place(item, line, line.size());
    }

    /** Between two others: only its own card is written again. */
    private static void place(Item item, List<Item> line, int at) {
        if (line.isEmpty()) return;
        double before = at > 0 ? line.get(at - 1).place : line.get(0).place - 2;
        double after = at < line.size() ? line.get(at).place : before + 2;
        item.place = (before + after) / 2;
    }

    // ---------------------------------------------------------------- the card
    private void becomes(Item item, String status) {
        becomes(item, status, null);
    }

    private void becomes(Item item, String status, String reason) {
        item.status = status;
        item.reason = reason;
        item.changed = System.currentTimeMillis();
        keep(item);
        told();
    }

    private void told() {
        revision++;
        notifyAll();
        phone.changed();
    }

    /** Not written, the list is still right as long as the app lives, and the file says the rest at its next start. */
    private static boolean keep(Item item) {
        try {
            write(item);
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private static void write(Item item) throws IOException {
        Map<String, Object> card = Json.object();
        card.put("asked", item.asked);
        card.put("name", item.name);
        card.put("status", item.status);
        card.put("reason", item.reason);
        card.put("total", item.total);
        card.put("place", item.place);
        card.put("changed", item.changed);
        card.put("pictures", item.pictures);
        JsonFile.write(new File(item.folder, CARD), card);
    }

    /** At the start of the app, which may have been killed at any time; null when nothing is left of it. */
    @SuppressWarnings("unchecked")
    private static Item read(File folder) {
        Item item = new Item(Long.parseLong(folder.getName()), folder);
        Map<String, Object> card = JsonFile.read(new File(folder, CARD));
        item.name = Json.optString(card, "name");
        item.status = Json.optString(card, "status");
        if (item.name == null || item.status == null || !(card.get("asked") instanceof Map)) return fromItsFile(item);
        item.asked = (Map<String, Object>) card.get("asked");
        item.reason = Json.optString(card, "reason");
        item.total = (long) number(card, "total");
        item.place = number(card, "place");
        item.changed = (long) number(card, "changed");
        if (card.get("pictures") instanceof Map) item.pictures = (Map<String, Object>) card.get("pictures");
        if (item.is(CANCELED)) {
            item.part().delete();
            item.film().delete();
        } else if (item.film().isFile()) {
            item.status = COMPLETED;
            item.reason = null;
        } else if (item.is(DOWNLOADING)) {
            item.status = QUEUED;
        }
        return item;
    }

    private static Item fromItsFile(Item item) {
        for (File file : files(item.folder)) {
            String name = file.getName();
            if (name.startsWith(CARD) || name.matches(FilmPictures.NAME)) continue;
            boolean whole = !name.endsWith(PART);
            item.name = whole ? name : name.substring(0, name.length() - PART.length());
            item.asked.put("playlistId", "");
            item.asked.put("xtreamId", 0);
            item.asked.put("contentType", "vod");
            item.asked.put("title", item.name.replaceFirst("\\.[^.]*$", ""));
            item.status = whole ? COMPLETED : FAILED;
            item.reason = whole ? null : "DOWNLOAD_UNREACHABLE";
            item.total = whole ? file.length() : 0;
            item.changed = file.lastModified();
            return item;
        }
        erase(item.folder);
        return null;
    }

    private static double number(Map<?, ?> map, String name) {
        Object value = map.get(name);
        return value instanceof Number ? ((Number) value).doubleValue() : 0;
    }

    // ---------------------------------------------------------------- the film
    /** The same account, the same kind, the same number; of a channel, the same programme. */
    private Item same(Map<String, Object> asked) {
        for (Item item : items.values()) {
            if (item.url() != null && identity(item.asked).equals(identity(asked))) return item;
        }
        return null;
    }

    private static String identity(Map<String, Object> asked) {
        Object programme = asked.get("catchup");
        double start = programme instanceof Map ? number((Map<?, ?>) programme, "startTimestamp") : 0;
        return asked.get("playlistId") + " " + asked.get("contentType") + " " + number(asked, "xtreamId") + " " + start;
    }

    private static boolean sameSeries(Item one, Item other) {
        double series = number(one.asked, "seriesXtreamId");
        return series > 0 && series == number(other.asked, "seriesXtreamId") && String.valueOf(one.asked.get("playlistId")).equals(String.valueOf(other.asked.get("playlistId")));
    }

    private static boolean isHere(Item item) {
        return item.is(COMPLETED) && item.film().isFile();
    }

    private static String agentOf(Item item) {
        Object headers = item.asked.get("headers");
        Object agent = headers instanceof Map ? ((Map<?, ?>) headers).get("userAgent") : null;
        return agent instanceof String ? (String) agent : null;
    }

    static String nameOf(String title, String url) {
        String name = FORBIDDEN.matcher(title).replaceAll("_").trim();
        while (name.getBytes(StandardCharsets.UTF_8).length > NAME_BYTES) name = name.substring(0, name.offsetByCodePoints(name.length(), -1));
        Matcher extension = EXTENSION.matcher(url);
        return (name.isEmpty() ? "_" : name) + "." + (extension.matches() ? extension.group(1).toLowerCase(Locale.ROOT) : "mp4");
    }

    // --------------------------------------------------------------- the files
    private static File[] files(File folder) {
        File[] files = folder.listFiles();
        return files == null ? new File[0] : files;
    }

    private static void erase(File folder) {
        for (File file : files(folder)) file.delete();
        folder.delete();
    }

    // ------------------------------------------------------------- the answers
    private static Map<String, Object> done(long id) {
        Map<String, Object> said = Json.object();
        said.put("success", true);
        said.put("id", id);
        return said;
    }

    private static Map<String, Object> failed(String error) {
        Map<String, Object> said = Json.object();
        said.put("success", false);
        said.put("error", error);
        return said;
    }

    private static Map<String, Object> known(Item item, String reason, String error) {
        Map<String, Object> said = failed(error);
        said.put("id", item.id);
        said.put("reason", reason);
        return said;
    }
}
