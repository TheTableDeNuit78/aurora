package fr.aurora.telephone.backend;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Which page the app opens: its own, or a newer one it downloaded (APK-MOBILE.md, 3.4).
 *
 * <p>A page stays in the one file it came in, read in place: whole or absent, never half of one. A new one
 * is on trial at its first opening. It did not start: the page before comes back at once, and after a second
 * failure this one is never opened again. The trial is written down before it begins, so a page that takes the
 * whole app with it is found out as well. Even when it works, the page before stays beside it: the user may
 * want it back ({@link #goBack}).
 *
 * <p>Pure Java. {@link #choose} and what follows a page are for the screen's thread, {@link #take} for
 * another; the server reads through {@link #over} from any.
 */
public final class PageStore {

    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final String STATE = "state.json";
    private static final String PART = "page.part";
    private static final String INDEX = "index.html";
    private static final int FAILURES_LIMIT = 2;

    private final File folder;
    private final long appVersion;

    /** The page that has started once, and the newer one that has not; 0: the app's own, none. */
    private long proven;
    private long next;
    /** The page {@link #proven} took the place of; 0: the app's own. */
    private long before;
    /** {@link #next} is being opened. Still true when the app starts: the app did not outlive it. */
    private boolean opening;
    private int failures;
    /** The newest page given up. */
    private long refused;

    private ZipFile provenFile;
    private ZipFile nextFile;
    /** The page the server reads; null: the app's own. */
    private volatile ZipFile shown;
    /** One failure is enough for this run: the next trial is at another start of the app. */
    private boolean failedNow;

    /** @param appVersion the app's own number, its page's too */
    public PageStore(File folder, long appVersion) {
        this.folder = folder;
        this.appVersion = appVersion;
        folder.mkdirs();
        readState();
        if (opening) {
            fail();
            writeState();
        }
        // The app was replaced meanwhile: its own page is the newer one.
        if (proven <= appVersion) proven = 0;
        if (next <= Math.max(appVersion, proven)) next = 0;
        if (before <= appVersion || proven == 0) before = 0;
        openProven();
        sweep();
    }

    /** Gone or damaged, it gives way to the page before it, then to the app's own. */
    private void openProven() {
        provenFile = open(proven);
        if (provenFile == null) {
            proven = before;
            before = 0;
            provenFile = open(proven);
        }
        if (provenFile == null) proven = 0;
        shown = provenFile;
    }

    // ------------------------------------------------------------- the choice
    /**
     * A page is about to be made: the server now reads the one to open.
     *
     * @return true when it is on trial: {@link #started} or {@link #failed} must follow
     */
    public synchronized boolean choose() {
        shown = provenFile;
        if (next == 0 || failedNow) return false;
        if (nextFile == null) nextFile = open(next);
        if (nextFile == null) {
            next = 0; // not readable: downloaded again
            return false;
        }
        if (!opening(true)) return false; // no trace of it could be kept
        shown = nextFile;
        return true;
    }

    /** The page on trial is hidden (false: the user left, it is no failure) or in front again. */
    public synchronized boolean opening(boolean now) {
        if (opening == now) return true;
        opening = now;
        if (writeState()) return true;
        opening = !now;
        return false;
    }

    /** The page on trial has started; of those before, only the last one stays. */
    public synchronized void started() {
        if (!onTrial()) return;
        ZipFile left = provenFile;
        provenFile = nextFile;
        before = proven;
        proven = next;
        nextFile = null;
        next = 0;
        opening = false;
        failures = 0;
        if (writeState()) {
            close(left);
            sweep();
        }
    }

    /** The page open is not the app's own: there is one before it. */
    public synchronized boolean hasBefore() {
        return proven != 0 && !onTrial();
    }

    /**
     * The user wants the page before: this one never opens again, a newer one will.
     *
     * @return false when there is none
     */
    public synchronized boolean goBack() {
        if (!hasBefore()) return false;
        ZipFile left = provenFile;
        refused = Math.max(refused, proven);
        proven = before;
        before = 0;
        failedNow = true; // one that waits has its trial at another start of the app
        openProven();
        if (writeState()) {
            close(left);
            sweep();
        }
        return true;
    }

    /** The page on trial did not start: the server reads the one before again. */
    public synchronized void failed() {
        if (!onTrial()) return;
        shown = provenFile;
        fail();
        writeState();
        if (next == 0) {
            close(nextFile);
            nextFile = null;
            sweep();
        }
    }

    private boolean onTrial() {
        return nextFile != null && shown == nextFile;
    }

    private void fail() {
        opening = false;
        failedNow = true;
        if (++failures < FAILURES_LIMIT) return;
        refused = next;
        next = 0;
        failures = 0;
    }

    /** A newer page is here, and is not the one open. */
    public synchronized boolean waiting() {
        return next != 0 && !failedNow && !onTrial();
    }

    /** The number of the page the server reads. */
    public synchronized long shownVersion() {
        if (shown == null) return appVersion;
        return shown == nextFile ? next : proven;
    }

    // ------------------------------------------------------------- a newer one
    /** Newer than all we have, never given up, and this app is recent enough for it. */
    public synchronized boolean wants(SignedUpdate update) {
        return isNewer(update.version) && fits(update) && !onTrial();
    }

    /** False: the app itself must be replaced first. */
    public boolean fits(SignedUpdate update) {
        return update.needs <= appVersion;
    }

    private boolean isNewer(long version) {
        return version > Math.max(Math.max(appVersion, refused), Math.max(proven, next));
    }

    /** Downloads the announced page, to be opened later; it is kept only if it is that very one. */
    public void take(SignedUpdate update, InputStream from) throws IOException {
        File part = new File(folder, PART);
        try {
            copy(from, part, update);
            ZipFile read = new ZipFile(part);
            boolean page = read.getEntry(INDEX) != null;
            read.close();
            if (!page) throw new IOException("no page in it");
            keep(part, update);
        } finally {
            part.delete();
        }
    }

    private static void copy(InputStream from, File part, SignedUpdate update) throws IOException {
        MessageDigest sha256;
        try {
            sha256 = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
        long size = 0;
        try (FileOutputStream out = new FileOutputStream(part)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = from.read(buffer)) != -1) {
                size += read;
                if (size > update.pageSize) break;
                sha256.update(buffer, 0, read);
                out.write(buffer, 0, read);
            }
            out.getFD().sync(); // before its name says it is whole
        }
        if (size != update.pageSize) throw new IOException("cut or too long: " + size + " of " + update.pageSize);
        StringBuilder hex = new StringBuilder();
        for (byte b : sha256.digest()) hex.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        if (!hex.toString().equals(update.pageSha256)) throw new IOException("not the page announced");
    }

    private synchronized void keep(File part, SignedUpdate update) throws IOException {
        if (!wants(update)) return; // another one came first, or a trial began
        move(part, file(update.version));
        long nextBefore = next;
        int failuresBefore = failures;
        next = update.version;
        failures = 0;
        if (!writeState()) {
            next = nextBefore;
            failures = failuresBefore;
            file(update.version).delete();
            throw new IOException("its number could not be written");
        }
        // The newest is all that counts, even right after another failed.
        failedNow = false;
        close(nextFile);
        nextFile = null;
        sweep();
    }

    // ------------------------------------------------------------- the server
    /** The page's files ({@code www/}) from the chosen page, all of them; everything else from the app. */
    public ShellSite.AssetSource over(final ShellSite.AssetSource app) {
        return new ShellSite.AssetSource() {
            @Override
            public byte[] read(String path) throws IOException {
                ZipFile page = shown;
                if (page == null || !path.startsWith("www/")) return app.read(path);
                ZipEntry entry = page.getEntry(path.substring(4));
                if (entry == null || entry.isDirectory()) return null;
                try (InputStream in = page.getInputStream(entry)) {
                    return in.readAllBytes();
                }
            }
        };
    }

    // -------------------------------------------------------------- the files
    private File file(long version) {
        return new File(folder, "page-" + version + ".zip");
    }

    private ZipFile open(long version) {
        if (version == 0) return null;
        try {
            ZipFile page = new ZipFile(file(version));
            if (page.getEntry(INDEX) != null) return page;
            page.close();
        } catch (IOException e) {
            // Gone or damaged: the page before opens.
        }
        return null;
    }

    /** The end of the app closes them by itself; the tests start it again in one process. */
    synchronized void close() {
        close(provenFile);
        close(nextFile);
    }

    private static void close(ZipFile page) {
        try {
            if (page != null) page.close();
        } catch (IOException e) {
            // Nothing was written in it.
        }
    }

    /** Whatever is neither page nor state goes. */
    private void sweep() {
        File[] files = folder.listFiles();
        if (files == null) return;
        for (File file : files) {
            if (!file.getName().equals(STATE) && !file.getName().equals(PART)
                && !file.equals(file(proven)) && !file.equals(file(next)) && !file.equals(file(before))) file.delete();
        }
    }

    private void readState() {
        try {
            Map<?, ?> state = (Map<?, ?>) Json.parse(new String(Files.readAllBytes(new File(folder, STATE).toPath()), UTF8));
            proven = number(state, "proven");
            next = number(state, "next");
            before = number(state, "before");
            opening = next != 0 && Boolean.TRUE.equals(state.get("opening"));
            failures = (int) number(state, "failures");
            refused = number(state, "refused");
        } catch (IOException | RuntimeException e) {
            // Never written: the app's own page.
        }
    }

    private static long number(Map<?, ?> state, String name) {
        Object value = state.get(name);
        return value instanceof Number ? ((Number) value).longValue() : 0;
    }

    /** The whole of it or the one before, whenever the phone goes off. */
    private boolean writeState() {
        Map<String, Object> state = Json.object();
        state.put("proven", proven);
        state.put("next", next);
        state.put("before", before);
        state.put("opening", opening);
        state.put("failures", failures);
        state.put("refused", refused);
        File written = new File(folder, STATE + ".part");
        try {
            try (FileOutputStream out = new FileOutputStream(written)) {
                out.write(Json.write(state).getBytes(UTF8));
                out.getFD().sync();
            }
            move(written, new File(folder, STATE));
            return true;
        } catch (IOException e) {
            written.delete();
            return false;
        }
    }

    private static void move(File from, File to) throws IOException {
        Files.move(from.toPath(), to.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    }
}
