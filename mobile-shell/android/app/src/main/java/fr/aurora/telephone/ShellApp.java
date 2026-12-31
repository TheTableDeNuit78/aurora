package fr.aurora.telephone;

import android.app.Application;
import android.content.pm.PackageManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewOutcomeReceiver;
import androidx.webkit.WebViewStartUpConfig;
import androidx.webkit.WebViewStartUpResult;
import androidx.webkit.WebViewStartupException;

import fr.aurora.telephone.backend.PageKey;
import fr.aurora.telephone.backend.PageStore;
import fr.aurora.telephone.server.TvShellServer;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/**
 * Starts what the page needs, beside the screen and never on its thread: Android's page engine and the
 * app's own server. Neither holds the first image back.
 */
public class ShellApp extends Application {

    public static final String TAG = "TvShell";

    private static volatile TvShellServer server;
    private static volatile boolean fallbackPort;
    private static volatile PageStore pages;
    /** One for this start of the app: a server started again still knows the page that is open. */
    private static final PageKey PAGE_KEY = new PageKey();
    /** The remembered port is tried a few times: a collision with a short-lived socket clears quickly. */
    private static final int PREFERRED_PORT_ATTEMPTS = 3;
    private static final long PREFERRED_PORT_RETRY_MS = 250;

    /** Both on the screen's thread only. */
    private static boolean pageEngineTried;
    private static final List<Runnable> waitingForPageEngine = new ArrayList<>();

    /** On the screen's thread only: it closed again and again as it started (Crashes.diesAtStart). */
    private static boolean diesAtStart;

    /** Its threads go away once idle. */
    private final ExecutorService beside = Executors.newCachedThreadPool();

    /** The films he keeps on the phone: nothing of them is read here. */
    private final Films films = new Films(this);

    @Override
    public void onCreate() {
        super.onCreate();
        Crashes.watch(this);
        if (BuildConfig.TRIAL) ScreenThread.watch();
        diesAtStart = Crashes.diesAtStart(this);
        // The error screen comes alone, and says why: what it needs starts once the user asks for the page.
        if (diesAtStart) return;
        // The trial app closes there when asked to: tests/android-reopen.mjs.
        if (BuildConfig.TRIAL && Settings.Global.getInt(getContentResolver(), "aurora_dies_at_start", 0) == 1) {
            throw new IllegalStateException("closed at its start, as asked");
        }
        beside.execute(this::ensureServer);
        startPageEngine();
        registerActivityLifecycleCallbacks(films);
    }

    /** Until the user asks for the page once more. */
    public static boolean diesAtStart() {
        return diesAtStart;
    }

    public Films films() {
        return films;
    }

    // ------------------------------------------------------ the page's engine
    private void startPageEngine() {
        WebViewStartUpConfig config = new WebViewStartUpConfig.Builder(task -> beside.execute(() -> {
            try {
                task.run();
            } catch (RuntimeException | LinkageError e) {
                // Android's WebView is missing, off or being updated: thrown here it would close the app.
                pageEngineFailed(e);
            }
        })).build();
        try {
            WebViewCompat.startUpWebView(this, config, new WebViewOutcomeReceiver<WebViewStartUpResult, WebViewStartupException>() {
                @Override
                public void onResult(WebViewStartUpResult result) {
                    // Empty, unless something of ours touched the WebView too early and blocked the screen.
                    if (result.getUiThreadBlockingStartUpLocations() != null) {
                        result.getUiThreadBlockingStartUpLocations().forEach(place ->
                            Log.w(TAG, "page engine started on the screen's thread", place.getStackInformation()));
                    }
                    pageEngineTried();
                }

                @Override
                public void onError(WebViewStartupException e) {
                    pageEngineFailed(e);
                }
            });
        } catch (RuntimeException e) {
            pageEngineFailed(e);
        }
    }

    /** The page is made all the same, and says what is wrong. */
    private void pageEngineFailed(Throwable e) {
        Log.w(TAG, "page engine not started ahead", e);
        pageEngineTried();
    }

    private void pageEngineTried() {
        getMainExecutor().execute(() -> {
            pageEngineTried = true;
            List<Runnable> waiting = new ArrayList<>(waitingForPageEngine);
            waitingForPageEngine.clear();
            for (Runnable then : waiting) then.run();
        });
    }

    /** On the screen's thread: at once if the engine has started, or failed to; else when it has. */
    public static void whenPageEngine(Runnable then) {
        if (pageEngineTried) then.run();
        else waitingForPageEngine.add(then);
    }

    // ------------------------------------------------------------- the server
    /** The server, started again if it died; null when no port is free. Answered on the screen's thread. */
    public void withServer(Consumer<TvShellServer> then) {
        if (diesAtStart) {
            diesAtStart = false;
            startPageEngine();
            registerActivityLifecycleCallbacks(films);
        }
        beside.execute(() -> {
            TvShellServer found = ensureServer();
            getMainExecutor().execute(() -> then.accept(found));
        });
    }

    /**
     * Starts (or returns) the local server; it may wait for a port, hence never on the screen's thread.
     * The page's storage (playlists, portals, favourites) belongs to the origin http://127.0.0.1:port, so
     * the port is persisted once and never replaced: when another app holds it, a fallback port serves
     * this run only and the next start returns to the user's data ({@link #onFallbackPort()} lets the UI
     * say so).
     */
    private synchronized TvShellServer ensureServer() {
        Prefs prefs = new Prefs(this);
        if (pages == null) pages = new PageStore(new File(getFilesDir(), "page"), ownVersion());
        if (server != null && server.isAlive()) {
            if (!fallbackPort) return server;
            // On a temporary port: the saved one may be free again (the other app was closed).
            TvShellServer home = tryBind(prefs.serverPort());
            if (home == null) return server;
            server.stop();
            Log.i(TAG, "port " + home.port() + " free again: back to the saved data");
            return listening(home, false);
        }
        int preferred = prefs.serverPort();
        for (int attempt = 0; attempt < PREFERRED_PORT_ATTEMPTS; attempt++) {
            if (attempt > 0) SystemClock.sleep(PREFERRED_PORT_RETRY_MS);
            TvShellServer bound = tryBind(preferred);
            if (bound != null) {
                if (!prefs.hasServerPort()) prefs.setServerPort(preferred);
                return listening(bound, false);
            }
        }
        for (int port : new int[] {43330, 43331, 43332, 43333, 43334}) {
            if (port == preferred) continue;
            TvShellServer bound = tryBind(port);
            if (bound == null) continue;
            if (!prefs.hasServerPort()) {
                // First start: no data exists yet, this port becomes the origin for good.
                prefs.setServerPort(port);
                return listening(bound, false);
            }
            Log.w(TAG, "port " + preferred + " busy: serving on " + port + " for this run only");
            return listening(bound, true);
        }
        return null;
    }

    private static TvShellServer listening(TvShellServer bound, boolean fallback) {
        fallbackPort = fallback;
        server = bound;
        Log.i(TAG, "embedded server listening on 127.0.0.1:" + bound.port());
        return bound;
    }

    private TvShellServer tryBind(int port) {
        if (port <= 0) return null;
        TvShellServer candidate = new TvShellServer(this, port, PAGE_KEY, pages);
        try {
            candidate.start();
            return candidate;
        } catch (java.io.IOException e) {
            Log.w(TAG, "port " + port + " unavailable: " + e.getMessage());
            return null;
        }
    }

    private long ownVersion() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), PackageManager.PackageInfoFlags.of(0)).getLongVersionCode();
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e); // this very app
        }
    }

    /** The page the server reads, the app's own or a newer one; null until a server was started. */
    public static PageStore pages() {
        return pages;
    }

    /** True while this run serves on another port than the one the web app's data lives on. */
    public static boolean onFallbackPort() {
        return server != null && fallbackPort;
    }

    public static TvShellServer currentServer() {
        return server;
    }
}
