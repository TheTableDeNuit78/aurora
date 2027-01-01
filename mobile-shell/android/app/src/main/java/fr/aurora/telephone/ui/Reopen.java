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

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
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
 *   closed in front of the user        a crash, an empty battery, an update: Android says nothing, « seen » does
 *   the page's own process gone        the app still stands, the record with it
 *
 * Swiped away, or stopped from Android's settings, the app starts over on its first screen. The record is
 * the page's own words, handed to the next one, which takes its steps again (phone-steps.ts) and puts the
 * film back, paused at its second (phone-reopen.ts). Not Android's own restoreState(): each step it gives
 * back is another page, read again on Back.
 */
final class Reopen extends PhonePart {
    private static final String SEEN = "seen";
    private static final String SEEN_AT = "seenAt";
    private static final String DEATHS = "deaths";

    private static final String STEPS_FILE = "reopen-steps";
    private static final String FILM_FILE = "reopen-film";
    /** Far more than some fifty steps; the page leaves the oldest out. */
    private static final int LIMIT = 256 * 1024;
    /** Reading both takes a few ms, begun long before the page is made. */
    private static final long READ_LIMIT_MS = 1_000;

    /** Alive this long, what was opened again is not what closes the app. */
    private static final long ALIVE_MS = 60_000;
    /** Closed in front of the user, in a row: the same page, then the first one, then the error screen. */
    private static final int FIRST_PAGE_DEATHS = 2;
    private static final int LOOP_DEATHS = 3;
    /** Back in front of the user, a page that says nothing for this long is dead. */
    private static final long ANSWER_LIMIT_MS = 10_000;

    private static final class Kept {
        String steps;
        String film;
    }

    /** The files, never on the screen's thread, one after the other ({@link SettingsCopy}'s and {@link Vault}'s too). */
    static final ExecutorService DISK = Executors.newSingleThreadExecutor();
    /** Of the app, not of its screen: another one takes over when the page's process dies. */
    private static Kept kept = new Kept();
    private static Future<Kept> reading;
    private static boolean started;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable alive = () -> settings().edit().putInt(DEATHS, 0).apply();
    private final Runnable silent = this::endSilentPage;

    private boolean reopens;
    private int deaths;
    /** Nothing was asked of this page yet. */
    private boolean untouched;
    /** Asked for with what it was handed, and no answer yet. */
    private boolean asked;
    /** Opened by its address, and not ready yet: it has no step of the user's. */
    private boolean byAddress;
    /** This page was ended here, for its silence. */
    private boolean ended;
    private ScriptHandler steps;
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
        long seenAt = settings.getLong(SEEN_AT, 0);
        boolean died = !started && settings.getBoolean(SEEN, false) && !closedByUser(seenAt);
        // Updated since, it is another app: closed by its update, and not one death of its own yet.
        deaths = died && Crashes.updatedAt(app) <= seenAt ? settings.getInt(DEATHS, 0) + 1 : 0;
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
        return deaths >= LOOP_DEATHS || ShellApp.diesAtStart();
    }

    // ------------------------------------------------------------- opening
    @Override
    void onPage(WebView page) {
        untouched = true;
        ended = false;
        asked = false;
        byAddress = false;
        steps = null;
        film = null;
    }

    /** Opens the page where it was, else on its first screen; or opens it once more. */
    void open(WebView page, String address) {
        if (untouched) {
            untouched = false;
            awaitReading();
            if (reopens && kept.steps != null && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                steps = hand(page, address, "AuroraReopenSteps", kept.steps);
                if (kept.film != null) film = hand(page, address, "AuroraReopenFilm", kept.film);
                asked = true;
            }
        } else if (asked) {
            asked = false;
            page.reload(); // no answer yet: the same page once more, then the first one
            return;
        } else {
            takeAway(); // what it was handed may be what never answers
        }
        byAddress = steps == null;
        page.loadUrl(address);
    }

    /** Said to the page before any script of its own runs, each time it is read until it is ready. */
    private static ScriptHandler hand(WebView page, String address, String name, String told) {
        return WebViewCompat.addDocumentStartJavaScript(page, "window." + name + "=" + Json.write(told) + ";",
            Collections.singleton(address.substring(0, address.length() - 1)));
    }

    private void takeAway() {
        if (steps != null) steps.remove();
        if (film != null) film.remove();
        steps = null;
        film = null;
    }

    /**
     * True until the page is ready, and never again: a page that reads itself again says it is ready too,
     * and the steps before it must stay ({@link PhoneBack}).
     */
    boolean byAddress() {
        return byAddress;
    }

    @Override
    void onPageReady() {
        byAddress = false;
        asked = false;
        Context context = app.getApplicationContext();
        DISK.execute(() -> Crashes.started(context));
        if (film == null) kept.film = keep(FILM_FILE, null); // its player is gone with the page before
        takeAway(); // read again, this page starts without them
        handler.removeCallbacks(alive);
        handler.postDelayed(alive, ALIVE_MS);
    }

    // ------------------------------------------------------- the record kept
    /** In the page's own words: its steps, the one it is on last; and the film that plays, or null. */
    @Override
    boolean onOrder(String order, List<?> args) {
        Object told = args.isEmpty() ? null : args.get(0);
        switch (order) {
            case "steps":
                kept.steps = keep(STEPS_FILE, told);
                return true;
            case "film":
                kept.film = keep(FILM_FILE, told);
                return true;
            default:
                return false;
        }
    }

    private String keep(String name, Object told) {
        String text = told instanceof String && ((String) told).length() <= LIMIT ? (String) told : null;
        File folder = app.getNoBackupFilesDir();
        DISK.execute(() -> write(folder, name, text == null ? null : text.getBytes(StandardCharsets.UTF_8)));
        return text;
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
        ended = true;
        process.terminate();
    }

    /** Android does not call it a crash, and it was not the phone's memory either. */
    boolean ended() {
        return ended;
    }

    @Override
    void onStop() {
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
        found.steps = text(folder, STEPS_FILE);
        found.film = text(folder, FILM_FILE);
        return found;
    }

    private static String text(File folder, String name) {
        try {
            return new String(file(folder, name).readFully(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null; // never written, or taken away
        }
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
