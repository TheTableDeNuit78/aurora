package fr.aurora.telephone.ui;

import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;
import android.window.SplashScreenView;

import androidx.activity.ComponentActivity;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import fr.aurora.telephone.Crashes;
import fr.aurora.telephone.Prefs;
import fr.aurora.telephone.R;
import fr.aurora.telephone.ShellApp;
import fr.aurora.telephone.backend.DiagnosticRedactor;
import fr.aurora.telephone.backend.Json;
import fr.aurora.telephone.decodertest.DecoderTestActivity;
import fr.aurora.telephone.server.TvShellServer;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * The one screen of the app: Aurora's page, served by the app's own server, in a WebView. It makes the
 * page, watches it open, puts it to sleep and wakes it; everything else is a {@link PhonePart}.
 */
public class MainActivity extends ComponentActivity {

    /** How long the page may take to say it is ready; doubled once while it is still being read. */
    private static final long READY_TIMEOUT_MS = 30_000;
    /** A page the server did not answer is asked for once more, after the server is restarted. */
    private static final long LOAD_RETRY_DELAY_MS = 1_200;
    /** A hidden page that never says « quiet » is put to sleep all the same. */
    private static final long QUIET_LIMIT_MS = 20_000;
    /** The page is made after the first image; this long at most, should Android never report one. */
    private static final long FIRST_IMAGE_LIMIT_MS = 1_000;
    /** Renderer deaths are counted across activities: a burst means the page itself is the problem. */
    private static final long RENDERER_DEATH_WINDOW_MS = 60_000;
    private static final int RENDERER_DEATH_LIMIT = 3;
    private static int rendererDeaths;
    private static long lastRendererDeathAt;

    private final Reopen reopen = new Reopen(this);
    private final CrashScreen crashScreen = new CrashScreen(this);
    private final WebLinks webLinks = new WebLinks(this);
    private final AppPage appPage = new AppPage(this);
    private final SettingsCopy settingsCopy = new SettingsCopy(this);
    private final Vault vault = new Vault(this);
    private final PhoneScreen screen = new PhoneScreen(this);
    private final SmallWindow smallWindow = new SmallWindow(this);
    private final FilmPlayer films = new FilmPlayer(this);
    private final OtherPlayer otherPlayer = new OtherPlayer(this, films);
    private final SharedList sharedList = new SharedList(this);
    private final List<PhonePart> parts = Arrays.asList(screen, new PhoneLock(this, screen, smallWindow), new PhoneBack(this),
        films, // before SmallWindow: « video » is for both
        new MediaButtons(this), smallWindow, reopen, new AppUpdate(this), settingsCopy, vault,
        crashScreen, new CalmMode(this), new PhoneNetwork(this), new PosterCache(this), webLinks,
        new Secrets(this), appPage, new TextSize(this), new SpareMemory(this),
        new SaveFile(this), otherPlayer, sharedList, new Nights(this), new Notices(this));
    private final WebFileChooser fileChooser = new WebFileChooser(this);
    private final Handler handler = new Handler(Looper.getMainLooper());

    private Prefs prefs;
    private FrameLayout root;
    /** The page's own frame: PhoneScreen keeps it clear of the camera; a full-screen video goes over it. */
    private FrameLayout pageFrame;
    private View splash;
    private View errorPanel;
    private TextView errorText;
    private WebView webView;
    /** The address the page and its bridge belong to, for as long as the page lives. */
    private String pageOrigin;
    private TvShellServer server;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private AlertDialog externalDialog;
    private String lastOfferedUrl;
    private long lastOfferedAt;
    private String lastConsoleError;

    private boolean drawn;
    private boolean engineReady;
    private int loadTurn;
    private boolean visible;
    private boolean playing;
    private int leaving;
    private boolean asleep;
    private boolean pageReady;
    private boolean pageFinished;
    private boolean watchdogExtended;
    private boolean loadRetried;
    private boolean webViewUnavailable;

    /** Fires when the page never said it was ready: a too old engine fails to read the bundle in silence. */
    private final Runnable readyWatchdog = new Runnable() {
        @Override
        public void run() {
            if (pageReady || errorShown()) return;
            if (!pageFinished && !watchdogExtended) {
                // Still being read: slow, not broken. One more period before giving up.
                watchdogExtended = true;
                handler.postDelayed(this, READY_TIMEOUT_MS);
                return;
            }
            showLoadTimeout();
        }
    };
    private final Runnable loadRetry = () -> {
        if (!isFinishing() && !isDestroyed() && !pageReady) load();
    };
    private final Runnable sleep = this::sleep;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // R.id.splash is the same picture: Android's own way out would only make the logo blink.
        getSplashScreen().setOnExitAnimationListener(SplashScreenView::remove);
        prefs = new Prefs(this);
        setContentView(R.layout.activity_main);
        root = findViewById(R.id.root);
        pageFrame = findViewById(R.id.page);
        splash = findViewById(R.id.splash);
        errorPanel = findViewById(R.id.error_panel);
        errorText = findViewById(R.id.error_text);
        findViewById(R.id.error_retry).setOnClickListener(v -> load());
        for (PhonePart part : parts) part.onCreate(saved);

        // The page is made once the waiting picture is on the screen and its engine has started beside
        // it: making it blocks the screen, and the engine's start would block it longer still.
        root.getViewTreeObserver().registerFrameCommitCallback(() -> handler.post(this::onFirstImage));
        handler.postDelayed(this::onFirstImage, FIRST_IMAGE_LIMIT_MS);
        ShellApp.whenPageEngine(() -> {
            engineReady = true;
            show();
        });
        boolean pageLoops = rendererDeaths >= RENDERER_DEATH_LIMIT
            && SystemClock.uptimeMillis() - lastRendererDeathAt < RENDERER_DEATH_WINDOW_MS;
        if (pageLoops || reopen.loops()) {
            rendererDeaths = 0;
            reopen.forget(); // « Réessayer » opens the first screen, not what the page dies of
            server = ShellApp.currentServer(); // so the diagnostics show the port
            crashScreen.onLoop();
            showError(getString(pageLoops ? R.string.renderer_gone_loop : R.string.app_closed_loop));
        } else {
            load();
        }
    }

    // ------------------------------------------------------------- opening
    /** Opens the page, or opens it again: the waiting picture until it says it is ready. */
    void load() {
        if (webViewUnavailable) {
            recreate();
            return;
        }
        final int turn = ++loadTurn;
        server = null;
        pageReady = false;
        pageFinished = false;
        watchdogExtended = false;
        lastConsoleError = null;
        errorPanel.setVisibility(View.GONE);
        splash.setVisibility(View.VISIBLE);
        handler.removeCallbacks(loadRetry);
        setKeepScreenOn(true); // until the page is ready; it then says when something plays
        armWatchdog();
        ((ShellApp) getApplication()).withServer(found -> {
            if (turn != loadTurn || isDestroyed()) return;
            server = found;
            if (found == null) showError(getString(R.string.server_error));
            else show();
        });
    }

    private void onFirstImage() {
        if (drawn) return;
        drawn = true;
        show();
    }

    /** The last of three to come opens the page: the first image, the engine, the server. */
    private void show() {
        if (server == null || !drawn || !engineReady || isDestroyed() || errorShown()) return;
        String origin = "http://127.0.0.1:" + server.port();
        if (webView != null && !origin.equals(pageOrigin)) {
            // Another port is another address: a new page, never the bridge moved from one to the other
            // (taken away and put back on an open page, it closes the whole app: APK-MOBILE.md, 3.6).
            recreate();
            return;
        }
        if (webView == null && !makePage(origin)) return;
        if (ShellApp.onFallbackPort()) toast(getString(R.string.port_fallback, prefs.serverPort(), server.port()));
        webView.setVisibility(View.VISIBLE);
        // Every time: « Effacer les données » takes it away. Written before this returns, so the very
        // first request carries it.
        CookieManager.getInstance().setCookie(server.baseUrl(), server.pageCookie());
        reopen.open(webView, server.baseUrl());
        webView.requestFocus(View.FOCUS_DOWN);
    }

    /** False when it could not be made; the reason is on the screen. */
    @SuppressLint("SetJavaScriptEnabled")
    private boolean makePage(final String origin) {
        // Made in code, not in the layout: with Android's WebView missing, off or being updated its
        // constructor throws, which from a layout would close the app before any message.
        final WebView page;
        try {
            page = new WebView(this);
            applyWebDebug();
        } catch (RuntimeException e) {
            Log.e(ShellApp.TAG, "WebView unavailable", e);
            webViewUnavailable = true;
            showError(getString(R.string.webview_unavailable) + "\n" + e);
            return false;
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            page.destroy();
            showError(getString(R.string.webview_bridge_unavailable));
            return false;
        }
        WebSettings s = page.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true); // the page's own <meta name="viewport"> counts
        s.setSupportZoom(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        page.setBackgroundColor(Color.BLACK);
        page.setFocusable(true);
        page.setFocusableInTouchMode(true);
        page.setWebViewClient(new PageClient());
        page.setWebChromeClient(new PageChrome());
        // The one bridge of this page: set before anything is loaded, never taken away.
        final TvShellBridge bridge = new TvShellBridge(this);
        WebViewCompat.addWebMessageListener(page, "TvShell", Collections.singleton(origin),
            (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
                if (view == webView && isMainFrame && origin.equals(sourceOrigin.toString())
                    && message.getType() == WebMessageCompat.TYPE_STRING) {
                    bridge.receive(message.getData());
                }
            });
        // Paused timers are paused for every page of the app, the next one included.
        page.resumeTimers();
        asleep = false;
        webView = page;
        pageOrigin = origin;
        pageFrame.addView(page, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        for (PhonePart part : parts) part.onPage(page);
        return true;
    }

    /** (Re)starts the watchdog for a full period; hidden, the opening does not count: onStart() does it. */
    private void armWatchdog() {
        handler.removeCallbacks(readyWatchdog);
        if (visible) handler.postDelayed(readyWatchdog, READY_TIMEOUT_MS);
    }

    void onWebAppReady() {
        pageReady = true;
        loadRetried = false;
        // Read again, the page has lost what played; what plays in this one, it says right after (phone.js).
        onPlaying(false);
        handler.removeCallbacks(readyWatchdog);
        handler.removeCallbacks(loadRetry);
        splash.setVisibility(View.GONE);
        errorPanel.setVisibility(View.GONE);
        if (webView != null) webView.requestFocus(View.FOCUS_DOWN);
        reportFullyDrawn(); // Android prepares the next openings from it
        for (PhonePart part : parts) part.onPageReady();
    }

    /** « Effacer les données »: the page goes before what it wrote; {@link AppPage} then opens another. */
    void dropPage() {
        loadTurn++; // an answer of the server still on its way opens nothing
        server = null;
        pageReady = false;
        pageOrigin = null; // or onResume() would open another before the data is gone
        handler.removeCallbacks(readyWatchdog);
        handler.removeCallbacks(loadRetry);
        handler.removeCallbacks(sleep);
        errorPanel.setVisibility(View.GONE);
        splash.setVisibility(View.VISIBLE);
        reopen.forget();
        settingsCopy.forget();
        vault.forget();
        if (webView == null) return;
        onPlaying(false);
        for (PhonePart part : parts) part.onRendererGone(false, visible);
        if (asleep) webView.resumeTimers();
        asleep = false;
        pageFrame.removeView(webView);
        webView.destroy();
        webView = null;
    }

    // ------------------------------------------------------- hidden, and back
    @Override
    protected void onStart() {
        super.onStart();
        visible = true;
        if (webView != null) {
            handler.removeCallbacks(sleep);
            if (asleep) webView.resumeTimers();
            asleep = false;
            webView.onResume();
            tell("back");
        }
        if (!pageReady && !errorShown()) armWatchdog();
        for (PhonePart part : parts) part.onStart();
        if (server != null && ShellApp.onFallbackPort()) {
            // The saved port may be free again: back to the address that holds the user's data.
            ((ShellApp) getApplication()).withServer(found -> {
                if (found != null && found != server && !isDestroyed()) load();
            });
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Its renderer died while the app was hidden.
        if (webView == null && pageOrigin != null && !webViewUnavailable) recreate();
    }

    /**
     * The app cannot be seen any more. Not onPause(): the small window and the other half of a split
     * screen pause the app too, and the film goes on there.
     */
    @Override
    protected void onStop() {
        visible = false;
        handler.removeCallbacks(readyWatchdog);
        if (webView != null) {
            leaving++;
            tell("leave", leaving);
            webView.onPause(); // the page is told it is hidden; its timers still run
            handler.postDelayed(sleep, QUIET_LIMIT_MS);
        }
        for (PhonePart part : parts) part.onStop();
        super.onStop();
    }

    /** The page answers « leave »: everything is cut, everything is written. */
    void onQuiet(int turn) {
        if (!visible && turn == leaving) sleep();
    }

    /** onPause() does not stop a page's code: its timers would go on for as long as the app lives. */
    private void sleep() {
        handler.removeCallbacks(sleep);
        if (visible || asleep || webView == null) return;
        webView.pauseTimers();
        asleep = true;
    }

    boolean seen() {
        return visible;
    }

    /**
     * At night ({@link Nights}): its code runs again, until {@link #sleepAgain()}. The engine is told that the
     * page is seen: Chromium freezes one hidden for a minute, and neither the network nor its storage answers it
     * any more. Nothing is drawn, and the page still reads that it is hidden (phone.js). False: not now.
     */
    boolean wakeHidden() {
        if (visible || !pageReady()) return false;
        handler.removeCallbacks(sleep);
        if (asleep) webView.resumeTimers();
        asleep = false;
        webView.onResume();
        webView.dispatchWindowVisibilityChanged(View.VISIBLE);
        return true;
    }

    /** The night over: as {@link #onStop()} left it. Nothing, once the user is there. */
    void sleepAgain() {
        if (visible || webView == null) return;
        webView.dispatchWindowVisibilityChanged(View.GONE);
        webView.onPause();
        sleep();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        for (PhonePart part : parts) part.onSave(out);
    }

    @Override
    protected void onDestroy() {
        for (PhonePart part : parts) part.onDestroy();
        fileChooser.cancel();
        handler.removeCallbacksAndMessages(null);
        if (webView != null) {
            if (asleep) webView.resumeTimers();
            webView.loadUrl("about:blank");
            pageFrame.removeView(webView); // destroy() must not run on an attached WebView
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    // --------------------------------------------- Android's events, passed on
    /** The manifest keeps the activity, and its page, through every one of these changes. */
    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        for (PhonePart part : parts) part.onConfigurationChanged(configuration);
    }

    @Override
    public void onPictureInPictureModeChanged(boolean on, Configuration configuration) {
        super.onPictureInPictureModeChanged(on, configuration);
        for (PhonePart part : parts) part.onSmallWindow(on);
    }

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        for (PhonePart part : parts) part.onUserLeaveHint();
    }

    @Override
    public void onWindowFocusChanged(boolean on) {
        super.onWindowFocusChanged(on);
        for (PhonePart part : parts) part.onWindowFocus(on);
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        for (PhonePart part : parts) part.onNewIntent(intent);
    }

    /** A window that gives an answer back (a file to choose, a place to save one): no paused film comes over it. */
    @Override
    public void startActivityForResult(Intent intent, int requestCode, Bundle options) {
        if (requestCode >= 0 && !playing) intent.addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        super.startActivityForResult(intent, requestCode, options);
    }

    @Override
    public void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (!fileChooser.onActivityResult(requestCode, resultCode, data)) {
            super.onActivityResult(requestCode, resultCode, data);
        }
    }

    // ------------------------------------------------- the page and its orders
    /** The page hears it as `aurora:app`, detail { order, args } (phone.js). */
    void tell(String order, Object... args) {
        js("window.AuroraPhone && AuroraPhone.receive(" + Json.write(order) + "," + Json.write(Arrays.asList(args)) + ")");
    }

    /** An order of the page (TvShellBridge) that is not the activity's own. */
    void onOrder(String order, List<?> args) {
        for (PhonePart part : parts) {
            if (part.onOrder(order, args)) return;
        }
        Log.w(ShellApp.TAG, "order nobody knows: " + order);
    }

    void onPlaying(boolean playing) {
        this.playing = playing;
        setKeepScreenOn(playing);
        for (PhonePart part : parts) part.onPlaying(playing);
    }

    void onCall(boolean on) {
        for (PhonePart part : parts) part.onCall(on);
    }

    void onCalm(boolean on) {
        for (PhonePart part : parts) part.onCalm(on);
    }

    void js(String script) {
        if (webView != null) webView.evaluateJavascript(script, null);
    }

    /** The page on the screen, or null: not made yet, or its renderer died. */
    WebView page() {
        return webView;
    }

    boolean pageReady() {
        return pageReady && webView != null && !errorShown();
    }

    /** The page being opened has no step of the user's yet ({@link Reopen}). */
    boolean openedByAddress() {
        return reopen.byAddress();
    }

    boolean fullscreen() {
        return customView != null;
    }

    private void setKeepScreenOn(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    void toast(String message) {
        if (message == null || message.isEmpty()) return; // Toast.show() throws on an empty text
        // The application's context: a toast may outlive this activity.
        Toast.makeText(getApplicationContext(), message, Toast.LENGTH_SHORT).show();
    }

    void openExternal(String url, String title, double startSeconds, String film) {
        if (url == null || url.trim().isEmpty()) toast(getString(R.string.no_stream_to_open));
        else otherPlayer.open(url.trim(), title, startSeconds, prefs.externalPlayerPackage(), film);
    }

    /**
     * Our player cannot read this video: another one is offered, unless the user said not to. One
     * window at a time, and not again within a few seconds for the same address (a burst of errors).
     */
    void offerExternal(String url, String title, double startSeconds, String film) {
        if (url.isEmpty() || webView == null || isFinishing() || !prefs.promptExternalOnError()) return;
        if (externalDialog != null && externalDialog.isShowing()) return;
        long now = SystemClock.uptimeMillis();
        if (url.equals(lastOfferedUrl) && now - lastOfferedAt < 5_000) return;
        lastOfferedUrl = url;
        lastOfferedAt = now;
        externalDialog = new AlertDialog.Builder(this)
            .setTitle(R.string.external_prompt_title_error)
            // Never the address in place of a missing title: it carries the account's password.
            .setMessage(getString(R.string.external_prompt_message, title).trim())
            .setPositiveButton(R.string.external_prompt_open, (dialog, which) -> openExternal(url, title, startSeconds, film))
            .setNeutralButton(R.string.player_trial, (dialog, which) -> DecoderTestActivity.open(this, url, title))
            .setNegativeButton(R.string.external_prompt_cancel, null)
            .setOnDismissListener(dialog -> externalDialog = null)
            .show();
    }

    // -------------------------------------------------------------- failures
    boolean errorShown() {
        return errorPanel.getVisibility() == View.VISIBLE;
    }

    private void showLoadTimeout() {
        if (pageReady || errorShown()) return;
        for (PhonePart part : parts) {
            if (part.onPageStuck()) return;
        }
        String message = getString(R.string.load_timeout);
        if (lastConsoleError != null) message += "\n" + lastConsoleError;
        crashScreen.offerPageBefore();
        showError(message);
    }

    private void showError(String message) {
        setKeepScreenOn(false);
        splash.setVisibility(View.GONE);
        errorText.setText(message + "\n\n" + diagnostics());
        errorPanel.setVisibility(View.VISIBLE);
    }

    /** Without any address; since the page was last opened, or null. */
    String lastPageError() {
        return lastConsoleError;
    }

    /** "1080×2340 px, density 2.8125 → 384 px CSS". */
    static String screenInfo(android.content.Context context) {
        DisplayMetrics dm = context.getResources().getDisplayMetrics();
        int css = dm.density > 0 ? Math.round(dm.widthPixels / dm.density) : 0;
        return dm.widthPixels + "\u00d7" + dm.heightPixels + " px, density " + dm.density + " \u2192 " + css + " px CSS";
    }

    String diagnostics() {
        String chrome = "?";
        String webViewPackage = "";
        try {
            String ua = WebSettings.getDefaultUserAgent(this);
            int at = ua.indexOf("Chrome/");
            if (at >= 0) {
                int end = ua.indexOf(' ', at);
                chrome = ua.substring(at + 7, end > 0 ? end : ua.length());
            }
            PackageInfo info = WebView.getCurrentWebViewPackage();
            if (info != null) webViewPackage = info.packageName + " " + info.versionName;
        } catch (RuntimeException e) {
            // Android's WebView is missing, off or being updated: the rest still helps.
            webViewPackage = "unavailable (" + e.getClass().getSimpleName() + ")";
        }
        String port = server == null ? "-" : String.valueOf(server.port());
        if (server != null && ShellApp.onFallbackPort()) port += " (temporary, saved data on " + prefs.serverPort() + ")";
        String page = ShellApp.pages() == null ? "-" : String.valueOf(ShellApp.pages().shownVersion());
        String night = prefs.night();
        return getString(R.string.diagnostics, chrome, webViewPackage, Build.MODEL, Build.VERSION.RELEASE, port, screenInfo(this), page)
            + Crashes.summary(this) + (night == null ? "" : "\n" + night);
    }

    /** chrome://inspect, from a PC, by ADB. */
    void applyWebDebug() {
        boolean debugBuild = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(prefs.webDebug() || debugBuild);
    }

    private final class PageClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return false;
            Uri uri = request.getUrl();
            if (pageOrigin != null && uri.toString().startsWith(pageOrigin + "/")) return false;
            webLinks.open(uri);
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return sharedList.answer(request.getUrl());
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) return;
            int code = error.getErrorCode();
            boolean unreachable = code == ERROR_CONNECT || code == ERROR_HOST_LOOKUP || code == ERROR_TIMEOUT
                || code == ERROR_IO || code == ERROR_FAILED_SSL_HANDSHAKE;
            if (unreachable && !loadRetried) {
                // The app's server did not answer (its thread died while the app was hidden): load()
                // starts it again.
                loadRetried = true;
                Log.w(ShellApp.TAG, "page not answered (" + code + "), once more");
                handler.removeCallbacks(loadRetry);
                handler.postDelayed(loadRetry, LOAD_RETRY_DELAY_MS);
                return;
            }
            showError(getString(R.string.load_error, String.valueOf(error.getDescription()), String.valueOf(code)));
        }

        /** The server answered the page itself with an error (no page in the app, out of memory). */
        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (!request.isForMainFrame()) return;
            showError(getString(R.string.load_error, String.valueOf(response.getReasonPhrase()), String.valueOf(response.getStatusCode())));
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            boolean first = !pageFinished;
            pageFinished = true;
            // Hidden while it was opening: phone.js was not there yet to hear it.
            if (!visible) tell("leave", leaving);
            // The bundle has run: Angular's own start gets a period of its own.
            if (first && !pageReady && !errorShown()) armWatchdog();
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            for (PhonePart part : parts) part.onHistory();
        }

        /** The page's process died (memory, or a crash). Not handled, it would take the app with it. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            fileChooser.cancel();
            boolean crashed = detail.didCrash();
            long now = SystemClock.uptimeMillis();
            if (crashed || visible) {
                // Android taking a hidden page's memory back is routine, not counted.
                rendererDeaths = now - lastRendererDeathAt < RENDERER_DEATH_WINDOW_MS ? rendererDeaths + 1 : 1;
                lastRendererDeathAt = now;
            }
            Log.w(ShellApp.TAG, "page process gone (crashed=" + crashed + ", visible=" + visible + ", count=" + rendererDeaths + ")");
            handler.removeCallbacks(readyWatchdog);
            handler.removeCallbacks(loadRetry);
            handler.removeCallbacks(sleep);
            for (PhonePart part : parts) part.onRendererGone(crashed, visible);
            pageFrame.removeView(view);
            view.destroy();
            webView = null; // onResume() makes another, in a new activity
            if (visible) {
                toast(getString(crashed || reopen.ended() ? R.string.renderer_crashed : R.string.renderer_restarted));
                recreate();
            }
            return true;
        }
    }

    private final class PageChrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            return fileChooser.show(callback, params);
        }

        /** Nothing: the engine's own, a grey « play », would hide the film Android plays under the page. */
        @Override
        public Bitmap getDefaultVideoPoster() {
            return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
        }

        /** Always handled here: the message as it is, addresses included, never reaches Android's log. */
        @Override
        public boolean onConsoleMessage(ConsoleMessage message) {
            if (message.messageLevel() != ConsoleMessage.MessageLevel.ERROR) return true;
            lastConsoleError = DiagnosticRedactor.redact(message.message() + " (" + message.sourceId() + ":" + message.lineNumber() + ")");
            Log.w(ShellApp.TAG, "[console] " + lastConsoleError);
            // A bundle this engine cannot read: said now rather than after the timeout.
            if (!pageReady && message.message().startsWith("Uncaught SyntaxError")) {
                handler.removeCallbacks(readyWatchdog);
                showLoadTimeout();
            }
            return true;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (customView != null) {
                callback.onCustomViewHidden();
                return;
            }
            customView = view;
            customViewCallback = callback;
            root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            webView.setVisibility(View.GONE);
            view.requestFocus();
            for (PhonePart part : parts) part.onFullscreen(true);
        }

        @Override
        public void onHideCustomView() {
            if (customView == null) return;
            root.removeView(customView);
            customView = null;
            if (webView != null) {
                webView.setVisibility(View.VISIBLE);
                webView.requestFocus(View.FOCUS_DOWN);
            }
            if (customViewCallback != null) customViewCallback.onCustomViewHidden();
            customViewCallback = null;
            for (PhonePart part : parts) part.onFullscreen(false);
        }
    }
}
