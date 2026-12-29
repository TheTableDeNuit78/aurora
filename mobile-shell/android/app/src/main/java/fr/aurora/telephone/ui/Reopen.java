package fr.aurora.telephone.ui;

import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.AtomicFile;
import android.util.Log;
import android.webkit.WebView;
import android.webkit.WebViewRenderProcess;

import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import fr.aurora.telephone.Crashes;
import fr.aurora.telephone.ShellApp;
import fr.aurora.telephone.backend.Json;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Where the page opens (APK-MOBILE.md, 3.14): where it was, Back included, when it was not the user who
 * closed the app. One record, kept up to date while the page lives, serves all three ways to be closed:
 *
 *   hidden, then closed by Android     Android says so (a saved state)
 *   closed in front of the user        a crash, an empty battery: Android says nothing, « seen » does
 *   the page's own process gone        the app still stands, the record with it
 *
 * Swiped away, or stopped from Android's settings, the app starts over on its first screen. The film that
 * played comes back paused at its second: the page does it (phone-reopen.ts), from what it told
 * (phone-app-film.ts).
 */
final class Reopen extends PhonePart {
    private static final String SEEN = "seen";
    private static final String SEEN_AT = "seenAt";
    private static final String DEATHS = "deaths";

    private static final String STEPS_FILE = "reopen-steps";
    private static final String FILM_FILE = "reopen-film";
    private static final int STEPS_VERSION = 1;
    /** Far more than some fifty steps; the oldest go first. */
    private static final int STEPS_LIMIT = 512 * 1024;
    private static final int FILM_LIMIT = 256 * 1024;
    /** Reading both takes a few ms, begun long before the page is made. */
    private static final long READ_LIMIT_MS = 1_000;

    /** A step often comes with others, and its state right after. */
    private static final long STEP_DELAY_MS = 500;
    /** Alive this long, what was opened again is not what closes the app. */
    private static final long ALIVE_MS = 60_000;
    /** Closed in front of the user, in a row: the same page, then the first one, then the error screen. */
    private static final int FIRST_PAGE_DEATHS = 2;
    private static final int LOOP_DEATHS = 3;
    /** Back in front of the user, a page that says nothing for this long is dead. */
    private static final long ANSWER_LIMIT_MS = 10_000;

    /** The page's steps, as its engine writes them. */
    private static final class Steps {
        final String base;
        final String url;
        final Map<String, byte[]> state;

        Steps(String base, String url, Map<String, byte[]> state) {
            this.base = base;
            this.url = url;
            this.state = state;
        }
    }

    private static final class Kept {
        Steps steps;
        String film;
    }

    /** The files, never on the screen's thread, one after the other ({@link SettingsCopy}'s too). */
    static final ExecutorService DISK = Executors.newSingleThreadExecutor();
    /** Of the app, not of its screen: another one takes over when the page's process dies. */
    private static Kept kept = new Kept();
    private static Future<Kept> reading;
    private static boolean started;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable take = this::take;
    private final Runnable alive = () -> settings().edit().putInt(DEATHS, 0).apply();
    private final Runnable silent = this::endSilentPage;

    private String base;
    private boolean reopens;
    private int deaths;
    /** Nothing was asked of this page yet: its engine takes steps back only then, and closes the app otherwise. */
    private boolean untouched;
    private boolean restored;
    private boolean asked;
    /** Opened by its address, and not ready yet: it has no step of the user's. */
    private boolean byAddress;
    private ScriptHandler film;

    Reopen(MainActivity app) {
        super(app);
    }

    private SharedPreferences settings() {
        return app.getSharedPreferences("reopen", Context.MODE_PRIVATE);
    }

    @Override
    void onCreate(Bundle saved) {
        SharedPreferences settings = settings();
        boolean died = !started && settings.getBoolean(SEEN, false) && !closedByUser(settings.getLong(SEEN_AT, 0));
        deaths = died ? settings.getInt(DEATHS, 0) + 1 : 0;
        // Written before anything else can close the app: it would count one for ever.
        if (died) settings.edit().putInt(DEATHS, deaths).commit();
        else if (!started) settings.edit().putInt(DEATHS, 0).apply();
        reopens = (saved != null || died) && deaths < FIRST_PAGE_DEATHS;
        if (!reopens) {
            forget();
        } else if (!started) {
            File folder = app.getNoBackupFilesDir();
            reading = DISK.submit(() -> read(folder));
        }
        started = true;
    }

    /** Swiped away from the recent apps, or stopped from Android's settings, since it was last opened. */
    private boolean closedByUser(long since) {
        ApplicationExitInfo end = Crashes.lastEnd(app);
        return end != null && end.getTimestamp() >= since && end.getReason() == ApplicationExitInfo.REASON_USER_REQUESTED;
    }

    /** What closes the app is not the page it opens again: nothing is opened by itself any more. */
    boolean loops() {
        return deaths >= LOOP_DEATHS;
    }

    // ------------------------------------------------------------- opening
    @Override
    void onPage(WebView page) {
        untouched = true;
        restored = false;
        asked = false;
        byAddress = false;
        film = null;
    }

    /** Opens the page where it was, else on its first screen; or opens it once more. */
    void open(WebView page, String address) {
        base = address;
        if (!untouched) {
            // No answer yet: the same page once more, then the first one.
            if (restored && !asked) {
                asked = true;
                page.reload();
            } else {
                restored = false;
                // Without the film: its page may be what never answers.
                if (film != null) film.remove();
                film = null;
                openAddress(page, base);
            }
            return;
        }
        untouched = false;
        awaitReading();
        Steps steps = kept.steps;
        if (!reopens || steps == null || !steps.base.equals(base)) {
            openAddress(page, base);
            return;
        }
        handFilm(page);
        Bundle state = new Bundle();
        for (Map.Entry<String, byte[]> part : steps.state.entrySet()) state.putByteArray(part.getKey(), part.getValue());
        restored = page.restoreState(state) != null;
        // Another version of Android's engine wrote them: the page itself, without its steps.
        if (!restored) openAddress(page, steps.url);
    }

    private void openAddress(WebView page, String address) {
        byAddress = true;
        page.loadUrl(address);
    }

    /**
     * True until the page is ready, and never again: a step given back is a page that the engine reads
     * again on Back. It says it is ready too, and the steps before it must stay ({@link PhoneBack}).
     */
    boolean byAddress() {
        return byAddress;
    }

    private void handFilm(WebView page) {
        if (kept.film == null || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        film = WebViewCompat.addDocumentStartJavaScript(page, "window.AuroraReopenFilm=" + Json.write(kept.film) + ";",
            Collections.singleton(base.substring(0, base.length() - 1)));
    }

    @Override
    void onPageReady() {
        restored = false;
        byAddress = false;
        if (film != null) film.remove(); // read again, this page starts without it
        else keepFilm(null); // its player is gone with the page before
        film = null;
        take();
        handler.removeCallbacks(alive);
        handler.postDelayed(alive, ALIVE_MS);
    }

    // ------------------------------------------------------- the record kept
    @Override
    void onHistory() {
        handler.removeCallbacks(take);
        handler.postDelayed(take, STEP_DELAY_MS);
    }

    private void take() {
        handler.removeCallbacks(take);
        WebView page = app.page();
        String url = page == null || !app.pageReady() ? null : page.getUrl();
        if (url == null || !url.startsWith(base)) return;
        Bundle state = new Bundle();
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SAVE_STATE)) {
            WebViewCompat.saveState(page, state, STEPS_LIMIT, false);
        } else {
            page.saveState(state);
        }
        Map<String, byte[]> parts = new HashMap<>();
        for (String key : state.keySet()) {
            byte[] part = state.getByteArray(key);
            if (part == null) return; // an engine that writes them otherwise: nothing half kept
            parts.put(key, part);
        }
        if (parts.isEmpty()) return;
        Steps steps = new Steps(base, url, parts);
        kept.steps = steps;
        File folder = app.getNoBackupFilesDir();
        DISK.execute(() -> write(folder, STEPS_FILE, bytes(steps)));
    }

    /** {@code film}: the one that plays and its second, in the page's own words, or null. */
    @Override
    boolean onOrder(String order, List<?> args) {
        if (!order.equals("film")) return false;
        Object told = args.isEmpty() ? null : args.get(0);
        keepFilm(told instanceof String && ((String) told).length() <= FILM_LIMIT ? (String) told : null);
        return true;
    }

    private void keepFilm(String told) {
        kept.film = told;
        File folder = app.getNoBackupFilesDir();
        DISK.execute(() -> write(folder, FILM_FILE, told == null ? null : told.getBytes(StandardCharsets.UTF_8)));
    }

    /** The next opening is on the first screen. */
    void forget() {
        reopens = false;
        reading = null;
        kept = new Kept();
        File folder = app.getNoBackupFilesDir();
        DISK.execute(() -> {
            write(folder, STEPS_FILE, null);
            write(folder, FILM_FILE, null);
        });
    }

    // ------------------------------------------------------- hidden, and back
    @Override
    void onStart() {
        settings().edit().putBoolean(SEEN, true).putLong(SEEN_AT, System.currentTimeMillis()).apply();
        if (!app.pageReady()) return;
        handler.postDelayed(silent, ANSWER_LIMIT_MS);
        app.page().evaluateJavascript("1", answer -> handler.removeCallbacks(silent));
    }

    /** Its process ended, the page comes back as after any other death of it. */
    private void endSilentPage() {
        WebViewRenderProcess process = app.page() == null ? null : app.page().getWebViewRenderProcess();
        if (process == null) return;
        Log.w(ShellApp.TAG, "the page does not answer any more: opened again");
        process.terminate();
    }

    @Override
    void onStop() {
        take();
        handler.removeCallbacks(silent);
        handler.removeCallbacks(alive);
        settings().edit().putBoolean(SEEN, false).putInt(DEATHS, 0).apply();
    }

    @Override
    void onRendererGone(boolean crashed, boolean visible) {
        handler.removeCallbacksAndMessages(null);
    }

    @Override
    void onDestroy() {
        handler.removeCallbacksAndMessages(null);
    }

    // ------------------------------------------------------------- the files
    private static void awaitReading() {
        if (reading == null) return;
        try {
            kept = reading.get(READ_LIMIT_MS, TimeUnit.MILLISECONDS);
        } catch (ExecutionException | TimeoutException e) {
            Log.w(ShellApp.TAG, "where the page was is not known", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        reading = null;
    }

    private static Kept read(File folder) {
        Kept found = new Kept();
        try (DataInputStream in = new DataInputStream(new ByteArrayInputStream(file(folder, STEPS_FILE).readFully()))) {
            if (in.readInt() == STEPS_VERSION) {
                String base = in.readUTF();
                String url = in.readUTF();
                Map<String, byte[]> state = new HashMap<>();
                for (int left = in.readInt(); left > 0; left--) {
                    String key = in.readUTF();
                    byte[] part = new byte[Math.min(in.readInt(), in.available())];
                    in.readFully(part);
                    state.put(key, part);
                }
                found.steps = new Steps(base, url, state);
            }
            found.film = new String(file(folder, FILM_FILE).readFully(), StandardCharsets.UTF_8);
        } catch (IOException | RuntimeException e) {
            // Never written, or no film: what was read before stands.
        }
        return found;
    }

    private static byte[] bytes(Steps steps) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (DataOutputStream out = new DataOutputStream(bytes)) {
            out.writeInt(STEPS_VERSION);
            out.writeUTF(steps.base);
            out.writeUTF(steps.url);
            out.writeInt(steps.state.size());
            for (Map.Entry<String, byte[]> part : steps.state.entrySet()) {
                out.writeUTF(part.getKey());
                out.writeInt(part.getValue().length);
                out.write(part.getValue());
            }
        } catch (IOException e) {
            return null; // an address too long to be one
        }
        return bytes.toByteArray();
    }

    /** The whole of it or the one before, whenever the phone goes off; null takes it away. */
    static void write(File folder, String name, byte[] content) {
        AtomicFile file = file(folder, name);
        if (content == null) {
            file.delete();
            return;
        }
        FileOutputStream out = null;
        try {
            out = file.startWrite();
            out.write(content);
            file.finishWrite(out);
        } catch (IOException e) {
            if (out != null) file.failWrite(out);
            Log.w(ShellApp.TAG, name + " not written", e);
        }
    }

    static AtomicFile file(File folder, String name) {
        return new AtomicFile(new File(folder, name));
    }
}
