package fr.aurora.telephone.backend;

import static fr.aurora.telephone.backend.TestMain.assertEquals;
import static fr.aurora.telephone.backend.TestMain.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.Signature;
import java.util.Arrays;
import java.util.Base64;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** A newer page: only ours, whole, newer, and gone again if it does not start. */
public class PageStoreTest {

    private static final Charset UTF8 = Charset.forName("UTF-8");
    /** The number of the app the pages come to. */
    private static final long APP = 100;
    private static final KeyPair OURS = pair();
    private static final KeyPair ANOTHER = pair();
    private static final ShellSite.AssetSource IN_THE_APP = new ShellSite.AssetSource() {
        @Override
        public byte[] read(String path) {
            return ("app:" + path).getBytes(UTF8);
        }
    };

    private static KeyPair pair() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(2048);
            return generator.generateKeyPair();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    // ------------------------------------------------------------- the signed text
    private static String signed(String text, KeyPair by) throws GeneralSecurityException {
        Signature signature = Signature.getInstance("SHA256withRSA");
        signature.initSign(by.getPrivate());
        signature.update(text.getBytes(UTF8));
        Map<String, Object> file = Json.object();
        file.put("signed", text);
        file.put("signature", Base64.getEncoder().encodeToString(signature.sign()));
        return Json.write(file);
    }

    private static String text(long version, long needs, byte[] page) throws GeneralSecurityException {
        StringBuilder hex = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(page)) hex.append(String.format("%02x", b));
        Map<String, Object> said = Json.object();
        said.put("version", version);
        said.put("needs", needs);
        said.put("app", "https://example.org/Aurora-" + version + ".apk");
        said.put("page", "https://example.org/page-" + version + ".zip");
        said.put("size", page.length);
        said.put("sha256", hex.toString());
        return Json.write(said);
    }

    private static SignedUpdate update(long version, long needs, byte[] page) throws Exception {
        return SignedUpdate.read(signed(text(version, needs, page), OURS), OURS.getPublic());
    }

    private static void refused(String what, String said, String file) {
        try {
            SignedUpdate.read(file, OURS.getPublic());
        } catch (SignedUpdate.Refused e) {
            assertTrue(what + ": " + e.getMessage(), e.getMessage().contains(said));
            return;
        }
        throw new TestMain.AssertionFailed(what + " was taken");
    }

    public void testOnlyWhatOurKeySignedIsRead() throws Exception {
        String text = text(200, 90, page("two"));
        SignedUpdate read = SignedUpdate.read(signed(text, OURS), OURS.getPublic());
        assertEquals("version", 200L, read.version);
        assertEquals("needs", 90L, read.needs);
        assertEquals("the app", "https://example.org/Aurora-200.apk", read.appUrl);
        assertEquals("the page", "https://example.org/page-200.zip", read.pageUrl);
        assertEquals("its size", (long) page("two").length, read.pageSize);

        refused("another key", "another key", signed(text, ANOTHER));
        refused("one number changed", "another key", signed(text, OURS).replace("page-200", "page-201"));
        refused("no signature", "not readable", Json.write(Json.parse("{\"signed\":\"{}\"}")));
        refused("not Base64", "not readable", "{\"signed\":\"{}\",\"signature\":\"é\"}");
        refused("a page of GitHub instead", "not readable", "<!doctype html>");
        refused("nothing", "not readable", "");
    }

    public void testWhatIsSignedMustBeWholeToo() throws Exception {
        String text = text(200, 90, page("two"));
        for (String name : new String[] {"version", "needs", "app", "page", "size", "sha256"}) {
            refused("without " + name, "no " + name, signed(text.replace("\"" + name + "\":", "\"other\":"), OURS));
        }
        refused("a page too large", "too large", signed(text.replaceFirst("\"size\":\\d+", "\"size\":62914561"), OURS));
        refused("needs an app not made yet", "newer than its own", signed(text(200, 201, page("two")), OURS));
        refused("an address of the phone itself", "no page", signed(text.replace("https://example.org/page", "file:///page"), OURS));
    }

    // ---------------------------------------------------------------- the pages
    private static byte[] page(String what) throws IOException {
        return zip("index.html", "index " + what, "assets/i18n/fr.json", what);
    }

    private static byte[] zip(String... files) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream out = new ZipOutputStream(bytes)) {
            for (int i = 0; i < files.length; i += 2) {
                ZipEntry entry = new ZipEntry(files[i]);
                entry.setTime(0); // the same page, the same bytes
                out.putNextEntry(entry);
                out.write(files[i + 1].getBytes(UTF8));
                out.closeEntry();
            }
        }
        return bytes.toByteArray();
    }

    /** Gone with its pages at the end of the tests, the last ones closed first (Windows deletes no open file). */
    private static File folder() throws IOException {
        File folder = Files.createTempDirectory("page-store").toFile();
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            if (running != null) running.close();
            delete(folder);
        }));
        return new File(folder, "page");
    }

    private static void delete(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : inside) delete(one);
        file.delete();
    }

    private static void take(PageStore pages, long version) throws Exception {
        byte[] page = page("p" + version);
        SignedUpdate update = update(version, APP, page);
        assertTrue("wants " + version, pages.wants(update));
        pages.take(update, new ByteArrayInputStream(page));
    }

    /** What the server answers for the first page. */
    private static String shown(PageStore pages) throws IOException {
        return new String(pages.over(IN_THE_APP).read("www/index.html"), UTF8);
    }

    /** The app that runs: the one before is gone, its files are closed (Windows replaces no open file). */
    private static PageStore running;

    /** The app starts again. */
    private static PageStore again(File folder) {
        return again(folder, APP);
    }

    private static PageStore again(File folder, long appVersion) {
        if (running != null) running.close();
        running = new PageStore(folder, appVersion);
        return running;
    }

    private static void started(File folder, long version) throws Exception {
        PageStore pages = again(folder);
        take(pages, version);
        assertTrue("on trial", pages.choose());
        pages.started();
    }

    public void testANewPageOpensAtTheNextOpeningAndNeverUnderTheOneOpen() throws Exception {
        File folder = folder();
        PageStore pages = again(folder);
        assertTrue("nothing newer yet", !pages.choose());
        assertEquals("the app's own", "app:www/index.html", shown(pages));
        take(pages, 200);
        assertEquals("under the open page, nothing moves", "app:www/index.html", shown(pages));
        assertTrue("it waits", pages.waiting());

        pages = again(folder);
        assertTrue("it waits, the app started again", pages.waiting());
        assertTrue("on trial", pages.choose());
        assertTrue("it is open, it waits no more", !pages.waiting());
        assertEquals("the new one", "index p200", shown(pages));
        assertEquals("its number", 200L, pages.shownVersion());
        pages.started();
        assertEquals("still it", "index p200", shown(pages));

        pages = again(folder);
        assertTrue("no trial any more", !pages.choose());
        assertEquals("the new one, for good", "index p200", shown(pages));
    }

    public void testOnlyThePagesOwnFilesComeFromIt() throws Exception {
        File folder = folder();
        started(folder, 200);
        ShellSite.AssetSource files = again(folder).over(IN_THE_APP);
        assertEquals("a file of the page", "p200", new String(files.read("www/assets/i18n/fr.json"), UTF8));
        assertTrue("one it has not: never the app's, of another making", files.read("www/chunk-OLD.js") == null);
        assertTrue("a folder is no file", files.read("www/assets") == null);
        assertEquals("the app's side", "app:tvshell/phone.js", new String(files.read("tvshell/phone.js"), UTF8));
    }

    public void testAPageThatDoesNotStartGivesWayAtOnceThenForGood() throws Exception {
        File folder = folder();
        started(folder, 200);
        PageStore pages = again(folder);
        take(pages, 300);
        assertTrue("on trial", pages.choose());
        pages.failed();
        assertEquals("the one before, at once", "index p200", shown(pages));
        assertTrue("not twice in one run", !pages.choose());
        assertTrue("nor when back from a long time hidden", !pages.waiting());

        pages = again(folder);
        assertTrue("one more chance", pages.choose());
        pages.failed();
        assertEquals("the one before again", "index p200", shown(pages));

        pages = again(folder);
        assertTrue("given up", !pages.choose());
        assertTrue("never downloaded again", !pages.wants(update(300, APP, page("p300"))));
        assertTrue("nor an older one", !pages.wants(update(299, APP, page("p299"))));
        take(pages, 301);
        assertTrue("the next one has its chance", pages.choose());
        assertEquals("the next one", "index p301", shown(pages));
    }

    public void testAPageThatTakesTheAppWithItIsFoundOut() throws Exception {
        File folder = folder();
        take(again(folder), 200);
        assertTrue("on trial", again(folder).choose());
        // The app is gone, and nothing was said.
        PageStore pages = again(folder);
        assertTrue("not at this start", !pages.choose());
        assertEquals("the app's own", "app:www/index.html", shown(pages));
        assertTrue("one more chance", again(folder).choose());
        assertTrue("gone again: not at this start", !again(folder).choose());
        assertTrue("given up", !again(folder).choose());
        assertTrue("never downloaded again", !again(folder).wants(update(200, APP, page("p200"))));
    }

    public void testLeavingDuringTheTrialIsNoFailure() throws Exception {
        File folder = folder();
        take(again(folder), 200);
        for (int i = 0; i < 4; i++) {
            PageStore pages = again(folder);
            assertTrue("trial " + i, pages.choose());
            assertTrue("hidden", pages.opening(false));
            assertTrue("a page hidden on trial is not replaced", !pages.wants(update(300, APP, page("p300"))));
        }
    }

    public void testAPageCutOrChangedOnTheWayLeavesNothing() throws Exception {
        File folder = folder();
        PageStore pages = again(folder);
        byte[] page = page("two");
        byte[] cut = Arrays.copyOf(page, page.length - 1);
        byte[] longer = Arrays.copyOf(page, page.length + 1);
        byte[] changed = page.clone();
        changed[page.length / 2] ^= 1;
        byte[] another = page("owt"); // whole and readable: only its fingerprint tells it apart
        assertEquals("of the same size", page.length, another.length);
        for (byte[] wrong : new byte[][] {cut, longer, changed, another, {}}) {
            notTaken(pages, update(200, APP, page), wrong);
        }
        byte[] noPage = zip("main.js", "x");
        notTaken(pages, update(200, APP, noPage), noPage);
        byte[] noZip = "not a zip".getBytes(UTF8);
        notTaken(pages, update(200, APP, noZip), noZip);
        assertEquals("no file left", 0, folder.list().length);
        assertTrue("nothing to open", !pages.choose() && !pages.waiting());
    }

    private static void notTaken(PageStore pages, SignedUpdate update, byte[] page) {
        try {
            pages.take(update, new ByteArrayInputStream(page));
        } catch (IOException e) {
            return;
        }
        throw new TestMain.AssertionFailed(page.length + " bytes were taken");
    }

    public void testOnlyNewerPagesThisAppCanCarry() throws Exception {
        File folder = folder();
        PageStore pages = again(folder);
        byte[] page = page("x");
        assertTrue("older than the app's own", !pages.wants(update(99, 99, page)));
        assertTrue("the app's own", !pages.wants(update(APP, APP, page)));
        SignedUpdate tooNew = update(200, 101, page);
        assertTrue("it needs a newer app", !pages.wants(tooNew) && !pages.fits(tooNew));
        pages.take(tooNew, new ByteArrayInputStream(page));
        assertTrue("and is not kept, even handed over", !pages.waiting());

        started(folder, 200);
        pages = again(folder);
        assertTrue("the one we have", !pages.wants(update(200, APP, page)));
        assertTrue("an older one", !pages.wants(update(150, APP, page)));
        take(pages, 300);
        take(pages, 400);
        assertEquals("one state, the page open, the newest", 3, folder.list().length);
        assertTrue("on trial", pages.choose());
        assertEquals("the newest", "index p400", shown(pages));
    }

    public void testTheUserGoesBackPageByPageDownToTheApps() throws Exception {
        File folder = folder();
        PageStore pages = again(folder);
        assertTrue("nothing before the app's own", !pages.hasBefore() && !pages.goBack());
        started(folder, 200);
        started(folder, 300);
        pages = again(folder);
        assertEquals("one state, the page open, the one before", 3, folder.list().length);
        assertTrue("there is one before", pages.hasBefore() && pages.goBack());
        assertEquals("the one before, at once", "index p200", shown(pages));
        assertEquals("its number", 200L, pages.shownVersion());

        pages = again(folder);
        assertTrue("no trial", !pages.choose());
        assertEquals("still the one before", "index p200", shown(pages));
        assertEquals("the one left is gone", 2, folder.list().length);
        assertTrue("and never downloaded again", !pages.wants(update(300, APP, page("p300"))));
        assertTrue("the next one is", pages.wants(update(301, APP, page("p301"))));

        assertTrue("one more back", pages.hasBefore() && pages.goBack());
        assertEquals("the app's own", "app:www/index.html", shown(pages));
        assertTrue("nothing before it", !pages.hasBefore() && !pages.goBack());
        assertTrue("the first one left stays given up", !pages.wants(update(300, APP, page("p300"))));
    }

    public void testGoingBackLetsTheOneThatWaitsComeAtAnotherStart() throws Exception {
        File folder = folder();
        started(folder, 200);
        PageStore pages = again(folder);
        take(pages, 300);
        assertTrue("back", pages.goBack());
        assertTrue("the page asked for, not the newer one", !pages.choose() && !pages.waiting());
        assertEquals("the app's own", "app:www/index.html", shown(pages));

        pages = again(folder);
        assertTrue("then the newer one has its chance", pages.choose());
        assertTrue("on trial, it goes back by itself", !pages.hasBefore() && !pages.goBack());
        pages.failed();
        assertEquals("the app's own again, not the one left", "app:www/index.html", shown(pages));
    }

    public void testANewerAppTakesItsOwnPageBack() throws Exception {
        File folder = folder();
        started(folder, 200);
        take(again(folder), 300);
        PageStore pages = again(folder, 300);
        assertTrue("nothing newer than the app", !pages.choose());
        assertEquals("the app's own", "app:www/index.html", shown(pages));
        assertEquals("its number", 300L, pages.shownVersion());
        assertEquals("the pages are gone, the state stays", 1, folder.list().length);

        folder = folder();
        started(folder, 200);
        started(folder, 300);
        pages = again(folder, 250);
        assertEquals("a page newer than the app stays", "index p300", shown(pages));
        assertTrue("before it, the app's own: 200 is older", pages.goBack());
        assertEquals("the app's own", 250L, pages.shownVersion());
    }

    public void testADamagedPageOrStateFallsBackOnTheApps() throws Exception {
        File folder = folder();
        started(folder, 200);
        write(new File(folder, "page-200.zip"), "damaged");
        PageStore pages = again(folder);
        assertEquals("the app's own", "app:www/index.html", shown(pages));
        take(pages, 200); // downloaded again

        started(folder, 300);
        started(folder, 400);
        running.close();
        write(new File(folder, "page-400.zip"), "damaged");
        pages = again(folder);
        assertEquals("the one before", "index p300", shown(pages));
        take(pages, 400);

        write(new File(folder, "state.json"), "{\"proven\":");
        pages = again(folder);
        assertTrue("no trial", !pages.choose());
        assertEquals("the app's own", "app:www/index.html", shown(pages));
    }

    private static void write(File file, String content) throws IOException {
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(content.getBytes(UTF8));
        }
    }
}
